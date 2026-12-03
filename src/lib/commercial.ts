import { FLUX3_DEFAULTS, FLUX3_NODE_TYPE, normalizeFlux3Params } from "./flux3";
import { HERO_MODELS } from "./storyboard2-hero";
import type { NodeDef } from "./types";

export const COMMERCIAL_TYPES = ["commercial/character", "commercial/location", "commercial/product", "commercial/sheet"] as const;
export type CommercialType = typeof COMMERCIAL_TYPES[number];
export const isCommercialType = (type: string): type is CommercialType =>
  COMMERCIAL_TYPES.some((item) => item === type);

export const COMMERCIAL_MODELS = [
  ...HERO_MODELS.map((model) => ({
    ...model,
    maxReferences: model.nodeType === FLUX3_NODE_TYPE ? 10 : model.id === "gemini-3.1-flash-image" ? 4 : 3,
  })),
  { id: "openai-sunburst", label: "ChatGPT Image · Sunburst", nodeType: "openai/gpt-image", model: "GPT Image 2.6 · Sunburst", maxReferences: 0 },
  { id: "openai-flare", label: "ChatGPT Image · Flare", nodeType: "openai/gpt-image", model: "GPT Image 2.6 · Flare", maxReferences: 0 },
] as const;

export const COMMERCIAL_SHOTS = {
  studio: "Clean studio product shot",
  setting: "Product in a setting",
  character: "Character holding or using product",
  detail: "Close-up detail shot",
} as const;

export function commercialPrompt(type: CommercialType, description: string, shot: string) {
  const brief = description.trim() || (type === "commercial/sheet" ? "Keep the subject and visual details consistent." : "");
  if (!brief) throw new Error("Enter a description before generating.");
  if (type === "commercial/product") {
    if (!Object.hasOwn(COMMERCIAL_SHOTS, shot)) throw new Error("Choose a supported product shot.");
    return `Create an advertising image: ${COMMERCIAL_SHOTS[shot as keyof typeof COMMERCIAL_SHOTS]}. ${brief}\nKeep the referenced product's shape, packaging, logos and label details as accurate as possible.`;
  }
  if (type === "commercial/sheet") {
    return `Create a consistent multi-view reference sheet with front, side, three-quarter and back views of the approved reference. ${brief}`;
  }
  return type === "commercial/character"
    ? `Create a reusable advertising character. ${brief}`
    : `Create a reusable advertising location or background. ${brief}`;
}

type CommercialGraphNode = { id: string; data: Record<string, unknown> };
type CommercialGraphEdge = { source: string; target: string; sourceHandle?: string | null; targetHandle?: string | null };
function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function commercialPlan(node: CommercialGraphNode, nodes: readonly CommercialGraphNode[], edges: readonly CommercialGraphEdge[]) {
  const type = String(node.data.type);
  if (!isCommercialType(type) || !record(node.data.params)) throw new Error("Commercial node not found.");
  const params = node.data.params;
  const model = COMMERCIAL_MODELS.find((item) => item.id === params.model);
  if (!model) throw new Error("Choose a supported image model.");
  const references = params.references ?? [];
  if (!Array.isArray(references) || references.some((item) => !record(item) || typeof item.assetId !== "string" || !item.assetId)) {
    throw new Error("The saved commercial references are invalid.");
  }
  const referenceIds = references.map((item) => String(item.assetId));
  const linked: { handle: string; sourceId: string; assetId: string }[] = [];
  for (const edge of edges.filter((item) => item.target === node.id)) {
    const source = nodes.find((item) => item.id === edge.source);
    const sourceParams = source && record(source.data.params) ? source.data.params : undefined;
    const approved = sourceParams && record(sourceParams.approved) ? sourceParams.approved : undefined;
    const sourceType = source?.data.type;
    const handle = edge.targetHandle;
    const validSource = type === "commercial/sheet"
      ? handle === "hero" && (params.kind === "character" || params.kind === "location")
        && sourceType === `commercial/${params.kind}`
      : type === "commercial/product" && (handle === "character" || handle === "location")
        && (sourceType === `commercial/${handle}` || sourceType === "commercial/sheet" && sourceParams?.kind === handle);
    if (!validSource || linked.some((item) => item.handle === handle)) {
      throw new Error("The commercial image connections are invalid.");
    }
    if (!source || edge.sourceHandle !== "image" || !approved || typeof approved.assetId !== "string" || !approved.assetId) {
      throw new Error("Approve each connected commercial image before generating.");
    }
    linked.push({ handle: String(handle), sourceId: source.id, assetId: approved.assetId });
  }
  if (type === "commercial/sheet" && !linked.some((item) => item.handle === "hero")) {
    throw new Error("Connect an approved character or location image first.");
  }
  if (type === "commercial/product" && !referenceIds.length && model.maxReferences > 0) {
    throw new Error("Add at least one product photo.");
  }
  if (type === "commercial/product" && params.shot === "character"
    && !linked.some((item) => item.handle === "character") && model.maxReferences > 0) {
    throw new Error("Connect an approved character image for this shot.");
  }
  const description = typeof params.description === "string" ? params.description : "";
  const shot = typeof params.shot === "string" ? params.shot : "";
  const prompt = commercialPrompt(type, description, shot);
  const assetIds = [...referenceIds, ...linked.map((item) => item.assetId)];
  const signature = JSON.stringify([type, description, shot, model.id, params.textOnly === true, referenceIds, linked]);
  const guidance = model.maxReferences > 0 ? [
    ...(referenceIds.length ? [`${referenceIds.length === 1 ? "Image 1 is a" : `Images 1–${referenceIds.length} are`} ${type === "commercial/product" ? "product" : type === "commercial/character" ? "character" : "location"} reference${referenceIds.length === 1 ? "" : "s"}.`] : []),
    ...linked.map((item, index) => `Image ${referenceIds.length + index + 1} is the approved ${item.handle === "hero" ? String(params.kind) : item.handle} reference.`),
  ].join(" ") : "";
  return { type, model, prompt: guidance ? `${prompt}\n${guidance}` : prompt, assetIds, signature, textOnly: params.textOnly === true };
}

