import { approvedCharacterOutput } from "./storyboard2-character-review";
import { buildStoryboardCharacterSheetPrompt } from "./StoryboardFrameGeneration";
import type { StoryboardCharacterCandidate } from "./storyboard-character-analysis";

export type HeroCharacter = Pick<StoryboardCharacterCandidate, "name" | "aliases" | "visualDescription"> & { id: string };
export type HeroAsset = {
  assetId: string;
  characterSnapshot: string;
  model: string;
  createdAt: number;
  layout?: "character-sheet" | "location-sheet";
  includesTopView?: boolean;
};

export const HERO_MODELS = [
  { id: "gemini-2.5-flash-image", label: "Nano Banana · Gemini API", nodeType: "google/gemini-image", model: "Nano Banana" },
  { id: "gemini-3.1-flash-image", label: "Nano Banana 2 · Gemini API", nodeType: "google/gemini-image", model: "Nano Banana 2" },
  { id: "fal-ai/nano-banana", label: "Nano Banana · fal", nodeType: "fal/nano-banana", model: "Nano Banana" },
  { id: "fal-ai/nano-banana-pro", label: "Nano Banana Pro · fal", nodeType: "fal/nano-banana", model: "Nano Banana Pro" },
  { id: "fal-ai/nano-banana-2", label: "Nano Banana 2 · fal", nodeType: "fal/nano-banana", model: "Nano Banana 2" },
  { id: "google/nano-banana-2.1", label: "Nano Banana 2.1 · fal", nodeType: "fal/nano-banana", model: "Nano Banana 2.1" },
  { id: "black-forest-labs/flux-3/text-to-image", label: "FLUX 3 · Atlas Cloud", nodeType: "image/flux-3", model: "black-forest-labs/flux-3/text-to-image" },
] as const;

export const HERO_RATIOS = ["3:4", "2:3", "9:16", "1:1", "4:3", "16:9"] as const;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function heroCharacterSnapshot(character: HeroCharacter): string {
  return JSON.stringify({
    id: character.id,
    name: character.name,
    aliases: character.aliases,
    visualDescription: character.visualDescription,
  });
}

export function parseHeroAsset(value: unknown): HeroAsset {
  if (!isRecord(value) || typeof value.assetId !== "string" || !value.assetId
    || typeof value.characterSnapshot !== "string" || !value.characterSnapshot
    || typeof value.model !== "string" || !HERO_MODELS.some((model) => model.id === value.model)
    || typeof value.createdAt !== "number" || !Number.isFinite(value.createdAt)
    || (value.layout !== undefined && value.layout !== "character-sheet" && value.layout !== "location-sheet")
    || (value.includesTopView !== undefined && (value.layout !== "location-sheet" || typeof value.includesTopView !== "boolean"))) {
    throw new Error("The saved hero image record is invalid.");
  }
  return {
    assetId: value.assetId,
    characterSnapshot: value.characterSnapshot,
    model: value.model,
    createdAt: value.createdAt,
    ...(value.layout === "character-sheet" || value.layout === "location-sheet" ? { layout: value.layout } : {}),
    ...(typeof value.includesTopView === "boolean" ? { includesTopView: value.includesTopView } : {}),
  };
}

export function buildCharacterMultiViewPrompt(character: HeroCharacter, style: unknown): string {
  if (typeof style !== "string" || style.length > 2000) throw new Error("Visual style must be 2,000 characters or fewer.");
  return [
    buildStoryboardCharacterSheetPrompt(character, undefined, true),
    style.trim() ? `Visual style: ${style.trim()}.` : "",
  ].filter(Boolean).join(" ");
}

export function buildHeroPrompt(character: HeroCharacter, style: unknown): string {
  if (!character.name.trim() || !character.visualDescription.trim()) {
    throw new Error("The approved character needs a name and visual description.");
  }
  if (typeof style !== "string" || style.length > 2000) throw new Error("Visual style must be 2,000 characters or fewer.");
  return [
    "Create a single character design hero image, not a storyboard frame or reference sheet.",
    `Character name for identification only: ${character.name.trim()}.`,
    `Canonical baseline appearance: ${character.visualDescription.trim()}`,
    style.trim() ? `Visual style: ${style.trim()}` : "",
    "Show one complete character from head to toe in a neutral standing pose with arms slightly away from the body. Keep all defining features, proportions, colors, clothing, materials and mechanical details visible and faithful to the description.",
    "Use a simple neutral studio background and soft even lighting. No scene-specific damage or temporary effects, other characters, extra views, labels, text, borders, or panel dividers.",
  ].filter(Boolean).join(" ");
}

