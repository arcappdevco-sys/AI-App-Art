import { connectedLocationHeroes, connectedLocationSheetSource } from "./storyboard2-location-assets";
import { heroCharacterSnapshot, parseHeroAsset } from "./storyboard2-hero";
import { connectedSheetSource, parseSheetAsset, SHEET_MODELS } from "./storyboard2-sheet";

type GraphNode = { id: string; data: Record<string, unknown> };
type GraphEdge = { source: string; target: string; sourceHandle?: string | null; targetHandle?: string | null };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function storyboardSheetPlan(id: string, nodes: readonly GraphNode[], edges: readonly GraphEdge[]) {
  const node = nodes.find((item) => item.id === id);
  if (node?.data.type !== "storyboard2/storyboard-sheet" || !isRecord(node.data.params)) throw new Error("Storyboard node not found.");
  const settings = node.data.params;
  const scriptEdges = edges.filter((edge) => edge.target === id && edge.targetHandle === "script");
  const scriptNode = nodes.find((item) => item.id === scriptEdges[0]?.source);
  if (scriptEdges.length !== 1 || scriptEdges[0].sourceHandle !== "script" || scriptNode?.data.type !== "storyboard2/script"
    || !isRecord(scriptNode.data.params) || typeof scriptNode.data.params.script !== "string" || !scriptNode.data.params.script.trim()) {
    throw new Error("Connect a script node containing a script.");
  }
  const script = scriptNode.data.params.script;
  const style = settings.style;
  if (style !== "bw-sketch" && style !== "colour") throw new Error("Choose black and white or colour.");
  const model = SHEET_MODELS.find((item) => item.id === settings.model);
  if (!model) throw new Error("Choose a supported storyboard image model.");
  const references: { kind: string; name: string; assetId: string; nodeId: string }[] = [];
  for (const handle of ["reference1", "reference2", "reference3"]) {
    const matches = edges.filter((edge) => edge.target === id && edge.targetHandle === handle);
    if (matches.length > 1) throw new Error("Connect only one image to each reference input.");
    if (!matches.length) continue;
    const edge = matches[0];
    const source = nodes.find((item) => item.id === edge.source);
    if (edge.sourceHandle !== "image" || !source || !isRecord(source.data.params)) throw new Error("Connect approved character sheets or location images to the reference inputs.");
    const params = source.data.params;
    let character;
    let assetId: string;
    let kind: string;
    let heroId: string;
    if (source.data.type === "storyboard2/reference-sheet" || source.data.type === "storyboard2/location-sheet") {
      const location = source.data.type === "storyboard2/location-sheet";
      const sheetSource = (location ? connectedLocationSheetSource : connectedSheetSource)(source.id, nodes, edges);
      if (!params.approvedSheet) throw new Error("Approve the connected reference sheet first.");
      const sheet = parseSheetAsset(params.approvedSheet);
      if (sheet.heroAssetId !== sheetSource.asset.assetId || sheet.characterSnapshot !== heroCharacterSnapshot(sheetSource.character)) {
        throw new Error("A connected reference sheet is inactive. Approve an up-to-date sheet.");
      }
      character = sheetSource.character;
      heroId = sheetSource.heroNodeId;
      assetId = sheet.assetId;
      kind = location ? "location" : "character";
    } else if (source.data.type === "storyboard2/location-hero") {
      character = connectedLocationHeroes(source.id, nodes, edges).find((item) => item.id === params.characterId);
      if (!character || !params.approvedHero) throw new Error("Approve the connected location image first.");
      const asset = parseHeroAsset(params.approvedHero);
      if (asset.characterSnapshot !== heroCharacterSnapshot(character)) throw new Error("The connected location image is inactive.");
      heroId = source.id;
      assetId = asset.assetId;
      kind = "location";
    } else {
      throw new Error("Connect approved character sheets or location images to the reference inputs.");
    }
    const reviewEdge = edges.find((item) => item.target === heroId && item.targetHandle === (kind === "character" ? "characters" : "locations"));
    const reviewScript = edges.find((item) => item.target === reviewEdge?.source && item.targetHandle === "script");
    if (reviewScript?.source !== scriptNode.id || reviewScript.sourceHandle !== "script") {
      throw new Error("All references must belong to the connected script.");
    }
    if (references.some((item) => item.nodeId === source.id)) throw new Error("Connect each reference only once.");
    references.push({ kind, name: character.name, assetId, nodeId: source.id });
  }
  if (!references.some((item) => item.kind === "character") || !references.some((item) => item.kind === "location")) {
    throw new Error("Connect at least one approved character sheet and one approved location image or sheet.");
  }
  const prompt = [
    "Create one flattened storyboard sheet as a single image, not separate files.",
    "Illustrate the script as a coherent sequence of cinematic panels in reading order. Show the key story beats, actions and settings with clear compositions. Keep panels visually distinct and avoid empty panels.",
    style === "bw-sketch" ? "Use a black and white pencil and ink storyboard sketch with no colour." : "Use a coloured storyboard illustration.",
    `Reference images in order: ${references.map((item, index) => `${index + 1}: approved ${item.kind} design for ${item.name}`).join("; ")}. Keep these designs consistent across the panels.`,
    `Script:\n${script}`,
  ].join("\n\n");
  return { model, references, prompt, signature: JSON.stringify({ model: model.id, prompt, references }) };
}
