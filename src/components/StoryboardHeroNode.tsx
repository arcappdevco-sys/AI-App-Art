"use client";

import { useEffect, useState } from "react";
import { Handle, Position, useEdges, useNodesData, useReactFlow } from "@xyflow/react";
import {
  connectedHeroCharacters,
  HERO_MODELS,
  HERO_RATIOS,
  heroCharacterSnapshot,
  parseHeroAsset,
  type HeroAsset,
  type HeroCharacter,
} from "@/lib/storyboard2-hero";
import { createWorkflowNodes } from "@/lib/workflow-node-factory";
import { registry } from "@/lib/registry";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function HeroPreview({ asset, label, loadFile, projectKey, onLoaded }: {
  asset: HeroAsset;
  label: string;
  loadFile: (assetId: string) => Promise<File>;
  projectKey: string;
  onLoaded?: (assetId: string, loaded: boolean) => void;
}) {
  const [url, setUrl] = useState("");
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    let objectUrl = "";
    void loadFile(asset.assetId).then((file) => {
      if (!active) return;
      objectUrl = URL.createObjectURL(file);
      setUrl(objectUrl);
    }).catch((caught: unknown) => {
      if (active) setError(caught instanceof Error ? caught.message : "Could not load the image.");
    });
    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [asset.assetId, loadFile, projectKey]);
  return (
    <div className="ff-param">
      <span>{label} · {HERO_MODELS.find((model) => model.id === asset.model)?.label}</span>
      {url && <img className="ff-media" src={url} alt={label}
        onLoad={() => onLoaded?.(asset.assetId, true)}
        onError={() => {
          onLoaded?.(asset.assetId, false);
          setError("The saved image could not be displayed.");
        }} />}
      {!url && !error && <div className="ff-node-hint">Loading image…</div>}
      {error && <div className="ff-node-warning" role="alert">{error}</div>}
    </div>
  );
}

