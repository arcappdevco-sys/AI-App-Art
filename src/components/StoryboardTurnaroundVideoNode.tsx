"use client";

import { useEffect, useState } from "react";
import { Handle, Position, useEdges, useNodesData, useReactFlow } from "@xyflow/react";
import { connectedCharacterVideoSource } from "@/lib/storyboard2-turnaround";
import { connectedLocationVideoSource } from "@/lib/storyboard2-location-assets";
import { heroCharacterSnapshot } from "@/lib/storyboard2-hero";
import { registry } from "@/lib/registry";
import {
  isMultiViewVideoSource, parseTurnaroundVideoAsset, TURNAROUND_VIDEO_MODELS, turnaroundVideoDurations, turnaroundVideoSettings, type TurnaroundVideoAsset,
} from "@/lib/storyboard2-turnaround-video";

function VideoPreview({ assetId, loadFile, projectKey }: {
  assetId: string; loadFile: (assetId: string) => Promise<File>; projectKey: string;
}) {
  const [url, setUrl] = useState("");
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    let objectUrl = "";
    void loadFile(assetId).then((file) => {
      if (!file.type.startsWith("video/")) throw new Error("The saved turnaround is not a video.");
      if (active) {
        objectUrl = URL.createObjectURL(file);
        setUrl(objectUrl);
      }
    }).catch((caught: unknown) => {
      if (active) setError(caught instanceof Error ? caught.message : "Could not load the video.");
    });
    return () => { active = false; if (objectUrl) URL.revokeObjectURL(objectUrl); };
  }, [assetId, loadFile, projectKey]);
  return <div className="ff-param"><span>Saved turnaround video</span>
    {url && <video className="ff-media nodrag" controls src={url} onError={() => setError("The saved video could not be played.")} />}
    {!url && !error && <div className="ff-node-hint">Loading video…</div>}
    {error && <div className="ff-node-warning" role="alert">{error}</div>}
  </div>;
}

