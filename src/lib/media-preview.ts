import type { PortType } from "./types";
import { VFX_VIDEO_REFINE_NODE_TYPE } from "./vfx-relight";

export type PreviewMediaType = "image" | "video" | "audio";

export function previewMediaType(value: unknown, declaredType?: PortType): PreviewMediaType | null {
  if (typeof value !== "string" || !value) return null;
  if (declaredType === "image" || declaredType === "video" || declaredType === "audio") return declaredType;
  if (/^data:audio\//i.test(value) || /\.(mp3|wav|ogg|m4a)([?#]|$)/i.test(value)) return "audio";
  if (/^data:video\//i.test(value) || /\.(mp4|webm|mov)([?#]|$)/i.test(value)) return "video";
  if (/^data:image\//i.test(value) || /\.(png|jpe?g|webp|gif)([?#]|$)/i.test(value)) return "image";
  return null;
}

export function outputPreviewType(
  outputName: string,
  outputs: Record<string, PortType>,
  previewInputType?: PortType,
): PortType | undefined {
  if (outputName === "media") return previewInputType;
  if (outputName in outputs) return outputs[outputName];
  if (/^variation_\d+$/.test(outputName) && outputs.video === "video") return "video";
  if (/^audio_\d+$/.test(outputName) && outputs.audio === "audio") return "audio";
  return undefined;
}

export function isAtlasVideoNode(type: string): boolean {
  return [
    "video/wan-3.0", "video/minimax-h3", "video/flux-3", "video/seedance",
    "video/kling", "video/veo", "video/google-omni", VFX_VIDEO_REFINE_NODE_TYPE,
  ].includes(type);
}
