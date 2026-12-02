import { WAN_MODELS, WAN_NODE_TYPE, WAN_RESOLUTIONS } from "./wan";
import { MINIMAX_MODELS, MINIMAX_NODE_TYPE, minimaxDefaultResolution, minimaxDefaultRatio, minimaxResolutions, minimaxTaskSupported } from "./minimax";
import { FLUX3_VIDEO_NODE_TYPE, FLUX3_VIDEO_RESOLUTIONS } from "./flux3-video";
import { SEEDANCE_MODELS } from "./seedance";
import { KLING_MODELS } from "./kling";
import { VEO_MODELS } from "./veo";
import { OMNI_MODELS } from "./omni";
import { getVideoDurationChoices } from "./workflow-node-factory";
import { estimateNodeCost } from "./runModeLowSettings";
import type { HeroAsset, HeroCharacter } from "./storyboard2-hero";
import type { NodeDef } from "./types";

type VideoOption = {
  id: string;
  label: string;
  type: string;
  model: string;
  mode: "hero" | "references";
  unavailable?: string;
};

function options(type: string, models: Record<string, string>, mode: VideoOption["mode"]): VideoOption[] {
  return Object.entries(models).map(([label, model]) => ({ id: `${type}:${model}`, label, type, model, mode }));
}

export const TURNAROUND_VIDEO_MODELS: VideoOption[] = [
  ...options(WAN_NODE_TYPE, WAN_MODELS, "references"),
  ...options(MINIMAX_NODE_TYPE, MINIMAX_MODELS, "references").map((item) => ({
    ...item, mode: minimaxTaskSupported(item.model, "reference-to-video") ? "references" : "hero",
  } as VideoOption)),
  { id: FLUX3_VIDEO_NODE_TYPE, label: "FLUX 3 Video", type: FLUX3_VIDEO_NODE_TYPE,
    model: "black-forest-labs/flux-3/image-to-video", mode: "hero" },
  ...options("video/seedance", SEEDANCE_MODELS, "hero").map((item) => ({
    ...item, ...(item.model !== SEEDANCE_MODELS["Seedance 2.5"] ? { unavailable: "Not integrated for video generation" } : {}),
  })),
  ...options("video/kling", KLING_MODELS, "hero").map((item) => ({
    ...item,
    mode: item.model === KLING_MODELS["Kling 4.0"] ? "references" : "hero",
    ...(item.model === KLING_MODELS["Kling 2.6 Pro Motion Control"] ? { unavailable: "Requires a motion reference video" } : {}),
  } as VideoOption)),
  ...options("video/veo", VEO_MODELS, "hero").map((item) => ({
    ...item, mode: item.model === VEO_MODELS["Veo 3.1"] ? "references" : "hero",
  } as VideoOption)),
  ...options("video/google-omni", OMNI_MODELS, "references"),
];

export function isMultiViewVideoSource(asset: HeroAsset): boolean {
  return asset.layout === "character-sheet" || asset.layout === "location-sheet";
}

export function validateMultiViewVideoModel(asset: HeroAsset, option: VideoOption): void {
  if (isMultiViewVideoSource(asset) && option.mode !== "references") {
    throw new Error("Choose a reference-to-video model for a multi-view sheet; a sheet cannot be used as a single starting frame.");
  }
}

function turnaroundVideoBaseParams(option: VideoOption, definitions: Record<string, NodeDef>) {
  if (option.unavailable) throw new Error(option.unavailable);
  const definition = definitions[option.type];
  if (!definition) throw new Error("The selected video model is unavailable.");
  const params: Record<string, unknown> = Object.fromEntries(definition.params.map((param) => [param.key, param.default ?? ""]));
  const task = option.mode === "references" ? "reference-to-video" : "image-to-video";
  Object.assign(params, { model: option.model, task });
  if (option.type === MINIMAX_NODE_TYPE) {
    params.resolution = minimaxDefaultResolution(option.model);
    params.ratio = minimaxDefaultRatio(option.model, task);
  }
  return { definition, params };
}

