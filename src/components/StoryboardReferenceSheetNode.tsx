"use client";

import { useEffect, useState } from "react";
import { Handle, Position, useEdges, useNodesData, useReactFlow } from "@xyflow/react";
import { HeroPreview } from "@/components/StoryboardHeroNode";
import { HERO_RATIOS, heroCharacterSnapshot } from "@/lib/storyboard2-hero";
import { connectedSheetSource, parseSheetAsset, SHEET_MODELS, type SheetAsset } from "@/lib/storyboard2-sheet";
import { availableStoryboardPosition, createWorkflowNodes } from "@/lib/workflow-node-factory";
import { connectedLocationSheetSource, LOCATION_SHEET_VIEWS, locationSheetViews } from "@/lib/storyboard2-location-assets";
import { registry } from "@/lib/registry";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export default function StoryboardReferenceSheetNode({
  id, params, running, status, log, generate, loadFile, projectKey, locationMode = false,
}: {
  id: string;
  params: Record<string, unknown>;
  running: boolean;
  status: string;
  log: string;
  generate: (id: string) => Promise<void>;
  loadFile: (assetId: string) => Promise<File>;
  projectKey: string;
  locationMode?: boolean;
}) {
  const { getNode, getNodes, addNodes, addEdges, updateNodeData, fitView } = useReactFlow();
  const edges = useEdges();
  const heroEdge = edges.find((edge) => edge.target === id && edge.targetHandle === "hero");
  const reviewEdge = edges.find((edge) => edge.target === heroEdge?.source && edge.targetHandle === (locationMode ? "locations" : "characters"));
  const scriptEdge = edges.find((edge) => edge.target === reviewEdge?.source && edge.targetHandle === "script");
  const upstream = useNodesData([heroEdge?.source ?? "", reviewEdge?.source ?? "", scriptEdge?.source ?? ""]);
  const [error, setError] = useState("");
  const [loadedCandidate, setLoadedCandidate] = useState("");
  let selectedViews: string[] = [];
  try { selectedViews = locationSheetViews(params.views); } catch { selectedViews = locationSheetViews(undefined); }
  let source: ReturnType<typeof connectedSheetSource> | null = null;
  let sourceError = "";
  try {
    source = (locationMode ? connectedLocationSheetSource : connectedSheetSource)(id, upstream, edges);
  } catch (caught) {
    sourceError = caught instanceof Error ? caught.message : "Could not read the connected hero.";
  }
  let candidate: SheetAsset | null = null;
  let approved: SheetAsset | null = null;
  let assetError = "";
  try {
    if (params.candidateSheet) candidate = parseSheetAsset(params.candidateSheet);
    if (params.approvedSheet) approved = parseSheetAsset(params.approvedSheet);
  } catch (caught) {
    assetError = caught instanceof Error ? caught.message : "The saved reference sheet is invalid.";
  }
  const matches = (asset: SheetAsset | null) => Boolean(asset && source
    && asset.heroAssetId === source.asset.assetId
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
    if (!node || !isRecord(node.data.params)) throw new Error("Reference sheet node not found.");
    if ("approvedSheet" in patch) {
      for (const edge of edges) {
        if (edge.source !== id || edge.sourceHandle !== "image" || edge.targetHandle !== "media") continue;
        const target = getNode(edge.target);
        if (target?.data.type === "output/preview") {
          updateNodeData(target.id, { outputs: {}, status: "idle", log: "" });
        }
      }
    }
    updateNodeData(id, { params: { ...node.data.params, ...patch }, outputs: {}, status: "idle", log: "" });
    setError("");
  };
  const approve = () => {
    try {
      const node = getNode(id);
      if (!node || !isRecord(node.data.params)) throw new Error("Reference sheet node not found.");
      const currentSource = (locationMode ? connectedLocationSheetSource : connectedSheetSource)(id, upstream, edges);
      const next = parseSheetAsset(node.data.params.candidateSheet);
      if (next.heroAssetId !== currentSource.asset.assetId
        || next.characterSnapshot !== heroCharacterSnapshot(currentSource.character)
        || loadedCandidate !== `${projectKey}:${next.assetId}`) {
        throw new Error("Review a loaded sheet for the currently approved hero before approving it.");
      }
      const old = node.data.params.approvedSheet ? parseSheetAsset(node.data.params.approvedSheet) : null;
      if (old && old.assetId !== next.assetId
        && !window.confirm("Replace the currently approved reference sheet with this image?")) return;
      updateParams({ approvedSheet: next });
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not approve this reference sheet.");
    }
  };
  const openTurnaroundVideo = () => {
    try {
      if (!approvedMatches) throw new Error("Approve an active reference sheet first.");
      const current = getNode(id);
      if (!current) throw new Error("Reference sheet node not found.");
      const existing = edges.find((edge) => edge.source === id && edge.sourceHandle === "image"
        && edge.targetHandle === "sheet"
        && (locationMode ? ["storyboard2/location-video"] : ["storyboard2/turnaround", "storyboard2/turnaround-video"])
          .includes(String(getNode(edge.target)?.data.type)));
      if (existing) {
        void fitView({ nodes: locationMode ? [{ id: existing.target }] : [{ id }, { id: existing.target }], padding: 0.2, duration: 300 });
        return;
      }
      const y = Math.max(...getNodes().map((node) =>
        node.position.y + (node.measured?.height ?? node.height ?? 500))) + 100;
      const position = locationMode ? availableStoryboardPosition(getNodes(), {
        x: current.position.x, y: current.position.y + (current.measured?.height ?? current.height ?? 500) + 100,
      }) : { x: current.position.x, y };
      const node = createWorkflowNodes(locationMode ? "storyboard2/location-video" : "storyboard2/turnaround-video", registry, position).nodes[0];
      if (!node) throw new Error("Could not create the turnaround video node.");
      addNodes(node);
      addEdges({ id: `${id}-${node.id}-sheet`, source: id, sourceHandle: "image", target: node.id, targetHandle: "sheet" });
      setError("");
      window.requestAnimationFrame(() => { void fitView({ nodes: locationMode ? [{ id: node.id }] : [{ id }, { id: node.id }], padding: 0.2, duration: 300 }); });
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not create the turnaround video node.");
    }
  };
  return (
    <div className="ff-node ff-storyboard-sheet-node">
      <Handle type="target" position={Position.Top} id="hero" />
      <div className="ff-head"><span className="ff-node-label">{locationMode ? "Location reference sheet" : "Character reference sheet"}</span></div>
      <div className="ff-node-hint">{locationMode ? "Creates a multi-view sheet using the approved location image." : "Creates one front, side, three-quarter and back sheet using the approved hero as a reference."}</div>
      {sourceError && <div className="ff-node-warning" role="alert">{sourceError}</div>}
      {source && <div className="ff-node-hint">{locationMode ? "Location" : "Character"}: {source.character.name}</div>}
      <label className="ff-param">
        <span>Image model</span>
        <select className="nodrag" aria-label="Reference sheet model" value={typeof params.model === "string" ? params.model : ""}
          disabled={running} onChange={(event) => updateParams({ model: event.target.value })}>
          {SHEET_MODELS.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
        </select>
      </label>
      <label className="ff-param">
        <span>Aspect ratio</span>
        <select className="nodrag" aria-label="Reference sheet aspect ratio" value={typeof params.aspectRatio === "string" ? params.aspectRatio : ""}
          disabled={running} onChange={(event) => updateParams({ aspectRatio: event.target.value })}>
          {HERO_RATIOS.map((item) => <option key={item} value={item}>{item}</option>)}
        </select>
      </label>
      {locationMode && <div className="ff-param">
        <span>Views to include (2 or more)</span>
        {LOCATION_SHEET_VIEWS.map((view) => <label key={view.id}>
          <input type="checkbox" className="nodrag" disabled={running} checked={selectedViews.includes(view.id)}
            onChange={(event) => {
              const next = LOCATION_SHEET_VIEWS.filter((item) => item.id === view.id ? event.target.checked : selectedViews.includes(item.id))
                .map((item) => item.id);
              if (next.length < 2) { setError("Keep at least two views selected."); return; }
              updateParams({ views: next });
            }} /> {view.label}
        </label>)}
      </div>}
      <div className="ff-param">
        <button type="button" className="ff-node-run nodrag" disabled={running || !source}
          onClick={() => { void generate(id); }}>{running ? "Working…" : "Generate reference sheet"}</button>
      </div>
      <div className="ff-node-hint">Sends the approved {locationMode ? "location image and description" : "hero and character description"} to the selected provider. Charges may apply.</div>
      {candidate && <>
        <HeroPreview key={`${projectKey}:${candidate.assetId}`} asset={candidate} label="New reference sheet candidate"
          loadFile={loadFile} projectKey={projectKey} onLoaded={(assetId, loaded) =>
            setLoadedCandidate(loaded ? `${projectKey}:${assetId}` : "")} />
        {!candidateMatches && <div className="ff-node-warning">This candidate is for a different or inactive {locationMode ? "location image" : "hero"} and cannot be approved.</div>}
        <div className="ff-param">
          <button type="button" className="ff-node-run nodrag"
            disabled={running || !candidateMatches || loadedCandidate !== `${projectKey}:${candidate.assetId}` || approved?.assetId === candidate.assetId}
            onClick={approve}>{approved?.assetId === candidate.assetId ? "Reference sheet approved" : "Approve reference sheet"}</button>
        </div>
      </>}
      {approved && approved.assetId !== candidate?.assetId && (
        <HeroPreview key={`${projectKey}:${approved.assetId}`} asset={approved} label="Previously approved reference sheet"
          loadFile={loadFile} projectKey={projectKey} />
      )}
      {approved && !approvedMatches && <div className="ff-node-warning">The saved approval is inactive because the {locationMode ? "location image or description" : "hero or character"} changed.</div>}
      {approvedMatches && <div className="ff-node-hint" role="status">Approved reference sheet is ready as an image output.</div>}
      {approvedMatches && <div className="ff-param">
        <button type="button" className="ff-node-run nodrag" disabled={running}
          onClick={openTurnaroundVideo}>Add / open {locationMode ? "360° location" : "turnaround"} video</button>
      </div>}
      {approved && <div className="ff-param">
        <button type="button" className="ff-node-run nodrag" disabled={running}
          onClick={() => updateParams({ approvedSheet: null })}>Remove sheet approval</button>
      </div>}
      {(error || assetError || (log && log !== "cached" && status !== "running")) &&
        <div className="ff-node-warning" role="alert">{error || assetError || log}</div>}
      {!error && !assetError && log && status === "running" && <div className="ff-node-hint" role="status">{log}</div>}
      <div className="ff-node-hint">Output: approved reference sheet image.</div>
      <Handle type="source" position={Position.Bottom} id="image" />
    </div>
  );
}
