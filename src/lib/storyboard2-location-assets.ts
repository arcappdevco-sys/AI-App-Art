import { approvedLocationOutput } from "./storyboard2-location-review";
import { approvedHeroOutput, heroCharacterSnapshot, parseHeroAsset, type HeroAsset, type HeroCharacter } from "./storyboard2-hero";
import { parseSheetAsset } from "./storyboard2-sheet";

type GraphNode = { id: string; data: Record<string, unknown> };
type GraphEdge = { source: string; target: string; sourceHandle?: string | null; targetHandle?: string | null };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function locationImageVersions(params: Record<string, unknown>): HeroAsset[] {
  if (params.locationImageVersions !== undefined && !Array.isArray(params.locationImageVersions)) {
    throw new Error("The saved location image versions are invalid.");
  }
  const versions: HeroAsset[] = [];
  const legacy = [params.approvedHero, params.candidateHero].filter((value) => value != null && value !== "");
  for (const value of [...(params.locationImageVersions ?? []), ...legacy]) {
    const asset = parseHeroAsset(value);
    const existing = versions.find((item) => item.assetId === asset.assetId);
    if (existing) {
      if (existing.characterSnapshot !== asset.characterSnapshot || existing.model !== asset.model || existing.createdAt !== asset.createdAt
        || existing.layout !== asset.layout || existing.includesTopView !== asset.includesTopView) {
        throw new Error("The saved location image versions contain conflicting records.");
      }
    } else {
      versions.push(asset);
    }
  }
  return versions;
}

export function appendLocationImageVersion(params: Record<string, unknown>, asset: HeroAsset): HeroAsset[] {
  return locationImageVersions({ ...params, locationImageVersions: [...locationImageVersions(params), asset] });
}

export function connectedLocationHeroes(id: string, nodes: readonly GraphNode[], edges: readonly GraphEdge[]): HeroCharacter[] {
  const edge = edges.find((item) => item.target === id && item.targetHandle === "locations");
  const review = nodes.find((node) => node.id === edge?.source);
  if (edge?.sourceHandle !== "locations" || review?.data.type !== "storyboard2/location-review" || !isRecord(review.data.params)) {
    throw new Error("Connect an approved Location review to this image node.");
  }
  const scriptEdge = edges.find((item) => item.target === review.id && item.targetHandle === "script");
  const locationEdge = edges.find((item) => item.target === review.id && item.targetHandle === "locations");
  const script = nodes.find((node) => node.id === scriptEdge?.source);
  if (scriptEdge?.sourceHandle !== "script" || locationEdge?.sourceHandle !== "locations"
    || scriptEdge.source !== locationEdge.source || script?.data.type !== "storyboard2/script" || !isRecord(script.data.params)) {
    throw new Error("Connect the location review to both outputs of the same script node.");
  }
  return approvedLocationOutput(review.data.params.review, script.data.params.script, script.data.params.locationAnalysis)
    .locations.map((location) => ({ id: location.id, name: location.name, aliases: [], visualDescription: location.description }));
}

export function approvedLocationHeroOutput(params: Record<string, unknown>, locations: unknown): string {
  if (typeof locations !== "string") throw new Error("Connect an approved Location review.");
  let parsed: unknown;
  try { parsed = JSON.parse(locations); } catch { throw new Error("The connected location review output is invalid."); }
  if (!isRecord(parsed) || !Array.isArray(parsed.locations)) throw new Error("The connected location review output is invalid.");
  const characters = parsed.locations.map((location: unknown) => isRecord(location)
    ? { id: location.id, name: location.name, aliases: [], visualDescription: location.description } : location);
  return approvedHeroOutput(params, JSON.stringify({ characters }));
}

function locationImageSource(hero: GraphNode, nodes: readonly GraphNode[], edges: readonly GraphEdge[]) {
  if (hero.data.type !== "storyboard2/location-hero" || !isRecord(hero.data.params)) {
    throw new Error("Connect an approved Location image node.");
  }
  const params = hero.data.params;
  const character = connectedLocationHeroes(hero.id, nodes, edges).find((item) => item.id === params.characterId);
  if (!character) throw new Error("The location is no longer approved.");
  if (!params.approvedHero) throw new Error("Generate and approve the connected location image first.");
  const asset = parseHeroAsset(params.approvedHero);
  if (asset.characterSnapshot !== heroCharacterSnapshot(character)) throw new Error("The location image is inactive because the location changed.");
  return { heroNodeId: hero.id, character, asset };
}

export function connectedLocationSheetSource(id: string, nodes: readonly GraphNode[], edges: readonly GraphEdge[]) {
  const edge = edges.find((item) => item.target === id && item.targetHandle === "hero");
  const hero = nodes.find((node) => node.id === edge?.source);
  if (edge?.sourceHandle !== "image" || !hero || hero.data.type !== "storyboard2/location-hero") {
    throw new Error("Connect an approved Location image node to this reference sheet.");
  }
  return locationImageSource(hero, nodes, edges);
}

