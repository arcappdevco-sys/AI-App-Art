"use client";
import { fal } from "@fal-ai/client";
import type { NodeDef, PortType } from "./types";
import { commercialDefinitions } from "./commercial";
import { SEEDANCE_MODELS, buildSeedanceRequest } from "./seedance";
import { VEO_MODELS, buildVeoRequest } from "./veo";
import { OMNI_DEFAULTS, OMNI_MODELS, OMNI_TASKS, buildOmniRequest } from "./omni";
import { KLING_DEFAULTS, KLING_MODELS, KLING_TASKS, buildKlingRequest } from "./kling";
import { WAN_DEFAULTS, WAN_NODE_TYPE } from "./wan";
import { MINIMAX_DEFAULTS, MINIMAX_NODE_TYPE } from "./minimax";
import { FLUX3_DEFAULTS, FLUX3_NODE_TYPE, normalizeFlux3Params } from "./flux3";
import { FLUX3_VIDEO_DEFAULTS, FLUX3_VIDEO_NODE_TYPE } from "./flux3-video";
import { executeWorkflowAtlas } from "./workflow-atlas";
import { ATLAS_AUDIO_NODE_TYPES, type AtlasAudioKind } from "./atlas-audio";
import { executeAtlasAudio } from "./atlas-audio-client";
import { uploadFalImageReferences } from "./fal-image-upload";
import { normalizeStoryboardCharacterAnalysis } from "./storyboard-character-analysis";
import { approvedCharacterOutput } from "./storyboard2-character-review";
import { approvedHeroOutput } from "./storyboard2-hero";
import { approvedSheetOutput } from "./storyboard2-sheet";
import { savedShotBreakdown } from "./storyboard2-shot-breakdown";
import { approvedLocationOutput, normalizeLocationAnalysis } from "./storyboard2-location-review";
import { approvedLocationHeroOutput } from "./storyboard2-location-assets";
import { DEFAULT_FRAME_SETTINGS } from "./storyboard2-frames";
import {
  extractVfxFrame,
  VFX_EXTRACT_FRAME_NODE_TYPE,
  VFX_LIGHTING_REFERENCE_NODE_TYPE,
  VFX_REFERENCE_PROVIDERS,
  VFX_VIDEO_REFINE_NODE_TYPE,
} from "./vfx-relight";

fal.config({ proxyUrl: "/api/fal/proxy" });

const storyboardScript: NodeDef = {
  type: "storyboard2/script",
  label: "Script, characters and locations",
  category: "Input",
  inputs: {},
  outputs: { script: "text", characters: "text", locations: "text" },
  params: [
    { key: "script", label: "Script", kind: "textarea", default: "" },
    { key: "fileName", label: "File", kind: "text", default: "" },
    { key: "analysis", label: "Character analysis", kind: "text", default: "" },
    { key: "locationAnalysis", label: "Location analysis", kind: "text", default: "" },
    { key: "pipeline", label: "Pipeline", kind: "text", default: "storyboard-first" },
  ],
  execute: async ({ params }) => {
    const script = typeof params.script === "string" ? params.script : "";
    const analysis = typeof params.analysis === "string" ? params.analysis : "";
    if (!script.trim()) throw new Error("Upload or paste a script first.");
    const locationAnalysis = typeof params.locationAnalysis === "string" ? params.locationAnalysis : "";
    const characters = analysis ? JSON.stringify(normalizeStoryboardCharacterAnalysis(JSON.parse(analysis), script)) : "";
    const locations = locationAnalysis ? JSON.stringify(normalizeLocationAnalysis(JSON.parse(locationAnalysis), script)) : "";
    return { script, characters, locations };
  },
};

const storyboardLocationReview: NodeDef = {
  type: "storyboard2/location-review",
  label: "Location review",
  category: "Assistant",
  inputs: { script: "text", locations: "text", storyboard: "image" },
  outputs: { locations: "text" },
  params: [{ key: "review", label: "Location review", kind: "text", default: null }],
  execute: async ({ inputs, params }) => ({
    locations: JSON.stringify(approvedLocationOutput(params.review, inputs.script, inputs.locations)),
  }),
};

const storyboardShotBreakdown: NodeDef = {
  type: "storyboard2/shot-breakdown",
  label: "Shot breakdown",
  category: "Assistant",
  inputs: { script: "text" },
  outputs: { breakdown: "text" },
  params: [],
  execute: async ({ inputs, params }) => ({ breakdown: JSON.stringify(savedShotBreakdown(params, inputs.script)) }),
};

const storyboardFrames: NodeDef = {
  type: "storyboard2/storyboard",
  label: "Storyboard",
  category: "Assistant",
  inputs: { breakdown: "text" },
  outputs: { shots: "text" },
  params: [
    { key: "style", label: "Frame style", kind: "text", default: DEFAULT_FRAME_SETTINGS.style },
    { key: "customStyle", label: "Custom style", kind: "textarea", default: "" },
    { key: "model", label: "Model", kind: "text", default: DEFAULT_FRAME_SETTINGS.model },
    { key: "aspectRatio", label: "Aspect ratio", kind: "text", default: DEFAULT_FRAME_SETTINGS.aspectRatio },
  ],
  execute: async () => ({ shots: "storyboard" }),
};

const storyboardShot: NodeDef = {
  type: "storyboard2/shot",
  label: "Storyboard shot",
  category: "Assistant",
  inputs: { storyboard: "text" },
  outputs: {},
  params: [{ key: "shotNumber", label: "Shot number", kind: "number", default: 0 }],
  execute: async () => ({}),
};

const storyboardSheetBoard: NodeDef = {
  type: "storyboard2/storyboard-sheet",
  label: "Storyboard",
  category: "Assistant",
  inputs: { script: "text", storyboard: "image", reference1: "image", reference2: "image", reference3: "image" },
  outputs: { result: "text" },
  params: [
    { key: "style", label: "Style", kind: "text", default: "bw-sketch" },
    { key: "model", label: "Image model", kind: "text", default: DEFAULT_FRAME_SETTINGS.model },
  ],
  execute: async () => ({ result: "storyboard" }),
};

const storyboardSheetImage: NodeDef = {
  type: "storyboard2/storyboard-image",
  label: "Storyboard image",
  category: "Assistant",
  inputs: { storyboard: "text" },
  outputs: { image: "image" },
  params: [],
  execute: async ({ params }) => {
    if (typeof params.resolvedStoryboardImage !== "string"
      || !/^data:image\/(?:jpeg|png|webp);base64,/i.test(params.resolvedStoryboardImage)) {
      throw new Error("The storyboard image could not be loaded from project storage.");
    }
    return { image: params.resolvedStoryboardImage };
  },
};

const storyboardPanelSplitter: NodeDef = {
  type: "storyboard2/panel-splitter",
  label: "Panel splitter",
  category: "Assistant",
  inputs: { image: "image" },
  outputs: {},
  params: [],
  execute: async () => ({}),
};

