import { connectedLocationHeroes } from "./storyboard2-location-assets";
import { connectedHeroCharacters, heroCharacterSnapshot, parseHeroAsset, type HeroAsset } from "./storyboard2-hero";
import { SHEET_MODELS } from "./storyboard2-sheet";
import { savedShotBreakdown, type BreakdownShot, type ShotBreakdown } from "./storyboard2-shot-breakdown";

type GraphNode = { id: string; data: Record<string, unknown> };
type GraphEdge = { source: string; target: string; sourceHandle?: string | null; targetHandle?: string | null };

export const FRAME_STYLES = [
  { id: "bw-sketch", label: "Black and white storyboard sketch",
    prompt: "Traditional black and white storyboard drawing in loose pencil and ink with simple shading. No colour." },
  { id: "colour", label: "Colour storyboard", prompt: "Clean colour storyboard illustration with clear lighting and readable composition." },
  { id: "custom", label: "Custom style", prompt: "" },
] as const;
export const FRAME_RATIOS = ["16:9", "4:3", "1:1", "3:4", "9:16"] as const;
export const MAX_FRAME_REFERENCES = 3;
export const DEFAULT_FRAME_SETTINGS = { style: "bw-sketch", customStyle: "", model: SHEET_MODELS[0].id, aspectRatio: "16:9" } as const;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function normalizeName(value: string): string {
  return value.trim().replace(/\s+/g, " ").toLocaleLowerCase();
}

export function frameVersions(params: Record<string, unknown>): HeroAsset[] {
  if (params.frameVersions === undefined) return [];
  if (!Array.isArray(params.frameVersions)) throw new Error("The saved storyboard frames are invalid.");
  const versions: HeroAsset[] = [];
  for (const value of params.frameVersions) {
    const asset = parseHeroAsset(value);
    if (versions.some((item) => item.assetId === asset.assetId)) throw new Error("The saved storyboard frames contain duplicates.");
    versions.push(asset);
  }
  return versions;
}

export function appendFrameVersion(params: Record<string, unknown>, asset: HeroAsset): HeroAsset[] {
  return frameVersions({ ...params, frameVersions: [...frameVersions(params), asset] });
}

export function frameStyleText(settings: Record<string, unknown>): string {
  const style = FRAME_STYLES.find((item) => item.id === settings.style);
  if (!style) throw new Error("Choose a storyboard frame style.");
  if (style.id !== "custom") return style.prompt;
  const custom = typeof settings.customStyle === "string" ? settings.customStyle.trim() : "";
  if (!custom || custom.length > 2000) throw new Error("Enter a custom frame style of 2,000 characters or fewer.");
  return custom;
}

export type ReferenceCandidate = { kind: "character" | "location"; nodeId: string; name: string; aliases: string[]; assetId: string };

type Memo<T> = { edges: string; deps: unknown[]; value: T };
function edgeKey(edges: readonly GraphEdge[]): string {
  return edges.map((edge) => `${edge.source}|${edge.sourceHandle}|${edge.target}|${edge.targetHandle}`).join(",");
}
function memoDeps(nodes: readonly GraphNode[], types: ReadonlySet<string>): unknown[] {
  return nodes.filter((node) => types.has(String(node.data.type))).flatMap((node) => [node.id, node.data.params]);
}
function sameMemo<T>(memo: Memo<T> | undefined, edges: string, deps: unknown[]): memo is Memo<T> {
  return Boolean(memo && memo.edges === edges && memo.deps.length === deps.length && memo.deps.every((item, index) => item === deps[index]));
}

const CANDIDATE_TYPES = new Set(["storyboard2/script", "storyboard2/character-review", "storyboard2/location-review",
  "storyboard2/hero", "storyboard2/location-hero"]);
let candidateMemo: Memo<ReferenceCandidate[]> | undefined;

export function approvedReferenceCandidates(nodes: readonly GraphNode[], edges: readonly GraphEdge[]): ReferenceCandidate[] {
  const key = edgeKey(edges);
  const deps = memoDeps(nodes, CANDIDATE_TYPES);
  if (sameMemo(candidateMemo, key, deps)) return candidateMemo.value;
  const value = computeReferenceCandidates(nodes, edges);
  candidateMemo = { edges: key, deps, value };
  return value;
}

