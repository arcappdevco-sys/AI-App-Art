import { connectedCharacterHeroSource, heroCharacterSnapshot, type HeroCharacter } from "./storyboard2-hero";
import { connectedSheetSource, parseSheetAsset, SHEET_MODELS } from "./storyboard2-sheet";

export const TURNAROUND_VIEWS = [
  { id: "front", label: "Front", prompt: "a straight-on front view" },
  { id: "three-quarter", label: "Three-quarter", prompt: "a front three-quarter view, rotated approximately 45 degrees" },
  { id: "side", label: "Side", prompt: "a true side profile view" },
  { id: "back", label: "Back", prompt: "a straight-on back view" },
] as const;

export type TurnaroundView = (typeof TURNAROUND_VIEWS)[number]["id"];
export type TurnaroundAsset = {
  assetId: string;
  heroAssetId: string;
  sheetAssetId: string;
  characterSnapshot: string;
  view: TurnaroundView;
  model: string;
  createdAt: number;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function turnaroundView(value: unknown): TurnaroundView {
  const view = TURNAROUND_VIEWS.find((item) => item.id === value);
  if (!view) throw new Error("Choose a supported turnaround view.");
  return view.id;
}

export function turnaroundAssetForView(value: unknown, view: TurnaroundView): TurnaroundAsset | null {
  if (value == null) return null;
  if (!isRecord(value)) throw new Error("The saved turnaround views are invalid.");
  const asset = value[view];
  if (asset == null) return null;
  if (!isRecord(asset) || typeof asset.assetId !== "string" || !asset.assetId
    || typeof asset.heroAssetId !== "string" || !asset.heroAssetId
    || typeof asset.sheetAssetId !== "string" || !asset.sheetAssetId
    || typeof asset.characterSnapshot !== "string" || !asset.characterSnapshot
    || asset.view !== view || typeof asset.model !== "string" || !SHEET_MODELS.some((model) => model.id === asset.model)
    || typeof asset.createdAt !== "number" || !Number.isFinite(asset.createdAt)) {
    throw new Error("The saved turnaround view is invalid.");
  }
  return {
    assetId: asset.assetId, heroAssetId: asset.heroAssetId, sheetAssetId: asset.sheetAssetId,
    characterSnapshot: asset.characterSnapshot, view, model: asset.model, createdAt: asset.createdAt,
  };
}

export function buildTurnaroundPrompt(character: HeroCharacter, view: TurnaroundView): string {
  if (!character.name.trim() || !character.visualDescription.trim()) {
    throw new Error("The approved character needs a name and visual description.");
  }
  const direction = TURNAROUND_VIEWS.find((item) => item.id === turnaroundView(view))!.prompt;
  return [
    "Create a single full-body character turnaround image, not a storyboard or multi-panel sheet.",
    `Show ${direction} of the same character, ${character.name.trim()}, in a neutral standing pose with arms slightly away from the body.`,
    `Canonical baseline appearance: ${character.visualDescription.trim()}`,
    "Use the first reference image as the hero identity and the second as the multi-view design sheet. Preserve the same proportions, colors, materials, clothing, markings and distinctive details. Use the references to infer the requested angle without inventing features.",
    "Match the hero's visual style. Use even studio lighting and a plain neutral background. Show the complete character at consistent scale, with no scene-specific damage or temporary effects, other characters, extra views, labels, text, borders or panel dividers.",
  ].join(" ");
}

type GraphNode = { id: string; data: Record<string, unknown> };
type GraphEdge = { source: string; target: string; sourceHandle?: string | null; targetHandle?: string | null };

export function connectedTurnaroundSource(id: string, nodes: readonly GraphNode[], edges: readonly GraphEdge[]) {
  const edge = edges.find((item) => item.target === id && item.targetHandle === "sheet");
  const sheetNode = nodes.find((node) => node.id === edge?.source);
  if (edge?.sourceHandle !== "image" || sheetNode?.data.type !== "storyboard2/reference-sheet"
    || !isRecord(sheetNode.data.params)) {
    throw new Error("Connect an approved Character reference sheet node to this turnaround.");
  }
  const source = connectedSheetSource(sheetNode.id, nodes, edges);
  if (!sheetNode.data.params.approvedSheet) throw new Error("Generate and approve the connected reference sheet first.");
  const sheet = parseSheetAsset(sheetNode.data.params.approvedSheet);
  if (sheet.heroAssetId !== source.asset.assetId || sheet.characterSnapshot !== heroCharacterSnapshot(source.character)) {
    throw new Error("The connected reference sheet is inactive because its hero or character changed.");
  }
  return { ...source, sheetNodeId: sheetNode.id, sheet };
}

export function connectedCharacterVideoSource(id: string, nodes: readonly GraphNode[], edges: readonly GraphEdge[]) {
  const edge = edges.find((item) => item.target === id && item.targetHandle === "sheet");
  const source = nodes.find((node) => node.id === edge?.source);
  if (edge?.sourceHandle === "image" && source?.data.type === "storyboard2/hero") {
    const hero = connectedCharacterHeroSource(source.id, nodes, edges);
    if (hero.asset.layout !== "character-sheet") throw new Error("Connect an approved multi-view character sheet, not a single-view hero image.");
    return { ...hero, sheetNodeId: null, sheet: null };
  }
  return connectedTurnaroundSource(id, nodes, edges);
}

export function approvedTurnaroundOutput(params: Record<string, unknown>, sheetImage: unknown): string {
  if (typeof sheetImage !== "string" || !/^data:image\/(?:jpeg|png|webp);base64,/i.test(sheetImage)) {
    throw new Error("The approved reference sheet is unavailable.");
  }
  const view = turnaroundView(params.view);
  const asset = turnaroundAssetForView(params.approvedViews, view);
  if (!asset) throw new Error("Generate and approve this turnaround view first.");
  if (asset.sheetAssetId !== params.sourceSheetAssetId || asset.heroAssetId !== params.sourceHeroAssetId
    || asset.characterSnapshot !== params.sourceCharacterSnapshot) {
    throw new Error("This turnaround view belongs to a different hero or sheet.");
  }
  if (typeof params.resolvedTurnaroundImage !== "string"
    || !/^data:image\/(?:jpeg|png|webp);base64,/i.test(params.resolvedTurnaroundImage)) {
    throw new Error("The approved turnaround image could not be loaded from project storage.");
  }
  return params.resolvedTurnaroundImage;
}