const storyboardCharacterReview: NodeDef = {
  type: "storyboard2/character-review",
  label: "Character review",
  category: "Assistant",
  inputs: { script: "text", characters: "text", storyboard: "image" },
  outputs: { characters: "text" },
  params: [{ key: "review", label: "Character review", kind: "text", default: null }],
  execute: async ({ inputs, params }) => ({
    characters: JSON.stringify(approvedCharacterOutput(params.review, inputs.script, inputs.characters)),
  }),
};

const storyboardHero: NodeDef = {
  type: "storyboard2/hero",
  label: "Hero image",
  category: "Assistant",
  inputs: { characters: "text", storyboard: "image" },
  outputs: { image: "image" },
  params: [
    { key: "characterId", label: "Character", kind: "text", default: "" },
    { key: "model", label: "Model", kind: "text", default: "gemini-2.5-flash-image" },
    { key: "aspectRatio", label: "Aspect ratio", kind: "text", default: "3:4" },
    { key: "style", label: "Visual style", kind: "textarea", default: "" },
  ],
  execute: async ({ inputs, params }) => ({ image: approvedHeroOutput(params, inputs.characters) }),
};

const storyboardSheet: NodeDef = {
  type: "storyboard2/reference-sheet",
  label: "Character reference sheet",
  category: "Assistant",
  inputs: { hero: "image" },
  outputs: { image: "image" },
  params: [
    { key: "model", label: "Model", kind: "text", default: "gemini-2.5-flash-image" },
    { key: "aspectRatio", label: "Aspect ratio", kind: "text", default: "16:9" },
  ],
  execute: async ({ inputs, params }) => ({ image: approvedSheetOutput(params, inputs.hero) }),
};

const storyboardTurnaround: NodeDef = {
  type: "storyboard2/turnaround",
  label: "360 turnaround video",
  category: "Assistant",
  inputs: { sheet: "image" },
  outputs: {},
  params: [{ key: "videoModel", label: "Video model", kind: "text", default: "" }],
  execute: async () => ({}),
};

const storyboardTurnaroundVideo: NodeDef = {
  type: "storyboard2/turnaround-video",
  label: "360 turnaround video",
  category: "Assistant",
  inputs: { sheet: "image" },
  outputs: {},
  params: [{ key: "videoModel", label: "Video model", kind: "text", default: "" }],
  execute: async () => ({}),
};

const storyboardLocationHero: NodeDef = {
  ...storyboardHero, type: "storyboard2/location-hero", label: "Location image",
  inputs: { locations: "text", storyboard: "image" },
  params: storyboardHero.params.map((param) => param.key === "aspectRatio" ? { ...param, default: "16:9" } : param),
  execute: async ({ inputs, params }) => ({ image: approvedLocationHeroOutput(params, inputs.locations) }),
};

const storyboardLocationSheet: NodeDef = {
  ...storyboardSheet, type: "storyboard2/location-sheet", label: "Location reference sheet",
  params: [...storyboardSheet.params, { key: "views", label: "Views", kind: "text", default: null }],
};

const storyboardLocationVideo: NodeDef = {
  ...storyboardTurnaroundVideo, type: "storyboard2/location-video", label: "360 location video",
  params: [...storyboardTurnaroundVideo.params, { key: "cameraMotion", label: "Camera movement", kind: "text", default: "pan" }],
};

async function callFal(endpoint: string, input: Record<string, unknown>, log: (m: string) => void, signal?: AbortSignal) {
  try {
    const result = await fal.subscribe(endpoint, {
      input, logs: true, abortSignal: signal,
      onQueueUpdate: (u) => {
        if (u.status === "IN_QUEUE") log(`Queued (position ${u.queue_position ?? "?"})`);
        if (u.status === "IN_PROGRESS") u.logs?.forEach((l) => log(l.message));
      },
    });
    return result.data ?? {};
  } catch (e: unknown) {
    const message = e instanceof Error ? e.message : String(e);
    const body = typeof e === "object" && e !== null && "body" in e ? e.body : undefined;
    const detail = typeof body === "object" && body !== null && "detail" in body && typeof body.detail === "string"
      ? body.detail
      : "";
    throw new Error(detail ? `${message}: ${detail}` : message);
  }
}

async function callAtlasVideo(
  route: string,
  modelName: string,
  input: Record<string, unknown>,
  log: (message: string) => void,
  signal?: AbortSignal,
) {
  const submitResponse = await fetch(route, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
    signal,
  });
  const submitData = await submitResponse.json() as { predictionId?: unknown; error?: unknown };
  if (!submitResponse.ok || typeof submitData.predictionId !== "string") {
    throw new Error(typeof submitData.error === "string" ? submitData.error : `Atlas Cloud could not start the ${modelName} generation.`);
  }

  const predictionId = submitData.predictionId;
  const startedAt = Date.now();
  while (Date.now() - startedAt < 10 * 60 * 1000) {
    await new Promise<void>((resolve, reject) => {
      const onAbort = () => {
        window.clearTimeout(timeout);
        reject(new Error("Generation cancelled."));
      };
      const timeout = window.setTimeout(() => {
        signal?.removeEventListener("abort", onAbort);
        resolve();
      }, 3000);
      signal?.addEventListener("abort", onAbort, { once: true });
      if (signal?.aborted) {
        window.clearTimeout(timeout);
        signal.removeEventListener("abort", onAbort);
        reject(new Error("Generation cancelled."));
      }
    });

    const statusResponse = await fetch(`${route}?prediction_id=${encodeURIComponent(predictionId)}`, { signal });
    const statusPayload = await statusResponse.json() as {
      data?: Record<string, unknown>;
      error?: unknown;
    };
    if (!statusResponse.ok || !statusPayload.data) {
      throw new Error(typeof statusPayload.error === "string" ? statusPayload.error : `Atlas Cloud could not check the ${modelName} generation.`);
    }

    const status = String(statusPayload.data.status ?? "").toLowerCase();
    if (status === "completed" || status === "succeeded" || status === "success") {
      const findVideoUrl = (value: unknown, depth = 0): string => {
        if (depth > 4 || value == null) return "";
        if (typeof value === "string") return /^https?:\/\//i.test(value) ? value : "";
        if (Array.isArray(value)) {
          for (const item of value) {
            const url = findVideoUrl(item, depth + 1);
            if (url) return url;
          }
          return "";
        }
        if (typeof value === "object") {
          const record = value as Record<string, unknown>;
          for (const key of ["url", "video", "outputs", "output", "data"]) {
            const url = findVideoUrl(record[key], depth + 1);
            if (url) return url;
          }
        }
        return "";
      };
      const videoUrl = findVideoUrl(statusPayload.data.outputs)
        || findVideoUrl(statusPayload.data.output)
        || findVideoUrl(statusPayload.data.video);
      if (!videoUrl) throw new Error("Atlas Cloud completed the generation without returning a video URL.");
      return videoUrl;
    }
    if (status === "failed" || status === "error" || status === "cancelled") {
      const error = statusPayload.data.error;
      const message = typeof error === "string"
        ? error
        : typeof error === "object" && error !== null && "message" in error && typeof error.message === "string"
          ? error.message
          : `Atlas Cloud ${modelName} generation failed.`;
      throw new Error(message);
    }
    log(`Atlas Cloud generation status: ${status || "processing"}`);
  }
  throw new Error(`Atlas Cloud ${modelName} generation timed out after 10 minutes.`);
}

