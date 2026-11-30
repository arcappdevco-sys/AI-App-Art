"use client";

import { useEffect, useState } from "react";
import { Handle, Position, useEdges, useNodesData, useReactFlow } from "@xyflow/react";
import { HeroPreview } from "@/components/StoryboardHeroNode";
import { HERO_RATIOS, heroCharacterSnapshot } from "@/lib/storyboard2-hero";
import { SHEET_MODELS } from "@/lib/storyboard2-sheet";
import {
  connectedTurnaroundSource, turnaroundAssetForView, turnaroundView, TURNAROUND_VIEWS, type TurnaroundAsset,
} from "@/lib/storyboard2-turnaround";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export default function StoryboardTurnaroundNode({
  id, params, running, status, log, generate, loadFile, projectKey,
}: {
  id: string;
  params: Record<string, unknown>;
  running: boolean;
  status: string;
  log: string;
  generate: (id: string) => Promise<void>;
  loadFile: (assetId: string) => Promise<File>;
  projectKey: string;
}) {
  const { getNode, updateNodeData } = useReactFlow();
  const edges = useEdges();
  const sheetEdge = edges.find((edge) => edge.target === id && edge.targetHandle === "sheet");
  const heroEdge = edges.find((edge) => edge.target === sheetEdge?.source && edge.targetHandle === "hero");
  const reviewEdge = edges.find((edge) => edge.target === heroEdge?.source && edge.targetHandle === "characters");
  const scriptEdge = edges.find((edge) => edge.target === reviewEdge?.source && edge.targetHandle === "script");
  const upstream = useNodesData([sheetEdge?.source ?? "", heroEdge?.source ?? "", reviewEdge?.source ?? "", scriptEdge?.source ?? ""]);
  const [error, setError] = useState("");
  const [loadedCandidate, setLoadedCandidate] = useState("");
  let source: ReturnType<typeof connectedTurnaroundSource> | null = null;
  let sourceError = "";
  try {
    source = connectedTurnaroundSource(id, upstream, edges);
  } catch (caught) {
    sourceError = caught instanceof Error ? caught.message : "Could not read the connected reference sheet.";
  }
  let candidate: TurnaroundAsset | null = null;
  let approved: TurnaroundAsset | null = null;
  let assetError = "";
  try {
    const view = turnaroundView(params.view);
    candidate = turnaroundAssetForView(params.candidateViews, view);
    approved = turnaroundAssetForView(params.approvedViews, view);
  } catch (caught) {
    assetError = caught instanceof Error ? caught.message : "The saved turnaround view is invalid.";
  }
  const matches = (asset: TurnaroundAsset | null) => Boolean(asset && source
    && asset.heroAssetId === source.asset.assetId && asset.sheetAssetId === source.sheet.assetId
    && asset.characterSnapshot === heroCharacterSnapshot(source.character));
  const candidateMatches = matches(candidate);
  const approvedMatches = matches(approved);
  useEffect(() => {
    if (approvedMatches) return;
    for (const edge of edges) {
      if (edge.source !== id || edge.sourceHandle !== "image" || edge.targetHandle !== "media") continue;
      const target = getNode(edge.target);
      if (target?.data.type === "output/preview" && isRecord(target.data.outputs)
        && Object.keys(target.data.outputs).length) {
        updateNodeData(target.id, { outputs: {}, status: "idle", log: "" });
      }
    }
  }, [approvedMatches, edges, getNode, id, updateNodeData]);
  const updateParams = (patch: Record<string, unknown>) => {
    const node = getNode(id);
    if (!node || !isRecord(node.data.params)) throw new Error("Turnaround node not found.");
    if ("view" in patch || "approvedViews" in patch) {
      for (const edge of edges) {
        if (edge.source !== id || edge.sourceHandle !== "image" || edge.targetHandle !== "media") continue;
        if (getNode(edge.target)?.data.type === "output/preview") {
          updateNodeData(edge.target, { outputs: {}, status: "idle", log: "" });
        }
      }
    }
    updateNodeData(id, { params: { ...node.data.params, ...patch }, outputs: {}, status: "idle", log: "" });
    setError("");
  };
  const approve = () => {
    try {
      const node = getNode(id);
      if (!node || !isRecord(node.data.params)) throw new Error("Turnaround node not found.");
      const view = turnaroundView(node.data.params.view);
      const currentSource = connectedTurnaroundSource(id, upstream, edges);
      const next = turnaroundAssetForView(node.data.params.candidateViews, view);
      if (!next || next.heroAssetId !== currentSource.asset.assetId || next.sheetAssetId !== currentSource.sheet.assetId
        || next.characterSnapshot !== heroCharacterSnapshot(currentSource.character)
        || loadedCandidate !== `${projectKey}:${next.assetId}`) {
        throw new Error("Review a loaded view for the currently approved references before approving it.");
      }
      const old = turnaroundAssetForView(node.data.params.approvedViews, view);
      if (old && old.assetId !== next.assetId
        && !window.confirm("Replace the approved image for this view?")) return;
      const views = isRecord(node.data.params.approvedViews) ? node.data.params.approvedViews : {};
      updateParams({ approvedViews: { ...views, [view]: next } });
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not approve this turnaround view.");
    }
  };
  const removeApproval = () => {
    try {
      const node = getNode(id);
      if (!node || !isRecord(node.data.params)) throw new Error("Turnaround node not found.");
      const view = turnaroundView(node.data.params.view);
      const views = isRecord(node.data.params.approvedViews) ? { ...node.data.params.approvedViews } : {};
      delete views[view];
      updateParams({ approvedViews: views });
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not remove the view approval.");
    }
  };
  return (
    <div className="ff-node ff-storyboard-turnaround-node">
      <Handle type="target" position={Position.Top} id="sheet" />
      <div className="ff-head"><span className="ff-node-label">Character turnaround</span></div>
      <div className="ff-node-hint">Generate and approve each view separately using the approved hero and sheet.</div>
      {sourceError && <div className="ff-node-warning" role="alert">{sourceError}</div>}
      {source && <div className="ff-node-hint">Character: {source.character.name}</div>}
      <label className="ff-param">
        <span>View</span>
        <select className="nodrag" aria-label="Turnaround view" value={typeof params.view === "string" ? params.view : ""}
          disabled={running} onChange={(event) => updateParams({ view: event.target.value })}>
          {TURNAROUND_VIEWS.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
        </select>
      </label>
      <label className="ff-param">
        <span>Image model</span>
        <select className="nodrag" aria-label="Turnaround model" value={typeof params.model === "string" ? params.model : ""}
          disabled={running} onChange={(event) => updateParams({ model: event.target.value })}>
          {SHEET_MODELS.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
        </select>
      </label>
      <label className="ff-param">
        <span>Aspect ratio</span>
        <select className="nodrag" aria-label="Turnaround aspect ratio" value={typeof params.aspectRatio === "string" ? params.aspectRatio : ""}
          disabled={running} onChange={(event) => updateParams({ aspectRatio: event.target.value })}>
          {HERO_RATIOS.map((item) => <option key={item} value={item}>{item}</option>)}
        </select>
      </label>
      <div className="ff-param">
        <button type="button" className="ff-node-run nodrag" disabled={running || !source}
          onClick={() => { void generate(id); }}>{running ? "Working…" : "Generate turnaround view"}</button>
      </div>
      <div className="ff-node-hint">Sends the approved hero, sheet and character description to the selected provider. Charges may apply.</div>
      {candidate && <>
        <HeroPreview key={`${projectKey}:${candidate.assetId}`} asset={candidate} label="New turnaround candidate"
          loadFile={loadFile} projectKey={projectKey} onLoaded={(assetId, loaded) =>
            setLoadedCandidate(loaded ? `${projectKey}:${assetId}` : "")} />
        {!candidateMatches && <div className="ff-node-warning">This candidate is for different or inactive references and cannot be approved.</div>}
        <div className="ff-param">
          <button type="button" className="ff-node-run nodrag"
            disabled={running || !candidateMatches || loadedCandidate !== `${projectKey}:${candidate.assetId}` || approved?.assetId === candidate.assetId}
            onClick={approve}>{approved?.assetId === candidate.assetId ? "Turnaround view approved" : "Approve turnaround view"}</button>
        </div>
      </>}
      {approved && approved.assetId !== candidate?.assetId && (
        <HeroPreview key={`${projectKey}:${approved.assetId}`} asset={approved} label="Previously approved turnaround view"
          loadFile={loadFile} projectKey={projectKey} />
      )}
      {approved && !approvedMatches && <div className="ff-node-warning">This saved approval is inactive because the hero, sheet or character changed.</div>}
      {approvedMatches && <div className="ff-node-hint" role="status">Selected turnaround view is approved and ready as an image output.</div>}
      {approved && <div className="ff-param">
        <button type="button" className="ff-node-run nodrag" disabled={running}
          onClick={removeApproval}>Remove view approval</button>
      </div>}
      {(error || assetError || (log && log !== "cached" && status !== "running")) &&
        <div className="ff-node-warning" role="alert">{error || assetError || log}</div>}
      {!error && !assetError && log && status === "running" && <div className="ff-node-hint" role="status">{log}</div>}
      <div className="ff-node-hint">Output: the selected approved view. Approvals for other views are kept.</div>
      <Handle type="source" position={Position.Bottom} id="image" />
    </div>
  );
}