export default function StoryboardHeroNode({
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
  const { getNode, getNodes, addNodes, addEdges, updateNodeData, fitView } = useReactFlow();
  const edges = useEdges();
  const reviewEdge = edges.find((edge) => edge.target === id && edge.targetHandle === "characters");
  const scriptEdge = edges.find((edge) => edge.target === reviewEdge?.source && edge.targetHandle === "script");
  const upstream = useNodesData([reviewEdge?.source ?? "", scriptEdge?.source ?? ""]);
  const [error, setError] = useState("");
  const [loadedCandidate, setLoadedCandidate] = useState("");
  let characters: HeroCharacter[] = [];
  let sourceError = "";
  try {
    characters = connectedHeroCharacters(id, upstream, edges);
  } catch (caught) {
    sourceError = caught instanceof Error ? caught.message : "Could not read the connected character review.";
  }
  const selected = characters.find((character) => character.id === params.characterId);
  let candidate: HeroAsset | null = null;
  let approved: HeroAsset | null = null;
  let assetError = "";
  try {
    if (params.candidateHero) candidate = parseHeroAsset(params.candidateHero);
    if (params.approvedHero) approved = parseHeroAsset(params.approvedHero);
  } catch (caught) {
    assetError = caught instanceof Error ? caught.message : "The saved hero image record is invalid.";
  }
  const candidateMatches = Boolean(candidate && selected && candidate.characterSnapshot === heroCharacterSnapshot(selected));
  const approvedMatches = Boolean(approved && selected && approved.characterSnapshot === heroCharacterSnapshot(selected));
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
  const model = typeof params.model === "string" ? params.model : "";
  const ratio = typeof params.aspectRatio === "string" ? params.aspectRatio : "";
  const style = typeof params.style === "string" ? params.style : "";
  const updateParams = (patch: Record<string, unknown>) => {
    const node = getNode(id);
    if (!node || !isRecord(node.data.params)) {
      setError("Hero image node not found.");
      return;
    }
    updateNodeData(id, { params: { ...node.data.params, ...patch }, outputs: {}, status: "idle", log: "" });
    setError("");
  };
  const approve = () => {
    try {
      const current = getNode(id);
      if (!current || !isRecord(current.data.params)) throw new Error("Hero image node not found.");
      const currentParams = current.data.params;
      const freshCharacters = connectedHeroCharacters(id, upstream, edges);
      const selectedCharacter = freshCharacters.find((item) => item.id === currentParams.characterId);
      const next = parseHeroAsset(currentParams.candidateHero);
      if (!selectedCharacter || next.characterSnapshot !== heroCharacterSnapshot(selectedCharacter)
        || loadedCandidate !== `${projectKey}:${next.assetId}`) {
        throw new Error("Review a loaded image for the currently approved character before approving it.");
      }
      const old = currentParams.approvedHero ? parseHeroAsset(currentParams.approvedHero) : null;
      if (old && old.assetId !== next.assetId
        && !window.confirm("Replace the currently approved hero with this image?")) return;
      updateParams({ approvedHero: next });
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not approve this hero.");
    }
  };
  const openSheet = () => {
    try {
      if (!approvedMatches) throw new Error("Approve an active hero first.");
      const source = getNode(id);
      if (!source) throw new Error("Hero image node not found.");
      const existing = edges.find((edge) => edge.source === id && edge.sourceHandle === "image"
        && edge.targetHandle === "hero" && getNode(edge.target)?.data.type === "storyboard2/reference-sheet");
      if (existing) {
        void fitView({ nodes: [{ id }, { id: existing.target }], padding: 0.2, duration: 300 });
        return;
      }
      const y = Math.max(...getNodes().map((node) =>
        node.position.y + (node.measured?.height ?? node.height ?? 500))) + 100;
      const graph = createWorkflowNodes("storyboard2/reference-sheet", registry, { x: source.position.x, y });
      const node = graph.nodes[0];
      if (!node) throw new Error("Could not create the reference sheet node.");
      addNodes(node);
      addEdges({ id: `${id}-${node.id}-hero`, source: id, sourceHandle: "image", target: node.id, targetHandle: "hero" });
      setError("");
      window.requestAnimationFrame(() => { void fitView({ nodes: [{ id }, { id: node.id }], padding: 0.2, duration: 300 }); });
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not create the reference sheet node.");
    }
  };
  return (
    <div className="ff-node ff-storyboard-hero-node">
      <Handle type="target" position={Position.Top} id="characters" />
      <div className="ff-head"><span className="ff-node-label">Hero image</span></div>
      <div className="ff-node-hint">One full-body visual anchor for an approved character.</div>
      {sourceError && <div className="ff-node-warning" role="alert">{sourceError}</div>}
      <label className="ff-param">
        <span>Approved character</span>
        <select className="nodrag" aria-label="Hero character" value={typeof params.characterId === "string" ? params.characterId : ""}
          disabled={running || !characters.length} onChange={(event) => updateParams({ characterId: event.target.value })}>
          <option value="">Select a character</option>
          {characters.map((character) => <option key={character.id} value={character.id}>{character.name}</option>)}
        </select>
      </label>
      {typeof params.characterId === "string" && params.characterId && !selected && !sourceError
        && <div className="ff-node-warning">The selected character is no longer approved. Choose another or reapprove it.</div>}
      <label className="ff-param">
        <span>Image model</span>
        <select className="nodrag" aria-label="Hero image model" value={model} disabled={running}
          onChange={(event) => updateParams({ model: event.target.value })}>
          {HERO_MODELS.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
        </select>
      </label>
      <label className="ff-param">
        <span>Aspect ratio</span>
        <select className="nodrag" aria-label="Hero aspect ratio" value={ratio} disabled={running}
          onChange={(event) => updateParams({ aspectRatio: event.target.value })}>
          {HERO_RATIOS.map((item) => <option key={item} value={item}>{item}</option>)}
        </select>
      </label>
      <label className="ff-param">
        <span>Visual style (optional)</span>
        <textarea className="nodrag nowheel" aria-label="Hero visual style" rows={3} maxLength={2000}
          value={style} disabled={running} onChange={(event) => updateParams({ style: event.target.value })} />
      </label>
      <div className="ff-param">
        <button type="button" className="ff-node-run nodrag" disabled={running || !selected}
          onClick={() => { void generate(id); }}>{running ? "Working…" : "Generate hero image"}</button>
      </div>
      <div className="ff-node-hint">Sends the character description and style to the selected provider. Charges may apply.</div>
      {isRecord(params.heroJob) && typeof params.heroJob.prediction_id === "string" && (
        <div className="ff-node-hint">Atlas job: {params.heroJob.prediction_id}
          {typeof params.heroJob.last_status === "string" ? ` · ${params.heroJob.last_status}` : ""}</div>
      )}
      {candidate && (
        <>
          <HeroPreview key={`${projectKey}:${candidate.assetId}`} asset={candidate} label="New hero candidate"
            loadFile={loadFile} projectKey={projectKey} onLoaded={(assetId, loaded) =>
              setLoadedCandidate(loaded ? `${projectKey}:${assetId}` : "")} />
          {!candidateMatches && <div className="ff-node-warning">This candidate is for a different or changed character and cannot be approved.</div>}
          <div className="ff-param">
            <button type="button" className="ff-node-run nodrag"
              disabled={running || !candidateMatches || loadedCandidate !== `${projectKey}:${candidate.assetId}` || approved?.assetId === candidate.assetId}
              onClick={approve}>{approved?.assetId === candidate.assetId ? "Hero approved" : "Approve hero"}</button>
          </div>
        </>
      )}
      {approved && approved.assetId !== candidate?.assetId && (
        <HeroPreview key={`${projectKey}:${approved.assetId}`} asset={approved} label="Previously approved hero"
          loadFile={loadFile} projectKey={projectKey} />
      )}
      {approved && !approvedMatches && <div className="ff-node-warning">The saved approval is inactive because the character changed or is no longer approved.</div>}
      {approvedMatches && <div className="ff-node-hint" role="status">Approved hero is ready as an image output.</div>}
      {approvedMatches && <div className="ff-param">
        <button type="button" className="ff-node-run nodrag" disabled={running}
          onClick={openSheet}>Add / open reference sheet</button>
      </div>}
      {approved && <div className="ff-param">
        <button type="button" className="ff-node-run nodrag" disabled={running}
          onClick={() => updateParams({ approvedHero: null })}>Remove hero approval</button>
      </div>}
      {(error || assetError || (log && log !== "cached" && status !== "running")) && <div className="ff-node-warning" role="alert">{error || assetError || log}</div>}
      {!error && !assetError && log && status === "running" && <div className="ff-node-hint" role="status">{log}</div>}
      {!error && !assetError && log === "cached" && <div className="ff-node-hint" role="status">Using the saved hero.</div>}
      <div className="ff-node-hint">Output: approved hero image.</div>
      <Handle type="source" position={Position.Bottom} id="image" />
    </div>
  );
}