export const PORT_COLORS: Record<PortType, string> = {
  text: "#e2b04a",
  image: "#4fb3a9",
  video: "#9a86e0",
  audio: "#d68ac7",
  number: "#6aa6e8",
  any: "#8b97a3",
};

// Replace "{{name}}" string values anywhere in a JSON body with connected inputs.
function fill(value: any, inputs: Record<string, any>): any {
  if (typeof value === "string") {
    const m = value.match(/^\{\{(\w+)\}\}$/);
    return m && inputs[m[1]] !== undefined ? inputs[m[1]] : value;
  }
  if (Array.isArray(value)) return value.map((v) => fill(v, inputs));
  if (value && typeof value === "object")
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, fill(v, inputs)]));
  return value;
}

const prompt: NodeDef = {
  type: "input/prompt", label: "Prompt", category: "Input",
  inputs: {
    first_frame: "image",
    last_frame: "image",
    reference_images: "image",
  },
  conditionalInputs: {
    first_frame: { param: "assistant_enabled", value: true },
    last_frame: { param: "assistant_enabled", value: true },
    reference_images: { param: "assistant_enabled", value: true },
  },
  outputs: { text: "text" },
  params: [
    { key: "text", label: "Prompt", kind: "textarea", default: "" },
    {
      key: "assistant_enabled",
      label: "Enable Ollama prompt help",
      kind: "toggle",
      default: false,
      helperText: "Adds optional frame-context inputs. Ollama receives their labels, not the image files.",
    },
    { key: "conversation", label: "Conversation", kind: "text", default: [] },
    { key: "refined_prompt", label: "Refined prompt", kind: "text", default: "" },
  ],
  execute: async ({ params }) => ({
    text: params.assistant_enabled && String(params.refined_prompt ?? "").trim()
      ? params.refined_prompt
      : params.text,
  }),
};

const number: NodeDef = {
  type: "input/number", label: "Number", category: "Input",
  inputs: {}, outputs: { value: "number" },
  params: [{ key: "value", label: "Value", kind: "number", default: 0 }],
  execute: async ({ params }) => ({ value: Number(params.value) }),
};

const image: NodeDef = {
  type: "input/image", label: "Image", category: "Input",
  inputs: {}, outputs: { image: "image" },
  params: [{ key: "url", label: "Image (upload or paste URL)", kind: "file", default: "" }],
  execute: async ({ params }) => {
    if (!params.url) throw new Error("Choose an image or paste a URL");
    return { image: params.url };
  },
};

const videoInput: NodeDef = {
  type: "input/video", label: "Video", category: "Input",
  inputs: {}, outputs: { video: "video" },
  params: [{ key: "url", label: "Video (upload or paste URL)", kind: "file", default: "" }],
  execute: async ({ params }) => {
    if (!params.url) throw new Error("Choose a video or paste a URL.");
    return { video: params.url, duration_seconds: params.duration_seconds };
  },
};

const promptAssistant: NodeDef = {
  type: "assistant/prompt",
  label: "Legacy prompt helper",
  category: "Assistant",
  inputs: {
    brief: "text",
    first_frame: "image",
    last_frame: "image",
    reference_images: "image",
  },
  outputs: { text: "text" },
  params: [
    { key: "conversation", label: "Conversation", kind: "text", default: [] },
    { key: "refined_prompt", label: "Refined prompt", kind: "text", default: "" },
  ],
  execute: async ({ params }) => {
    const text = String(params.refined_prompt ?? "").trim();
    if (!text) throw new Error("This legacy node has no saved prompt. Use a Prompt node with Ollama Chat instead.");
    return { text };
  },
};

// One generic node that can call ANY fal endpoint. Make presets later by
// copying this and pre-filling endpoint + extra JSON.
const falModel: NodeDef = {
  type: "fal/model", label: "fal model", category: "fal",
  inputs: { prompt: "text", image: "image", seed: "number" },
  outputs: { video: "video", image: "image", json: "text" },
  params: [
    { key: "endpoint", label: "Endpoint ID", kind: "text", default: "fal-ai/flux/dev" },
    {
      key: "input", label: "Extra input (JSON)", kind: "textarea",
      default: '{\n  "prompt": "{{prompt}}"\n}',
    },
  ],
  execute: async ({ inputs, params, log, signal }) => {
    const endpoint = String(params.endpoint || "").trim();
    if (!endpoint) throw new Error("Set an endpoint ID, e.g. fal-ai/flux/dev");

    let body: any;
    try { body = JSON.parse(params.input || "{}"); }
    catch { throw new Error("Extra input is not valid JSON"); }

    body = fill(body, inputs);
    // Sensible defaults if the JSON doesn't mention a connected input
    if (inputs.prompt != null && body.prompt === undefined) body.prompt = inputs.prompt;
    if (inputs.image != null && body.image_url === undefined) body.image_url = inputs.image;
    if (inputs.seed != null && body.seed === undefined) body.seed = inputs.seed;

    const d = await callFal(endpoint, body, log, signal);
    return {
      video: d.video?.url ?? null,
      image: d.images?.[0]?.url ?? d.image?.url ?? null,
      json: JSON.stringify(d),
    };
  },
};

const NANO_MODELS: Record<string, string> = {
  "Nano Banana": "fal-ai/nano-banana",
  "Nano Banana Pro": "fal-ai/nano-banana-pro",
  "Nano Banana 2": "fal-ai/nano-banana-2",
  "Nano Banana 2.1": "google/nano-banana-2.1",
};

const GEMINI_MODELS: Record<string, string> = {
  "Nano Banana": "gemini-2.5-flash-image",
  "Nano Banana 2": "gemini-3.1-flash-image",
};

const nanoBanana: NodeDef = {
  type: "fal/nano-banana", label: "Nano Banana · Paid", category: "fal",
  autoPrompt: true,
  inputs: { prompt: "text", image1: "image", image2: "image", image3: "image" },
  outputs: { image: "image", json: "text" },
  params: [
    { key: "model", label: "Model", kind: "select", options: Object.keys(NANO_MODELS), default: "Nano Banana" },
    { key: "aspect_ratio", label: "Aspect ratio", kind: "select",
      options: ["auto", "1:1", "16:9", "9:16", "4:3", "3:4", "3:2", "2:3", "21:9"], default: "auto" },
    { key: "num_images", label: "Images", kind: "number", default: 1 },
  ],
  execute: async ({ inputs, params, log, signal }) => {
    if (!inputs.prompt) throw new Error("Connect a prompt");
    const refs = [inputs.image1, inputs.image2, inputs.image3, inputs.image4].filter(
      (value): value is string => typeof value === "string" && Boolean(value.trim()),
    );
    const base = NANO_MODELS[params.model] ?? NANO_MODELS["Nano Banana"];
    const edit = refs.length > 0;

    const body: Record<string, unknown> = {
      prompt: inputs.prompt,
      num_images: Math.max(1, Number(params.num_images) || 1),
    };
    if (edit) {
      log("Uploading character or image references");
      body.image_urls = await uploadFalImageReferences(refs);
    }
    if (params.aspect_ratio && (edit || params.aspect_ratio !== "auto")) body.aspect_ratio = params.aspect_ratio;

    const d = await callFal(edit ? `${base}/edit` : base, body, log, signal);
    return { image: d.images?.[0]?.url ?? null, json: JSON.stringify(d) };
  },
};