export function heroCharacterFromOutput(value: unknown, characterId: unknown): HeroCharacter {
  if (typeof value !== "string" || typeof characterId !== "string" || !characterId) {
    throw new Error("Select an approved character from a connected Character review node.");
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(value);
  } catch {
    throw new Error("The connected character review output is invalid.");
  }
  if (!isRecord(parsed) || !Array.isArray(parsed.characters)) {
    throw new Error("The connected character review output is invalid.");
  }
  const character = parsed.characters.find((item: unknown) => isRecord(item) && item.id === characterId);
  if (!isRecord(character) || typeof character.name !== "string" || !character.name.trim()
    || typeof character.visualDescription !== "string" || !character.visualDescription.trim()
    || !Array.isArray(character.aliases) || character.aliases.some((alias: unknown) => typeof alias !== "string")) {
    throw new Error("The selected character is no longer approved. Review and approve it again.");
  }
  return {
    id: characterId,
    name: character.name,
    aliases: character.aliases,
    visualDescription: character.visualDescription,
  };
}

type HeroGraphNode = { id: string; data: Record<string, unknown> };
type HeroGraphEdge = { source: string; target: string; sourceHandle?: string | null; targetHandle?: string | null };

export function connectedHeroCharacters(
  heroNodeId: string,
  nodes: readonly HeroGraphNode[],
  edges: readonly HeroGraphEdge[],
): HeroCharacter[] {
  const heroEdge = edges.find((edge) => edge.target === heroNodeId && edge.targetHandle === "characters");
  const review = nodes.find((node) => node.id === heroEdge?.source);
  if (heroEdge?.sourceHandle !== "characters" || review?.data.type !== "storyboard2/character-review"
    || !isRecord(review.data.params)) {
    throw new Error("Connect a Character review node to this hero node.");
  }
  const scriptEdge = edges.find((edge) => edge.target === review.id && edge.targetHandle === "script");
  const characterEdge = edges.find((edge) => edge.target === review.id && edge.targetHandle === "characters");
  const script = nodes.find((node) => node.id === scriptEdge?.source);
  if (scriptEdge?.sourceHandle !== "script" || characterEdge?.sourceHandle !== "characters"
    || scriptEdge.source !== characterEdge.source || script?.data.type !== "storyboard2/script"
    || !isRecord(script.data.params)) {
    throw new Error("Connect the review to both outputs of the same script node.");
  }
  return approvedCharacterOutput(review.data.params.review, script.data.params.script, script.data.params.analysis).characters;
}

export function connectedCharacterHeroSource(
  heroNodeId: string, nodes: readonly HeroGraphNode[], edges: readonly HeroGraphEdge[],
) {
  const hero = nodes.find((node) => node.id === heroNodeId);
  if (hero?.data.type !== "storyboard2/hero" || !isRecord(hero.data.params)) throw new Error("Connect a character image node.");
  const params = hero.data.params;
  const character = connectedHeroCharacters(heroNodeId, nodes, edges).find((item) => item.id === params.characterId);
  if (!character || !params.approvedHero) throw new Error("Approve the connected character image first.");
  const asset = parseHeroAsset(params.approvedHero);
  if (asset.characterSnapshot !== heroCharacterSnapshot(character)) throw new Error("The character image is inactive because the character changed.");
  return { heroNodeId, character, asset };
}

export function approvedHeroOutput(params: Record<string, unknown>, characters: unknown): string {
  const character = heroCharacterFromOutput(characters, params.characterId);
  if (!params.approvedHero) throw new Error("Generate and approve a hero image first.");
  const asset = parseHeroAsset(params.approvedHero);
  if (asset.characterSnapshot !== heroCharacterSnapshot(character)) {
    throw new Error("The approved hero belongs to a different or changed character. Generate and approve a new hero.");
  }
  if (typeof params.resolvedHeroImage !== "string"
    || !/^data:image\/(?:jpeg|png|webp);base64,/i.test(params.resolvedHeroImage)) {
    throw new Error("The approved hero image could not be loaded from project storage.");
  }
  return params.resolvedHeroImage;
}