export function turnaroundVideoDurations(option: VideoOption, definitions: Record<string, NodeDef>): number[] {
  const { definition, params } = turnaroundVideoBaseParams(option, definitions);
  let choices = getVideoDurationChoices(option.type, definition, params);
  if (option.type === "video/veo" && option.mode === "references") choices = choices.filter((seconds) => seconds === 8);
  if (option.type === "video/google-omni" && option.model !== OMNI_MODELS["Gemini Omni 1.2 Flash"]) {
    choices = choices.filter((seconds) => seconds <= 10);
  }
  if (!choices.length) throw new Error("No supported duration is available for this video model.");
  return choices;
}

export function turnaroundVideoSettings(
  option: VideoOption, definitions: Record<string, NodeDef>, selectedDuration?: unknown, selectedResolution?: unknown,
) {
  const { definition, params } = turnaroundVideoBaseParams(option, definitions);
  const choices = turnaroundVideoDurations(option, definitions);
  const duration = selectedDuration === undefined || selectedDuration === null
    ? Number(params.duration) : selectedDuration;
  if (typeof duration !== "number" || !choices.includes(duration)) {
    throw new Error("Choose a supported turnaround video duration.");
  }
  params.duration = typeof params.duration === "number" ? duration : String(duration);
  let resolutions: readonly string[];
  if (option.type === WAN_NODE_TYPE) resolutions = WAN_RESOLUTIONS.map((item) => item.value);
  else if (option.type === MINIMAX_NODE_TYPE) resolutions = minimaxResolutions(option.model, String(params.task));
  else if (option.type === FLUX3_VIDEO_NODE_TYPE) resolutions = FLUX3_VIDEO_RESOLUTIONS;
  else if (option.type === "video/kling" && option.model !== KLING_MODELS["Kling 4.0"]) resolutions = [];
  else {
    const resolutionParam = definition.params.find((param) => param.key === "resolution");
    const modelOptions = resolutionParam?.optionsByParam
      ? resolutionParam.optionsByParam.values[String(params[resolutionParam.optionsByParam.param])] : undefined;
    resolutions = modelOptions ?? resolutionParam?.options ?? [];
    if (option.type === "video/veo" && duration !== 8) resolutions = resolutions.filter((value) => value === "720p");
  }
  if (!resolutions.length && !(option.type === "video/kling" && option.model !== KLING_MODELS["Kling 4.0"])) {
    throw new Error("No supported resolution is available for this video model.");
  }
  let resolution: string | null = null;
  if (resolutions.length) {
    const candidate = selectedResolution === undefined || selectedResolution === null
      ? option.type === "video/veo" && duration !== 8 ? "720p" : params.resolution
      : selectedResolution;
    if (typeof candidate !== "string" || !resolutions.includes(candidate)) {
      throw new Error("Choose a supported resolution for the selected video length.");
    }
    resolution = candidate;
    params.resolution = resolution;
  } else if (selectedResolution !== undefined && selectedResolution !== null) {
    throw new Error("This model does not support a resolution setting.");
  }
  const resolutionWarning = option.type === MINIMAX_NODE_TYPE
    && (option.model === MINIMAX_MODELS["MiniMax H3 Max"] || option.model === MINIMAX_MODELS["MiniMax H3 Max Turbo"])
    ? "Resolution options for this model have not been verified with the provider." : "";
  return { definition, params, duration, choices, resolution, resolutions, resolutionWarning, estimate: estimateNodeCost(option.type, params) };
}