const preview: NodeDef = {
  type: "output/preview", label: "Preview", category: "Output",
  inputs: { media: "any" }, outputs: {},
  params: [],
  execute: async ({ inputs }) => ({ media: inputs.media ?? null }),
};

const vfxExtractFrame: NodeDef = {
  type: VFX_EXTRACT_FRAME_NODE_TYPE,
  label: "Extract video frame",
  category: "Input",
  inputs: { video: "video" },
  outputs: { image: "image" },
  params: [{
    key: "time_seconds",
    label: "Frame time (seconds)",
    kind: "number",
    default: 0,
    helperText: "Extracts from the source video and scales frames to a maximum 2048 px edge.",
  }],
  execute: async ({ inputs, params, signal }) => ({
    image: await extractVfxFrame(inputs.video, params.time_seconds, signal),
  }),
};

const vfxLightingReference: NodeDef = {
  type: VFX_LIGHTING_REFERENCE_NODE_TYPE,
  label: "Lighting reference",
  category: "fal",
  inputs: { prompt: "text", image: "image" },
  outputs: { image: "image" },
  params: [
    {
      key: "provider",
      label: "Image provider",
      kind: "select",
      options: ["atlas", "fal", "google"],
      optionLabels: {
        atlas: VFX_REFERENCE_PROVIDERS[0],
        fal: VFX_REFERENCE_PROVIDERS[1],
        google: VFX_REFERENCE_PROVIDERS[2],
      },
      default: "atlas",
    },
    {
      key: "model",
      label: "Image edit model",
      kind: "select",
      options: [
        String(FLUX3_DEFAULTS.model),
        ...Object.keys(NANO_MODELS),
        ...Object.keys(GEMINI_MODELS),
      ],
      optionsByParam: {
        param: "provider",
        values: {
          atlas: [String(FLUX3_DEFAULTS.model)],
          fal: Object.keys(NANO_MODELS),
          google: Object.keys(GEMINI_MODELS),
        },
      },
      optionLabels: {
        [String(FLUX3_DEFAULTS.model)]: "FLUX 3 Image Edit",
        "Nano Banana": "Nano Banana",
        "Nano Banana 2": "Nano Banana 2",
      },
      default: String(FLUX3_DEFAULTS.model),
      helperText: "Uses the extracted frame as an edit reference. Only models with an image-edit path are listed.",
    },
  ],
  execute: async ({ inputs, params, log, signal }) => {
    if (typeof inputs.prompt !== "string" || !inputs.prompt.trim()) {
      throw new Error("Connect a lighting prompt.");
    }
    if (typeof inputs.image !== "string" || !inputs.image) {
      throw new Error("Connect an extracted or compositor reference frame.");
    }
    if (params.provider === "google") {
      const model = typeof params.model === "string" && params.model in GEMINI_MODELS
        ? params.model
        : "Nano Banana";
      const response = await fetch("/api/gemini", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal,
        body: JSON.stringify({
          model: GEMINI_MODELS[model],
          prompt: inputs.prompt,
          images: [inputs.image],
          aspectRatio: "auto",
        }),
      });
      const result = await response.json().catch(() => ({})) as { error?: unknown; image?: unknown };
      if (!response.ok) {
        throw new Error(typeof result.error === "string"
          ? result.error
          : `Gemini image edit failed (${response.status}).`);
      }
      if (typeof result.image !== "string" || !result.image) {
        throw new Error("Gemini did not return an edited reference image.");
      }
      return { image: result.image };
    }
    if (params.provider === "fal") {
      const model = typeof params.model === "string" && params.model in NANO_MODELS
        ? params.model
        : "Nano Banana";
      const result = await callFal(`${NANO_MODELS[model]}/edit`, {
        prompt: inputs.prompt,
        image_urls: [inputs.image],
        num_images: 1,
      }, log, signal);
      const imageUrl = result.images?.[0]?.url ?? result.image?.url;
      if (typeof imageUrl !== "string" || !imageUrl) {
        throw new Error("fal.ai did not return a lighting reference image.");
      }
      return { image: imageUrl };
    }
    return executeWorkflowAtlas("flux-image", {
      inputs: { prompt: inputs.prompt, reference_images: [inputs.image] },
      params: normalizeFlux3Params({ ...FLUX3_DEFAULTS, task: "edit" }),
      log,
      signal,
    });
  },
};

const vfxVideoRefine: NodeDef = {
  type: VFX_VIDEO_REFINE_NODE_TYPE,
  label: "Relight / refine video",
  category: "fal",
  autoPrompt: true,
  inputs: { prompt: "text", video: "video", reference_image: "image" },
  outputs: { video: "video" },
  params: [{
    key: "model",
    label: "Atlas video-edit model",
    kind: "select",
    options: Object.values(OMNI_MODELS),
    optionLabels: Object.fromEntries(Object.entries(OMNI_MODELS).map(([label, model]) => [model, label])),
    default: OMNI_MODELS["Gemini Omni 1.2 Flash"],
    helperText: "Requires an Atlas-supported public MP4; uploaded duration is checked when known. AI edits can alter scene details and are not physically based relighting.",
  }],
  execute: async ({ inputs, params, log, signal }) => {
    const model = Object.values(OMNI_MODELS).includes(params.model)
      ? String(params.model)
      : OMNI_MODELS["Gemini Omni 1.2 Flash"];
    const request = buildOmniRequest({
      params: { ...OMNI_DEFAULTS, model, task: OMNI_TASKS["Edit video"] },
    }, {
      prompt: inputs.prompt,
      video: inputs.video,
      reference_images: [inputs.reference_image],
    });
    const body = Object.fromEntries(Object.entries(request.body).filter(([key]) => key !== "variations"));
    const videoUrl = await callAtlasVideo("/api/atlas/google-video", "Gemini Omni", {
      model: request.model,
      ...body,
    }, log, signal);
    return { video: videoUrl };
  },
};