export function connectedLocationVideoSource(id: string, nodes: readonly GraphNode[], edges: readonly GraphEdge[]) {
  const edge = edges.find((item) => item.target === id && item.targetHandle === "sheet");
  const node = nodes.find((item) => item.id === edge?.source);
  if (edge?.sourceHandle !== "image" || !node) {
    throw new Error("Connect an approved Location image or reference sheet to this video.");
  }
  if (node.data.type === "storyboard2/location-hero") {
    return { ...locationImageSource(node, nodes, edges), sheetNodeId: null, sheet: null };
  }
  if (node.data.type !== "storyboard2/location-sheet" || !isRecord(node.data.params)) {
    throw new Error("Connect an approved Location image or reference sheet to this video.");
  }
  const source = connectedLocationSheetSource(node.id, nodes, edges);
  if (!node.data.params.approvedSheet) throw new Error("Generate and approve the connected location reference sheet first.");
  const sheet = parseSheetAsset(node.data.params.approvedSheet);
  if (sheet.heroAssetId !== source.asset.assetId || sheet.characterSnapshot !== heroCharacterSnapshot(source.character)) {
    throw new Error("The location reference sheet is inactive because the location image changed.");
  }
  return { ...source, sheetNodeId: node.id, sheet };
}

export function buildLocationHeroPrompt(location: HeroCharacter, style: unknown): string {
  if (!location.name.trim() || !location.visualDescription.trim()) throw new Error("The approved location needs a name and description.");
  if (typeof style !== "string" || style.length > 2000) throw new Error("Visual style must be 2,000 characters or fewer.");
  return [
    `Create one wide establishing reference image of the location ${location.name.trim()}.`,
    `Location description: ${location.visualDescription.trim()}.`,
    style.trim() ? `Visual style: ${style.trim()}.` : "",
    "Show the architecture, layout, materials, landmarks and environment clearly. Keep the setting faithful to the description.",
    "No characters, text, labels, borders, extra views, or panel dividers.",
  ].filter(Boolean).join(" ");
}

export function buildLocationMultiViewPrompt(location: HeroCharacter, style: unknown, includeTopView: boolean): string {
  if (!location.name.trim() || !location.visualDescription.trim()) throw new Error("The approved location needs a name and description.");
  if (typeof style !== "string" || style.length > 2000) throw new Error("Visual style must be 2,000 characters or fewer.");
  const views = includeTopView
    ? "an exterior front view, an exterior side view, an interior view, and an overhead top view"
    : "an exterior front view, an exterior side view, and an interior view";
  return [
    `Create one location reference sheet of ${location.name.trim()} showing ${views} in a single image.`,
    `Location description: ${location.visualDescription.trim()}.`,
    style.trim() ? `Visual style: ${style.trim()}.` : "",
    "Show the same location in all views. Keep architecture, layout, materials, landmarks, colors and lighting consistent. Use the supplied storyboard as a visual reference where the location appears.",
    "No characters, text or labels. Do not invent details that contradict the supplied references.",
  ].filter(Boolean).join(" ");
}

export const LOCATION_SHEET_VIEWS = [
  { id: "front", label: "Front", prompt: "front view" },
  { id: "side", label: "Side", prompt: "side view" },
  { id: "three-quarter", label: "3/4", prompt: "three-quarter view" },
  { id: "back", label: "Back", prompt: "back view" },
  { id: "interior", label: "Interior", prompt: "interior view" },
] as const;
const DEFAULT_LOCATION_SHEET_VIEWS = ["front", "side", "three-quarter", "back"];

export function locationSheetViews(value: unknown): string[] {
  if (value === undefined || value === null || value === "") return [...DEFAULT_LOCATION_SHEET_VIEWS];
  if (!Array.isArray(value) || value.length < 2 || new Set(value).size !== value.length
    || value.some((item) => !LOCATION_SHEET_VIEWS.some((view) => view.id === item))) {
    throw new Error("Choose at least two supported reference sheet views.");
  }
  return LOCATION_SHEET_VIEWS.filter((view) => value.includes(view.id)).map((view) => view.id);
}

export function buildLocationSheetPrompt(location: HeroCharacter, viewsValue?: unknown): string {
  const views = locationSheetViews(viewsValue).map((id) => LOCATION_SHEET_VIEWS.find((view) => view.id === id)!.prompt);
  const list = `${views.slice(0, -1).join(", ")} and ${views[views.length - 1]}`;
  return [
    `Create one location reference sheet showing the same place, ${location.name.trim()}, as exactly ${views.length} views in a single grid: ${list}.`,
    `Location description: ${location.visualDescription.trim()}.`,
    "Use the supplied approved location image as the authoritative design and treat its main view as the front. Show the place from the requested positions only. Keep architecture, layout, landmarks, materials, colors and visual style consistent across all views.",
    "Use the same camera height, distance and lighting in every exterior view. No characters and no text or labels inside the images.",
  ].join(" ");
}

export function locationVideoMotion(value: unknown): "pan" | "orbit" {
  if (value !== "pan" && value !== "orbit") throw new Error("Choose a supported location camera movement.");
  return value;
}

export function buildLocationVideoPrompt(location: HeroCharacter, motion: unknown, multipleReferences: boolean, referenceOnly = false): string {
  const direction = locationVideoMotion(motion);
  return [
    `Create a 360-degree video reference of the location ${location.name.trim()}.`,
    `Location description: ${location.visualDescription.trim()}.`,
    multipleReferences ? "Use the approved location image and reference sheet to maintain the same environment."
      : referenceOnly ? "Use the approved location image as a visual reference and preserve its environment."
        : "Use the approved location image as the starting frame and preserve its environment.",
    direction === "pan"
      ? "Keep the camera in one position and smoothly pan a complete 360 degrees to look around the location."
      : "Move the camera smoothly in a complete 360-degree orbit around the location or its central structure.",
    "Keep the setting, architecture, landmarks, scale and visual style consistent. No characters, text, cuts, or multi-panel layout.",
  ].join(" ");
}
