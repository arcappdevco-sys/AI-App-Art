import { buildStoryboardCharacterSheetPrompt } from "./StoryboardFrameGeneration";
import {
  connectedHeroCharacters, HERO_MODELS, heroCharacterSnapshot, parseHeroAsset,
  type HeroCharacter,
} from "./storyboard2-hero";

export const SHEET_MODELS = HERO_MODELS.filter((model) => model.nodeType !== "image/flux-3");

export type SheetAsset = {
  assetId: string;
  heroAssetId: string;
  characterSnapshot: string;
  model: string;
  createdAt: number;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function parseSheetAsset(value: unknown): SheetAsset {
  if (!isRecord(value) || typeof value.assetId !== "string" || !value.assetId
    || typeof value.heroAssetId !== "string" || !value.heroAssetId
    || typeof value.characterSnapshot !== "string" || !value.characterSnapshot
    || typeof value.model !== "string" || !SHEET_MODELS.some((model) => model.id === value.model)
    || typeof value.createdAt !== "number" || !Number.isFinite(value.createdAt)) {
    throw new Error("The saved reference sheet record is invalid.");
  }
  return {
    assetId: value.assetId, heroAssetId: value.heroAssetId,
    characterSnapshot: value.characterSnapshot, model: value.model, createdAt: value.createdAt,
  };
}

export function buildReferenceSheetPrompt(character: HeroCharacter): string {
  return `${buildStoryboardCharacterSheetPrompt(character, undefined, true)} Use the supplied hero image as the authoritative visual identity and rendering style. Preserve its distinctive features in every view.`;
}

type GraphNode = { id: string; data: Record<string, unknown> };
type GraphEdge = { source: string; target: string; sourceHandle?: string | null; targetHandle?: string | null };

export function connectedSheetSource(sheetId: string, nodes: readonly GraphNode[], edges: readonly GraphEdge[]) {
  const edge = edges.find((item) => item.target === sheetId && item.targetHandle === "hero");
  const hero = nodes.find((node) => node.id === edge?.source);
  if (edge?.sourceHandle !== "image" || hero?.data.type !== "storyboard2/hero" || !isRecord(hero.data.params)) {
    throw new Error("Connect an approved Hero image node to this reference sheet.");
  }
  const params = hero.data.params;
  const character = connectedHeroCharacters(hero.id, nodes, edges).find((item) => item.id === params.characterId);
  if (!character) throw new Error("The hero character is no longer approved.");
  if (!params.approvedHero) throw new Error("Generate and approve the connected hero image first.");
  const asset = parseHeroAsset(params.approvedHero);
  if (asset.characterSnapshot !== heroCharacterSnapshot(character)) {
    throw new Error("The connected hero is inactive because its character changed.");
  }
  return { heroNodeId: hero.id, character, asset };
}

export function approvedSheetOutput(params: Record<string, unknown>, heroImage: unknown): string {
  if (typeof heroImage !== "string" || !/^data:image\/(?:jpeg|png|webp);base64,/i.test(heroImage)) {
    throw new Error("The approved hero image is unavailable.");
  }
  if (!params.approvedSheet) throw new Error("Generate and approve a reference sheet first.");
  const sheet = parseSheetAsset(params.approvedSheet);
  if (typeof params.sourceHeroAssetId !== "string" || sheet.heroAssetId !== params.sourceHeroAssetId
    || sheet.characterSnapshot !== params.sourceHeroSnapshot) {
    throw new Error("The reference sheet belongs to a different hero. Generate and approve a new sheet.");
  }
  if (typeof params.resolvedSheetImage !== "string"
    || !/^data:image\/(?:jpeg|png|webp);base64,/i.test(params.resolvedSheetImage)) {
    throw new Error("The approved reference sheet could not be loaded from project storage.");
  }
  return params.resolvedSheetImage;
}