const geminiImage: NodeDef = {
  type: "google/gemini-image", label: "Nano Banana · Gemini API", category: "Google",
  autoPrompt: true,
  inputs: { prompt: "text", image1: "image", image2: "image", image3: "image" },
  outputs: { image: "image" },
  params: [
    { key: "model", label: "Model", kind: "select", options: Object.keys(GEMINI_MODELS), default: "Nano Banana" },
    { key: "aspect_ratio", label: "Aspect ratio", kind: "select",
      options: ["auto", "1:1", "16:9", "9:16", "4:3", "3:4", "3:2", "2:3", "21:9"], default: "auto" },
  ],
  execute: async ({ inputs, params, signal }) => {
    if (!inputs.prompt) throw new Error("Connect a prompt");
    const images = [inputs.image1, inputs.image2, inputs.image3, inputs.image4].filter(Boolean);
    const res = await fetch("/api/gemini", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal,
      body: JSON.stringify({
        model: GEMINI_MODELS[params.model] ?? GEMINI_MODELS["Nano Banana"],
        prompt: inputs.prompt,
        images,
        aspectRatio: params.aspect_ratio,
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error ?? `Request failed (${res.status})`);
    return { image: data.image };
  },
};

const OPENAI_IMAGE_MODELS = {
  "GPT Image 2.6 · Sunburst": "gpt-image-2.6-sunburst",
  "GPT Image 2.6 · Flare": "gpt-image-2.6-flare",
};

const gptImage: NodeDef = {
    type: "openai/gpt-image",
    label: "ChatGPT Image",
    category: "OpenAI",
    integration: undefined,
    autoPrompt: true,
    inputs: { prompt: "text" },
    outputs: { image: "image" },
    params: [
      { key: "model", label: "Model", kind: "select", options: Object.keys(OPENAI_IMAGE_MODELS), default: "GPT Image 2.6 · Sunburst" },
      { key: "size", label: "Size", kind: "select", options: ["auto", "1024x1024", "1536x1024", "1024x1536"], default: "auto" },
      { key: "quality", label: "Quality", kind: "select", options: ["auto", "low", "medium", "high"], default: "auto" },
      { key: "complexity", label: "Complexity", kind: "select", options: ["low", "medium", "high"], default: "high" },
    ],
    execute: async ({ inputs, params, signal }) => {
      if (typeof inputs.prompt !== "string" || !inputs.prompt.trim()) throw new Error("Connect a prompt.");
      const modelName: keyof typeof OPENAI_IMAGE_MODELS =
        typeof params.model === "string" && params.model in OPENAI_IMAGE_MODELS
          ? params.model as keyof typeof OPENAI_IMAGE_MODELS
          : "GPT Image 2.6 · Sunburst";
      const res = await fetch("/api/openai/image", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal,
        body: JSON.stringify({
          model: OPENAI_IMAGE_MODELS[modelName],
          prompt: inputs.prompt,
          size: params.size,
          quality: params.quality,
          complexity: params.complexity,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error ?? `OpenAI request failed (${res.status}).`);
      if (typeof data.image !== "string" || !data.image) throw new Error("OpenAI did not return an image.");
      return { image: data.image };
    },
  };

function videoPlaceholder(type: string, label: string, models: string[] = []): NodeDef {
  return {
    type,
    label,
    category: "Video",
    integration: "pending",
    autoPrompt: true,
    inputs: { prompt: "text" },
    outputs: { video: "video" },
    params: models.length > 0
      ? [{ key: "model", label: "Model", kind: "select", options: models, default: models[0] }]
      : [],
    execute: async () => {
      throw new Error(`${label} video generation is a UI placeholder until API setup is complete.`);
    },
  };
}

const seedanceVideo: NodeDef = {
  ...videoPlaceholder("video/seedance", "Seedance"),
  integration: undefined,
  inputs: {
    prompt: "text",
    image: "image",
    last_image: "image",
    reference_images: "image",
    reference_videos: "video",
    reference_audios: "audio",
  },
  conditionalInputs: {
    image: { param: "task", value: "image-to-video" },
    last_image: { param: "task", value: "image-to-video" },
    reference_images: { param: "task", value: "reference-to-video" },
    reference_videos: { param: "task", value: "reference-to-video" },
    reference_audios: { param: "task", value: "reference-to-video" },
  },
  disabledInputs: {
    reference_audios: "Audio connections are coming soon.",
  },
  params: [
    {
      key: "model",
      label: "Model",
      kind: "select",
      options: Object.values(SEEDANCE_MODELS),
      optionLabels: Object.fromEntries(Object.entries(SEEDANCE_MODELS).map(([label, value]) => [value, label])),
      default: SEEDANCE_MODELS["Seedance 2.5"],
    },
    {
      key: "task",
      label: "Task",
      kind: "select",
      options: ["text-to-video", "image-to-video", "reference-to-video"],
      optionLabels: {
        "text-to-video": "Text to video",
        "image-to-video": "Image to video",
        "reference-to-video": "Ingredients to video",
      },
      default: "text-to-video",
    },
    {
      key: "duration",
      label: "Duration",
      kind: "select",
      options: ["-1", ...Array.from({ length: 27 }, (_, index) => String(index + 4))],
      optionLabels: Object.fromEntries([
        ["-1", "Auto"],
        ...Array.from({ length: 27 }, (_, index) => {
          const seconds = String(index + 4);
          return [seconds, `${seconds} seconds`];
        }),
      ]),
      optionsByParam: {
        param: "model",
        values: {
          [SEEDANCE_MODELS["Seedance 2.5"]]: ["-1", ...Array.from({ length: 27 }, (_, index) => String(index + 4))],
          [SEEDANCE_MODELS["Seedance 2.0"]]: ["-1", ...Array.from({ length: 12 }, (_, index) => String(index + 4))],
          [SEEDANCE_MODELS["Seedance 2.0 Fast"]]: ["-1", ...Array.from({ length: 12 }, (_, index) => String(index + 4))],
          [SEEDANCE_MODELS["Seedance 2.0 Mini"]]: ["-1", ...Array.from({ length: 12 }, (_, index) => String(index + 4))],
        },
      },
      default: "5",
      disabledWhen: { param: "omni_reference_task_type", value: "edit" },
    },
    {
      key: "ratio",
      label: "Aspect ratio",
      kind: "select",
      options: ["adaptive", "16:9", "4:3", "1:1", "3:4", "9:16", "21:9"],
      optionLabels: { adaptive: "Adaptive" },
      default: "adaptive",
    },
    {
      key: "resolution",
      label: "Resolution",
      kind: "select",
      options: ["480p", "720p", "1080p", "720p-sr", "720p-esr", "1080p-sr", "1080p-esr", "1080p-esr-60fps", "1440p-sr", "1440p-esr", "4k-esr"],
      optionLabels: { "1080p-esr-60fps": "1080p-esr & 60fps" },
      optionGroups: [
        { label: "Native", options: ["480p", "720p", "1080p"] },
        { label: "Enhanced (upscaled, costs more)", options: ["720p-sr", "720p-esr", "1080p-sr", "1080p-esr", "1080p-esr-60fps", "1440p-sr", "1440p-esr", "4k-esr"] },
      ],
      optionsByParam: {
        param: "model",
        values: {
          [SEEDANCE_MODELS["Seedance 2.5"]]: ["480p", "720p", "1080p", "720p-sr", "720p-esr", "1080p-sr", "1080p-esr", "1080p-esr-60fps", "1440p-sr", "1440p-esr", "4k-esr"],
          [SEEDANCE_MODELS["Seedance 2.0"]]: ["480p", "720p"],
          [SEEDANCE_MODELS["Seedance 2.0 Fast"]]: ["480p", "720p"],
          [SEEDANCE_MODELS["Seedance 2.0 Mini"]]: ["480p", "720p"],
        },
      },
      default: "720p",
      disabledWhen: { param: "draft", value: true },
      helperText: "4k-esr is enhanced from 1080p, not native 4K.",
    },
    { key: "generate_audio", label: "Generate audio", kind: "toggle", default: true },
    { key: "watermark", label: "Watermark", kind: "toggle", default: false },
    { key: "return_last_frame", label: "Return last frame", kind: "toggle", default: false },
    {
      key: "omni_reference_task_type",
      label: "Reference task",
      kind: "select",
      options: ["auto", "reference", "edit", "extend"],
      optionLabels: { auto: "Auto", reference: "Reference", edit: "Edit", extend: "Extend" },
      default: "auto",
      visibleWhen: { param: "task", value: "reference-to-video" },
    },
    {
      key: "draft",
      label: "Draft preview",
      kind: "toggle",
      default: false,
      visibleWhen: { param: "model", value: SEEDANCE_MODELS["Seedance 2.5"] },
      helperText: "Draft: renders at 480p, can be finished at 1080p later",
    },
    {
      key: "output_format",
      label: "Output format",
      kind: "select",
      options: ["mp4", "mov"],
      default: "mp4",
      visibleWhen: { param: "model", value: SEEDANCE_MODELS["Seedance 2.5"] },
    },
    {
      key: "bitrate_mode",
      label: "Bitrate mode",
      kind: "select",
      options: ["standard", "high"],
      optionLabels: { standard: "Standard", high: "High" },
      default: "standard",
    },
    {
      key: "variations",
      label: "Variations",
      kind: "select",
      options: ["1", "2", "3", "4"],
      default: "1",
      helperText: "Each variation is a separate paid generation.",
    },
  ],
  execute: async ({ inputs, params, log, signal }) => {
    const model = String(params.model ?? "");
    const task = String(params.task ?? "");
    if (model !== SEEDANCE_MODELS["Seedance 2.5"] || !["text-to-video", "image-to-video"].includes(task)) {
      throw new Error("Atlas Cloud integration currently supports Seedance 2.5 Text to video and Image to video only.");
    }

    const request = buildSeedanceRequest({ params }, inputs);
    const variations = request.variations;
    const outputs: Record<string, string> = {};
    for (let index = 0; index < variations; index++) {
      log(`Generating variation ${index + 1} of ${variations}`);
      const videoUrl = await callAtlasVideo("/api/atlas/seedance", "Seedance", request.body, log, signal);
      outputs[index === 0 ? "video" : `variation_${index + 1}`] = videoUrl;
    }
    return outputs;
  },
};
const klingVideo: NodeDef = {
  ...videoPlaceholder("video/kling", "Kling"),
  integration: undefined,
  autoPrompt: true,
  inputs: {
    prompt: "text",
    image: "image",
    middle_images: "image",
    last_image: "image",
    end_image: "image",
    reference_images: "image",
    video: "video",
    reference_video_1: "video",
    reference_video_2: "video",
    reference_video_3: "video",
    reference_video_4: "video",
    reference_video_5: "video",
  },
  params: [
    {
      key: "model",
      label: "Model",
      kind: "select",
      options: Object.values(KLING_MODELS),
      optionLabels: Object.fromEntries(Object.entries(KLING_MODELS).map(([label, value]) => [value, label])),
      default: KLING_DEFAULTS.model,
    },
    {
      key: "task",
      label: "Task",
      kind: "select",
      options: Object.values(KLING_TASKS),
      optionLabels: Object.fromEntries(Object.entries(KLING_TASKS).map(([label, value]) => [value, label])),
      optionsByParam: {
        param: "model",
        values: {
          [KLING_MODELS["Kling 4.0"]]: Object.values(KLING_TASKS).filter((task) => task !== KLING_TASKS["Motion control"]),
          [KLING_MODELS["Kling V3.0 Pro"]]: [KLING_TASKS["Text to video"], KLING_TASKS["Image to video"]],
          [KLING_MODELS["Kling V3.0 Std"]]: [KLING_TASKS["Text to video"], KLING_TASKS["Image to video"]],
          [KLING_MODELS["Kling 2.6 Pro Motion Control"]]: [KLING_TASKS["Motion control"]],
        },
      },
      default: KLING_DEFAULTS.task as string,
    },
    {
      key: "duration",
      label: "Duration",
      kind: "select",
      options: Array.from({ length: 28 }, (_, index) => String(index + 3)),
      optionsByParam: {
        param: "model",
        values: {
          [KLING_MODELS["Kling 4.0"]]: Array.from({ length: 28 }, (_, index) => String(index + 3)),
          [KLING_MODELS["Kling V3.0 Pro"]]: Array.from({ length: 13 }, (_, index) => String(index + 3)),
          [KLING_MODELS["Kling V3.0 Std"]]: Array.from({ length: 13 }, (_, index) => String(index + 3)),
        },
      },
      default: KLING_DEFAULTS.duration as string,
    },
    {
      key: "aspect_ratio",
      label: "Aspect ratio",
      kind: "select",
      options: ["16:9", "9:16", "1:1", "21:9"],
      default: KLING_DEFAULTS.aspect_ratio as string,
    },
    {
      key: "resolution",
      label: "Resolution",
      kind: "select",
      options: ["720p", "1080p", "1080p-esr", "2k-esr", "4k-esr"],
      optionGroups: [
        { label: "Native", options: ["720p", "1080p"] },
        { label: "Enhanced (upscaled, costs more)", options: ["1080p-esr", "2k-esr", "4k-esr"] },
      ],
      default: KLING_DEFAULTS.resolution as string,
    },
    { key: "sound", label: "Generate sound", kind: "toggle", default: KLING_DEFAULTS.sound },
    { key: "character_orientation", label: "Character orientation", kind: "select", options: ["image", "video"], optionLabels: { image: "Follow image (3–10s)", video: "Follow motion video (3–30s)" }, default: "image" },
    { key: "keep_original_audio", label: "Keep motion video audio", kind: "toggle", default: true },
  ],
  execute: async ({ inputs, params, log, signal }) => {
    const request = buildKlingRequest({ params }, inputs);
    log(`Submitting ${request.model} to Atlas Cloud.`);
    return { video: await callAtlasVideo("/api/atlas/kling", "Kling", request.body, log, signal) };
  },
};
const veoVideo: NodeDef = {
  ...videoPlaceholder("video/veo", "Veo"),
  integration: undefined,
  inputs: {
    prompt: "text",
    first_frame: "image",
    last_frame: "image",
    ingredient_1: "image",
    ingredient_2: "image",
    ingredient_3: "image",
  },
  conditionalInputs: {
    first_frame: { param: "task", value: "image-to-video" },
    last_frame: { param: "task", value: "image-to-video" },
    ingredient_1: { param: "task", value: "reference-to-video" },
    ingredient_2: { param: "task", value: "reference-to-video" },
    ingredient_3: { param: "task", value: "reference-to-video" },
  },
  params: [
    {
      key: "model",
      label: "Model",
      kind: "select",
      options: Object.values(VEO_MODELS),
      optionLabels: Object.fromEntries(Object.entries(VEO_MODELS).map(([label, value]) => [value, label])),
      default: VEO_MODELS["Veo 3.1"],
    },
    {
      key: "task",
      label: "Task",
      kind: "select",
      options: ["text-to-video", "image-to-video", "reference-to-video"],
      optionLabels: {
        "text-to-video": "Text to video",
        "image-to-video": "Image to video",
        "reference-to-video": "Ingredients to video",
      },
      optionsByParam: {
        param: "model",
        values: {
          [VEO_MODELS["Veo 3.1"]]: ["text-to-video", "image-to-video", "reference-to-video"],
          [VEO_MODELS["Veo 3.1 Fast"]]: ["text-to-video", "image-to-video"],
          [VEO_MODELS["Veo 3.1 Lite"]]: ["text-to-video", "image-to-video"],
        },
      },
      default: "text-to-video",
    },
    {
      key: "duration",
      label: "Duration",
      kind: "select",
      options: ["4", "6", "8"],
      optionLabels: { "4": "4 seconds", "6": "6 seconds", "8": "8 seconds" },
      default: "8",
    },
    {
      key: "aspect_ratio",
      label: "Aspect ratio",
      kind: "select",
      options: ["16:9", "9:16"],
      default: "16:9",
    },
    {
      key: "resolution",
      label: "Resolution",
      kind: "select",
      options: ["720p", "1080p"],
      optionsByParam: {
        param: "model",
        values: {
          [VEO_MODELS["Veo 3.1"]]: ["720p", "1080p", "4K"],
          [VEO_MODELS["Veo 3.1 Fast"]]: ["720p", "1080p", "4K"],
          [VEO_MODELS["Veo 3.1 Lite"]]: ["720p", "1080p"],
        },
      },
      default: "1080p",
    },
    {
      key: "seed",
      label: "Seed",
      kind: "number",
      default: "",
    },
    {
      key: "count",
      label: "Count",
      kind: "select",
      options: ["1", "2", "3", "4"],
      default: "1",
    },
    {
      key: "generate_audio",
      label: "Generate audio",
      kind: "toggle",
      default: true,
    },
  ],
  execute: async ({ inputs, params, log, signal }) => {
    const request = buildVeoRequest({ params }, inputs);
    const outputs: Record<string, string> = {};
    for (let index = 0; index < request.count; index++) {
      log(`Generating Veo variation ${index + 1} of ${request.count}`);
      const body: Record<string, unknown> = { model: request.model, ...request.body };
      if (typeof body.seed === "number" && body.seed >= 0) body.seed += index;
      const videoUrl = await callAtlasVideo("/api/atlas/google-video", "Veo", body, log, signal);
      outputs[index === 0 ? "video" : `variation_${index + 1}`] = videoUrl;
    }
    return outputs;
  },
};
const googleOmniVideo: NodeDef = {
  ...videoPlaceholder("video/google-omni", "Gemini Omni"),
  integration: undefined,
  inputs: {
    prompt: "text",
    image: "image",
    last_image: "image",
    reference_images: "image",
    reference_video_1: "video",
    reference_video_2: "video",
    reference_video_3: "video",
    video: "video",
  },
  params: [
    {
      key: "model",
      label: "Model",
      kind: "select",
      options: Object.values(OMNI_MODELS),
      optionLabels: Object.fromEntries(Object.entries(OMNI_MODELS).map(([label, value]) => [value, label])),
      default: OMNI_DEFAULTS.model,
    },
    {
      key: "task",
      label: "Task",
      kind: "select",
      options: Object.values(OMNI_TASKS),
      optionLabels: Object.fromEntries(Object.entries(OMNI_TASKS).map(([label, value]) => [value, label])),
      optionsByParam: {
        param: "model",
        values: {
          [OMNI_MODELS["Gemini Omni Flash (original)"]]: Object.values(OMNI_TASKS)
            .filter((task) => task !== OMNI_TASKS["Extend video"]),
        },
      },
      default: OMNI_DEFAULTS.task as string,
    },
    {
      key: "duration",
      label: "Duration",
      kind: "select",
      options: Array.from({ length: 13 }, (_, index) => String(index + 3)),
      default: OMNI_DEFAULTS.duration as string,
    },
    {
      key: "aspect_ratio",
      label: "Aspect ratio",
      kind: "select",
      options: ["16:9", "9:16"],
      default: OMNI_DEFAULTS.aspect_ratio as string,
    },
    {
      key: "resolution",
      label: "Resolution",
      kind: "select",
      options: ["360p", "720p", "1080p", "4k"],
      optionLabels: {
        "360p": "360p draft, fast and cheap, for previewing a shot",
        "1080p": "1080p (upscaled from native frames)",
        "4k": "4k (upscaled from native frames)",
      },
      optionsByParam: {
        param: "model",
        values: {
          [OMNI_MODELS["Gemini Omni Flash (original)"]]: ["720p"],
        },
      },
      default: OMNI_DEFAULTS.resolution as string,
    },
    {
      key: "thinking_level",
      label: "Thinking level",
      kind: "select",
      options: ["low", "default", "high"],
      optionLabels: { low: "Low", default: "Default", high: "High" },
      default: OMNI_DEFAULTS.thinking_level as string,
      helperText: "Higher can improve complex prompts but is slower.",
    },
    {
      key: "seed",
      label: "Seed",
      kind: "number",
      default: OMNI_DEFAULTS.seed as number,
      helperText: "With several variations, each run uses seed + its index so results differ.",
    },
    {
      key: "variations",
      label: "Variations",
      kind: "select",
      options: ["1", "2", "3", "4"],
      default: OMNI_DEFAULTS.variations as string,
      helperText: "Each variation is a separate paid generation.",
    },
  ],
  execute: async ({ inputs, params, log, signal }) => {
    const request = buildOmniRequest({ params }, inputs);
    const variations = Number(request.body.variations ?? 1);
    const body = Object.fromEntries(Object.entries(request.body).filter(([key]) => key !== "variations"));
    const outputs: Record<string, string> = {};
    for (let index = 0; index < variations; index++) {
      log(`Generating Gemini Omni variation ${index + 1} of ${variations}`);
      const requestBody: Record<string, unknown> = { model: request.model, ...body };
      if (typeof requestBody.seed === "number" && requestBody.seed >= 0) requestBody.seed += index;
      const videoUrl = await callAtlasVideo("/api/atlas/google-video", "Gemini Omni", requestBody, log, signal);
      outputs[index === 0 ? "video" : `variation_${index + 1}`] = videoUrl;
    }
    return outputs;
  },
};

const wanVideo: NodeDef = {
  type: WAN_NODE_TYPE,
  label: "Wan 3.0",
  category: "Video",
  autoPrompt: true,
  inputs: {
    prompt: "text",
    image: "image",
    last_image: "image",
    ...Object.fromEntries(Array.from({ length: 10 }, (_, index) => [`reference_image_${index + 1}`, "image" as const])),
    ...Object.fromEntries(Array.from({ length: 5 }, (_, index) => [`reference_video_${index + 1}`, "video" as const])),
    ...Object.fromEntries(Array.from({ length: 5 }, (_, index) => [`reference_audio_${index + 1}`, "audio" as const])),
  },
  conditionalInputs: {
    image: { param: "task", value: "image-to-video" },
    last_image: { param: "task", value: "image-to-video" },
    ...Object.fromEntries(Array.from({ length: 10 }, (_, index) => [
      `reference_image_${index + 1}`,
      { param: "task", value: "reference-to-video" } as const,
    ])),
    ...Object.fromEntries(
      Array.from({ length: 5 }, (_, index) => [`reference_video_${index + 1}`, { param: "task", value: "reference-to-video" } as const])
    ),
    ...Object.fromEntries(
      Array.from({ length: 5 }, (_, index) => [`reference_audio_${index + 1}`, { param: "task", value: "reference-to-video" } as const])
    ),
  },
  outputs: { video: "video" },
  params: Object.entries(WAN_DEFAULTS).map(([key, value]) => ({
    key,
    label: key.replaceAll("_", " "),
    kind: "text" as const,
    default: value,
  })),
  execute: (ctx) => executeWorkflowAtlas("wan", ctx),
};

const miniMaxVideo: NodeDef = {
  type: MINIMAX_NODE_TYPE,
  label: "MiniMax H3",
  category: "Video",
  autoPrompt: true,
  inputs: {
    prompt: "text",
    image: "image",
    end_image: "image",
    references: "image",
    ...Object.fromEntries(Array.from({ length: 5 }, (_, index) => [`reference_video_${index + 1}`, "video" as const])),
    ...Object.fromEntries(Array.from({ length: 5 }, (_, index) => [`reference_audio_${index + 1}`, "audio" as const])),
  },
  conditionalInputs: {
    image: { param: "task", value: "image-to-video" },
    end_image: { param: "task", value: "image-to-video" },
    references: { param: "task", value: "reference-to-video" },
    ...Object.fromEntries(Array.from({ length: 5 }, (_, index) => [
      `reference_video_${index + 1}`,
      { param: "task", value: "reference-to-video" } as const,
    ])),
    ...Object.fromEntries(Array.from({ length: 5 }, (_, index) => [
      `reference_audio_${index + 1}`,
      { param: "task", value: "reference-to-video" } as const,
    ])),
  },
  outputs: { video: "video" },
  params: Object.entries(MINIMAX_DEFAULTS).map(([key, value]) => ({
    key,
    label: key.replaceAll("_", " "),
    kind: "text" as const,
    default: value,
  })),
  execute: (ctx) => executeWorkflowAtlas("minimax", ctx),
};

const flux3Image: NodeDef = {
  type: FLUX3_NODE_TYPE,
  label: "FLUX 3 Image",
  category: "fal",
  autoPrompt: true,
  inputs: { prompt: "text", reference_images: "image" },
  conditionalInputs: { reference_images: { param: "task", value: "edit" } },
  outputs: { image: "image" },
  params: Object.entries(FLUX3_DEFAULTS).map(([key, value]) => ({
    key,
    label: key.replaceAll("_", " "),
    kind: "text" as const,
    default: value,
  })),
  execute: (ctx) => executeWorkflowAtlas("flux-image", ctx),
};

const flux3Video: NodeDef = {
  type: FLUX3_VIDEO_NODE_TYPE,
  label: "FLUX 3 Video",
  category: "fal",
  autoPrompt: true,
  inputs: {
    prompt: "text",
    image: "image",
    start_image: "image",
    end_image: "image",
    extend_video: "video",
    edit_video: "video",
    ...Object.fromEntries(Array.from({ length: 10 }, (_, index) => [`keyframe_${index + 1}`, "image" as const])),
  },
  conditionalInputs: {
    image: { param: "task", value: "image-to-video" },
    start_image: { param: "task", value: "first-last-frame-to-video" },
    end_image: { param: "task", value: "first-last-frame-to-video" },
    extend_video: { param: "task", value: "extend-video" },
    edit_video: { param: "task", value: "edit-video" },
    ...Object.fromEntries(Array.from({ length: 10 }, (_, index) => [
      `keyframe_${index + 1}`,
      { param: "task", value: "keyframes-to-video" },
    ])),
  },
  outputs: { video: "video" },
  params: Object.entries(FLUX3_VIDEO_DEFAULTS).map(([key, value]) => ({
    key,
    label: key.replaceAll("_", " "),
    kind: "text" as const,
    default: value,
  })),
  execute: (ctx) => executeWorkflowAtlas("flux-video", ctx),
};

function audioNode(kind: AtlasAudioKind, label: string): NodeDef {
  return {
    type: ATLAS_AUDIO_NODE_TYPES[kind], label, category: "Audio",
    inputs: { prompt: "text" },
    outputs: kind === "music" ? { audio: "audio", audio_2: "audio" } : { audio: "audio" },
    params: [
      { key: "prompt", label: kind === "voice" ? "Voice direction and text" : "Prompt", kind: "textarea", default: "" },
      ...(kind === "effects" ? [
        { key: "duration", label: "Duration (1–30 seconds)", kind: "number" as const, default: 5 },
        { key: "loop", label: "Seamless loop", kind: "toggle" as const, default: false },
      ] : []),
      ...(kind === "music" ? [
        { key: "instrumental", label: "Instrumental", kind: "toggle" as const, default: false },
        { key: "custom", label: "Custom lyrics / style", kind: "toggle" as const, default: false,
          helperText: "In custom mode the prompt is lyrics, not a description." },
        { key: "style", label: "Style", kind: "text" as const, default: "", visibleWhen: { param: "custom", value: true } },
        { key: "title", label: "Song title", kind: "text" as const, default: "", visibleWhen: { param: "custom", value: true } },
        { key: "duration", label: "Target duration (10–360 seconds)", kind: "number" as const, default: 120, visibleWhen: { param: "custom", value: true } },
      ] : []),
    ],
    execute: (ctx) => executeAtlasAudio(kind, ctx),
  };
}

export const registry: Record<string, NodeDef> = Object.fromEntries(
  [
    prompt, number, image, videoInput, storyboardScript, storyboardShotBreakdown, storyboardFrames, storyboardShot, storyboardSheetBoard, storyboardSheetImage, storyboardPanelSplitter, storyboardCharacterReview, storyboardLocationReview, storyboardHero, storyboardSheet, storyboardTurnaround, storyboardTurnaroundVideo, storyboardLocationHero, storyboardLocationSheet, storyboardLocationVideo, promptAssistant, falModel, nanoBanana, geminiImage, gptImage,
    seedanceVideo, klingVideo, veoVideo, googleOmniVideo, wanVideo, miniMaxVideo, flux3Image, flux3Video,
    vfxExtractFrame, vfxLightingReference, vfxVideoRefine, preview, ...commercialDefinitions,
    audioNode("effects", "Sound effects · Atlas"), audioNode("music", "Music · Atlas"), audioNode("voice", "Voice and narration · Atlas"),
  ].map((d) => [d.type, d])
);
