"use client";
import { createContext, Fragment, useContext, useEffect, useState, useSyncExternalStore } from "react";
import { Handle, NodeResizeControl, Position, useEdges, useNodesData, useReactFlow, type NodeProps } from "@xyflow/react";
import { registry, PORT_COLORS } from "@/lib/registry";
import {
  addFileToEditorUploads,
  getEditorUploadVersion,
  isEditorUploadSourceSent,
  openEditorUploads,
  subscribeToEditorUploadChanges,
} from "@/lib/editor-upload-bridge";
import { SEEDANCE_MODELS, SEEDANCE_RATES } from "@/lib/seedance";
import { VEO_RATES } from "@/lib/veo";
import { normalizeOmniParams, OMNI_DEFAULTS, OMNI_MODELS, OMNI_RATES, OMNI_TASKS } from "@/lib/omni";
import { KLING_DEFAULTS, KLING_MODELS, KLING_RATES, KLING_TASKS } from "@/lib/kling";
import { WAN_NODE_TYPE } from "@/lib/wan";
import { FLUX3_NODE_TYPE } from "@/lib/flux3";
import Flux3NodeControls from "@/components/Flux3NodeControls";
import Flux3VideoNodeControls from "@/components/Flux3VideoNodeControls";
import { FLUX3_VIDEO_NODE_TYPE } from "@/lib/flux3-video";
import WanNodeControls from "@/components/WanNodeControls";
import { MINIMAX_NODE_TYPE } from "@/lib/minimax";
import MiniMaxNodeControls from "@/components/MiniMaxNodeControls";
import { isAtlasVideoNode, outputPreviewType, previewMediaType } from "@/lib/media-preview";
import { VFX_LIGHTING_REFERENCE_NODE_TYPE, VFX_VIDEO_REFINE_NODE_TYPE } from "@/lib/vfx-relight";
import { uploadWanMedia } from "@/lib/wan-api";
import { usePlayableVideo } from "@/lib/use-playable-video";
import type { PortType } from "@/lib/types";
import { OLLAMA_PROMPT_CONTEXT_MAX_LENGTH, type OllamaPromptContextInput } from "@/lib/ollama-chat";
import { findPromptAssistantTargets, promptAssistantTargetContext } from "@/lib/prompt-assistant-profiles";
import { CAMERA_TRACK_JSON_EXAMPLE } from "@/lib/camera-guide";
import StoryboardScriptNode from "@/components/StoryboardScriptNode";
import StoryboardShotBreakdownNode from "@/components/StoryboardShotBreakdownNode";
import StoryboardCharacterReviewNode from "@/components/StoryboardCharacterReviewNode";
import StoryboardLocationReviewNode from "@/components/StoryboardLocationReviewNode";
import StoryboardHeroNode from "@/components/StoryboardHeroNode";
import StoryboardFramesNode from "@/components/StoryboardFramesNode";
import StoryboardShotNode from "@/components/StoryboardShotNode";
import { StoryboardSheetNode, StoryboardSheetImageNode } from "@/components/StoryboardSheetNode";
import StoryboardPanelSplitterNode from "@/components/StoryboardPanelSplitterNode";
import StoryboardReferenceSheetNode from "@/components/StoryboardReferenceSheetNode";
import StoryboardTurnaroundVideoNode from "@/components/StoryboardTurnaroundVideoNode";
import { WorkflowPortContext, verticalPortOffset } from "@/components/WorkflowPortContext";
import CommercialNode from "@/components/CommercialNode";
import { isCommercialType } from "@/lib/commercial";
import { workflowAudioAssetId } from "@/lib/atlas-audio";

export const WorkflowRunContext = createContext<{
  runNode: (nodeId: string) => void;
  isRunning: boolean;
  lowSettingsNodeIds: string[];
  openEditor: () => void;
  openPromptChat: (context: OllamaPromptContextInput) => void;
  sendCharacterSheet: (nodeId: string, sourceUrl: string) => Promise<void>;
  analyzeStoryboardScript: (nodeId: string, locationsOnly?: boolean) => void;
  generateLocationDescription: (nodeId: string, locationId: string) => Promise<void>;
  generateStoryboard2Shots: (nodeId: string) => Promise<void>;
  generateStoryboard2Hero: (nodeId: string) => Promise<void>;
  generateStoryboard2Shot: (nodeId: string) => Promise<void>;
  generateStoryboard2AllShots: (nodeId: string) => Promise<void>;
  generateStoryboard2SheetBoard: (nodeId: string) => Promise<void>;
  generateStoryboard2Sheet: (nodeId: string) => Promise<void>;
  generateStoryboard2TurnaroundVideo: (nodeId: string) => Promise<void>;
  loadStoryboard2Hero: (assetId: string) => Promise<File>;
  saveStoryboardPanel: (file: File, width: number, height: number) => Promise<string>;
  loadStoryboard2Video: (assetId: string) => Promise<File>;
  saveCommercialReference: (file: File) => Promise<string>;
  generateCommercialImage: (nodeId: string) => Promise<void>;
  resumeAudio: (nodeId: string) => Promise<void>;
  clearAudioWarning: (nodeId: string) => void;
  workflowId: string;
  mediaEpoch: number;
  projectKey: string;
  workflowKey: string;
  vertical: boolean;
} | null>(null);

const PROMPT_CONTEXT_IMAGE_INPUTS = {
  first_frame: "First frame",
  last_frame: "Last frame",
  reference_images: "Reference images",
} as const;

export function mediaFileType(blob: Blob, sourceUrl: string) {
  const extensions: Record<string, { type: string; extension: string }> = {
    "image/png": { type: "image/png", extension: "png" },
    "image/jpeg": { type: "image/jpeg", extension: "jpg" },
    "image/webp": { type: "image/webp", extension: "webp" },
    "image/gif": { type: "image/gif", extension: "gif" },
    "video/mp4": { type: "video/mp4", extension: "mp4" },
    "video/webm": { type: "video/webm", extension: "webm" },
    "video/quicktime": { type: "video/quicktime", extension: "mov" },
  };
  const contentType = blob.type.split(";")[0].trim().toLowerCase();
  if (extensions[contentType]) return extensions[contentType];
  const match = /\.(png|jpe?g|webp|gif|mp4|webm|mov)(?:$|[?#])/i.exec(sourceUrl);
  if (!match) throw new Error("The media type could not be determined.");
  const extension = match[1].toLowerCase();
  const type = extension === "jpg" || extension === "jpeg" ? "image/jpeg"
    : extension === "png" ? "image/png"
      : extension === "webp" ? "image/webp"
        : extension === "gif" ? "image/gif"
          : extension === "mp4" ? "video/mp4"
            : extension === "webm" ? "video/webm" : "video/quicktime";
  return { type, extension: extension === "jpeg" ? "jpg" : extension };
}

async function readMediaBlob(response: Response) {
  const contentLength = Number(response.headers.get("content-length"));
  if (Number.isFinite(contentLength) && contentLength > 512 * 1024 * 1024) {
    throw new Error("Media files must be 512 MB or smaller.");
  }
  if (!response.body) {
    const blob = await response.blob();
    if (blob.size > 512 * 1024 * 1024) throw new Error("Media files must be 512 MB or smaller.");
    return blob;
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > 512 * 1024 * 1024) {
        await reader.cancel();
        throw new Error("Media files must be 512 MB or smaller.");
      }
      const chunk = new Uint8Array(value.byteLength);
      chunk.set(value);
      chunks.push(chunk);
    }
  } finally {
    reader.releaseLock();
  }
  return new Blob(chunks, { type: response.headers.get("content-type") ?? "" });
}

export async function resolveMediaBlob(sourceUrl: string, signal?: AbortSignal) {
  const protocol = new URL(sourceUrl, window.location.href).protocol;
  if (protocol !== "blob:" && protocol !== "data:" && protocol !== "http:" && protocol !== "https:") {
    throw new Error("Only data, blob, HTTP, and HTTPS media URLs can be sent.");
  }

  if (protocol !== "http:" && protocol !== "https:") {
    const response = await fetch(sourceUrl, { signal });
    if (!response.ok) throw new Error(`Could not read the media (${response.status}).`);
    return readMediaBlob(response);
  }

  let response: Response;
  try {
    response = await fetch(sourceUrl, { signal });
  } catch (error) {
    if (signal?.aborted) throw error;
    response = await fetch("/api/media/download", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ url: sourceUrl }),
      signal,
    });
  }
  if (!response.ok) {
    let reason = `The media source returned HTTP ${response.status}.`;
    if (response.url.endsWith("/api/media/download")) {
      try {
        const payload: unknown = await response.json();
        if (typeof payload === "object" && payload !== null
          && "error" in payload && typeof payload.error === "string") reason = payload.error;
      } catch {
        // Keep the status-based message if the server response isn't JSON.
      }
    }
    throw new Error(reason);
  }
  return readMediaBlob(response);
}

function CharacterSheetSendAction({ nodeId, sourceUrl }: { nodeId: string; sourceUrl: string }) {
  const runControl = useContext(WorkflowRunContext);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  return (
    <div className="ff-media-send">
      <button type="button" className="ff-download nodrag" disabled={sending || !runControl}
        onClick={(event) => {
          event.stopPropagation();
          setSending(true);
          setError("");
          void runControl?.sendCharacterSheet(nodeId, sourceUrl).catch((caught: unknown) => {
            setError(caught instanceof Error ? caught.message : "Could not send this character sheet.");
          }).finally(() => setSending(false));
        }}>
        {sending ? "Sending…" : "Send to Storyboard"}
      </button>
      {error && <span className="ff-media-send-error" role="alert">{error}</span>}
    </div>
  );
}

function createMediaFileName(label: string, extension: string) {
  const now = new Date();
  const date = [
    now.getFullYear(),
    String(now.getMonth() + 1).padStart(2, "0"),
    String(now.getDate()).padStart(2, "0"),
  ].join("");
  const time = [
    String(now.getHours()).padStart(2, "0"),
    String(now.getMinutes()).padStart(2, "0"),
    String(now.getSeconds()).padStart(2, "0"),
  ].join("");
  const safeLabel = label.trim().replace(/[^a-zA-Z0-9._-]+/g, "-").replace(/^-|-$/g, "") || "workflow";
  return `${safeLabel}-${date}-${time}.${extension}`;
}

function PreviewSendAction({ sourceUrl, nodeLabel }: { sourceUrl: string; nodeLabel: string }) {
  const runControl = useContext(WorkflowRunContext);
  useSyncExternalStore(subscribeToEditorUploadChanges, getEditorUploadVersion, getEditorUploadVersion);
  const [sending, setSending] = useState(false);
  const [sentHere, setSentHere] = useState(false);
  const [error, setError] = useState("");
  const alreadySent = !sentHere && isEditorUploadSourceSent(sourceUrl);

  const send = async (resend = false) => {
    setSending(true);
    setError("");
    try {
      const blob = await resolveMediaBlob(sourceUrl);
      if (blob.size === 0) throw new Error("The media file is empty.");
      if (blob.size > 512 * 1024 * 1024) throw new Error("Media files must be 512 MB or smaller.");
      const { type, extension } = mediaFileType(blob, sourceUrl);
      const file = new File([blob], createMediaFileName(nodeLabel, extension), { type });
      await addFileToEditorUploads(sourceUrl, file, resend);
      setSentHere(true);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not send this media to the editor.");
    } finally {
      setSending(false);
    }
  };

  const stopNodeDrag = (event: React.MouseEvent<HTMLButtonElement>) => event.stopPropagation();
  const openEditor = () => {
    runControl?.openEditor();
    openEditorUploads();
  };

  return (
    <div className="ff-media-send">
      {sending ? (
        <button type="button" className="ff-download nodrag" disabled aria-label="Sending media to editor uploads">
          <span className="ff-send-spinner" aria-hidden="true" />
          Sending…
        </button>
      ) : alreadySent ? (
        <>
          <span role="status">Already in editor uploads</span>
          <button type="button" className="ff-download nodrag" aria-label="Send this media again" onClick={(event) => {
            stopNodeDrag(event);
            void send(true);
          }}>
            Send again
          </button>
        </>
      ) : sentHere ? (
        <>
          <span role="status">Sent to editor uploads</span>
          <button type="button" className="ff-download nodrag" onClick={(event) => {
            stopNodeDrag(event);
            openEditor();
          }}>
            Open editor
          </button>
          <button type="button" className="ff-download nodrag" aria-label="Send this media again" onClick={(event) => {
            stopNodeDrag(event);
            void send(true);
          }}>
            Send again
          </button>
        </>
      ) : (
        <button type="button" className="ff-download nodrag" aria-label={`Send ${nodeLabel} media to editor uploads`} onClick={(event) => {
          stopNodeDrag(event);
          void send();
        }}>
          Send to editor
        </button>
      )}
      {error && <span className="ff-media-send-error" role="alert">{error}</span>}
    </div>
  );
}