export function turnaroundVideoRequest(option: VideoOption, definitions: Record<string, NodeDef>,
  character: HeroCharacter, hero: string, sheet: string, selectedDuration?: unknown, selectedResolution?: unknown,
  directSheetReference = false) {
  if (!character.name.trim() || !character.visualDescription.trim()) throw new Error("The character needs a name and description.");
  if (directSheetReference && option.mode !== "references") throw new Error("Choose a reference-to-video model for a multi-view sheet; a sheet cannot be used as a single starting frame.");
  const prompt = [
    `Create a full-body 360-degree video turnaround of ${character.name.trim()}.`,
    `Character appearance: ${character.visualDescription.trim()}.`,
    directSheetReference ? "Use the supplied multi-view character sheet as a visual reference for the character's identity and design from every angle."
      : option.mode === "references" ? "Use the hero image for identity and the reference sheet for the character's design from every angle." : "Use the hero image for the character's identity and appearance.",
    "Show one character standing in a neutral pose, rotating smoothly through a complete 360 degrees, showing front, side and back before returning to the front. Keep the entire character in frame, the camera fixed, scale consistent, and the background plain. Preserve character details and clothing throughout. No text, cuts, extra characters or panels.",
  ].join(" ");
  return turnaroundVideoRequestForPrompt(option, definitions, prompt, hero, sheet, selectedDuration, selectedResolution);
}

export function turnaroundVideoRequestForPrompt(option: VideoOption, definitions: Record<string, NodeDef>,
  prompt: string, hero: string, sheet: string, selectedDuration?: unknown, selectedResolution?: unknown) {
  const { definition, params } = turnaroundVideoSettings(option, definitions, selectedDuration, selectedResolution);
  const inputs: Record<string, unknown> = { prompt };
  if (option.mode === "hero") inputs[option.type === "video/veo" ? "first_frame" : "image"] = hero;
  else if (option.type === WAN_NODE_TYPE) Object.assign(inputs, { reference_image_1: hero, ...(sheet ? { reference_image_2: sheet } : {}) });
  else if (option.type === MINIMAX_NODE_TYPE) inputs.references = sheet ? [hero, sheet] : [hero];
  else if (option.type === "video/veo") Object.assign(inputs, { ingredient_1: hero, ...(sheet ? { ingredient_2: sheet } : {}) });
  else inputs.reference_images = sheet ? [hero, sheet] : [hero];
  return { definition, inputs, params };
}

export type TurnaroundVideoAsset = {
  assetId: string;
  heroAssetId: string;
  sheetAssetId?: string;
  characterSnapshot: string;
  model: string;
  durationSeconds?: number;
  resolution?: string;
  cameraMotion?: "pan" | "orbit";
  sourceKind?: "character-sheet";
};

export function parseTurnaroundVideoAsset(value: unknown): TurnaroundVideoAsset {
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw new Error("The saved turnaround video is invalid.");
  const asset = value as Record<string, unknown>;
  if (["assetId", "heroAssetId", "characterSnapshot", "model"].some(
    (key) => typeof asset[key] !== "string" || !asset[key],
  ) || (asset.sheetAssetId === undefined ? asset.cameraMotion === undefined && asset.sourceKind !== "character-sheet"
    : typeof asset.sheetAssetId !== "string" || !asset.sheetAssetId)
    || (asset.durationSeconds !== undefined && (typeof asset.durationSeconds !== "number"
    || !Number.isInteger(asset.durationSeconds) || asset.durationSeconds <= 0))
    || (asset.resolution !== undefined && (typeof asset.resolution !== "string" || !asset.resolution.trim()))
    || (asset.cameraMotion !== undefined && asset.cameraMotion !== "pan" && asset.cameraMotion !== "orbit")
    || (asset.sourceKind !== undefined && (asset.sourceKind !== "character-sheet" || asset.sheetAssetId !== undefined || asset.cameraMotion !== undefined))) {
    throw new Error("The saved turnaround video is invalid.");
  }
  return { assetId: String(asset.assetId), heroAssetId: String(asset.heroAssetId),
    ...(typeof asset.sheetAssetId === "string" ? { sheetAssetId: asset.sheetAssetId } : {}),
    characterSnapshot: String(asset.characterSnapshot), model: String(asset.model),
    ...(typeof asset.durationSeconds === "number" ? { durationSeconds: asset.durationSeconds } : {}),
    ...(typeof asset.resolution === "string" ? { resolution: asset.resolution } : {}),
    ...(asset.cameraMotion === "pan" || asset.cameraMotion === "orbit" ? { cameraMotion: asset.cameraMotion } : {}),
    ...(asset.sourceKind === "character-sheet" ? { sourceKind: asset.sourceKind } : {}) };
}
