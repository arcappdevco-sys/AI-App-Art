"use client";

import { useState } from "react";
import { Handle, Position, useReactFlow } from "@xyflow/react";
import { SHEET_MODELS } from "@/lib/storyboard2-sheet";
import { HeroPreview } from "@/components/StoryboardHeroNode";
import { parseHeroAsset } from "@/lib/storyboard2-hero";

export function StoryboardSheetNode({ id, params, running, status, log, generate }: {
  id: string;
  params: Record<string, unknown>;
  running: boolean;
  status: string;
  log: string;
  generate: (id: string) => Promise<void>;
}) {
  const { getNode, updateNodeData } = useReactFlow();
  const update = (patch: Record<string, unknown>) => {
    const node = getNode(id);
    if (!node || typeof node.data.params !== "object" || node.data.params === null || Array.isArray(node.data.params)) return;
    updateNodeData(id, { params: { ...node.data.params, ...patch }, status: "idle", log: "" });
  };
  return <div className="ff-node ff-storyboard-frames-node">
    <Handle type="target" position={Position.Top} id="script" style={{ left: "15%" }} />
    <Handle type="target" position={Position.Top} id="reference1" style={{ left: "38%" }} />
    <Handle type="target" position={Position.Top} id="reference2" style={{ left: "62%" }} />
    <Handle type="target" position={Position.Top} id="reference3" style={{ left: "85%" }} />
    <div className="ff-head"><span className="ff-node-label">Storyboard</span></div>
    <div className="ff-node-hint">Top inputs, left to right: script, reference 1, reference 2, reference 3. Connect an approved character sheet and an approved location image or sheet. Up to 3 references total.</div>
    <label className="ff-param"><span>Storyboard style</span>
      <select className="nodrag" aria-label="Storyboard style" value={String(params.style)} disabled={running}
        onChange={(event) => update({ style: event.target.value })}>
        <option value="bw-sketch">Black and white</option>
        <option value="colour">Colour</option>
      </select>
    </label>
    <label className="ff-param"><span>Image model</span>
      <select className="nodrag" aria-label="Storyboard image model" value={String(params.model)} disabled={running}
        onChange={(event) => update({ model: event.target.value })}>
        {SHEET_MODELS.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
      </select>
    </label>
    <div className="ff-param"><button type="button" className="ff-node-run nodrag" disabled={running}
      onClick={() => { void generate(id); }}>{running && status === "running" ? "Generating…" : "Generate storyboard"}</button></div>
    <div className="ff-node-hint">Creates one image node per generation. The script and references are sent to the selected provider; charges may apply.</div>
    {log && log !== "cached" && <div className={status === "running" ? "ff-node-hint" : "ff-node-warning"}
      role={status === "running" ? "status" : "alert"}>{log}</div>}
    <Handle type="source" position={Position.Bottom} id="result" />
  </div>;
}

export function StoryboardSheetImageNode({ params, loadFile, projectKey }: {
  params: Record<string, unknown>;
  loadFile: (assetId: string) => Promise<File>;
  projectKey: string;
}) {
  const [downloadError, setDownloadError] = useState("");
  let asset;
  let error = "";
  try { asset = parseHeroAsset(params.asset); } catch (caught) {
    error = caught instanceof Error ? caught.message : "The saved storyboard image is invalid.";
  }
  return <div className="ff-node">
    <Handle type="target" position={Position.Top} id="storyboard" />
    <div className="ff-head"><span className="ff-node-label">Storyboard image</span></div>
    {asset && <HeroPreview asset={asset} label="Storyboard sheet" loadFile={loadFile} projectKey={projectKey} />}
    {asset && <div className="ff-param"><button type="button" className="ff-node-run nodrag" onClick={() => {
      void loadFile(asset.assetId).then((file) => {
        const url = URL.createObjectURL(file);
        const link = document.createElement("a");
        link.href = url;
        link.download = file.name;
        link.click();
        window.setTimeout(() => URL.revokeObjectURL(url), 1000);
        setDownloadError("");
      }).catch((caught: unknown) => setDownloadError(caught instanceof Error ? caught.message : "Could not download the storyboard image."));
    }}>Download image</button></div>}
    {error && <div className="ff-node-warning" role="alert">{error}</div>}
    {downloadError && <div className="ff-node-warning" role="alert">{downloadError}</div>}
    <Handle type="source" position={Position.Bottom} id="image" />
  </div>;
}