function computeReferenceCandidates(nodes: readonly GraphNode[], edges: readonly GraphEdge[]): ReferenceCandidate[] {
  const candidates: ReferenceCandidate[] = [];
  for (const node of nodes) {
    const type = node.data.type;
    if ((type !== "storyboard2/hero" && type !== "storyboard2/location-hero") || !isRecord(node.data.params)) continue;
    const params = node.data.params;
    if (!params.approvedHero) continue;
    try {
      const location = type === "storyboard2/location-hero";
      const source = (location ? connectedLocationHeroes : connectedHeroCharacters)(node.id, nodes, edges)
        .find((item) => item.id === params.characterId);
      const asset = parseHeroAsset(params.approvedHero);
      if (!source || asset.characterSnapshot !== heroCharacterSnapshot(source)) continue;
      candidates.push({ kind: location ? "location" : "character", nodeId: node.id, name: source.name,
        aliases: source.aliases, assetId: asset.assetId });
    } catch { /* an inactive or disconnected node is not a reference candidate */ }
  }
  return candidates;
}

export type ReferenceChoice = {
  kind: "character" | "location";
  name: string;
  status: "matched" | "manual" | "none" | "missing" | "ambiguous";
  candidate: ReferenceCandidate | null;
  options: ReferenceCandidate[];
};

function resolveChoice(kind: "character" | "location", name: string, override: unknown, all: readonly ReferenceCandidate[]): ReferenceChoice {
  const options = all.filter((item) => item.kind === kind);
  const key = normalizeName(name);
  const matches = options.filter((item) => [item.name, ...item.aliases].some((value) => normalizeName(value) === key));
  const base = { kind, name, options };
  if (override === "none") return { ...base, status: "none", candidate: null };
  const manual = typeof override === "string" && override ? options.find((item) => item.nodeId === override) : undefined;
  if (manual) return { ...base, status: "manual", candidate: manual };
  if (matches.length === 1) return { ...base, status: "matched", candidate: matches[0] };
  return { ...base, status: matches.length ? "ambiguous" : "missing", candidate: null };
}

export function resolveShotReferences(shot: BreakdownShot, candidates: readonly ReferenceCandidate[], params: Record<string, unknown>): ReferenceChoice[] {
  const overrides = isRecord(params.characterRefs) ? params.characterRefs : {};
  const choices = shot.characters.map((name) => resolveChoice("character", name, overrides[name], candidates));
  if (shot.location) choices.push(resolveChoice("location", shot.location, params.locationRef, candidates));
  return choices;
}

const BREAKDOWN_TYPES = new Set(["storyboard2/script", "storyboard2/shot-breakdown"]);
const breakdownMemo = new Map<string, Memo<ShotBreakdown>>();

export function connectedStoryboardBreakdown(overviewId: string, nodes: readonly GraphNode[], edges: readonly GraphEdge[]): ShotBreakdown {
  const key = edgeKey(edges);
  const deps = memoDeps(nodes, BREAKDOWN_TYPES);
  const cached = breakdownMemo.get(overviewId);
  if (sameMemo(cached, key, deps)) return cached.value;
  const value = computeStoryboardBreakdown(overviewId, nodes, edges);
  if (breakdownMemo.size > 20) breakdownMemo.clear();
  breakdownMemo.set(overviewId, { edges: key, deps, value });
  return value;
}

function computeStoryboardBreakdown(overviewId: string, nodes: readonly GraphNode[], edges: readonly GraphEdge[]): ShotBreakdown {
  const edge = edges.find((item) => item.target === overviewId && item.targetHandle === "breakdown");
  const breakdown = nodes.find((node) => node.id === edge?.source);
  if (edge?.sourceHandle !== "breakdown" || breakdown?.data.type !== "storyboard2/shot-breakdown" || !isRecord(breakdown.data.params)) {
    throw new Error("Connect a Shot breakdown node to the storyboard.");
  }
  const scriptEdge = edges.find((item) => item.target === breakdown.id && item.targetHandle === "script");
  const script = nodes.find((node) => node.id === scriptEdge?.source);
  if (scriptEdge?.sourceHandle !== "script" || script?.data.type !== "storyboard2/script" || !isRecord(script.data.params)) {
    throw new Error("Connect the shot breakdown to a script node.");
  }
  return savedShotBreakdown(breakdown.data.params, script.data.params.script);
}

export function connectedShotOverview(shotId: string, nodes: readonly GraphNode[], edges: readonly GraphEdge[]) {
  const edge = edges.find((item) => item.target === shotId && item.targetHandle === "storyboard");
  const overview = nodes.find((node) => node.id === edge?.source);
  if (edge?.sourceHandle !== "shots" || overview?.data.type !== "storyboard2/storyboard" || !isRecord(overview.data.params)) {
    throw new Error("Connect this shot to a Storyboard node.");
  }
  return { id: overview.id, params: overview.data.params };
}