function VideoPreview({ url, atlas }: { url: string; atlas: boolean }) {
  const [failed, setFailed] = useState(false);
  const playable = usePlayableVideo(atlas && /^https?:\/\//i.test(url) ? url : undefined);
  const source = atlas && /^https?:\/\//i.test(url) ? playable.src : url;

  if (playable.error) {
    return <div className="ff-media-send-error ff-log" role="alert">Could not load video preview: {playable.error}. Use Download to open the original.</div>;
  }
  if (!source) return <div className="ff-log" role="status">Loading video preview...</div>;
  return (
    <>
      <video className="ff-media nodrag" src={source} controls loop muted onError={() => setFailed(true)} />
      {failed && <div className="ff-media-send-error ff-log" role="alert">The browser could not play this video. Use Download to open the original.</div>}
    </>
  );
}

function AudioPreview({ url, assetId, loadFile, epoch }: {
  url: string;
  assetId?: string;
  loadFile?: (id: string) => Promise<File>;
  epoch: number;
}) {
  const [src, setSrc] = useState(assetId ? "" : url);
  const [error, setError] = useState("");
  useEffect(() => {
    if (!assetId || !loadFile) return;
    let active = true;
    let objectUrl = "";
    void loadFile(assetId).then((file) => {
      if (!file.type.startsWith("audio/")) throw new Error("Saved media is not an audio file.");
      objectUrl = URL.createObjectURL(file);
      if (active) { setSrc(objectUrl); setError(""); }
      else URL.revokeObjectURL(objectUrl);
    }).catch((caught: unknown) => {
      if (active) setError(caught instanceof Error ? caught.message : "Could not load saved audio.");
    });
    return () => { active = false; if (objectUrl) URL.revokeObjectURL(objectUrl); };
  }, [assetId, loadFile, epoch]);
  return <>
    {src && <audio className="nodrag" src={src} controls preload="metadata" style={{ maxWidth: "100%" }} />}
    {src && <div className="ff-media-actions"><a className="ff-download" href={src} download>Download</a></div>}
    {error && <div className="ff-media-send-error" role="alert">Could not load saved audio: {error}. Use Check job / retry saving.{" "}
      <a href={url} target="_blank" rel="noreferrer">Open original audio</a></div>}
    {!src && !error && <div role="status">Loading saved audio…</div>}
  </>;
}

function Media({ value, type: declaredType, atlasVideo, previewLabel, characterSheetNodeId, audioAssetId, loadAudioFile, mediaEpoch = 0 }: {
  value: unknown;
  type?: PortType;
  atlasVideo: boolean;
  previewLabel?: string;
  characterSheetNodeId?: string;
  audioAssetId?: string;
  loadAudioFile?: (id: string) => Promise<File>;
  mediaEpoch?: number;
}) {
  const [imageError, setImageError] = useState(false);
  if (typeof value !== "string" || !value) return null;
  const type = previewMediaType(value, declaredType);
  if (!type) return null;

  return (
    <>
      {type === "video" ? (
        <VideoPreview key={value} url={value} atlas={atlasVideo} />
      ) : type === "audio" ? (
        <AudioPreview key={`${value}:${audioAssetId ?? ""}:${mediaEpoch}`} url={value} assetId={audioAssetId} loadFile={loadAudioFile} epoch={mediaEpoch} />
      ) : (
        <>
          <img className="ff-media" src={value} alt="" onError={() => setImageError(true)} onLoad={() => setImageError(false)} />
          {imageError && <div className="ff-media-send-error ff-log" role="alert">Could not load image preview. Use Download to open the original.</div>}
        </>
      )}
      <div className="ff-media-actions">
        {type !== "audio" && <a className="ff-download" href={value} target="_blank" rel="noreferrer">Download</a>}
        {previewLabel && type !== "audio" && <PreviewSendAction key={value} sourceUrl={value} nodeLabel={previewLabel} />}
        {type === "image" && characterSheetNodeId && (
          <CharacterSheetSendAction key={value} nodeId={characterSheetNodeId} sourceUrl={value} />
        )}
      </div>
    </>
  );
}

export default function WorkflowNode({ id, data, selected }: NodeProps) {
  const { addEdges, addNodes, deleteElements, getEdges, getNode, getNodes, updateNodeData } = useReactFlow();
  const runControl = useContext(WorkflowRunContext);
  const renderedEdges = useEdges();
  const assistantTargetIds = renderedEdges.filter((edge) => edge.source === id && edge.sourceHandle === "text"
    && edge.targetHandle === "prompt").map((edge) => edge.target);
  const assistantTargetNodes = useNodesData(assistantTargetIds);
  const d = data as any;
  const def = registry[d.type];
  const isPreviewNode = d.type === "output/preview";
  const isPromptAssistant = d.type === "assistant/prompt";
  const isPromptNode = d.type === "input/prompt";
  const isAssistantEnabled = isPromptNode && Boolean(d.params.assistant_enabled);
  const isSeedance = d.type === "video/seedance";
  const seedanceAtlasTask = isSeedance
    && d.params.model === SEEDANCE_MODELS["Seedance 2.5"]
    && ["text-to-video", "image-to-video"].includes(String(d.params.task));
  const seedanceImageToVideo = seedanceAtlasTask && d.params.task === "image-to-video";
  const isVeo = d.type === "video/veo";
  const isOmni = d.type === "video/google-omni";
  const isKling = d.type === "video/kling";
  const isWan = d.type === WAN_NODE_TYPE;
  const isMiniMax = d.type === MINIMAX_NODE_TYPE;
  const isFlux3 = d.type === FLUX3_NODE_TYPE;
  const isFlux3Video = d.type === FLUX3_VIDEO_NODE_TYPE;
  const previewEdge = isPreviewNode
    ? renderedEdges.find((edge) => edge.target === id && edge.targetHandle === "media")
    : undefined;
  const previewSource = useNodesData(previewEdge?.source ?? "");
  const previewSourceType = typeof previewSource?.data.type === "string" ? previewSource.data.type : "";
  const previewInputType = previewEdge?.sourceHandle
    ? registry[previewSourceType]?.outputs[previewEdge.sourceHandle]
    : undefined;
  const atlasVideo = isAtlasVideoNode(isPreviewNode ? previewSourceType : d.type);
  const sourceOutputs = previewSource?.data.outputs;
  const previewVideo = isPreviewNode && atlasVideo && previewEdge?.sourceHandle
    ? typeof sourceOutputs === "object" && sourceOutputs !== null
      ? (sourceOutputs as Record<string, unknown>)[previewEdge.sourceHandle]
      : undefined
    : undefined;
  const displayedOutputs: Record<string, unknown> = isPreviewNode && atlasVideo
    ? { media: previewVideo }
    : d.outputs ?? {};
  if (typeof d.type === "string" && isCommercialType(d.type) && runControl) {
    return <CommercialNode id={id} type={d.type} params={d.params} running={runControl.isRunning}
      log={typeof d.log === "string" ? d.log : ""} projectKey={runControl.projectKey}
      loadReference={runControl.loadStoryboard2Hero} saveReference={runControl.saveCommercialReference}
      generate={runControl.generateCommercialImage} />;
  }
  if (d.type === "storyboard2/script") {
    return <StoryboardScriptNode id={id} params={d.params} running={Boolean(runControl?.isRunning)}
      onAnalyze={(nodeId, locationsOnly) => runControl?.analyzeStoryboardScript(nodeId, locationsOnly)}
      log={typeof d.log === "string" ? d.log : ""} />;
  }
  if (d.type === "storyboard2/character-review") {
    return <StoryboardCharacterReviewNode id={id} params={d.params} outputs={d.outputs}
      running={Boolean(runControl?.isRunning)} log={typeof d.log === "string" ? d.log : ""} />;
  }
  if (d.type === "storyboard2/location-review") {
    return <StoryboardLocationReviewNode id={id} params={d.params} outputs={d.outputs}
      running={Boolean(runControl?.isRunning)} log={typeof d.log === "string" ? d.log : ""}
      generateDescription={runControl?.generateLocationDescription} />;
  }
  if (d.type === "storyboard2/shot-breakdown" && runControl) {
    return <StoryboardShotBreakdownNode id={id} params={d.params} outputs={d.outputs} running={runControl.isRunning}
      status={typeof d.status === "string" ? d.status : ""} log={typeof d.log === "string" ? d.log : ""}
      generate={runControl.generateStoryboard2Shots} />;
  }
  if (d.type === "storyboard2/storyboard" && runControl) {
    return <StoryboardFramesNode id={id} params={d.params} running={runControl.isRunning}
      status={typeof d.status === "string" ? d.status : ""} log={typeof d.log === "string" ? d.log : ""}
      generateAll={runControl.generateStoryboard2AllShots} />;
  }
  if (d.type === "storyboard2/shot" && runControl) {
    return <StoryboardShotNode id={id} params={d.params} running={runControl.isRunning}
      status={typeof d.status === "string" ? d.status : ""} log={typeof d.log === "string" ? d.log : ""}
      generate={runControl.generateStoryboard2Shot} loadFile={runControl.loadStoryboard2Hero} projectKey={runControl.projectKey} />;
  }
  if (d.type === "storyboard2/storyboard-sheet" && runControl) {
    return <StoryboardSheetNode id={id} params={d.params} running={runControl.isRunning}
      status={typeof d.status === "string" ? d.status : ""} log={typeof d.log === "string" ? d.log : ""}
      generate={runControl.generateStoryboard2SheetBoard} />;
  }
  if (d.type === "storyboard2/storyboard-image" && runControl) {
    return <StoryboardSheetImageNode id={id} params={d.params} loadFile={runControl.loadStoryboard2Hero} projectKey={runControl.projectKey}
      running={runControl.isRunning} onAnalyze={runControl.analyzeStoryboardScript} />;
  }
  if (d.type === "storyboard2/panel-splitter" && runControl) {
    return <StoryboardPanelSplitterNode id={id} params={d.params} running={runControl.isRunning}
      loadFile={runControl.loadStoryboard2Hero} savePanel={runControl.saveStoryboardPanel}
      projectKey={runControl.workflowKey} openEditor={runControl.openEditor} />;
  }
  if (["storyboard2/hero", "storyboard2/location-hero"].includes(d.type) && runControl) {
    return <StoryboardHeroNode id={id} params={d.params} running={runControl.isRunning}
      status={typeof d.status === "string" ? d.status : ""} log={typeof d.log === "string" ? d.log : ""} generate={runControl.generateStoryboard2Hero}
      loadFile={runControl.loadStoryboard2Hero} projectKey={runControl.projectKey} locationMode={d.type === "storyboard2/location-hero"} />;
  }
  if (["storyboard2/reference-sheet", "storyboard2/location-sheet"].includes(d.type) && runControl) {
    return <StoryboardReferenceSheetNode id={id} params={d.params} running={runControl.isRunning}
      status={typeof d.status === "string" ? d.status : ""} log={typeof d.log === "string" ? d.log : ""}
      generate={runControl.generateStoryboard2Sheet} loadFile={runControl.loadStoryboard2Hero}
      projectKey={runControl.projectKey} locationMode={d.type === "storyboard2/location-sheet"} />;
  }
  if (["storyboard2/turnaround", "storyboard2/turnaround-video", "storyboard2/location-video"].includes(d.type) && runControl) {
    return <StoryboardTurnaroundVideoNode id={id} params={d.params} running={runControl.isRunning}
      log={typeof d.log === "string" ? d.log : ""} generate={runControl.generateStoryboard2TurnaroundVideo}
      loadFile={runControl.loadStoryboard2Video} projectKey={runControl.projectKey} locationMode={d.type === "storyboard2/location-video"} />;
  }
  const isOmniImage = d.type === "input/image" && (
    d.omniAutoCreatedFor
    || renderedEdges.some((edge) => edge.source === id
      && (getNode(edge.target)?.data as { type?: string } | undefined)?.type === "video/google-omni")
  );
  const isKlingImage = d.type === "input/image" && (
    d.klingAutoCreatedFor
    || renderedEdges.some((edge) => edge.source === id
      && (getNode(edge.target)?.data as { type?: string } | undefined)?.type === "video/kling")
  );

  const setParam = (key: string, value: any) => {
    if (d.type === "input/image" && key === "url") {
      const params = { ...d.params, [key]: value };
      delete params.storyboardFrameRef;
      delete params.projectCharacterRef;
      updateNodeData(id, { params });
      return;
    }
    if (isPromptNode && key === "text") {
      updateNodeData(id, (n: any) => ({
        params: { ...n.data.params, text: value, refined_prompt: "" },
      }));
      return;
    }
    updateNodeData(id, (n: any) => ({ params: { ...n.data.params, [key]: value } }));
  };

  const syncSeedanceInputs = async (task: string) => {
    const requestedInputs = task === "image-to-video"
      ? [
          { role: "first_frame", label: "First frame", handle: "image", y: -100 },
          { role: "last_frame", label: "Last frame", handle: "last_image", y: 180 },
        ]
      : task === "reference-to-video"
        ? [
            { role: "ingredient_1", label: "Ingredient 1", handle: "reference_images", y: -180 },
            { role: "ingredient_2", label: "Ingredient 2", handle: "reference_images", y: 0 },
            { role: "ingredient_3", label: "Ingredient 3", handle: "reference_images", y: 180 },
          ]
        : [];
    const wantedRoles = new Set(requestedInputs.map(({ role }) => role));
    const validHandles = new Set([
      "prompt",
      ...(task === "image-to-video" ? ["image", "last_image"] : []),
      ...(task === "reference-to-video" ? ["reference_images", "reference_videos", "reference_audios"] : []),
    ]);
    const existing = getNodes().filter((candidate) => {
      const meta = candidate.data as { autoCreatedFor?: string };
      return meta.autoCreatedFor === id;
    });
    const obsolete = existing.filter((candidate) => {
      const meta = candidate.data as { autoCreatedRole?: string };
      return !wantedRoles.has(meta.autoCreatedRole ?? "");
    });
    const obsoleteIds = new Set(obsolete.map(({ id: inputId }) => inputId));
    const edgesToRemove = getEdges().filter((edge) =>
      (edge.target === id && !validHandles.has(edge.targetHandle ?? "")) || obsoleteIds.has(edge.source)
    );
    if (obsolete.length > 0 || edgesToRemove.length > 0) {
      await deleteElements({
        nodes: obsolete.map(({ id: inputId }) => ({ id: inputId })),
        edges: edgesToRemove,
      });
    }
    setParam("task", task);

    const existingRoles = new Set(
      existing
        .filter((candidate) => !obsoleteIds.has(candidate.id))
        .map((candidate) => (candidate.data as { autoCreatedRole?: string }).autoCreatedRole)
    );
    const position = getNode(id)?.position ?? { x: 400, y: 200 };
    const additions = requestedInputs.filter(({ role }) => !existingRoles.has(role)).map(({ role, label, handle, y }) => {
      const inputId = `input/image-${crypto.randomUUID()}`;
      return {
        node: {
          id: inputId,
          type: "workflow",
          position: { x: position.x - 360, y: position.y + y },
          data: {
            type: "input/image",
            params: { url: "" },
            status: "idle",
            outputs: {},
            log: "",
            title: label,
            paramLabels: { url: `${label} image (upload or paste URL)` },
            autoCreatedFor: id,
            autoCreatedRole: role,
          },
        },
        edge: {
          id: `${inputId}-${id}-${role}`,
          source: inputId,
          sourceHandle: "image",
          target: id,
          targetHandle: handle,
        },
      };
    });
    if (additions.length === 0) return;
    addNodes(additions.map(({ node }) => node));
    const edgesToAdd = additions.map(({ edge }) => edge);
    window.requestAnimationFrame(() => {
      window.requestAnimationFrame(() => {
        const currentTask = (getNode(id)?.data as { params?: Record<string, unknown> } | undefined)?.params?.task;
        if (currentTask === task) addEdges(edgesToAdd);
      });
    });
  };

  const syncVeoInputs = async (task: string) => {
    const requestedInputs = task === "image-to-video"
      ? [
          { role: "first_frame", label: "First frame", handle: "first_frame", y: -100 },
          { role: "last_frame", label: "Last frame", handle: "last_frame", y: 180 },
        ]
      : task === "reference-to-video"
        ? [
            { role: "ingredient_1", label: "Ingredient 1", handle: "ingredient_1", y: -180 },
            { role: "ingredient_2", label: "Ingredient 2", handle: "ingredient_2", y: 0 },
            { role: "ingredient_3", label: "Ingredient 3", handle: "ingredient_3", y: 180 },
          ]
        : [];
    const validHandles = new Set([
      "prompt",
      ...(task === "image-to-video" ? ["first_frame", "last_frame"] : []),
      ...(task === "reference-to-video" ? ["ingredient_1", "ingredient_2", "ingredient_3"] : []),
    ]);
    const existing = getNodes().filter((candidate) => {
      const meta = candidate.data as { autoCreatedFor?: string; autoInputFor?: string; autoFrameFor?: string };
      return meta.autoCreatedFor === id || meta.autoInputFor === id || meta.autoFrameFor === id;
    });
    const requestedRoles = new Set(requestedInputs.map(({ role }) => role));
    const obsolete = existing.filter((candidate) => {
      const meta = candidate.data as { autoCreatedRole?: string; inputRole?: string; frameRole?: string };
      return !requestedRoles.has(meta.autoCreatedRole ?? meta.inputRole ?? meta.frameRole ?? "");
    });
    const obsoleteIds = new Set(obsolete.map(({ id: inputId }) => inputId));
    const edgesToRemove = getEdges().filter((edge) =>
      (edge.target === id && !validHandles.has(edge.targetHandle ?? "")) || obsoleteIds.has(edge.source)
    );
    if (obsolete.length > 0 || edgesToRemove.length > 0) {
      await deleteElements({
        nodes: obsolete.map(({ id: inputId }) => ({ id: inputId })),
        edges: edgesToRemove,
      });
    }
    setParam("task", task);

    const existingRoles = new Set(existing
      .filter((candidate) => !obsoleteIds.has(candidate.id))
      .map((candidate) => {
        const meta = candidate.data as { autoCreatedRole?: string; inputRole?: string; frameRole?: string };
        return meta.autoCreatedRole ?? meta.inputRole ?? meta.frameRole;
      }));
    const position = getNode(id)?.position ?? { x: 400, y: 200 };
    const additions = requestedInputs.filter(({ role }) => !existingRoles.has(role)).map(({ role, label, handle, y }) => {
      const inputId = `input/image-${crypto.randomUUID()}`;
      return {
        node: {
          id: inputId,
          type: "workflow",
          position: { x: position.x - 360, y: position.y + y },
          data: {
            type: "input/image",
            params: { url: "" },
            status: "idle",
            outputs: {},
            log: "",
            title: label,
            paramLabels: { url: `${label} image (upload or paste URL)` },
            autoCreatedFor: id,
            autoCreatedRole: role,
          },
        },
        edge: {
          id: `${inputId}-${id}-${role}`,
          source: inputId,
          sourceHandle: "image",
          target: id,
          targetHandle: handle,
        },
      };
    });
    if (additions.length === 0) return;
    addNodes(additions.map(({ node }) => node));
    const edgesToAdd = additions.map(({ edge }) => edge);
    window.requestAnimationFrame(() => {
      window.requestAnimationFrame(() => {
        const currentTask = (getNode(id)?.data as { params?: Record<string, unknown> } | undefined)?.params?.task;
        if (currentTask === task) addEdges(edgesToAdd);
      });
    });
  };

  const syncOmniInputs = async (requestedTask: string, requestedModel = String(d.params.model)) => {
    const normalizedModel = normalizeOmniParams({ model: requestedModel }).model;
    const task = requestedTask === OMNI_TASKS["Extend video"]
      && normalizedModel === OMNI_MODELS["Gemini Omni Flash (original)"]
      ? OMNI_TASKS["Text to video"]
      : requestedTask;
    const original = normalizedModel === OMNI_MODELS["Gemini Omni Flash (original)"];
    const maximumReferences = original ? 5 : 10;
    const currentNodes = getNodes();
    const existing = currentNodes.filter((candidate) => {
      const meta = candidate.data as { omniAutoCreatedFor?: string };
      return meta.omniAutoCreatedFor === id;
    });
    const roleOf = (candidate: typeof existing[number]) =>
      (candidate.data as { omniRole?: string }).omniRole ?? "";
    const existingIngredientRoles = existing.map(roleOf)
      .filter((role) => /^ingredient_\d+$/.test(role))
      .sort((a, b) => Number(a.split("_")[1]) - Number(b.split("_")[1]));
    const existingReferenceRoles = existing.map(roleOf)
      .filter((role) => /^reference_image_\d+$/.test(role))
      .sort((a, b) => Number(a.split("_")[2]) - Number(b.split("_")[2]));

    const requestedRoles = new Set<string>();
    if (task === OMNI_TASKS["Image to video"]) {
      requestedRoles.add("first_frame");
      if (!original) requestedRoles.add("last_frame");
    }
    if (task === OMNI_TASKS["Ingredients to video"]) {
      for (let index = 1; index <= Math.max(3, Math.min(maximumReferences, existingIngredientRoles.length)); index++) {
        requestedRoles.add(`ingredient_${index}`);
      }
    }
    if ([OMNI_TASKS["Edit video"], OMNI_TASKS["Extend video"]].includes(task as never)) {
      for (const role of existingReferenceRoles) {
        if (Number(role.split("_")[2]) <= maximumReferences) requestedRoles.add(role);
      }
    }

    const validHandles = new Set<string>(["prompt"]);
    if (task === OMNI_TASKS["Image to video"]) {
      validHandles.add("image");
      if (!original) validHandles.add("last_image");
    }
    if (task === OMNI_TASKS["Ingredients to video"]) {
      validHandles.add("reference_images");
      if (!original) {
        validHandles.add("reference_video_1");
        validHandles.add("reference_video_2");
        validHandles.add("reference_video_3");
      }
    }
    if ([OMNI_TASKS["Edit video"], OMNI_TASKS["Extend video"]].includes(task as never)) {
      validHandles.add("video");
      validHandles.add("reference_images");
    }
    const obsolete = existing.filter((candidate) => !requestedRoles.has(roleOf(candidate)));
    const obsoleteIds = new Set(obsolete.map(({ id: inputId }) => inputId));
    const incomingReferenceEdges = getEdges().filter((edge) =>
      edge.target === id && edge.targetHandle === "reference_images"
    );
    const excessReferenceEdgeIds = new Set(original
      ? incomingReferenceEdges.slice(maximumReferences).map((edge) => edge.id)
      : []);
    const staleEdges = getEdges().filter((edge) =>
      (edge.target === id && !validHandles.has(edge.targetHandle ?? "")) || obsoleteIds.has(edge.source)
      || excessReferenceEdgeIds.has(edge.id)
    );
    if (obsolete.length > 0 || staleEdges.length > 0) {
      await deleteElements({
        nodes: obsolete.map(({ id: inputId }) => ({ id: inputId })),
        edges: staleEdges,
      });
    }
    setParam("task", task);

    const rolesToCreate = task === OMNI_TASKS["Image to video"]
      ? ["first_frame", ...(!original ? ["last_frame"] : [])]
      : task === OMNI_TASKS["Ingredients to video"]
        ? Array.from({ length: Math.max(3, Math.min(maximumReferences, existingIngredientRoles.length)) }, (_, index) => `ingredient_${index + 1}`)
        : [];
    const rolesAlreadyThere = new Set(existing.filter((candidate) => !obsoleteIds.has(candidate.id)).map(roleOf));
    const labels: Record<string, string> = {
      first_frame: "First frame",
      last_frame: "Last frame",
    };
    const additions = rolesToCreate.filter((role) => !rolesAlreadyThere.has(role)).map((role) => {
      const index = Number(role.split("_")[1]) || 1;
      const label = role.startsWith("ingredient_") ? `Ingredient ${index}` : labels[role];
      const targetHandle = role.startsWith("ingredient_") ? "reference_images" : role === "first_frame" ? "image" : "last_image";
      const inputId = `input/image-${crypto.randomUUID()}`;
      const position = getNode(id)?.position ?? { x: 400, y: 200 };
      return {
        node: {
          id: inputId,
          type: "workflow",
          position: { x: position.x - 360, y: position.y + (index - 2) * 150 },
          data: {
            type: "input/image",
            params: { url: "" },
            status: "idle",
            outputs: {},
            log: "",
            title: label,
            paramLabels: { url: `${label} image (upload or paste URL)` },
            omniAutoCreatedFor: id,
            omniRole: role,
          },
        },
        edge: {
          id: `${inputId}-${id}-${role}`,
          source: inputId,
          sourceHandle: "image",
          target: id,
          targetHandle,
        },
      };
    });
    if (additions.length > 0) {
      addNodes(additions.map(({ node }) => node));
      const edgesToAdd = additions.map(({ edge }) => edge);
      window.requestAnimationFrame(() => {
        window.requestAnimationFrame(() => {
          const currentParams = (getNode(id)?.data as { params?: Record<string, unknown> } | undefined)?.params;
          if (currentParams?.task === task && currentParams?.model === requestedModel) addEdges(edgesToAdd);
        });
      });
    }
  };

  const syncKlingInputs = async (requestedTask: string, requestedModel = String(d.params.model)) => {
    const motion = requestedModel === KLING_MODELS["Kling 2.6 Pro Motion Control"];
    const isV3 = !motion && requestedModel !== KLING_MODELS["Kling 4.0"];
    const allowedTasks = motion ? [KLING_TASKS["Motion control"]] : isV3
      ? [KLING_TASKS["Text to video"], KLING_TASKS["Image to video"]]
      : Object.values(KLING_TASKS).filter((value) => value !== KLING_TASKS["Motion control"]);
    const task = (allowedTasks as string[]).includes(requestedTask) ? requestedTask : motion ? KLING_TASKS["Motion control"] : KLING_TASKS["Text to video"];
    const currentNodes = getNodes();
    const existing = currentNodes.filter((candidate) =>
      (candidate.data as { klingAutoCreatedFor?: string }).klingAutoCreatedFor === id
    );
    const roleOf = (candidate: typeof existing[number]) =>
      (candidate.data as { klingRole?: string }).klingRole ?? "";
    const existingMiddle = existing.map(roleOf)
      .filter((role) => /^middle_\d+$/.test(role))
      .sort((a, b) => Number(a.split("_")[1]) - Number(b.split("_")[1]));
    const existingIngredients = existing.map(roleOf)
      .filter((role) => /^ingredient_\d+$/.test(role))
      .sort((a, b) => Number(a.split("_")[1]) - Number(b.split("_")[1]));
    const existingReferences = existing.map(roleOf)
      .filter((role) => /^reference_image_\d+$/.test(role))
      .sort((a, b) => Number(a.split("_")[2]) - Number(b.split("_")[2]));
    const wantedRoles = new Set<string>();
    if (motion) {
      wantedRoles.add("first_frame");
      wantedRoles.add("motion_video");
    } else if (task === KLING_TASKS["Image to video"]) {
      wantedRoles.add("first_frame");
      wantedRoles.add("last_frame");
      if (!isV3) existingMiddle.forEach((role) => wantedRoles.add(role));
    } else if (task === KLING_TASKS["Ingredients to video"]) {
      for (let index = 1; index <= Math.max(3, Math.min(10, existingIngredients.length)); index++) {
        wantedRoles.add(`ingredient_${index}`);
      }
      for (const role of existingMiddle) wantedRoles.add(role);
      if (existing.some((candidate) => roleOf(candidate) === "first_frame")) wantedRoles.add("first_frame");
      if (existing.some((candidate) => roleOf(candidate) === "last_frame")) wantedRoles.add("last_frame");
    } else if (task === KLING_TASKS["Edit video"]) {
      existingReferences.slice(0, 10).forEach((role) => wantedRoles.add(role));
    }

    const handleFor = (role: string) => {
      if (role === "first_frame") return "image";
      if (role === "motion_video") return "video";
      if (role === "last_frame") return isV3 ? "end_image" : "last_image";
      if (/^middle_\d+$/.test(role)) return "middle_images";
      if (/^ingredient_\d+$/.test(role) || /^reference_image_\d+$/.test(role)) return "reference_images";
      return "";
    };
    const validHandles = new Set<string>(["prompt"]);
    if (motion) {
      validHandles.add("image");
      validHandles.add("video");
    } else if (task === KLING_TASKS["Image to video"]) {
      validHandles.add("image");
      validHandles.add(isV3 ? "end_image" : "last_image");
      if (!isV3 && existingMiddle.length) validHandles.add("middle_images");
    } else if (task === KLING_TASKS["Ingredients to video"]) {
      validHandles.add("reference_images");
      validHandles.add("middle_images");
      validHandles.add("image");
      validHandles.add("last_image");
      for (let index = 1; index <= 5; index++) validHandles.add(`reference_video_${index}`);
    } else if (task === KLING_TASKS["Edit video"]) {
      validHandles.add("video");
      validHandles.add("reference_images");
      for (let index = 1; index <= 4; index++) validHandles.add(`reference_video_${index}`);
    }
    const obsolete = existing.filter((candidate) => !wantedRoles.has(roleOf(candidate)));
    const obsoleteIds = new Set(obsolete.map(({ id: inputId }) => inputId));
    const staleEdges = getEdges().filter((edge) =>
      (edge.target === id && !validHandles.has(edge.targetHandle ?? "")) || obsoleteIds.has(edge.source)
    );
    if (obsolete.length || staleEdges.length) {
      await deleteElements({
        nodes: obsolete.map(({ id: inputId }) => ({ id: inputId })),
        edges: staleEdges,
      });
    }
    if (String(d.params.model) !== requestedModel) setParam("model", requestedModel);
    setParam("task", task);
    if (task !== KLING_TASKS["Ingredients to video"] && task !== KLING_TASKS["Edit video"]) {
      setParam("elements", []);
      setParam("voice_ids", []);
    }
    if (task === KLING_TASKS["Ingredients to video"]) {
      setParam("aspect_ratio", d.params.aspect_ratio === "Auto" ? "Auto" : "Auto");
    }
    const defaultRoles = task === KLING_TASKS["Image to video"]
      ? ["first_frame", "last_frame"]
      : task === KLING_TASKS["Ingredients to video"]
        ? Array.from({ length: 3 }, (_, index) => `ingredient_${index + 1}`)
        : [];
    const desiredRoles = [...new Set([...defaultRoles, ...wantedRoles])];
    const present = new Set(existing
      .filter((candidate) => !obsoleteIds.has(candidate.id))
      .map(roleOf));
    const labels: Record<string, string> = {
      first_frame: "First frame",
      last_frame: "Last frame",
      motion_video: "Motion reference video",
    };
    const position = getNode(id)?.position ?? { x: 400, y: 200 };
    const additions = desiredRoles.filter((role) => !present.has(role)).map((role) => {
      const index = Number(role.split("_").at(-1)) || 1;
      const label = motion && role === "first_frame" ? "Character image"
        : role.startsWith("middle_") ? `Middle keyframe ${index}`
        : role.startsWith("ingredient_") ? `Ingredient ${index}`
          : role.startsWith("reference_image_") ? `Reference image ${index}`
            : labels[role];
      const targetHandle = handleFor(role) || (role === "last_frame" && isV3 ? "end_image" : "");
      const isMotionVideo = role === "motion_video";
      const inputId = `${isMotionVideo ? "input/video" : "input/image"}-${crypto.randomUUID()}`;
      return {
        node: {
          id: inputId,
          type: "workflow",
          position: { x: position.x - 360, y: position.y + (isMotionVideo ? 145 : (index - 2) * 145) },
          data: {
            type: isMotionVideo ? "input/video" : "input/image",
            params: { url: "" },
            status: "idle",
            outputs: {},
            log: "",
            title: label,
            paramLabels: { url: `${label} (upload or paste URL)` },
            klingAutoCreatedFor: id,
            klingRole: role,
          },
        },
        edge: {
          id: `${inputId}-${id}-${role}`,
          source: inputId,
          sourceHandle: isMotionVideo ? "video" : "image",
          target: id,
          targetHandle,
        },
      };
    });
    const retainedEdges = getEdges().filter((edge) =>
      edge.target === id && edge.source && !obsoleteIds.has(edge.source)
    );
    const rewired: typeof retainedEdges = [];
    for (const candidate of existing.filter((node) => wantedRoles.has(roleOf(node)))) {
      const role = roleOf(candidate);
      const desiredHandle = handleFor(role);
      if (!desiredHandle) continue;
      const old = retainedEdges.find((edge) => edge.source === candidate.id);
      if (old && old.targetHandle !== desiredHandle) {
        rewired.push({
          ...old,
          id: `${old.source}-${id}-${role}-${desiredHandle}`,
          targetHandle: desiredHandle,
        });
      } else if (!old) {
        rewired.push({
          id: `${candidate.id}-${id}-${role}`,
          source: candidate.id,
          sourceHandle: role === "motion_video" ? "video" : "image",
          target: id,
          targetHandle: desiredHandle,
        });
      }
    }
    if (rewired.length) {
      const remove = getEdges().filter((edge) => rewired.some((replacement) =>
        replacement.source === edge.source && replacement.target === edge.target
          && replacement.id !== edge.id
      ));
      if (remove.length) await deleteElements({ edges: remove });
      window.requestAnimationFrame(() => {
        window.requestAnimationFrame(() => {
          const currentParams = (getNode(id)?.data as { params?: Record<string, unknown> } | undefined)?.params;
          if (currentParams?.task === task && currentParams?.model === requestedModel) addEdges(rewired);
        });
      });
    }
    if (!additions.length) return;
    addNodes(additions.map(({ node }) => node));
    const edgesToAdd = additions.map(({ edge }) => edge);
    window.requestAnimationFrame(() => {
      window.requestAnimationFrame(() => {
        const current = (getNode(id)?.data as { params?: Record<string, unknown> } | undefined)?.params;
        if (current?.task === task && current?.model === requestedModel) addEdges(edgesToAdd);
      });
    });
  };

  const addKlingImageInput = (role: string, label: string, targetHandle: string) => {
    const klingImageHandles = ["image", "middle_images", "last_image", "end_image", "reference_images"];
    const currentEdges = getEdges().filter((edge) => edge.target === id);
    const ownedImageNodes = getNodes().filter((candidate) => {
      const meta = candidate.data as { klingAutoCreatedFor?: string; klingRole?: string };
      return meta.klingAutoCreatedFor === id
        && Boolean(meta.klingRole && /^(first_frame|last_frame|middle_\d+|ingredient_\d+|reference_image_\d+)$/.test(meta.klingRole));
    });
    const ownedIds = new Set(ownedImageNodes.map((candidate) => candidate.id));
    const manualImageEdges = currentEdges.filter((edge) =>
      klingImageHandles.includes(edge.targetHandle ?? "") && !ownedIds.has(edge.source)
    );
    if (ownedImageNodes.length + manualImageEdges.length >= 10) return;
    if (role.startsWith("middle_")
      && ownedImageNodes.filter((candidate) => (candidate.data as { klingRole?: string }).klingRole?.startsWith("middle_")).length >= 8) return;
    if (ownedImageNodes.some((candidate) => (candidate.data as { klingRole?: string }).klingRole === role)) return;
    if ((role === "first_frame" && currentEdges.some((edge) => edge.targetHandle === "image"))
      || (role === "last_frame" && currentEdges.some((edge) => ["last_image", "end_image"].includes(edge.targetHandle ?? "")))) return;
    const inputId = `input/image-${crypto.randomUUID()}`;
    const position = getNode(id)?.position ?? { x: 400, y: 200 };
    const ownedCount = getNodes().filter((candidate) =>
      (candidate.data as { klingAutoCreatedFor?: string }).klingAutoCreatedFor === id
    ).length;
    const node = {
      id: inputId,
      type: "workflow",
      position: { x: position.x - 360, y: position.y + (ownedCount - 1) * 130 },
      data: {
        type: "input/image",
        params: { url: "" },
        status: "idle",
        outputs: {},
        log: "",
        title: label,
        paramLabels: { url: `${label} image (upload or paste URL)` },
        klingAutoCreatedFor: id,
        klingRole: role,
      },
    };
    addNodes(node);
    const edge = {
      id: `${inputId}-${id}-${role}`,
      source: inputId,
      sourceHandle: "image",
      target: id,
      targetHandle,
    };
    window.requestAnimationFrame(() => window.requestAnimationFrame(() => addEdges(edge)));
  };

  const setKlingSubject = (index: number, patch: Record<string, unknown>) => {
    const current = Array.isArray(d.params.elements) ? [...d.params.elements] : [];
    current[index] = { ...(current[index] as Record<string, unknown>), ...patch };
    setParam("elements", current);
  };

  const setKlingSubjectImage = async (
    index: number,
    field: "frontal_image" | "reference_video" | "extra_images",
    file?: File,
    extraIndex = 0
  ) => {
    if (!file) return;
    try {
      const isVideo = field === "reference_video";
      const allowedTypes = isVideo ? ["video/mp4", "video/quicktime"] : ["image/jpeg", "image/png"];
      const maximumBytes = isVideo ? 300 * 1024 * 1024 : 30 * 1024 * 1024;
      if (!allowedTypes.includes(file.type)) throw new Error(isVideo ? "Subject video must be MP4 or MOV." : "Subject images must be JPG, JPEG, or PNG.");
      if (file.size > maximumBytes) throw new Error(isVideo ? "Videos must be 300 MB or smaller." : "Images must be 30 MB or smaller.");
      if (!isVideo) {
        const bitmap = await createImageBitmap(file);
        const ratio = bitmap.width / bitmap.height;
        if (bitmap.width < 300 || bitmap.height < 300 || ratio < 0.4 || ratio > 2.5) {
          bitmap.close();
          throw new Error("Images must be at least 300 px on each side with a 2:5 to 5:2 aspect ratio.");
        }
        bitmap.close();
      }
      const localValue = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => typeof reader.result === "string" ? resolve(reader.result) : reject(new Error("Unable to read media file."));
        reader.onerror = () => reject(new Error("Unable to read media file."));
        reader.readAsDataURL(file);
      });
      if (field === "extra_images") {
        const subject = d.params.elements[index] as Record<string, unknown>;
        const extra = Array.isArray(subject.extra_images) ? [...subject.extra_images] : [];
        extra[extraIndex] = localValue;
        setKlingSubject(index, { extra_images: extra });
      } else {
        setKlingSubject(index, { [field]: localValue });
      }
      updateNodeData(id, { log: "" });
    } catch (error) {
      updateNodeData(id, { status: "error", log: error instanceof Error ? error.message : String(error) });
    }
  };

  const addOmniImageInput = (role: string, label: string) => {
    const inputId = `input/image-${crypto.randomUUID()}`;
    const position = getNode(id)?.position ?? { x: 400, y: 200 };
    const node = {
      id: inputId,
      type: "workflow",
      position: { x: position.x - 360, y: position.y + getNodes().filter((candidate) =>
        (candidate.data as { omniAutoCreatedFor?: string }).omniAutoCreatedFor === id
      ).length * 120 },
      data: {
        type: "input/image",
        params: { url: "" },
        status: "idle",
        outputs: {},
        log: "",
        title: label,
        paramLabels: { url: `${label} image (upload or paste URL)` },
        omniAutoCreatedFor: id,
        omniRole: role,
      },
    };
    addNodes(node);
    const edge = {
      id: `${inputId}-${id}-${role}`,
      source: inputId,
      sourceHandle: "image",
      target: id,
      targetHandle: "reference_images",
    };
    window.requestAnimationFrame(() => {
      window.requestAnimationFrame(() => addEdges(edge));
    });
  };

  const setSelectParam = (key: string, value: string) => {
    if (isSeedance && key === "task") {
      if (value === "image-to-video" && !["480p", "720p", "1080p"].includes(String(d.params.resolution))) {
        setParam("resolution", "720p");
      }
      void syncSeedanceInputs(value);
      return;
    }
    if (isVeo && key === "task") {
      if (value === "reference-to-video") setParam("duration", "8");
      void syncVeoInputs(value);
      return;
    }
    if (isOmni && key === "task") {
      if (value === OMNI_TASKS["Extend video"] && Number(d.params.duration) > 10) setParam("duration", "10");
      void syncOmniInputs(value);
      return;
    }
    if (isKling && key === "task") {
      if (value === KLING_TASKS["Ingredients to video"]) setParam("aspect_ratio", "Auto");
      else if (d.params.aspect_ratio === "Auto" || d.params.aspect_ratio === "21:9" && String(d.params.model) !== KLING_MODELS["Kling 4.0"]) {
        setParam("aspect_ratio", "16:9");
      }
      void syncKlingInputs(value);
      return;
    }
    if (isKling && key === "model") {
      const currentTask = String(d.params.task);
      const motion = value === KLING_MODELS["Kling 2.6 Pro Motion Control"];
      const nextIsV3 = !motion && value !== KLING_MODELS["Kling 4.0"];
      const task = motion ? KLING_TASKS["Motion control"]
        : currentTask === KLING_TASKS["Motion control"] || nextIsV3 && ![KLING_TASKS["Text to video"], KLING_TASKS["Image to video"]].includes(currentTask as never)
        ? KLING_TASKS["Text to video"]
        : currentTask;
      const currentDuration = String(d.params.duration);
      if (nextIsV3 && (Number(currentDuration) < 3 || Number(currentDuration) > 15)) setParam("duration", "5");
      setParam("resolution", "1080p");
      setParam("sound", false);
      if (nextIsV3 && (String(d.params.aspect_ratio) === "21:9" || String(d.params.aspect_ratio) === "Auto")) {
        setParam("aspect_ratio", "16:9");
      }
      if (task === KLING_TASKS["Ingredients to video"]) setParam("aspect_ratio", "Auto");
      void syncKlingInputs(task, value);
      return;
    }
    setParam(key, value);
    if (isSeedance && key === "model") {
      const oldModel = String(d.params.model ?? "");
      const newModelIs25 = value === SEEDANCE_MODELS["Seedance 2.5"];
      const maxDuration = newModelIs25 ? 30 : 15;
      const currentDuration = Number(d.params.duration);
      if (currentDuration !== -1 && currentDuration > maxDuration) setParam("duration", "5");
      const resolutionParam = def.params.find((param) => param.key === "resolution");
      const available = resolutionParam?.optionsByParam?.values[value] ?? [];
      if (!available.includes(String(d.params.resolution))) setParam("resolution", "720p");
      if (oldModel !== value) {
        if (newModelIs25) setParam("bitrate_mode", "standard");
        else {
          setParam("draft", false);
          setParam("output_format", "mp4");
        }
      }
      return;
    }
    if (isOmni && key === "model") {
      const original = value === OMNI_MODELS["Gemini Omni Flash (original)"];
      const resolution = String(d.params.resolution);
      if (original && resolution !== "720p") setParam("resolution", "720p");
      if (value !== OMNI_MODELS["Gemini Omni 1.2 Flash"] && Number(d.params.duration) > 10) setParam("duration", "10");
      if (original && d.params.task === OMNI_TASKS["Extend video"]) {
        void syncOmniInputs(OMNI_TASKS["Text to video"], value);
      } else {
        void syncOmniInputs(String(d.params.task), value);
      }
      return;
    }
    if (isOmni && key === "seed") {
      setParam(key, value === "" ? -1 : value);
      return;
    }
    if (isVeo && key === "model") {
      const availableResolutions = def.params.find((param) => param.key === "resolution")
        ?.optionsByParam?.values[value] ?? [];
      if (!availableResolutions.includes(String(d.params.resolution))) setParam("resolution", "720p");
      const availableTasks = def.params.find((param) => param.key === "task")
        ?.optionsByParam?.values[value] ?? [];
      if (!availableTasks.includes(String(d.params.task))) void syncVeoInputs("text-to-video");
      if (Number(d.params.duration) !== 8 && String(d.params.resolution) !== "720p") {
        setParam("resolution", "720p");
      }
      return;
    }
    if (isVeo && key === "resolution" && value !== "720p" && Number(d.params.duration) !== 8) {
      setParam(key, value);
      setParam("duration", "8");
      return;
    }
    if (isVeo && key === "duration" && value !== "8" && String(d.params.resolution) !== "720p") {
      setParam(key, value);
      setParam("resolution", "720p");
      return;
    }
    if (isSeedance && key === "omni_reference_task_type") {
      if (value === "edit" || value === "extend") setParam("ratio", "adaptive");
      if (value === "edit") setParam("duration", "-1");
      return;
    }
  };

  if (!def) return <div className="ff-node">Unknown node: {d.type}</div>;

  const upload = async (key: string, file?: File) => {
    if (!file) return;
    updateNodeData(id, { log: "Uploading…" });
    try {
      if (d.type === "input/video") {
        if (!["video/mp4", "video/quicktime"].includes(file.type)) throw new Error("Motion videos must be MP4 or MOV.");
        if (file.size > 100 * 1024 * 1024) throw new Error("Motion videos must be 100 MB or smaller.");
        const objectUrl = URL.createObjectURL(file);
        let duration: number;
        try {
          duration = await new Promise<number>((resolve, reject) => {
            const video = document.createElement("video");
            video.preload = "metadata";
            video.onloadedmetadata = () => {
              if (!Number.isFinite(video.duration) || video.duration < 3 || video.duration > 30
                || video.videoWidth < 340 || video.videoHeight < 340 || video.videoWidth > 3850 || video.videoHeight > 3850) {
                reject(new Error("Motion video must be 3–30 seconds and 340–3850 pixels per side."));
              } else resolve(video.duration);
            };
            video.onerror = () => reject(new Error("Could not read video metadata."));
            video.src = objectUrl;
          });
        } finally {
          URL.revokeObjectURL(objectUrl);
        }
        const url = await uploadWanMedia(file, "video");
        setParam(key, url);
        setParam("duration_seconds", duration);
        updateNodeData(id, { status: "idle", log: "" });
        return;
      }
      if (isKlingImage) {
        if (!["image/jpeg", "image/png"].includes(file.type)) {
          throw new Error("Images must be JPG, JPEG, or PNG.");
        }
        const motionImage = renderedEdges.some((edge) => edge.source === id
          && (getNode(edge.target)?.data as { params?: { model?: string } } | undefined)?.params?.model === KLING_MODELS["Kling 2.6 Pro Motion Control"]);
        const maxImageMb = motionImage ? 50 : 30;
        if (file.size > maxImageMb * 1024 * 1024) throw new Error(`Images must be ${maxImageMb} MB or smaller.`);
        const bitmap = await createImageBitmap(file);
        const ratio = bitmap.width / bitmap.height;
        if (bitmap.width < 300 || bitmap.height < 300 || ratio < 0.4 || ratio > 2.5) {
          bitmap.close();
          throw new Error("Images must be at least 300 px on each side with a 2:5 to 5:2 aspect ratio.");
        }
        bitmap.close();
        const localImage = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => typeof reader.result === "string"
            ? resolve(reader.result)
            : reject(new Error("Unable to read image file."));
          reader.onerror = () => reject(new Error("Unable to read image file."));
          reader.readAsDataURL(file);
        });
        setParam(key, localImage);
        updateNodeData(id, { log: "" });
        return;
      }
      if (isOmniImage) {
        if (!["image/png", "image/jpeg", "image/webp"].includes(file.type)) {
          throw new Error("Images must be PNG, JPEG, JPG, or WebP; HEIC is not supported.");
        }
        if (file.size > 20 * 1024 * 1024) throw new Error("Each image must be 20 MB or smaller.");
        const reader = new FileReader();
        const localImage = await new Promise<string>((resolve, reject) => {
          reader.onload = () => typeof reader.result === "string"
            ? resolve(reader.result)
            : reject(new Error("Unable to read image file."));
          reader.onerror = () => reject(new Error("Unable to read image file."));
          reader.readAsDataURL(file);
        });
        setParam(key, localImage);
        updateNodeData(id, { log: "" });
        return;
      }
      const formData = new FormData();
      formData.append("file", file);
      const response = await fetch("/api/atlas/upload", { method: "POST", body: formData });
      const result = await response.json() as { url?: unknown; error?: unknown };
      if (!response.ok || typeof result.url !== "string") {
        throw new Error(typeof result.error === "string" ? result.error : "Atlas Cloud image upload failed.");
      }
      setParam(key, result.url);
      updateNodeData(id, { log: "" });
    } catch (e: any) {
      updateNodeData(id, { status: "error", log: e?.message ?? "Upload failed" });
    }
  };

  const connectedReferenceVideos = renderedEdges.filter(
    (edge) => edge.target === id && edge.targetHandle === "reference_videos"
  ).length;
  const connectedVeoInputs = new Set(renderedEdges
    .filter((edge) => edge.target === id)
    .map((edge) => edge.targetHandle));
  const connectedOmniInputs = new Set(renderedEdges
    .filter((edge) => edge.target === id)
    .map((edge) => edge.targetHandle));
  const omniReferenceEdges = renderedEdges.filter(
    (edge) => edge.target === id && edge.targetHandle === "reference_images"
  );
  const omniReferenceVideoEdges = renderedEdges.filter(
    (edge) => edge.target === id && /^reference_video_[1-3]$/.test(edge.targetHandle ?? "")
  );
  const omniTask = String(d.params?.task ?? OMNI_TASKS["Text to video"]);
  const omniOriginal = d.params?.model === OMNI_MODELS["Gemini Omni Flash (original)"];
  const omni11 = d.params?.model === OMNI_MODELS["Gemini Omni 1.1 Flash"];
  const omni12 = d.params?.model === OMNI_MODELS["Gemini Omni 1.2 Flash"];
  const omniMaxReferences = omniOriginal ? 5 : 10;
  const omniPromptEdge = renderedEdges.find((edge) => edge.target === id && edge.targetHandle === "prompt");
  const omniPromptNode = omniPromptEdge ? getNode(omniPromptEdge.source) : undefined;
  const omniPrompt = String((omniPromptNode?.data as { params?: { text?: unknown } } | undefined)?.params?.text ?? "");
  const omniSourceEdge = renderedEdges.find((edge) => edge.target === id && edge.targetHandle === "video");
  const omniVideoDuration = (nodeId: string, visited = new Set<string>()): number | null => {
    if (visited.has(nodeId)) return null;
    visited.add(nodeId);
    const sourceNode = getNode(nodeId);
    if (!sourceNode) return null;
    const sourceData = sourceNode.data as {
      type?: string;
      params?: Record<string, unknown>;
      outputs?: Record<string, unknown>;
    };
    if (sourceData.type !== "video/google-omni") {
      const duration = Number(sourceData.outputs?.duration_seconds);
      return Number.isFinite(duration) && duration > 0 ? duration : null;
    }
    const sourceParams = sourceData.params ?? {};
    const sourceTask = String(sourceParams.task);
    if (sourceTask === OMNI_TASKS["Extend video"] || sourceTask === OMNI_TASKS["Edit video"]) {
      const priorVideo = renderedEdges.find((edge) => edge.target === nodeId && edge.targetHandle === "video");
      if (!priorVideo) return null;
      const priorDuration = omniVideoDuration(priorVideo.source, visited);
      if (priorDuration === null) return null;
      return sourceTask === OMNI_TASKS["Extend video"]
        ? priorDuration + Number(sourceParams.duration)
        : priorDuration;
    }
    const duration = Number(sourceParams.duration);
    return Number.isInteger(duration) && duration >= 3 && duration <= 15 ? duration : null;
  };
  const omniSourceDuration = omniSourceEdge ? omniVideoDuration(omniSourceEdge.source) : null;
  const omniChainTotal = omniTask === OMNI_TASKS["Extend video"] && omniSourceDuration !== null
    ? omniSourceDuration + Number(d.params.duration)
    : null;
  const omniCostDuration = Number(d.params?.duration ?? OMNI_DEFAULTS.duration);
  const omniVariations = Number(d.params?.variations ?? OMNI_DEFAULTS.variations);
  const omniRate = OMNI_RATES[String(d.params?.model)]?.[omniTask] ?? 0;
  const omniEstimatedCost = omniTask === OMNI_TASKS["Edit video"]
    ? "varies (follows source video)"
    : `~$${(omniCostDuration * omniRate * omniVariations).toFixed(3)}`;
  const showOmniInput = (name: string) => {
    if (name === "prompt") return true;
    if (omniTask === OMNI_TASKS["Image to video"]) {
      if (name === "image") return true;
      if (name === "last_image") return !omniOriginal;
      return false;
    }
    if (omniTask === OMNI_TASKS["Ingredients to video"]) {
      return name === "reference_images"
        || (!omniOriginal && /^reference_video_[1-3]$/.test(name));
    }
    if (omniTask === OMNI_TASKS["Edit video"] || omniTask === OMNI_TASKS["Extend video"]) {
      return name === "video" || name === "reference_images";
    }
    return false;
  };
  const omniUsedRoleIndices = (prefix: string) => getNodes()
    .filter((candidate) => {
      const meta = candidate.data as { omniAutoCreatedFor?: string; omniRole?: string };
      return meta.omniAutoCreatedFor === id && meta.omniRole?.startsWith(`${prefix}_`);
    })
    .map((candidate) => Number((candidate.data as { omniRole: string }).omniRole.split("_").at(-1)))
    .filter(Number.isInteger);
  const nextOmniRoleIndex = (prefix: string) => {
    const used = new Set(omniUsedRoleIndices(prefix));
    let index = 1;
    while (used.has(index)) index++;
    return index;
  };
  const showSeedanceParam = (param: (typeof def.params)[number]) => {
    if (param.visibleWhen && d.params[param.visibleWhen.param] !== param.visibleWhen.value) return false;
    if (param.key === "bitrate_mode" && d.params.model === SEEDANCE_MODELS["Seedance 2.5"]) return false;
    return true;
  };
  const costDuration = Number(d.params?.duration ?? (isSeedance ? 5 : 8));
  const rate = isSeedance
    ? SEEDANCE_RATES[String(d.params?.model)] ?? 0
    : isVeo
      ? VEO_RATES[String(d.params?.model)] ?? 0
      : 0;
  const costCount = Number(d.params?.[isSeedance ? "variations" : "count"]) || 1;
  const estimatedCost = costDuration === -1
    ? "~varies"
    : `~$${(costDuration * rate * costCount).toFixed(3)}`;
  const inputLabels: Record<string, string> = {
    brief: "Draft prompt",
    first_frame: "First frame",
    last_frame: "Last frame",
    ingredient_1: "Ingredient 1",
    ingredient_2: "Ingredient 2",
    ingredient_3: "Ingredient 3",
    image: d.type === VFX_LIGHTING_REFERENCE_NODE_TYPE ? "Reference frame" : "First frame",
    reference_image: d.type === VFX_VIDEO_REFINE_NODE_TYPE ? "Lighting reference" : "reference_image",
    last_image: "Last frame",
    reference_images: "Reference images",
    reference_video_1: "Reference video 1",
    reference_video_2: "Reference video 2",
    reference_video_3: "Reference video 3",
    video: "Source video",
    reference_videos: "Reference video",
    reference_audios: "Reference audio (coming soon)",
  };
  const klingTask = String(d.params?.task ?? KLING_TASKS["Text to video"]);
  const klingModel = String(d.params?.model ?? KLING_MODELS["Kling 4.0"]);
  const klingIsMotion = klingModel === KLING_MODELS["Kling 2.6 Pro Motion Control"];
  const klingIsV3 = !klingIsMotion && klingModel !== KLING_MODELS["Kling 4.0"];
  const klingIsImageTask = klingTask === KLING_TASKS["Image to video"];
  const klingIsIngredients = klingTask === KLING_TASKS["Ingredients to video"];
  const klingIsEdit = klingTask === KLING_TASKS["Edit video"];
  const klingIncoming = renderedEdges.filter((edge) => edge.target === id);
  const klingConnectedHandles = new Set(klingIncoming.map((edge) => edge.targetHandle));
  const klingKeyframeEdges = klingIncoming.filter((edge) =>
    ["image", "middle_images", "last_image", "end_image"].includes(edge.targetHandle ?? "")
  );
  const klingReferenceImageEdges = klingIncoming.filter((edge) => edge.targetHandle === "reference_images");
  const klingReferenceVideoEdges = klingIncoming.filter((edge) => /^reference_video_[1-5]$/.test(edge.targetHandle ?? ""));
  const klingSourceVideoEdge = klingIncoming.find((edge) => edge.targetHandle === "video");
  const klingPromptEdge = klingIncoming.find((edge) => edge.targetHandle === "prompt");
  const klingPromptNode = klingPromptEdge ? getNode(klingPromptEdge.source) : undefined;
  const klingPrompt = String((klingPromptNode?.data as { params?: { text?: unknown } } | undefined)?.params?.text ?? "");
  const klingSubjects = Array.isArray(d.params?.elements) ? d.params.elements as Record<string, unknown>[] : [];
  const klingVoiceIds = Array.isArray(d.params?.voice_ids) ? d.params.voice_ids as string[] : [];
  const klingInputCount = klingKeyframeEdges.length + klingReferenceImageEdges.length
    + klingReferenceVideoEdges.length + Number(Boolean(klingSourceVideoEdge))
    + klingSubjects.length + klingVoiceIds.filter(Boolean).length
    + klingSubjects.reduce((count, subject) => count
      + (subject.kind === "new" && subject.type === "video"
        ? Number(Boolean(subject.reference_video))
        : subject.kind === "new" && subject.type === "image"
          ? Number(Boolean(subject.frontal_image)) + (Array.isArray(subject.extra_images)
            ? subject.extra_images.filter(Boolean).length
            : 0)
          : 0), 0);
  const klingDuration = Number(d.params?.duration ?? KLING_DEFAULTS.duration);
  const klingRate = KLING_RATES[klingModel] ?? 0;
  const klingCost = `~$${(klingDuration * klingRate).toFixed(3)} (${klingDuration}s × $${klingRate.toFixed(3)}/s)`;
  const klingOwnedNodes = getNodes().filter((candidate) =>
    (candidate.data as { klingAutoCreatedFor?: string }).klingAutoCreatedFor === id
  );
  const klingRoleIndices = (prefix: string) => klingOwnedNodes
    .map((candidate) => (candidate.data as { klingRole?: string }).klingRole ?? "")
    .filter((role) => new RegExp(`^${prefix}_\\d+$`).test(role))
    .map((role) => Number(role.split("_").at(-1)));
  const klingNextRole = (prefix: string) => {
    return Math.max(0, ...klingRoleIndices(prefix)) + 1;
  };
  const klingImageTotal = klingKeyframeEdges.length + klingReferenceImageEdges.length;
  const klingInputVisible = (name: string) => {
    if (name === "prompt") return true;
    if (klingIsMotion) return name === "image" || name === "video";
    if (klingIsImageTask) {
      if (name === "image" || name === "middle_images" && !klingIsV3) return true;
      return klingIsV3 ? name === "end_image" : name === "last_image";
    }
    if (klingIsIngredients) {
      return ["image", "middle_images", "last_image", "reference_images"].includes(name)
        || /^reference_video_[1-5]$/.test(name);
    }
    if (klingIsEdit) return name === "video" || name === "reference_images"
      || /^reference_video_[1-4]$/.test(name);
    return false;
  };
  const klingAspectOptions = klingIsV3
    ? ["16:9", "9:16", "1:1"]
    : klingIsIngredients
      ? ["Auto", "16:9", "9:16", "1:1", "21:9"]
      : ["16:9", "9:16", "1:1", "21:9"];
  const klingAspectVisible = klingTask === KLING_TASKS["Text to video"] || klingIsIngredients;
  const klingVideoCount = klingReferenceVideoEdges.length + Number(Boolean(klingSourceVideoEdge));
  const klingSubjectVideoCount = klingSubjects.filter((subject) => subject.kind === "new" && subject.type === "video").length;
  const updateKlingSubjectCount = (value: string) => {
    const next = klingSubjects.slice();
    if (value) next.push({
      kind: "new",
      name: "",
      description: "",
      type: "image",
      frontal_image: "",
      extra_images: [""],
      reference_video: "",
    });
    setParam("elements", next);
  };
  const updateKlingVoiceCount = (value: string) => {
    const next = klingVoiceIds.slice();
    if (value) next.push("");
    setParam("voice_ids", next);
  };
  const klingReferenceTagHint = klingIsImageTask
    ? "@image_1 (first frame), @image_2 ... (middle, then last)"
    : klingIsIngredients
      ? "@image_N, @video_N, @element_N, @voice_N"
      : klingIsEdit
        ? "The video to edit is @video_1; other inputs are @image_N, @video_2 onward, @element_N, @voice_N"
        : "";
  const assistantIncoming = renderedEdges.filter((edge) => edge.target === id);
  const assistantImageSetup = Object.entries(PROMPT_CONTEXT_IMAGE_INPUTS).flatMap(([handle, label]) => {
    const count = assistantIncoming.filter((edge) => edge.targetHandle === handle).length;
    return count > 0 ? [handle === "reference_images" ? `${label} (${count} connected)` : label] : [];
  });
  const connectedAssistantTargets = isPromptNode && isAssistantEnabled
    ? findPromptAssistantTargets(id, assistantTargetNodes, renderedEdges) : [];
  const connectedAssistantContext = promptAssistantTargetContext(connectedAssistantTargets);
  const promptHelpText = String(d.params?.text ?? "");
  const promptHelpTooLong = promptHelpText.length > OLLAMA_PROMPT_CONTEXT_MAX_LENGTH;

  return (
    <WorkflowPortContext.Provider value={{ vertical: Boolean(runControl?.vertical), inputs: Object.keys(def.inputs) }}>
    <>
    {selected && (
      <NodeResizeControl
        position="bottom-right"
        minWidth={250}
        minHeight={isPromptNode ? 220 : 160}
        maxWidth={900}
        maxHeight={1200}
        className="ff-node-resize-control"
      >
        <span className="ff-node-resize-glyph" title="Drag to resize node" aria-hidden="true" />
      </NodeResizeControl>
    )}
    <div className={`ff-node${isPromptNode ? " ff-node-prompt" : ""}`} data-status={d.status}>
      <div className="ff-head">
        <span className="ff-node-label">{d.title ?? def.label}</span>
        {d.status && d.status !== "idle" && (
          <span className="ff-node-status" aria-live="polite">
            {d.status === "running" ? "Running" : d.status === "queued" ? "Queued" : d.status === "done" ? "Done" : d.status === "error" ? "Error" : ""}
          </span>
        )}
        {runControl?.isRunning && runControl.lowSettingsNodeIds.includes(id) && (
          <span className="ff-node-low-badge">Low</span>
        )}
        <i className="ff-dot" />
        {def.category !== "Input" && runControl && !isWan && !isMiniMax && !isFlux3 && !isFlux3Video && (
          <button
            className="ff-node-run"
            type="button"
            aria-label={`Run ${d.title ?? def.label}`}
            title="Run this node and the nodes connected upstream"
            disabled={runControl.isRunning}
            onClick={(event) => {
              event.stopPropagation();
              runControl.runNode(id);
            }}
          >
            Run
          </button>
        )}
      </div>
      {d.type === "input/image" && d.params.storyboardFrameRef && (
        <div className="ff-node-hint">
          This storyboard frame resolves when the workflow runs. Connect it to an image input; Google Gemini Image supports inline reference frames.
        </div>
      )}
      {d.type === "input/image" && d.params.projectCharacterRef && (
        <div className="ff-node-hint">
          This approved project character reference resolves when the workflow runs. Connect it to a model&apos;s reference-image input.
        </div>
      )}
      {d.type === "input/image" && (
        <div className="ff-node-hint">
          Use a proxy layout, gray playblast frame, or reference image. Connect it to a generation node&apos;s first-frame or reference-image input; this is visual conditioning, not a hard geometry constraint.
        </div>
      )}
      {d.type === "input/video" && (
        <div className="ff-node-hint">
          A playblast can be used where the selected generation task accepts a reference or source video. The model may not reproduce its camera path exactly.
        </div>
      )}
      {def.integration === "pending" && (
        <div className="ff-node-notice">API setup required before this model can run.</div>
      )}
      {d.type === "openai/gpt-image" && (
        <div className="ff-node-notice">
          Uses OPENAI_API_KEY. OpenAI image usage is billed separately.
        </div>
      )}
      {isSeedance && (
        <div className={`ff-node-notice${seedanceAtlasTask ? "" : " ff-access-pending"}`}>
          {seedanceAtlasTask
            ? `Atlas Cloud API connected: Seedance 2.5 ${d.params.task === "text-to-video" ? "Text" : "Image"} to video.`
            : "Atlas Cloud API is connected for Seedance 2.5 Text to video and Image to video only."}
        </div>
      )}
      {d.type === "video/veo" && (
        <div className="ff-node-notice">Atlas Cloud API connected for supported Veo 3.1 text, image, and reference-to-video tasks.</div>
      )}
      {d.type === "video/kling" && (
        <div className="ff-node-notice">Atlas Cloud API connected for supported Kling models and tasks.</div>
      )}
      {d.type === "video/google-omni" && (
        <div className="ff-node-notice">Atlas Cloud API connected for Gemini Omni Flash text, image, reference, and video-edit tasks.</div>
      )}
      {isWan && <WanNodeControls nodeId={id} nodeData={d} workflowRunning={Boolean(runControl?.isRunning)} />}
      {isMiniMax && <MiniMaxNodeControls nodeId={id} nodeData={d} workflowRunning={Boolean(runControl?.isRunning)} />}
      {isFlux3 && <Flux3NodeControls nodeId={id} nodeData={d} workflowRunning={Boolean(runControl?.isRunning)} />}
      {isFlux3Video && <Flux3VideoNodeControls nodeId={id} nodeData={d} workflowRunning={Boolean(runControl?.isRunning)} />}
      {seedanceImageToVideo && (
        <div className="ff-node-hint">
          Connect any image output directly to First frame or Last frame; Run executes upstream nodes first.
          Output aspect ratio follows the first-frame image on Atlas Cloud.
        </div>
      )}

      {Object.entries(def.inputs)
        .filter(([name]) => {
          if (isWan || isMiniMax || isFlux3 || isFlux3Video) return false;
          if (isOmni) return showOmniInput(name);
          if (isKling) return klingInputVisible(name);
          const condition = def.conditionalInputs?.[name];
          return !condition || d.params[condition.param] === condition.value;
        })
        .map(([name, type]) => (
          <Fragment key={name}>
            <div className="ff-port ff-in">
              <Handle type="target" position={runControl?.vertical ? Position.Top : Position.Left} id={name}
                isConnectable={!def.disabledInputs?.[name]}
                title={def.disabledInputs?.[name]}
                style={{ background: PORT_COLORS[type], opacity: def.disabledInputs?.[name] ? 0.4 : 1,
                  ...(runControl?.vertical ? { left: verticalPortOffset(Object.keys(def.inputs), name) } : {}) }} />
              {isKling
                ? name === "middle_images" ? "Middle keyframes"
                  : name === "end_image" ? "Last frame"
                    : /^reference_video_/.test(name) ? `Reference video ${name.split("_").at(-1)}`
                      : inputLabels[name] ?? name
                : inputLabels[name] ?? name}
            </div>
            {isOmni && name === "prompt" && (
              <>
                <div className="ff-node-hint">{omni12
                  ? "Describe how to use each reference in natural language; reference tags are deprecated for Omni 1.2."
                  : "Refer to references as <IMAGE_REF_0>, <IMAGE_REF_1>, <VIDEO_REF_0> (0-based, in connection order)."}</div>
                <div className={`ff-omni-note${omniPrompt.length > 20000 ? " ff-omni-warning" : ""}`}>
                  Prompt maximum: 20,000 characters ({omniPrompt.length}/20,000).
                </div>
                {omniTask === OMNI_TASKS["Ingredients to video"] && (
                  <div className="ff-node-hint">Reference order follows the connected image/video inputs.</div>
                )}
              </>
            )}
            {isKling && name === "prompt" && (
              <>
                {klingReferenceTagHint && <div className="ff-node-hint">{klingReferenceTagHint}</div>}
                <div className={`ff-kling-note${klingPrompt.length > (klingIsMotion ? 2500 : /[^\u0000-\u007f]/.test(klingPrompt) ? 11000 : 26000) ? " ff-kling-warning" : ""}`}>
                  {klingIsMotion ? "Optional prompt, up to 2,500 characters." : "Prompt maximum: 26,000 characters (11,000 for non-English text). Image-to-video prompts are optional."}
                  {klingIsIngredients && <div>If your prompt mentions none of the references, all of them are used automatically.</div>}
                  {!klingIsImageTask && <div>You can describe what to avoid in the prompt.</div>}
                </div>
              </>
            )}
            {isSeedance && name === "prompt" && d.params.task === "reference-to-video" && (
              <div className="ff-node-hint">
                Refer to references as @Image1, @Image2, @Video1, @Audio1
              </div>
            )}
          </Fragment>
        ))}

      {isKling && klingIsImageTask && !klingConnectedHandles.has("image") && (
        <div className="ff-node-warning">Image to video requires a connected first frame.</div>
      )}
      {isKling && klingIsEdit && !klingConnectedHandles.has("video") && (
        <div className="ff-node-warning">Edit video requires a connected source video.</div>
      )}
      {isKling && klingIsMotion && (!klingConnectedHandles.has("image") || !klingConnectedHandles.has("video")) && (
        <div className="ff-node-warning">Connect a character image and a motion reference video.</div>
      )}
      {isKling && klingIsMotion && (
        <div className="ff-kling-note">Use a clear character image and a single-person MP4 or MOV motion video. Follow image: 3–10 seconds; follow video: 3–30 seconds. Uploads are limited to 100 MB. Atlas validates URL-based video metadata.</div>
      )}
      {isKling && klingIsIngredients && klingReferenceImageEdges.length === 0
        && klingReferenceVideoEdges.length === 0 && klingSubjects.length === 0 && (
        <div className="ff-node-warning">Ingredients to video requires at least one reference image, reference video, or subject.</div>
      )}
      {isKling && !klingIsMotion && klingTask !== KLING_TASKS["Text to video"] && (
        <div className="ff-kling-note">Keyframe images: JPG, JPEG, or PNG; 30 MB maximum; at least 300 px per side; aspect ratio 2:5 to 5:2.</div>
      )}
      {isKling && (klingIsIngredients || klingIsEdit) && (
        <div className="ff-kling-note">Reference and source videos: MP4 or MOV, 300 MB maximum, 3 to 30 seconds; references must total 3 to 30 seconds; 700 to 4553 px. Input video seconds are billed.</div>
      )}

      {isKling && (klingIsIngredients || klingIsEdit) && (
        <section className="ff-kling-editor">
          <div className="ff-kling-editor-heading">
            <strong>Subjects (elements)</strong>
            <button type="button" className="ff-kling-small-button nodrag" disabled={klingSubjects.length >= 7}
              onClick={() => updateKlingSubjectCount("new")}>
              Add subject ({klingSubjects.length}/7)
            </button>
          </div>
          {klingSubjects.map((subject, index) => {
            const existing = subject.kind === "existing";
            const videoCharacter = subject.kind === "new" && subject.type === "video";
            return (
              <div className="ff-kling-subject" key={`subject-${index}`}>
                <div className="ff-kling-editor-heading">
                  <strong>Subject {index + 1}</strong>
                  <button type="button" className="ff-kling-remove nodrag"
                    onClick={() => setParam("elements", klingSubjects.filter((_, subjectIndex) => subjectIndex !== index))}>
                    Remove
                  </button>
                </div>
                <label className="ff-kling-field">
                  <span>Subject source</span>
                  <select className="nodrag" value={existing ? "existing" : "new"}
                    onChange={(event) => setKlingSubject(index, event.target.value === "existing"
                      ? { kind: "existing", id: "", name: "" }
                      : { kind: "new", name: "", description: "", type: "image", frontal_image: "", extra_images: [""] })}>
                    <option value="existing">Existing subject ID</option>
                    <option value="new">New subject</option>
                  </select>
                </label>
                {existing ? (
                  <label className="ff-kling-field">
                    <span>Existing subject ID (64-bit integer)</span>
                    <input className="nodrag" type="text" inputMode="numeric" value={String(subject.id ?? "")}
                      onChange={(event) => setKlingSubject(index, { id: event.target.value, name: "" })} />
                  </label>
                ) : (
                  <>
                    <label className="ff-kling-field">
                      <span>Name (max 20 characters)</span>
                      <input className="nodrag" maxLength={20} value={String(subject.name ?? "")}
                        onChange={(event) => setKlingSubject(index, { name: event.target.value })} />
                    </label>
                    <label className="ff-kling-field">
                      <span>Description (max 100 characters)</span>
                      <textarea className="nodrag nowheel" rows={2} maxLength={100} value={String(subject.description ?? "")}
                        onChange={(event) => setKlingSubject(index, { description: event.target.value })} />
                    </label>
                    <label className="ff-kling-field">
                      <span>Subject type</span>
                      <select className="nodrag" value={String(subject.type ?? "image")}
                        onChange={(event) => setKlingSubject(index, event.target.value === "video"
                          ? { type: "video", reference_video: "" }
                          : { type: "image", frontal_image: "", extra_images: [""] })}>
                        <option value="image">Image-based</option>
                        <option value="video" disabled={klingSubjectVideoCount >= 3 && !videoCharacter}>Video character</option>
                      </select>
                    </label>
                    {videoCharacter ? (
                      <>
                        <label className="ff-kling-field">
                          <span>Reference video (3 to 8 seconds)</span>
                          <input className="nodrag" type="text" placeholder="Public MP4 or MOV URL"
                            value={String(subject.reference_video ?? "")}
                            onChange={(event) => setKlingSubject(index, { reference_video: event.target.value })} />
                          <input className="nodrag" type="file" accept="video/mp4,video/quicktime"
                            onChange={(event) => void setKlingSubjectImage(index, "reference_video", event.target.files?.[0])} />
                        </label>
                        <div className="ff-kling-note">Video characters are for realistic humans only.</div>
                      </>
                    ) : (
                      <>
                        <label className="ff-kling-field">
                          <span>Frontal image (required)</span>
                          <input className="nodrag" type="text" placeholder="Public JPG or PNG URL"
                            value={String(subject.frontal_image ?? "")}
                            onChange={(event) => setKlingSubject(index, { frontal_image: event.target.value })} />
                          <input className="nodrag" type="file" accept="image/jpeg,image/png"
                            onChange={(event) => void setKlingSubjectImage(index, "frontal_image", event.target.files?.[0])} />
                        </label>
                        {(Array.isArray(subject.extra_images) ? subject.extra_images : [""]).map((image, imageIndex) => (
                          <label className="ff-kling-field" key={`subject-${index}-image-${imageIndex}`}>
                            <span>Extra image {imageIndex + 1}</span>
                            <input className="nodrag" type="text" placeholder="Public JPG or PNG URL" value={String(image ?? "")}
                              onChange={(event) => {
                                const extra = Array.isArray(subject.extra_images) ? [...subject.extra_images] : [""];
                                extra[imageIndex] = event.target.value;
                                setKlingSubject(index, { extra_images: extra });
                              }} />
                            <input className="nodrag" type="file" accept="image/jpeg,image/png"
                              onChange={(event) => void setKlingSubjectImage(index, "extra_images", event.target.files?.[0], imageIndex)} />
                          </label>
                        ))}
                        <button type="button" className="ff-kling-small-button nodrag"
                          disabled={(Array.isArray(subject.extra_images) ? subject.extra_images.length : 0) >= 3}
                          onClick={() => setKlingSubject(index, {
                            extra_images: [...(Array.isArray(subject.extra_images) ? subject.extra_images : []), ""],
                          })}>
                          Add extra image
                        </button>
                      </>
                    )}
                  </>
                )}
              </div>
            );
          })}
        </section>
      )}
      {isKling && (klingIsIngredients || klingIsEdit) && (
        <section className="ff-kling-editor">
          <div className="ff-kling-editor-heading">
            <strong>Voice IDs</strong>
            <button type="button" className="ff-kling-small-button nodrag" disabled={klingVoiceIds.length >= 3}
              onClick={() => updateKlingVoiceCount("new")}>
              Add Voice ID ({klingVoiceIds.length}/3)
            </button>
          </div>
          {klingVoiceIds.map((voice, index) => (
            <label className="ff-kling-field" key={`voice-${index}`}>
              <span>Voice ID {index + 1}</span>
              <div className="ff-kling-inline">
                <input className="nodrag" type="text" value={voice}
                  onChange={(event) => setParam("voice_ids", klingVoiceIds.map((value, voiceIndex) =>
                    voiceIndex === index ? event.target.value : value
                  ))} />
                <button type="button" className="ff-kling-remove nodrag"
                  onClick={() => setParam("voice_ids", klingVoiceIds.filter((_, voiceIndex) => voiceIndex !== index))}>
                  Remove
                </button>
              </div>
            </label>
          ))}
        </section>
      )}
      {isKling && (klingIsIngredients || klingIsEdit) && (
        <div className={`ff-kling-note${klingInputCount > 15 ? " ff-kling-warning" : ""}`}>Inputs: {klingInputCount} / 15</div>
      )}

      {isKling && klingIsIngredients && (
        <div className="ff-kling-button-list">
          <button type="button" className="ff-kling-add nodrag" disabled={klingImageTotal >= 10}
            onClick={() => {
              const index = klingNextRole("ingredient");
              addKlingImageInput(`ingredient_${index}`, `Ingredient ${index}`, "reference_images");
            }}>
            Add ingredient ({klingReferenceImageEdges.length}/10)
          </button>
          <button type="button" className="ff-kling-add nodrag"
            disabled={klingImageTotal >= 10 || klingConnectedHandles.has("image") || klingOwnedNodes.some((candidate) => (candidate.data as { klingRole?: string }).klingRole === "first_frame")}
            onClick={() => addKlingImageInput("first_frame", "First frame", "image")}>
            Add first frame
          </button>
          <button type="button" className="ff-kling-add nodrag"
            disabled={klingImageTotal >= 10 || klingRoleIndices("middle").length >= 8}
            onClick={() => {
              const index = klingNextRole("middle");
              addKlingImageInput(`middle_${index}`, `Middle keyframe ${index}`, "middle_images");
            }}>
            Add middle keyframe
          </button>
          <button type="button" className="ff-kling-add nodrag"
            disabled={klingImageTotal >= 10 || klingConnectedHandles.has("last_image") || klingOwnedNodes.some((candidate) => (candidate.data as { klingRole?: string }).klingRole === "last_frame")}
            onClick={() => addKlingImageInput("last_frame", "Last frame", "last_image")}>
            Add last frame
          </button>
        </div>
      )}
      {isKling && klingIsImageTask && !klingIsV3 && (
        <div className="ff-kling-button-list">
          <button type="button" className="ff-kling-add nodrag"
            disabled={klingImageTotal >= 10 || klingRoleIndices("middle").length >= 8}
            onClick={() => {
              const index = klingNextRole("middle");
              addKlingImageInput(`middle_${index}`, `Middle keyframe ${index}`, "middle_images");
            }}>
            Add middle keyframe ({klingRoleIndices("middle").length}/8)
          </button>
        </div>
      )}
      {isKling && klingIsEdit && (
        <button type="button" className="ff-kling-add nodrag" disabled={klingReferenceImageEdges.length >= 10}
          onClick={() => {
            const index = klingNextRole("reference_image");
            addKlingImageInput(`reference_image_${index}`, `Reference image ${index}`, "reference_images");
          }}>
          Add reference image ({klingReferenceImageEdges.length}/10)
        </button>
      )}
      {isKling && !klingIsV3 && !klingIsMotion && <div className="ff-kling-note">Audio is generated natively. There is no audio control.</div>}
      {isKling && klingIsV3 && <div className="ff-kling-note">Resolution is fixed by the selected V3.0 tier.</div>}
      {isKling && klingIsV3 && klingIsImageTask && (
        <div className="ff-kling-note">The last frame is passed as end_image for V3.0.</div>
      )}

      {isOmni && omniTask === OMNI_TASKS["Ingredients to video"] && (
        <button
          type="button"
          className="ff-omni-add nodrag"
          disabled={omniReferenceEdges.length >= omniMaxReferences}
          title={omniReferenceEdges.length >= omniMaxReferences ? `Maximum ${omniMaxReferences} images` : undefined}
          onClick={() => {
            const index = nextOmniRoleIndex("ingredient");
            addOmniImageInput(`ingredient_${index}`, `Ingredient ${index}`);
          }}
        >
          Add ingredient ({omniReferenceEdges.length}/{omniMaxReferences})
        </button>
      )}
      {isOmni && [OMNI_TASKS["Edit video"], OMNI_TASKS["Extend video"]].includes(omniTask as never) && (
        <button
          type="button"
          className="ff-omni-add nodrag"
          disabled={omniReferenceEdges.length >= omniMaxReferences}
          title={omniReferenceEdges.length >= omniMaxReferences ? `Maximum ${omniMaxReferences} images` : undefined}
          onClick={() => {
            const index = nextOmniRoleIndex("reference_image");
            addOmniImageInput(`reference_image_${index}`, `Reference image ${index}`);
          }}
        >
          Add reference image ({omniReferenceEdges.length}/{omniMaxReferences})
        </button>
      )}

      {isOmni && (
        <div className="ff-omni-note">Audio is always generated natively.</div>
      )}
      {isOmni && omniTask === OMNI_TASKS["Image to video"] && !connectedOmniInputs.has("image") && (
        <div className="ff-node-warning">Image to video requires a connected first frame.</div>
      )}
      {isOmni && omniTask === OMNI_TASKS["Ingredients to video"]
        && omniReferenceEdges.length === 0 && omniReferenceVideoEdges.length === 0 && (
        <div className="ff-node-warning">Ingredients to video requires at least one reference image or video.</div>
      )}
      {isOmni && [OMNI_TASKS["Edit video"], OMNI_TASKS["Extend video"]].includes(omniTask as never)
        && !connectedOmniInputs.has("video") && (
        <div className="ff-node-warning">{omniTask === OMNI_TASKS["Edit video"] ? "Edit video" : "Extend video"} requires a source video.</div>
      )}
      {isOmni && omniTask === OMNI_TASKS["Ingredients to video"] && (
        <div className="ff-omni-note">Reference videos: up to 3, MP4 only, 3 seconds or shorter, and must be public URLs.
          {omni12 && " For durations over 10 seconds, only one reference video is supported."}</div>
      )}
      {isOmni && omni12 && omniTask === OMNI_TASKS["Image to video"] && (
        <div className="ff-omni-note">Using a last frame limits duration to 10 seconds.</div>
      )}
      {isOmni && [
        OMNI_TASKS["Image to video"],
        OMNI_TASKS["Ingredients to video"],
        OMNI_TASKS["Edit video"],
        OMNI_TASKS["Extend video"],
      ].includes(omniTask as never) && (
        <div className="ff-omni-note">Images: PNG, JPEG, JPG or WebP only; 20 MB maximum each. HEIC is not supported.</div>
      )}
      {isOmni && (omniTask === OMNI_TASKS["Edit video"] || omniTask === OMNI_TASKS["Extend video"]) && (
        <>
          <div className="ff-omni-note">
            Source video: MP4, public URL.
            {omni11 && " Omni 1.1 sources must be 10 seconds or shorter; extension chains must not exceed 40 seconds."}
            {omni12 && omniTask === OMNI_TASKS["Edit video"] && " Omni 1.2 edit sources must be 3 to 15 seconds long."}
            {omni12 && omniTask === OMNI_TASKS["Extend video"] && " Omni 1.2 uses the last 10 seconds as context."}
          </div>
          {omni11 && omniTask === OMNI_TASKS["Extend video"] && omniChainTotal !== null && (
            <div className={`ff-omni-note${omniChainTotal > 40 ? " ff-omni-warning" : ""}`}>
              Chain total: {omniChainTotal} s of 40 s
            </div>
          )}
          {omni11 && omniSourceDuration !== null && omniSourceDuration > 10 && (
            <div className="ff-node-warning">Omni 1.1 source videos must be 10 seconds or shorter.</div>
          )}
        </>
      )}
      {isOmni && omniOriginal && (
        <div className="ff-omni-note">720p availability is unverified on Atlas for Gemini Omni Flash (original).</div>
      )}

      {isSeedance && d.params.task === "reference-to-video"
        && ["edit", "extend"].includes(d.params.omni_reference_task_type)
        && connectedReferenceVideos !== 1 && (
          <div className="ff-node-warning" key="reference-video-warning">
            {connectedReferenceVideos === 0
              ? `${d.params.omni_reference_task_type === "edit" ? "Edit" : "Extend"} requires exactly one connected reference video.`
              : "Connect exactly one reference video for this task."}
          </div>
        )}
      {isVeo && d.params.task === "image-to-video" && !connectedVeoInputs.has("first_frame") && (
        <div className="ff-node-warning">Image to video requires a connected first frame.</div>
      )}
      {isVeo && d.params.task === "reference-to-video"
        && !["ingredient_1", "ingredient_2", "ingredient_3"].some((handle) => connectedVeoInputs.has(handle)) && (
          <div className="ff-node-warning">Ingredients to video requires at least one connected image.</div>
        )}

      {def.params.filter((param) => {
        if (isWan || isMiniMax || isFlux3 || isFlux3Video) return false;
        if (isPromptAssistant) return false;
        if (isPromptNode && ["conversation", "refined_prompt"].includes(param.key)) return false;
        if (param.visibleWhen && d.params[param.visibleWhen.param] !== param.visibleWhen.value) return false;
        if (isSeedance && !showSeedanceParam(param)) return false;
        if (seedanceImageToVideo && param.key === "ratio") return false;
        if (seedanceImageToVideo && param.key === "bitrate_mode") return false;
        if (isOmni && param.key === "aspect_ratio"
          && [OMNI_TASKS["Edit video"], OMNI_TASKS["Extend video"]].includes(omniTask as never)) return false;
        if (isOmni && !omniOriginal && omniTask === OMNI_TASKS["Edit video"]
          && ["duration", "resolution"].includes(param.key)) return false;
        if (isKling && param.key === "aspect_ratio" && !klingAspectVisible) return false;
        if (isKling && param.key === "resolution" && klingIsV3) return false;
        if (isKling && param.key === "sound" && !klingIsV3) return false;
        if (isKling && klingIsMotion && ["duration", "aspect_ratio", "resolution", "sound"].includes(param.key)) return false;
        if (isKling && !klingIsMotion && ["character_orientation", "keep_original_audio"].includes(param.key)) return false;
        return true;
      }).map((p) => (
        <label className={`ff-param${p.kind === "toggle" ? " ff-param-toggle" : ""}${isPromptNode && p.key === "text" ? " ff-prompt-editor-param" : ""}`} key={p.key}>
          <span>
            {p.key === "duration" && isOmni && omniTask === OMNI_TASKS["Extend video"]
              ? "Extension length (seconds)"
              : p.key === "duration" && isKling && klingIsEdit
                ? "Output length (seconds)"
                : d.paramLabels?.[p.key] ?? p.label}
          </span>
          {p.kind === "toggle" ? (
            <input className="ff-toggle nodrag" type="checkbox" checked={Boolean(d.params[p.key])}
              onChange={(e) => {
                const checked = e.target.checked;
                setParam(p.key, checked);
                if (isSeedance && p.key === "draft" && checked) setParam("resolution", "480p");
              }} />
          ) : p.kind === "select" ? (
            (() => {
              const options = p.optionsByParam
                ? p.optionsByParam.values[d.params[p.optionsByParam.param]] ?? p.options ?? []
                : p.options ?? [];
              const actualOptions = isOmni && p.key === "duration"
                ? options.filter((option) => Number(option) <= (omni12 && omniTask !== OMNI_TASKS["Extend video"] ? 15 : 10))
                : isKling && p.key === "aspect_ratio"
                ? klingAspectOptions
                : seedanceImageToVideo && p.key === "resolution"
                  ? options.filter((option) => ["480p", "720p", "1080p"].includes(option))
                  : options;
              const selectedValue = actualOptions.includes(d.params[p.key])
                ? d.params[p.key]
                : p.key === "aspect_ratio" && isKling && klingIsIngredients
                  ? "Auto"
                  : p.default ?? actualOptions[0] ?? "";
              const isEdit = isSeedance && d.params.task === "reference-to-video"
                && d.params.omni_reference_task_type === "edit" && p.key === "duration";
              const isForcedRatio = isSeedance && d.params.task === "reference-to-video"
                && ["edit", "extend"].includes(d.params.omni_reference_task_type) && p.key === "ratio";
              const disabled = Boolean(
                (p.disabledWhen && d.params[p.disabledWhen.param] === p.disabledWhen.value)
                || isEdit || isForcedRatio
                || (isVeo && p.key === "duration" && d.params.task === "reference-to-video")
              );
              const optionLabel = (option: string) => isOmni && omniOriginal && p.key === "resolution" && option === "720p"
                ? "720p (Atlas availability unverified)"
                : p.optionLabels?.[option] ?? option;
              const optionGroups = p.optionGroups?.map((group) => ({
                ...group,
                options: group.options.filter((option) => actualOptions.includes(option)),
              })).filter((group) => group.options.length > 0);
              return (
                <select className="nodrag" value={selectedValue} disabled={disabled}
                  onChange={(e) => setSelectParam(p.key, e.target.value)}>
                  {optionGroups
                    ? optionGroups.map((group) => (
                        <optgroup key={group.label} label={group.label}>
                          {group.options.map((option) => (
                            <option key={option} value={option}>{optionLabel(option)}</option>
                          ))}
                        </optgroup>
                      ))
                    : actualOptions.map((option) => <option key={option} value={option}>{optionLabel(option)}</option>)}
                </select>
              );
            })()
          ) : p.kind === "textarea" ? (
            <textarea className={`nodrag nowheel${isPromptNode && p.key === "text" ? " ff-prompt-editor" : ""}`} rows={3} value={d.params[p.key] ?? ""}
              onChange={(e) => setParam(p.key, e.target.value)} />
          ) : p.kind === "number" ? (
            <input className="nodrag" type={isKling && p.key === "cfg_scale" ? "range" : "number"}
              min={isKling && p.key === "cfg_scale" ? 0 : undefined}
              max={isKling && p.key === "cfg_scale" ? 1 : undefined}
              step={isKling && p.key === "cfg_scale" ? 0.01 : p.key === "seed" ? 1 : undefined}
              value={d.params[p.key] ?? 0}
              onChange={(e) => setParam(p.key, isOmni && p.key === "seed" && e.target.value === ""
                ? -1
                : e.target.value)} />
          ) : p.kind === "file" ? (
            <>
              <input className="nodrag" type="text" placeholder="https://…" value={d.params[p.key] ?? ""}
                onChange={(e) => {
                  setParam(p.key, e.target.value);
                  if (d.type === "input/video") setParam("duration_seconds", undefined);
                }} />
              <input className="nodrag" type="file"
                accept={d.type === "input/video" ? "video/mp4,video/quicktime" : isKlingImage ? "image/jpeg,image/png" : isOmniImage ? "image/png,image/jpeg,image/webp" : "image/*"}
                onChange={(e) => upload(p.key, e.target.files?.[0])} />
            </>
          ) : (
            <input className="nodrag" type="text" value={d.params[p.key] ?? ""}
              onChange={(e) => setParam(p.key, e.target.value)} />
          )}
          {p.helperText
            && (p.key !== "draft" || d.params.draft)
            && (p.key !== "resolution" || (d.params.model === SEEDANCE_MODELS["Seedance 2.5"] && d.params.resolution === "4k-esr")) && (
            <small className="ff-param-help">{p.helperText}</small>
          )}
          {isKling && p.key === "resolution" && (
            <small className="ff-param-help">1080p-esr enhances a 720p render. 2k-esr and 4k-esr enhance a 1080p render (not native). Billed as the source generation plus the enhancement.</small>
          )}
        </label>
      ))}

      {def.category === "Video" && (
        <label className="ff-param">
          <span>Camera track JSON (optional)</span>
          <textarea
            className="nodrag nowheel"
            rows={5}
            value={typeof d.params.camera_track_json === "string" ? d.params.camera_track_json : ""}
            placeholder={CAMERA_TRACK_JSON_EXAMPLE}
            disabled={Boolean(runControl?.isRunning)}
            onChange={(event) => setParam("camera_track_json", event.target.value)}
          />
          <small className="ff-param-help">
            JSON v1 keyframes are appended to the prompt as approximate camera guidance, not a hard 3D constraint. Connect a proxy image or playblast too for visual staging.
          </small>
        </label>
      )}
      {def.category === "Audio" && (
        <div className="ff-node-notice nodrag">
          Atlas charges may apply. Stopping only stops waiting.
          {d.params.prediction_id && (
            <div>
              <span>Atlas job: {String(d.params.prediction_id)}</span>{" "}
              <button type="button" disabled={runControl?.isRunning}
                onClick={() => void runControl?.resumeAudio(id)}>Check job / retry saving</button>
            </div>
          )}
          {d.params.submission_uncertain && (
            <div role="alert">
              Submission could not be confirmed. Check Atlas before another generation.{" "}
              <button type="button" disabled={runControl?.isRunning} onClick={() => {
                if (window.confirm("Have you checked Atlas for the uncertain submission? Clearing this warning may allow another charged job.")) {
                  runControl?.clearAudioWarning(id);
                }
              }}>Clear warning</button>
            </div>
          )}
        </div>
      )}

      {isPromptAssistant && (
        <div className="ff-prompt-assistant">
          This is a saved legacy prompt-helper node. Its saved output remains available; create a Prompt node and enable Ollama prompt help for new edits.
        </div>
      )}

      {isAssistantEnabled && (
        <section className="ff-prompt-assistant">
          {connectedAssistantContext && (
            <div className="ff-param-help">
              Ollama can tailor suggestions for: {connectedAssistantTargets.length > 1
                ? `${connectedAssistantTargets.length} models`
                : `${connectedAssistantContext.known[0].profile.label}${connectedAssistantTargets[0].task
                  ? ` · ${connectedAssistantTargets[0].task.replaceAll("-", " ")}` : ""}`}
            </div>
          )}
          <div className="ff-prompt-assistant-context">
            <strong>Context shared with local Ollama</strong>
            <span>{assistantImageSetup.length ? assistantImageSetup.join(" · ") : "No image inputs connected"}</span>
            <small>The current prompt and connected model settings are shared. Image files are not sent.</small>
          </div>
          {promptHelpTooLong && (
            <div className="ff-prompt-assistant-error" role="alert">
              Prompt help supports up to {OLLAMA_PROMPT_CONTEXT_MAX_LENGTH.toLocaleString()} characters. Shorten this prompt first.
            </div>
          )}
          <div className="ff-prompt-assistant-actions">
            <button
              type="button"
              className="ff-prompt-assistant-clear nodrag"
              disabled={runControl?.isRunning || !promptHelpText}
              onClick={() => setParam("text", "")}
            >
              Clear
            </button>
            <button
              type="button"
              className="ff-prompt-assistant-send nodrag"
              disabled={runControl?.isRunning || !runControl?.openPromptChat || promptHelpTooLong}
              onClick={() => runControl?.openPromptChat({
                nodeId: id,
                currentPrompt: promptHelpText,
                imageSetup: assistantImageSetup,
                connectedTargets: connectedAssistantTargets,
              })}
            >
              Open in Ollama Chat
            </button>
          </div>
          <div className="ff-prompt-assistant-note">
            Ollama runs locally. Review its reply and apply it explicitly; generation is never started automatically.
          </div>
        </section>
      )}

      {(isSeedance || isVeo) && (
        <div className="ff-node-cost">
          Estimated cost: {estimatedCost}{costDuration === -1 ? "" : ` (${costDuration}s × $${rate.toFixed(3)}/s × ${costCount})`}
        </div>
      )}
      {isOmni && (
        <div className="ff-node-cost">
          Estimated cost: {omniEstimatedCost}
          {omniTask !== OMNI_TASKS["Edit video"] && ` (${omniCostDuration}s × $${omniRate.toFixed(3)}/s × ${omniVariations})`}
        </div>
      )}
      {isKling && (
        <div className="ff-node-cost">
          Estimated cost: {klingIsMotion ? "varies with generated duration (~$0.095/s; confirm with Atlas)" : klingCost}
          {klingVideoCount > 0 || klingSubjects.some((subject) => subject.type === "video" && subject.reference_video)
            ? <div>Input video seconds are billed too.</div>
            : null}
          {String(d.params.resolution ?? "").endsWith("-esr") && <div>Enhanced resolutions cost extra.</div>}
        </div>
      )}

      {Object.entries(def.outputs).map(([name, type]) => (
        <div className="ff-port ff-out" key={name}>
          {name}
          <Handle type="source" position={runControl?.vertical ? Position.Bottom : Position.Right} id={name}
            style={{ background: PORT_COLORS[type],
              ...(runControl?.vertical ? { left: verticalPortOffset(Object.keys(def.outputs), name) } : {}) }} />
        </div>
      ))}

      {Object.entries(isFlux3Video || isMiniMax ? {} : displayedOutputs).map(([name, value]) => (
        <Media
          key={name}
          value={value}
          type={outputPreviewType(name, def.outputs, previewInputType)}
          atlasVideo={atlasVideo}
          previewLabel={isPreviewNode ? d.title || def.label || "workflow" : undefined}
          characterSheetNodeId={isPreviewNode && name === "media" && d.characterSheetTarget ? id : undefined}
          audioAssetId={(() => {
            const sourceData = isPreviewNode ? previewSource?.data : d;
            const sourceId = isPreviewNode ? previewEdge?.source : id;
            const port = isPreviewNode ? previewEdge?.sourceHandle : name;
            const params = sourceData?.params;
            const predictionId = typeof params === "object" && params !== null && "prediction_id" in params
              ? params.prediction_id : undefined;
            if (!runControl || !sourceId || !port || !/^audio(?:_\d+)?$/.test(port)
              || typeof predictionId !== "string" || !/^[a-zA-Z0-9_-]{1,200}$/.test(predictionId)
              || registry[String(sourceData?.type)]?.category !== "Audio") return undefined;
            return workflowAudioAssetId(runControl.workflowId, sourceId, port, predictionId);
          })()}
          loadAudioFile={runControl?.loadStoryboard2Video}
          mediaEpoch={runControl?.mediaEpoch}
        />
      ))}
      {isPreviewNode && !Object.entries(displayedOutputs).some(([name, value]) =>
        previewMediaType(value, outputPreviewType(name, def.outputs, previewInputType))) && (
        <div className="ff-media-actions">
          <button
            type="button"
            className="ff-download nodrag"
            disabled
            title="Nothing to send yet"
            aria-label="Nothing to send yet"
          >
            Send to editor
          </button>
        </div>
      )}
      {d.log ? <div className="ff-log">{d.log}</div> : null}
    </div>
    </>
    </WorkflowPortContext.Provider>
  );
}
