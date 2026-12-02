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
import { availableStoryboardPosition, createWorkflowNodes } from "@/lib/workflow-node-factory";
import { connectedLocationHeroes, locationImageVersions } from "@/lib/storyboard2-location-assets";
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
  const reviewEdge = edges.find((edge) => edge.target === id && edge.targetHandle === (locationMode ? "locations" : "characters"));
  const scriptEdge = edges.find((edge) => edge.target === reviewEdge?.source && edge.targetHandle === "script");
  const upstream = useNodesData([reviewEdge?.source ?? "", scriptEdge?.source ?? ""]);
  const [error, setError] = useState("");
  const [loadedCandidate, setLoadedCandidate] = useState("");
  const [loadedVersions, setLoadedVersions] = useState<Set<string>>(() => new Set());
  let characters: HeroCharacter[] = [];
  let sourceError = "";
  try {
    characters = (locationMode ? connectedLocationHeroes : connectedHeroCharacters)(id, upstream, edges);
  } catch (caught) {
    sourceError = caught instanceof Error ? caught.message : `Could not read the connected ${locationMode ? "location" : "character"} review.`;
  }
  const selected = characters.find((character) => character.id === params.characterId);
  let candidate: HeroAsset | null = null;
  let approved: HeroAsset | null = null;
  let versions: HeroAsset[] = [];
  let assetError = "";
  try {
    if (params.candidateHero) candidate = parseHeroAsset(params.candidateHero);
    if (params.approvedHero) approved = parseHeroAsset(params.approvedHero);
    if (locationMode) versions = locationImageVersions(params);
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
  const multiView = params.firstStoryboardRequired === true;
  const updateParams = (patch: Record<string, unknown>) => {
    try {
      const node = getNode(id);
      if (!node || !isRecord(node.data.params)) throw new Error("Hero image node not found.");
      const current = node.data.params;
      const versions = locationMode ? locationImageVersions(current) : null;
      if (locationMode && "approvedHero" in patch) {
        for (const edge of edges) {
          if (edge.source !== id || edge.sourceHandle !== "image" || edge.targetHandle !== "media") continue;
          const target = getNode(edge.target);
          if (target?.data.type === "output/preview") {
            updateNodeData(target.id, { outputs: {}, status: "idle", log: "" });
          }
        }
      }
      updateNodeData(id, { params: { ...current,
        ...(versions ? { locationImageVersions: versions } : {}), ...patch },
        outputs: {}, status: "idle", log: "" });
      setError("");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not update the image node.");
    }
  };
  const approve = (versionId?: string) => {
    try {
      const current = getNode(id);
      if (!current || !isRecord(current.data.params)) throw new Error("Hero image node not found.");
      const currentParams = current.data.params;
      const freshCharacters = (locationMode ? connectedLocationHeroes : connectedHeroCharacters)(id, getNodes(), edges);
      const selectedCharacter = freshCharacters.find((item) => item.id === currentParams.characterId);
      const next = locationMode
        ? locationImageVersions(currentParams).find((item) => item.assetId === versionId)
        : parseHeroAsset(currentParams.candidateHero);
      if (!next) throw new Error("The selected location image is no longer available.");
      if (!selectedCharacter || next.characterSnapshot !== heroCharacterSnapshot(selectedCharacter)
        || (locationMode ? !loadedVersions.has(`${projectKey}:${next.assetId}`) : loadedCandidate !== `${projectKey}:${next.assetId}`)) {
        throw new Error(`Review a loaded image for the currently approved ${locationMode ? "location" : "character"} before approving it.`);
      }
      const old = currentParams.approvedHero ? parseHeroAsset(currentParams.approvedHero) : null;
      if (old && old.assetId !== next.assetId
        && !window.confirm(locationMode
          ? "Approve this image instead? Your other images will be kept, but the existing reference sheet and video will become inactive."
          : "Replace the currently approved hero with this image?")) return;
      updateParams({ approvedHero: next });
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not approve this hero.");
    }
  };
  const deleteLocationVersion = (versionId: string) => {
    try {
      const current = getNode(id);
      if (!current || !isRecord(current.data.params)) throw new Error("Location image node not found.");
      const currentParams = current.data.params;
      const currentVersions = locationImageVersions(currentParams);
      if (!currentVersions.some((version) => version.assetId === versionId)) {
        throw new Error("The selected location image is no longer available.");
      }
      const approved = currentParams.approvedHero ? parseHeroAsset(currentParams.approvedHero) : null;
      const candidate = currentParams.candidateHero ? parseHeroAsset(currentParams.candidateHero) : null;
      const removingApproval = approved?.assetId === versionId;
      if (!window.confirm(`Delete this version from the location image node? The saved media file will remain in project or browser storage.${removingApproval ? " This removes its approval and makes the reference sheet and video inactive." : ""}`)) return;
      updateParams({
        locationImageVersions: currentVersions.filter((version) => version.assetId !== versionId),
        ...(candidate?.assetId === versionId ? { candidateHero: null } : {}),
        ...(removingApproval ? { approvedHero: null } : {}),
      });
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not delete the location image version.");
    }
  };
  const openSheet = () => {
    try {
      if (!approvedMatches) throw new Error(`Approve an active ${locationMode ? "location image" : "hero"} first.`);
      const source = getNode(id);
      if (!source) throw new Error("Hero image node not found.");
      const sheetType = locationMode ? "storyboard2/location-sheet" : "storyboard2/reference-sheet";
      const existing = edges.find((edge) => edge.source === id && edge.sourceHandle === "image"
        && edge.targetHandle === "hero" && getNode(edge.target)?.data.type === sheetType);
      if (existing) {
        void fitView({ nodes: locationMode ? [{ id: existing.target }] : [{ id }, { id: existing.target }], padding: 0.2, duration: 300 });
        return;
      }
      const y = Math.max(...getNodes().map((node) =>
        node.position.y + (node.measured?.height ?? node.height ?? 500))) + 100;
      const position = locationMode ? availableStoryboardPosition(getNodes(), {
        x: source.position.x, y: source.position.y + (source.measured?.height ?? source.height ?? 500) + 100,
      }) : { x: source.position.x, y };
      const graph = createWorkflowNodes(sheetType, registry, position);
      const node = graph.nodes[0];
      if (!node) throw new Error("Could not create the reference sheet node.");
      addNodes(node);
      addEdges({ id: `${id}-${node.id}-hero`, source: id, sourceHandle: "image", target: node.id, targetHandle: "hero" });
      setError("");
      window.requestAnimationFrame(() => { void fitView({ nodes: locationMode ? [{ id: node.id }] : [{ id }, { id: node.id }], padding: 0.2, duration: 300 }); });
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not create the reference sheet node.");
    }
  };
  const openVideo = () => {
    try {
      if (!approvedMatches) throw new Error(`Approve an active ${locationMode ? "location image" : "character sheet"} first.`);
      const source = getNode(id);
      if (!source) throw new Error("Image node not found.");
      const videoType = locationMode ? "storyboard2/location-video" : "storyboard2/turnaround-video";
      const existing = edges.find((edge) => edge.source === id && edge.sourceHandle === "image"
        && edge.targetHandle === "sheet" && getNode(edge.target)?.data.type === videoType);
      if (existing) {
        void fitView({ nodes: [{ id: existing.target }], padding: 0.2, duration: 300 });
        return;
      }
      const position = availableStoryboardPosition(getNodes(), {
        x: source.position.x, y: source.position.y + (source.measured?.height ?? source.height ?? 500) + 100,
      });
      const node = createWorkflowNodes(videoType, registry, position).nodes[0];
      if (!node) throw new Error("Could not create the video node.");
      addNodes(node);
      addEdges({ id: `${id}-${node.id}-video`, source: id, sourceHandle: "image", target: node.id, targetHandle: "sheet" });
      setError("");
      window.requestAnimationFrame(() => { void fitView({ nodes: [{ id: node.id }], padding: 0.2, duration: 300 }); });
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not create the video node.");
    }
  };
  return (
    <div className="ff-node ff-storyboard-hero-node">
      <Handle type="target" position={Position.Top} id={locationMode ? "locations" : "characters"}
        style={{ left: params.firstStoryboardRequired ? "30%" : "50%" }} />
      {params.firstStoryboardRequired === true && <Handle type="target" position={Position.Top} id="storyboard" style={{ left: "70%" }} />}
      <div className="ff-head"><span className="ff-node-label">{multiView ? locationMode ? "Location sheet" : "Character sheet" : locationMode ? "Location image" : "Hero image"}</span></div>
      <div className="ff-node-hint">{multiView
        ? locationMode ? "One image with exterior front, side and interior views." : "One image with front, side, 3/4 and back views."
        : locationMode ? "Generate and compare establishing images for an approved location." : "One full-body visual anchor for an approved character."}</div>
      {params.firstStoryboardRequired === true && <div className="ff-node-hint">The connected first storyboard is sent as a visual reference.</div>}
      {sourceError && <div className="ff-node-warning" role="alert">{sourceError}</div>}
      <label className="ff-param">
        <span>Approved {locationMode ? "location" : "character"}</span>
        <select className="nodrag" aria-label={locationMode ? "Image location" : "Hero character"} value={typeof params.characterId === "string" ? params.characterId : ""}
          disabled={running || !characters.length} onChange={(event) => updateParams({ characterId: event.target.value })}>
          <option value="">Select a {locationMode ? "location" : "character"}</option>
          {characters.map((character) => <option key={character.id} value={character.id}>{character.name}</option>)}
        </select>
      </label>
      {typeof params.characterId === "string" && params.characterId && !selected && !sourceError
        && <div className="ff-node-warning">The selected {locationMode ? "location" : "character"} is no longer approved. Choose another or reapprove it.</div>}
      <label className="ff-param">
        <span>Image model</span>
        <select className="nodrag" aria-label="Hero image model" value={model} disabled={running}
          onChange={(event) => updateParams({ model: event.target.value })}>
          {HERO_MODELS.filter((item) => !params.firstStoryboardRequired || item.nodeType !== "image/flux-3")
            .map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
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
      {locationMode && multiView && <label className="ff-param">
        <span><input type="checkbox" className="nodrag" checked={params.includeTopView === true} disabled={running}
          onChange={(event) => updateParams({ includeTopView: event.target.checked })} /> Include overhead top view</span>
      </label>}
      <div className="ff-param">
        <button type="button" className="ff-node-run nodrag" disabled={running || !selected}
          onClick={() => { void generate(id); }}>{running ? "Working…" : multiView ? `Generate ${locationMode ? "location" : "character"} sheet` : locationMode ? "Generate location image" : "Generate hero image"}</button>
      </div>
      <div className="ff-node-hint">Sends the {locationMode ? "location" : "character"} description and style to the selected provider. Charges may apply.</div>
      {isRecord(params.heroJob) && typeof params.heroJob.prediction_id === "string" && (
        <div className="ff-node-hint">Atlas job: {params.heroJob.prediction_id}
          {typeof params.heroJob.last_status === "string" ? ` · ${params.heroJob.last_status}` : ""}</div>
      )}
      {locationMode && versions.length > 0 && <>
        <div className="ff-node-hint">Saved location images: {versions.length}. Approve one to use it downstream.</div>
        <div className="ff-storyboard-review-list nodrag nowheel">
          {[...versions].reverse().map((version, index) => {
            const matches = Boolean(selected && version.characterSnapshot === heroCharacterSnapshot(selected));
            const isApproved = approved?.assetId === version.assetId;
            return <section className="ff-storyboard-review-character" key={version.assetId}>
              <HeroPreview key={`${projectKey}:${version.assetId}`} asset={version}
                label={`Location ${version.layout === "location-sheet" ? `sheet${version.includesTopView ? " (with top view)" : ""}` : "image"} ${versions.length - index}${isApproved ? " · Approved" : ""}`}
                loadFile={loadFile} projectKey={projectKey} onLoaded={(assetId, loaded) => {
                  setLoadedVersions((current) => {
                    const next = new Set(current);
                    if (loaded) next.add(`${projectKey}:${assetId}`);
                    else next.delete(`${projectKey}:${assetId}`);
                    return next;
                  });
                }} />
              {!matches && <div className="ff-node-warning">This image is for a different or changed location and cannot be approved.</div>}
              <div className="ff-param"><button type="button" className="ff-node-run nodrag"
                disabled={running || !matches || !loadedVersions.has(`${projectKey}:${version.assetId}`) || isApproved}
                onClick={() => approve(version.assetId)}>{isApproved ? "Location image approved" : "Approve location image"}</button></div>
              <div className="ff-param"><button type="button" className="ff-node-run nodrag"
                aria-label={`Delete location image ${versions.length - index}`} disabled={running}
                onClick={() => deleteLocationVersion(version.assetId)}>Delete version</button></div>
            </section>;
          })}
        </div>
      </>}
      {!locationMode && candidate && (
        <>
          <HeroPreview key={`${projectKey}:${candidate.assetId}`} asset={candidate} label={candidate.layout === "character-sheet" ? "New character sheet candidate" : "New hero candidate"}
            loadFile={loadFile} projectKey={projectKey} onLoaded={(assetId, loaded) =>
              setLoadedCandidate(loaded ? `${projectKey}:${assetId}` : "")} />
          {!candidateMatches && <div className="ff-node-warning">This candidate is for a different or changed {locationMode ? "location" : "character"} and cannot be approved.</div>}
          <div className="ff-param">
            <button type="button" className="ff-node-run nodrag"
              disabled={running || !candidateMatches || loadedCandidate !== `${projectKey}:${candidate.assetId}` || approved?.assetId === candidate.assetId}
              onClick={() => approve()}>{candidate.layout === "character-sheet"
                ? approved?.assetId === candidate.assetId ? "Character sheet approved" : "Approve character sheet"
                : approved?.assetId === candidate.assetId ? "Hero approved" : "Approve hero"}</button>
          </div>
        </>
      )}
      {!locationMode && approved && approved.assetId !== candidate?.assetId && (
        <HeroPreview key={`${projectKey}:${approved.assetId}`} asset={approved} label={approved.layout === "character-sheet" ? "Previously approved character sheet" : "Previously approved hero"}
          loadFile={loadFile} projectKey={projectKey} />
      )}
      {approved && !approvedMatches && <div className="ff-node-warning">The saved approval is inactive because the {locationMode ? "location" : "character"} changed or is no longer approved.</div>}
      {multiView && !locationMode && approvedMatches && !approved?.layout && <div className="ff-node-hint">
        This is an older single-view hero. Generate and approve a character sheet to connect it directly to the updated storyboard.
      </div>}
      {approvedMatches && <div className="ff-node-hint" role="status">Approved {approved?.layout === "character-sheet" ? "character sheet" : approved?.layout === "location-sheet" ? "location sheet" : locationMode ? "location image" : "hero"} is ready as an image output.</div>}
      {approvedMatches && (locationMode || approved?.layout === "character-sheet") && <div className="ff-param">
        <button type="button" className="ff-node-run nodrag" disabled={running}
          onClick={openVideo}>{locationMode ? "Add / open 360° location video" : "Add / open turnaround video"}</button>
      </div>}
      {approvedMatches && !approved?.layout && <div className="ff-param">
        <button type="button" className="ff-node-run nodrag" disabled={running}
          onClick={openSheet}>Add / open {locationMode ? "optional reference sheet" : "reference sheet"}</button>
      </div>}
      {approved && <div className="ff-param">
        <button type="button" className="ff-node-run nodrag" disabled={running}
          onClick={() => updateParams({ approvedHero: null })}>Remove {approved.layout ? "sheet" : locationMode ? "location image" : "hero"} approval</button>
      </div>}
      {(error || assetError || (log && log !== "cached" && status !== "running")) && <div className="ff-node-warning" role="alert">{error || assetError || log}</div>}
      {!error && !assetError && log && status === "running" && <div className="ff-node-hint" role="status">{log}</div>}
      {!error && !assetError && log === "cached" && <div className="ff-node-hint" role="status">Using the saved hero.</div>}
      <div className="ff-node-hint">Output: approved {approved?.layout ? "sheet" : locationMode ? "location image" : "hero image"}.</div>
      <Handle type="source" position={Position.Bottom} id="image" />
    </div>
  );
}