export function storyboardShotNodes(overviewId: string, nodes: readonly GraphNode[], edges: readonly GraphEdge[]) {
  return edges.filter((edge) => edge.source === overviewId && edge.sourceHandle === "shots" && edge.targetHandle === "storyboard")
    .flatMap((edge) => {
      const node = nodes.find((item) => item.id === edge.target);
      return node?.data.type === "storyboard2/shot" && isRecord(node.data.params) && typeof node.data.params.shotNumber === "number"
        ? [{ id: node.id, shotNumber: node.data.params.shotNumber, params: node.data.params }] : [];
    }).sort((a, b) => a.shotNumber - b.shotNumber);
}

export function buildShotFramePrompt(
  shot: BreakdownShot, locationDescription: string, style: string, references: readonly { kind: string; name: string }[],
): string {
  return [
    `Create one storyboard frame for shot ${shot.number}.`,
    `Visual style: ${style}`,
    `Action: ${shot.action}`,
    shot.shotType ? `Shot type: ${shot.shotType}.` : "",
    shot.cameraMove ? `Camera movement: ${shot.cameraMove}. Show the opening composition of the shot.` : "",
    shot.location ? `Location: ${shot.location}.${locationDescription ? ` ${locationDescription}` : ""}` : "",
    shot.characters.length ? `Characters in the shot: ${shot.characters.join(", ")}.` : "",
    references.length
      ? `Reference images, in order: ${references.map((item, index) => `${index + 1} is the approved ${item.kind} design of ${item.name}`).join("; ")}. Keep each character and the location faithful to their references.`
      : "",
    "Draw a single frame only. No panel dividers, captions, labels or text.",
  ].filter(Boolean).join(" ");
}

export function shotFramePlan(shotId: string, nodes: readonly GraphNode[], edges: readonly GraphEdge[]) {
  const shotNode = nodes.find((node) => node.id === shotId);
  if (shotNode?.data.type !== "storyboard2/shot" || !isRecord(shotNode.data.params)) throw new Error("Storyboard shot not found.");
  const shotParams = shotNode.data.params;
  const overview = connectedShotOverview(shotId, nodes, edges);
  const breakdown = connectedStoryboardBreakdown(overview.id, nodes, edges);
  const shot = breakdown.shots.find((item) => item.number === shotParams.shotNumber);
  if (!shot) throw new Error("This shot is no longer in the shot breakdown.");
  const model = SHEET_MODELS.find((item) => item.id === overview.params.model);
  if (!model) throw new Error("Choose a supported storyboard image model.");
  const aspectRatio = overview.params.aspectRatio;
  if (typeof aspectRatio !== "string" || !FRAME_RATIOS.some((item) => item === aspectRatio)) throw new Error("Choose a supported storyboard aspect ratio.");
  const choices = resolveShotReferences(shot, approvedReferenceCandidates(nodes, edges), shotNode.data.params);
  const unresolved = choices.filter((item) => item.status === "missing" || item.status === "ambiguous");
  if (unresolved.length) {
    throw new Error(`Choose a reference for ${unresolved.map((item) => item.name).join(", ")} (or choose no reference).`);
  }
  const references = choices.flatMap((item) => item.candidate ? [{ kind: item.kind, name: item.name, assetId: item.candidate.assetId }] : []);
  if (references.length > MAX_FRAME_REFERENCES) {
    throw new Error(`A frame can use at most ${MAX_FRAME_REFERENCES} reference images. Set some references to none.`);
  }
  const locationDescription = breakdown.locations.find((item) => item.name === shot.location)?.description ?? "";
  const prompt = buildShotFramePrompt(shot, locationDescription, frameStyleText(overview.params), references);
  return {
    overviewId: overview.id, shot, model, aspectRatio, prompt, references,
    signature: JSON.stringify({ prompt, model: model.id, aspectRatio, references: references.map((item) => item.assetId) }),
  };
}

export function overviewShotSummary(shotParams: Record<string, unknown>): { versions: number; approved: boolean } {
  let versions: HeroAsset[] = [];
  try { versions = frameVersions(shotParams); } catch { /* shown on the shot node */ }
  return { versions: versions.length, approved: versions.some((item) => item.assetId === shotParams.approvedFrameId) };
}
