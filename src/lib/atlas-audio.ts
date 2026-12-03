export const ATLAS_AUDIO_MODELS = {
  effects: "elevenlabs/sfx-v3/text-to-sound-effects",
  music: "suno/chirp-v6",
  voice: "bytedance/seed-audio-1.0",
} as const;

export type AtlasAudioKind = keyof typeof ATLAS_AUDIO_MODELS;
export const ATLAS_AUDIO_NODE_TYPES: Record<AtlasAudioKind, string> = {
  effects: "audio/atlas-effects",
  music: "audio/atlas-music",
  voice: "audio/atlas-voice",
};

export function workflowAudioAssetId(workflowId: string, nodeId: string, port: string, predictionId: string): string {
  if (!workflowId || !nodeId || !/^audio(?:_\d+)?$/.test(port) || !/^[a-zA-Z0-9_-]{1,200}$/.test(predictionId)) {
    throw new Error("Audio output requires a workflow, node, port and valid Atlas job ID.");
  }
  return `workflow-output:${workflowId}:${nodeId}:${port}:audio-job:${predictionId}`;
}

export function audioRequest(kind: AtlasAudioKind, params: Record<string, unknown>, input?: unknown): Record<string, unknown> {
  const prompt = typeof input === "string" ? input : String(params.prompt ?? "");
  const request: Record<string, unknown> = kind === "effects"
    ? { model: ATLAS_AUDIO_MODELS.effects, prompt, duration: Number(params.duration ?? 5),
      loop: params.loop === true, output_format: "mp3" }
    : kind === "music"
      ? { model: ATLAS_AUDIO_MODELS.music, prompt, custom: params.custom === true,
        instrumental: params.instrumental === true,
        ...(params.custom === true ? {
          style: String(params.style ?? ""),
          title: String(params.title ?? ""),
          duration: Number(params.duration ?? 120),
        } : {}) }
      : { model: ATLAS_AUDIO_MODELS.voice, text: prompt, format: "mp3" };
  const errors = validateAtlasAudioRequest(request);
  if (errors.length) throw new Error(errors.join(" "));
  return request;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function validateAtlasAudioRequest(value: unknown): string[] {
  if (!isRecord(value)) return ["Audio request must be an object."];
  const errors: string[] = [];
  const model = value.model;
  const allowed = model === ATLAS_AUDIO_MODELS.effects
    ? ["model", "prompt", "duration", "loop", "prompt_influence", "output_format"]
    : model === ATLAS_AUDIO_MODELS.music
      ? ["model", "prompt", "custom", "instrumental", "title", "style", "duration"]
      : model === ATLAS_AUDIO_MODELS.voice
        ? ["model", "text", "format", "sample_rate", "pitch_rate", "speech_rate", "loudness_rate"]
        : [];
  if (!allowed.length) return ["Choose a supported Atlas audio model."];
  if (Object.keys(value).some((key) => !allowed.includes(key))) errors.push("Audio request contains unsupported fields.");

  const stringField = (key: string, required: boolean, maximum?: number) => {
    const field = value[key];
    if (field === undefined && !required) return;
    if (typeof field !== "string" || (required && !field.trim()) || (maximum !== undefined && field.length > maximum)) {
      errors.push(`${key} must be ${required ? "a non-empty" : "a"} string${maximum ? ` of at most ${maximum} characters` : ""}.`);
    }
  };
  const booleanField = (key: string) => {
    if (value[key] !== undefined && typeof value[key] !== "boolean") errors.push(`${key} must be true or false.`);
  };
  const numberField = (key: string, min: number, max: number, integer = true) => {
    const field = value[key];
    if (field !== undefined && (typeof field !== "number" || !Number.isFinite(field)
      || (integer && !Number.isInteger(field)) || field < min || field > max)) {
      errors.push(`${key} must be ${integer ? "an integer" : "a number"} between ${min} and ${max}.`);
    }
  };

  if (model === ATLAS_AUDIO_MODELS.effects) {
    stringField("prompt", true, 2000);
    numberField("duration", 1, 30);
    numberField("prompt_influence", 0, 1, false);
    booleanField("loop");
    if (value.output_format !== undefined && !["mp3", "wav"].includes(String(value.output_format))) {
      errors.push("output_format must be mp3 or wav.");
    }
  } else if (model === ATLAS_AUDIO_MODELS.music) {
    booleanField("custom");
    booleanField("instrumental");
    stringField("prompt", !(value.custom === true && value.instrumental === true), 3000);
    stringField("title", false);
    stringField("style", false);
    numberField("duration", 10, 360);
    if (value.custom !== true && ["title", "style", "duration"].some((key) => value[key] !== undefined)) {
      errors.push("Title, style and duration require custom music mode.");
    }
  } else {
    stringField("text", true);
    if (value.format !== undefined && !["mp3", "wav", "ogg_opus"].includes(String(value.format))) {
      errors.push("format must be mp3, wav or ogg_opus.");
    }
    if (value.sample_rate !== undefined && ![8000, 16000, 24000, 32000, 44100, 48000].includes(value.sample_rate as number)) {
      errors.push("Choose a supported sample rate.");
    }
    numberField("pitch_rate", -12, 12);
    numberField("speech_rate", -50, 100);
    numberField("loudness_rate", -50, 100);
  }
  return errors;
}
