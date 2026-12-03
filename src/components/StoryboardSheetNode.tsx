"use client";

import { useState } from "react";
import { Handle, Position, useEdges, useNodesData, useReactFlow } from "@xyflow/react";
import { SHEET_MODELS } from "@/lib/storyboard2-sheet";
import { HeroPreview } from "@/components/StoryboardHeroNode";
import { parseHeroAsset } from "@/lib/storyboard2-hero";
import { firstStoryboardImage } from "@/lib/storyboard2-sheet-board";
import { createCharacterReview } from "@/lib/storyboard2-character-review";
import { createLocationReview } from "@/lib/storyboard2-location-review";
import { availableStoryboardPosition, createWorkflowNodes } from "@/lib/workflow-node-factory";
import { registry } from "@/lib/registry";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function StoryboardSheetNode({ id, params, running, status, log, generate }: {
  id: string;
  params: Record<string, unknown>;
  running: boolean;
  status: string;
  log: string;
  generate: (id: string) => Promise<void>;
}) {
  const { getNode, updateNodeData } = useReactFlow();
  const stage = params.stage === "first" ? "first" : params.stage === "updated" ? "updated" : "legacy";
  const update = (patch: Record<string, unknown>) => {
    const node = getNode(id);
    if (!node || typeof node.data.params !== "object" || node.data.params === null || Array.isArray(node.data.params)) return;
    updateNodeData(id, { params: { ...node.data.params, ...patch }, status: "idle", log: "" });
  };
  return <div className="ff-node ff-storyboard-frames-node">
    <Handle type="target" position={Position.Top} id="script" style={{ left: stage === "first" ? "50%" : "10%" }} />
    {stage === "updated" && <Handle type="target" position={Position.Top} id="storyboard" style={{ left: "30%" }} />}
    {stage !== "first" && <>
      <Handle type="target" position={Position.Top} id="reference1" style={{ left: stage === "updated" ? "50%" : "38%" }} />
      <Handle type="target" position={Position.Top} id="reference2" style={{ left: stage === "updated" ? "70%" : "62%" }} />
      <Handle type="target" position={Position.Top} id="reference3" style={{ left: stage === "updated" ? "90%" : "85%" }} />
    </>}
    <div className="ff-head"><span className="ff-node-label">{stage === "first" ? "First storyboard" : stage === "updated" ? "Updated storyboard" : "Storyboard"}</span></div>
    <div className="ff-node-hint">{stage === "first" ? "Connect the script and generate a first storyboard image."
      : stage === "updated" ? "Inputs, left to right: script, first storyboard, then up to three approved character or location images. Four images require Nano Banana 2."
      : "Top inputs, left to right: script, reference 1, reference 2, reference 3. Connect an approved character sheet and an approved location image or sheet. Up to 3 references total."}</div>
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

export function StoryboardSheetImageNode({ id, params, loadFile, projectKey, running, onAnalyze }: {
  id: string;
  params: Record<string, unknown>;
  loadFile: (assetId: string) => Promise<File>;
  projectKey: string;
  running: boolean;
  onAnalyze: (id: string) => void;
}) {
  const [downloadError, setDownloadError] = useState("");
  const [actionError, setActionError] = useState("");
  const { getNode, getNodes, addNodes, addEdges, updateNodeData, fitView } = useReactFlow();
  const edges = useEdges();
  const boardEdge = edges.find((edge) => edge.target === id && edge.targetHandle === "storyboard");
  const scriptEdge = edges.find((edge) => edge.target === boardEdge?.source && edge.targetHandle === "script");
  const scriptNode = useNodesData(scriptEdge?.source ?? "");
  const sourceParams = isRecord(scriptNode?.data.params) ? scriptNode.data.params : {};
  const first = params.stage === "first";
  const openNext = (kind: "character" | "location" | "updated") => {
    try {
      const source = firstStoryboardImage(id, getNodes(), edges);
      const script = getNode(source.scriptId);
      if (!script || !isRecord(script.data.params)) throw new Error("Script node not found.");
      const targetType = kind === "character" ? "storyboard2/character-review"
        : kind === "location" ? "storyboard2/location-review" : "storyboard2/storyboard-sheet";
      const existing = edges.find((edge) => edge.source === id && edge.sourceHandle === "image"
        && edge.targetHandle === "storyboard" && getNode(edge.target)?.data.type === targetType);
      if (existing) {
        void fitView({ nodes: [{ id: existing.target }], padding: 0.2, duration: 300 });
        return;
      }
      const image = getNode(id);
      if (!image) throw new Error("First storyboard image not found.");
      const bottom = Math.max(...getNodes().map((item) =>
        item.position.y + (item.measured?.height ?? item.height ?? 500)));
      const position = availableStoryboardPosition(getNodes(), {
        x: image.position.x + (kind === "location" ? 420 : kind === "character" ? -420 : 0),
        y: kind === "updated" ? bottom + 100 : image.position.y + (image.measured?.height ?? image.height ?? 500) + 100,
      });
      const node = createWorkflowNodes(targetType, registry, position).nodes[0];
      if (!node || !isRecord(node.data.params)) throw new Error("Could not create the next node.");
      if (kind === "updated") node.data.params = { ...node.data.params, stage: "updated", model: "gemini-3.1-flash-image" };
      else {
        const text = script.data.params.script;
        const analysis = kind === "character" ? script.data.params.analysis : script.data.params.locationAnalysis;
        if (typeof text !== "string" || typeof analysis !== "string" || !analysis) throw new Error("Analyze characters and locations first.");
        node.data.params = { ...node.data.params, firstStoryboardRequired: true, review: kind === "character"
          ? createCharacterReview(text, analysis) : createLocationReview(text, analysis) };
      }
      addNodes(node);
      addEdges([
        { id: `${id}-${node.id}-storyboard`, source: id, sourceHandle: "image", target: node.id, targetHandle: "storyboard" },
        { id: `${source.scriptId}-${node.id}-script`, source: source.scriptId, sourceHandle: "script", target: node.id, targetHandle: "script" },
        ...(kind === "updated" ? [] : [{ id: `${source.scriptId}-${node.id}-${kind}`, source: source.scriptId,
          sourceHandle: kind === "character" ? "characters" : "locations", target: node.id,
          targetHandle: kind === "character" ? "characters" : "locations" }]),
      ]);
      setActionError("");
      window.requestAnimationFrame(() => { void fitView({ nodes: [{ id: node.id }], padding: 0.2, duration: 300 }); });
    } catch (caught) {
      setActionError(caught instanceof Error ? caught.message : "Could not create the next node.");
    }
  };
  const openSplitter = () => {
    try {
      const current = getNode(id);
      if (!current || !isRecord(current.data.params)) throw new Error("Storyboard image not found.");
      const existing = edges.find((edge) => edge.source === id && edge.sourceHandle === "image" && edge.targetHandle === "image"
        && getNode(edge.target)?.data.type === "storyboard2/panel-splitter");
      if (existing) {
        void fitView({ nodes: [{ id: existing.target }], padding: 0.2, duration: 300 });
        return;
      }
      const bottom = Math.max(...getNodes().map((node) => node.position.y + (node.measured?.height ?? node.height ?? 500)));
      const position = availableStoryboardPosition(getNodes(), { x: current.position.x, y: bottom + 100 });
      const node = createWorkflowNodes("storyboard2/panel-splitter", registry, position).nodes[0];
      if (!node) throw new Error("Could not create the panel splitter.");
      updateNodeData(id, { params: { ...current.data.params, autoPanelSplitterHandled: true } });
      addNodes(node);
      addEdges({ id: `${id}-${node.id}-image`, source: id, sourceHandle: "image", target: node.id, targetHandle: "image" });
      setActionError("");
      window.requestAnimationFrame(() => { void fitView({ nodes: [{ id: node.id }], padding: 0.2, duration: 300 }); });
    } catch (caught) {
      setActionError(caught instanceof Error ? caught.message : "Could not open the panel splitter.");
    }
  };
  let asset;
  let error = "";
  try { asset = parseHeroAsset(params.asset); } catch (caught) {
    error = caught instanceof Error ? caught.message : "The saved storyboard image is invalid.";
  }
  return <div className="ff-node">
    <Handle type="target" position={Position.Top} id="storyboard" />
    <div className="ff-head"><span className="ff-node-label">{first ? "First storyboard image" : params.stage === "updated" ? "Updated storyboard image" : "Storyboard image"}</span></div>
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
    {params.stage === "updated" && <div className="ff-param">
      <button type="button" className="ff-node-run nodrag" disabled={running} onClick={openSplitter}>Add / open panel splitter</button>
    </div>}
    {!first && actionError && <div className="ff-node-warning" role="alert">{actionError}</div>}
    {first && <>
      <div className="ff-node-hint">Analyze the script to develop characters and locations. Their images will use this storyboard as a visual reference.</div>
      <div className="ff-param"><button type="button" className="ff-node-run nodrag" disabled={running || !scriptEdge?.source}
        onClick={() => {
          try { const source = firstStoryboardImage(id, getNodes(), edges); setActionError(""); onAnalyze(source.scriptId); }
          catch (caught) { setActionError(caught instanceof Error ? caught.message : "The first storyboard is unavailable."); }
        }}>Analyze characters and locations</button></div>
      {sourceParams.analysis && sourceParams.locationAnalysis && <>
        <div className="ff-param"><button type="button" className="ff-node-run nodrag" disabled={running} onClick={() => openNext("character")}>Add / open characters</button></div>
        <div className="ff-param"><button type="button" className="ff-node-run nodrag" disabled={running} onClick={() => openNext("location")}>Add / open locations</button></div>
      </>}
      <div className="ff-node-hint">After approving a character sheet and a location image, an updated storyboard appears below them automatically. You can also add one manually.</div>
      <div className="ff-param"><button type="button" className="ff-node-run nodrag" disabled={running} onClick={() => openNext("updated")}>Add / open updated storyboard</button></div>
      {typeof scriptNode?.data.log === "string" && scriptNode.data.log && scriptNode.data.status === "error"
        && <div className="ff-node-warning" role="alert">{scriptNode.data.log}</div>}
      {actionError && <div className="ff-node-warning" role="alert">{actionError}</div>}
    </>}
    <Handle type="source" position={Position.Bottom} id="image" />
  </div>;
}