export default function StoryboardTurnaroundVideoNode({ id, params, running, log, generate, loadFile, projectKey, locationMode = false }: {
  id: string;
  params: Record<string, unknown>;
  running: boolean;
  log: string;
  generate: (id: string) => Promise<void>;
  loadFile: (assetId: string) => Promise<File>;
  projectKey: string;
  locationMode?: boolean;
}) {
  const { getNode, updateNodeData, setEdges } = useReactFlow();
  const [settingsError, setSettingsError] = useState("");
  const edges = useEdges();
  const legacyEdges = edges.filter((edge) => edge.source === id && edge.sourceHandle === "image");
  const sheetEdge = edges.find((edge) => edge.target === id && edge.targetHandle === "sheet");
  const heroEdge = edges.find((edge) => edge.target === sheetEdge?.source && edge.targetHandle === "hero");
  const heroId = heroEdge?.source ?? sheetEdge?.source;
  const reviewEdge = edges.find((edge) => edge.target === heroId && edge.targetHandle === (locationMode ? "locations" : "characters"));
  const scriptEdge = edges.find((edge) => edge.target === reviewEdge?.source && edge.targetHandle === "script");
  const upstream = useNodesData([sheetEdge?.source ?? "", heroId ?? "", reviewEdge?.source ?? "", scriptEdge?.source ?? ""]);
  useEffect(() => {
    const node = getNode(id);
    if (node?.data.outputs && typeof node.data.outputs === "object" && Object.keys(node.data.outputs).length) {
      updateNodeData(id, { outputs: {}, status: "idle", log: "" });
    }
    for (const edge of edges) {
      if (edge.source !== id || edge.sourceHandle !== "image" || edge.targetHandle !== "media") continue;
      const target = getNode(edge.target);
      if (target?.data.type === "output/preview" && target.data.outputs && typeof target.data.outputs === "object"
        && Object.keys(target.data.outputs).length) {
        updateNodeData(target.id, { outputs: {}, status: "idle", log: "" });
      }
    }
  }, [edges, getNode, id, updateNodeData]);
  let source: ReturnType<typeof connectedLocationVideoSource> | ReturnType<typeof connectedCharacterVideoSource> | null = null;
  let asset: TurnaroundVideoAsset | null = null;
  let error = "";
  try {
    source = (locationMode ? connectedLocationVideoSource : connectedCharacterVideoSource)(id, upstream, edges);
    if (params.video) asset = parseTurnaroundVideoAsset(params.video);
  } catch (caught) {
    error = caught instanceof Error ? caught.message : "Could not read the turnaround.";
  }
  const active = Boolean(asset && source && asset.heroAssetId === source.asset.assetId
    && (asset.sheetAssetId ?? null) === (source.sheet?.assetId ?? null) && asset.characterSnapshot === heroCharacterSnapshot(source.character));
  const model = TURNAROUND_VIDEO_MODELS.find((item) => item.id === params.videoModel);
  const multiViewSource = source ? isMultiViewVideoSource(source.asset) : false;
  const incompatibleModel = Boolean(multiViewSource && model && model.mode !== "references");
  const validMotion = !locationMode || params.cameraMotion === "pan" || params.cameraMotion === "orbit";
  let choices: number[] = [];
  let defaultSettings: ReturnType<typeof turnaroundVideoSettings> | null = null;
  let settings: ReturnType<typeof turnaroundVideoSettings> | null = null;
  let invalidSettings = "";
  if (model) {
    try {
      choices = turnaroundVideoDurations(model, registry);
      defaultSettings = turnaroundVideoSettings(model, registry, params.videoDuration);
      settings = turnaroundVideoSettings(model, registry, params.videoDuration, params.videoResolution);
    } catch (caught) {
      invalidSettings = caught instanceof Error ? caught.message : "Could not read the video settings.";
    }
  }
  const updateSettings = (patch: Record<string, unknown>) => {
    const node = getNode(id);
    if (!node || typeof node.data.params !== "object" || node.data.params === null || Array.isArray(node.data.params)) {
      setSettingsError("Turnaround video node not found.");
      return;
    }
    updateNodeData(id, { params: { ...node.data.params, ...patch }, status: "idle", log: "" });
    setSettingsError("");
  };
  const job = typeof params.videoJob === "object" && params.videoJob !== null && !Array.isArray(params.videoJob)
    ? params.videoJob as Record<string, unknown> : null;
  return (
    <div className="ff-node ff-storyboard-turnaround-node">
      <Handle type="target" position={Position.Top} id="sheet" />
      <div className="ff-head"><span className="ff-node-label">{locationMode ? "360° location video" : "360° turnaround video"}</span></div>
      <div className="ff-node-hint">{locationMode ? "Generate a video reference that looks around or orbits the location." : "Generate a video reference of the character rotating through a full circle."}</div>
      {locationMode && <div className="ff-node-hint">Input: approved location image or optional reference sheet.</div>}
      {error && <div className="ff-node-warning" role="alert">{error}</div>}
      {source && <div className="ff-node-hint">{locationMode ? "Location" : "Character"}: {source.character.name}</div>}
      {locationMode && <label className="ff-param">
        <span>Camera movement</span>
        <select className="nodrag" aria-label="Location video camera movement"
          value={typeof params.cameraMotion === "string" ? params.cameraMotion : ""} disabled={running}
          onChange={(event) => updateSettings({ cameraMotion: event.target.value })}>
          {!validMotion && <option value="">Select a camera movement</option>}
          <option value="pan">Pan in place (look around)</option>
          <option value="orbit">Orbit around location</option>
        </select>
      </label>}
      <label className="ff-param">
        <span>Video model</span>
        <select className="nodrag" aria-label="Turnaround video model" value={typeof params.videoModel === "string" ? params.videoModel : ""}
          disabled={running} onChange={(event) => updateSettings({
            videoModel: event.target.value, videoDuration: null, videoResolution: null,
          })}>
          <option value="">Select a video model</option>
          {TURNAROUND_VIDEO_MODELS.map((item) => <option key={item.id} value={item.id} disabled={Boolean(item.unavailable) || Boolean(multiViewSource && item.mode !== "references")}>
            {item.label}{item.unavailable ? ` — ${item.unavailable}` : multiViewSource && item.mode !== "references" ? " — requires a single starting image" : ""}
          </option>)}
        </select>
      </label>
      {model && !incompatibleModel && <div className="ff-node-hint">{multiViewSource
        ? "Uses the multi-view sheet as a visual reference, not as a starting frame."
        : model.mode === "references"
        ? locationMode && !source?.sheet
          ? "Uses the approved location image as an image reference."
          : `Uses the approved ${locationMode ? "location image" : "hero"} and sheet as image references.`
        : `Uses the approved ${locationMode ? "location image" : "hero"} as the starting image; this model cannot use the sheet as a reference.`}</div>}
      {incompatibleModel && <div className="ff-node-warning" role="alert">Choose a reference-to-video model. A multi-view sheet cannot be used as a single starting frame.</div>}
      {model && <label className="ff-param">
        <span>Length</span>
        <select className="nodrag" aria-label="Turnaround video length" value={defaultSettings ? String(defaultSettings.duration) : ""}
          disabled={running || !choices.length} onChange={(event) => updateSettings({ videoDuration: Number(event.target.value) })}>
          {!defaultSettings && <option value="">Select a length</option>}
          {choices.map((seconds) => <option key={seconds} value={seconds}>{seconds} seconds</option>)}
        </select>
      </label>}
      {model && defaultSettings && <label className="ff-param">
        <span>Resolution</span>
        <select className="nodrag" aria-label="Turnaround video resolution"
          value={settings?.resolution ?? ""} disabled={running || !defaultSettings.resolutions.length}
          onChange={(event) => updateSettings({ videoResolution: event.target.value })}>
          {!defaultSettings.resolutions.length && <option value="">Automatic (provider controlled)</option>}
          {defaultSettings.resolutions.length > 0 && !settings && <option value="">Select a resolution</option>}
          {defaultSettings.resolutions.map((resolution) => {
            const label = registry[model.type]?.params.find((item) => item.key === "resolution")?.optionLabels?.[resolution];
            const enhanced = /-(?:e?sr)(?:-|$)/i.test(resolution);
            return <option key={resolution} value={resolution}>{label ?? `${resolution}${enhanced ? " (enhanced/upscaled)" : ""}`}</option>;
          })}
        </select>
      </label>}
      {settings && <div className="ff-node-hint" aria-label="Estimated turnaround cost">
        Estimated cost: {settings.estimate === null ? "unavailable" : `from ~$${settings.estimate.toFixed(3)} USD`}
        . Base-rate estimate excludes resolution-dependent charges; the provider’s final charge may differ.
      </div>}
      {settings?.resolutionWarning && <div className="ff-node-warning">{settings.resolutionWarning}</div>}
      {(settingsError || invalidSettings) && <div className="ff-node-warning" role="alert">{settingsError || invalidSettings}</div>}
      {!validMotion && <div className="ff-node-warning" role="alert">Choose a location camera movement.</div>}
      <div className="ff-param">
        <button type="button" className="ff-node-run nodrag" disabled={running || !source || !model || !settings || !validMotion || incompatibleModel}
          onClick={() => { void generate(id); }}>{running ? "Working…" : locationMode ? "Generate location video" : "Generate turnaround video"}</button>
      </div>
      <div className="ff-node-hint">The {locationMode ? "location" : "character"} description and selected images are sent to the provider. Charges may apply. A complete rotation is not guaranteed.</div>
      {legacyEdges.length > 0 && <div className="ff-param">
        <div className="ff-node-warning" role="alert">This node no longer outputs still images. Remove its old connections before running the workflow. Saved media is preserved.</div>
        <button type="button" className="ff-node-run nodrag" disabled={running} onClick={() =>
          setEdges((current) => current.filter((edge) => edge.source !== id || edge.sourceHandle !== "image"))}>
          Remove obsolete connections
        </button>
      </div>}
      {asset && !active && <div className="ff-node-warning">This video is inactive because the approved {locationMode ? "location" : "character"} references changed.</div>}
      {active && asset && <>
        {(asset.durationSeconds || asset.resolution) && <div className="ff-node-hint">Saved video requested:
          {asset.durationSeconds ? ` ${asset.durationSeconds} seconds` : ""}
          {asset.resolution ? `${asset.durationSeconds ? " ·" : ""} ${asset.resolution}` : ""}
          {asset.cameraMotion ? ` · ${asset.cameraMotion === "pan" ? "pan in place" : "orbit"}` : ""}.</div>}
        <VideoPreview key={`${projectKey}:${asset.assetId}`} assetId={asset.assetId}
          loadFile={loadFile} projectKey={projectKey} />
      </>}
      {job && typeof job.prediction_id === "string" && <div className="ff-node-hint">Atlas job ID: {job.prediction_id}
        {typeof job.last_status === "string" && job.last_status ? ` (${job.last_status})` : ""}</div>}
      {log && <div className="ff-node-warning" role="status">{log}</div>}
      {legacyEdges.length > 0 && <Handle type="source" position={Position.Bottom} id="image" isConnectable={false} />}
    </div>
  );
}