export function commercialRequest(modelId: string, prompt: string, images: string[], textOnlyConfirmed: boolean) {
  const model = COMMERCIAL_MODELS.find((item) => item.id === modelId);
  if (!model) throw new Error("Choose a supported image model.");
  if (model.maxReferences === 0 && images.length && !textOnlyConfirmed) {
    throw new Error("ChatGPT Image cannot use reference photos. Confirm text-only generation or choose another model.");
  }
  if (model.maxReferences > 0 && images.length > model.maxReferences) {
    throw new Error(`${model.label} accepts up to ${model.maxReferences} reference images. Remove references or choose another model.`);
  }
  const refs = model.maxReferences ? images : [];
  const inputs: Record<string, unknown> = { prompt };
  let params: Record<string, unknown>;
  if (model.nodeType === FLUX3_NODE_TYPE) {
    params = normalizeFlux3Params({ ...FLUX3_DEFAULTS, task: refs.length ? "edit" : "text-to-image" });
    if (refs.length) inputs.reference_images = refs;
  } else {
    refs.forEach((value, index) => { inputs[`image${index + 1}`] = value; });
    params = model.nodeType === "openai/gpt-image"
      ? { model: model.model, size: "auto", quality: "auto", complexity: "high" }
      : { model: model.model, aspect_ratio: "auto", num_images: 1 };
  }
  return { model, inputs, params };
}

function definition(type: CommercialType, label: string, inputs: NodeDef["inputs"]): NodeDef {
  return {
    type, label, category: "Input", inputs, outputs: { image: "image" },
    params: [
      { key: "description", label: "Description", kind: "textarea", default: "" },
      { key: "model", label: "Image model", kind: "text", default: "gemini-2.5-flash-image" },
      { key: "shot", label: "Shot", kind: "text", default: "studio" },
      { key: "references", label: "Reference images", kind: "text", default: [] },
    ],
    execute: async ({ params }) => {
      if (typeof params.resolvedCommercialImage !== "string" || !params.resolvedCommercialImage) {
        throw new Error("Generate and approve an image before using this commercial node.");
      }
      return { image: params.resolvedCommercialImage };
    },
  };
}

export const commercialDefinitions = [
  definition("commercial/character", "Commercial character", {}),
  definition("commercial/location", "Commercial location", {}),
  definition("commercial/product", "Commercial product", { character: "image", location: "image" }),
  definition("commercial/sheet", "Commercial reference sheet", { hero: "image" }),
];
