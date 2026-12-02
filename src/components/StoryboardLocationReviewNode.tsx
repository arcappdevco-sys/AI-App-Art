"use client";

import { useEffect, useState } from "react";
import { Handle, Position, useEdges, useNodesData, useReactFlow } from "@xyflow/react";
import {
  approvedLocationOutput, createLocationReview, mergeReviewedLocations, normalizeLocationAnalysis, parseLocationReview,
  type LocationReview, type LocationReviewEntry,
} from "@/lib/storyboard2-location-review";
import { availableStoryboardPosition, createWorkflowNodes } from "@/lib/workflow-node-factory";
import { registry } from "@/lib/registry";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export default function StoryboardLocationReviewNode({ id, params, outputs, running, log, generateDescription }: {
  id: string; params: Record<string, unknown>; outputs: unknown; running: boolean; log: string;
  generateDescription?: (nodeId: string, locationId: string) => Promise<void>;
}) {
  const { getNode, getNodes, addNodes, addEdges, updateNodeData, fitView } = useReactFlow();
  const edges = useEdges();
  const scriptEdge = edges.find((edge) => edge.target === id && edge.targetHandle === "script");
  const locationEdge = edges.find((edge) => edge.target === id && edge.targetHandle === "locations");
  const source = useNodesData(scriptEdge?.source ?? "");
  const sourceParams = isRecord(source?.data.params) ? source.data.params : {};
  const connected = scriptEdge?.sourceHandle === "script" && locationEdge?.sourceHandle === "locations"
    && scriptEdge.source === locationEdge.source && source?.data.type === "storyboard2/script";
  const script = connected && typeof sourceParams.script === "string" ? sourceParams.script : "";
  const analysis = connected && typeof sourceParams.locationAnalysis === "string" ? sourceParams.locationAnalysis : "";
  const [error, setError] = useState("");
  let review: LocationReview | null = null;
  let reviewError = "";
  if (params.review != null && params.review !== "") {
    try { review = parseLocationReview(params.review); }
    catch (caught) { reviewError = caught instanceof Error ? caught.message : "Location review data is invalid."; }
  }
  const stale = Boolean(review && (!connected || script !== review.sourceScript || analysis !== review.sourceAnalysis));
  const hasOutput = isRecord(outputs) && Object.keys(outputs).length > 0;
  useEffect(() => {
    if ((!connected || stale || reviewError) && hasOutput) updateNodeData(id, { outputs: {}, status: "idle", log: "" });
  }, [connected, stale, reviewError, hasOutput, id, updateNodeData]);

  const save = (next: LocationReview) => {
    const node = getNode(id);
    if (!node || !isRecord(node.data.params)) throw new Error("Location review node not found.");
    const validated = parseLocationReview(next);
    const nextOutputs = validated.locations.some((location) => location.approved)
      ? { locations: JSON.stringify(approvedLocationOutput(validated, script, analysis)) } : {};
    updateNodeData(id, { params: { ...node.data.params, review: validated }, outputs: nextOutputs, status: "idle", log: "" });
    setError("");
  };
  const refresh = () => {
    if ((review || reviewError) && !window.confirm("Replace the current location review and approvals with the connected analysis? Your edits will be lost.")) return;
    try { save(createLocationReview(script, analysis)); }
    catch (caught) { setError(caught instanceof Error ? caught.message : "Could not load locations."); }
  };
  const change = (action: (current: LocationReview) => LocationReview) => {
    try {
      const current = getNode(id)?.data.params;
      save(action(parseLocationReview(isRecord(current) ? current.review : null)));
    } catch (caught) { setError(caught instanceof Error ? caught.message : "Could not update the location review."); }
  };
  const edit = (locationId: string, patch: Partial<Pick<LocationReviewEntry, "name" | "description">>) => {
    change((current) => ({ ...current, locations: current.locations.map((location) =>
      location.id === locationId ? { ...location, ...patch, approved: false } : location) }));
  };
  const openImage = (locationId: string) => {
    try {
      const current = getNode(id);
      if (!current || !isRecord(current.data.params)) throw new Error("Location review node not found.");
      if (!approvedLocationOutput(current.data.params.review, script, analysis).locations.some((item) => item.id === locationId)) {
        throw new Error("Approve this location first.");
      }
      const existing = edges.find((edge) => {
        const target = getNode(edge.target);
        return edge.source === id && edge.sourceHandle === "locations" && edge.targetHandle === "locations"
          && target?.data.type === "storyboard2/location-hero" && isRecord(target.data.params)
          && target.data.params.characterId === locationId;
      });
      if (existing) {
        void fitView({ nodes: [{ id: existing.target }], padding: 0.2, duration: 300 });
        return;
      }
      const position = availableStoryboardPosition(getNodes(), {
        x: current.position.x, y: current.position.y + (current.measured?.height ?? current.height ?? 500) + 100,
      });
      const node = createWorkflowNodes("storyboard2/location-hero", registry, position).nodes[0];
      if (!node || !isRecord(node.data.params)) throw new Error("Could not create the location image node.");
      const storyboardEdge = edges.find((edge) => edge.target === id && edge.targetHandle === "storyboard" && edge.sourceHandle === "image");
      if (current.data.params.firstStoryboardRequired === true && !storyboardEdge) throw new Error("Reconnect the first storyboard image before creating a location image.");
      node.data.params = { ...node.data.params, characterId: locationId, ...(storyboardEdge ? { firstStoryboardRequired: true } : {}) };
      addNodes(node);
      addEdges([{ id: `${id}-${node.id}-locations`, source: id, sourceHandle: "locations", target: node.id, targetHandle: "locations" },
        ...(storyboardEdge ? [{ id: `${storyboardEdge.source}-${node.id}-storyboard`, source: storyboardEdge.source,
          sourceHandle: "image", target: node.id, targetHandle: "storyboard" }] : [])]);
      setError("");
      window.requestAnimationFrame(() => { void fitView({ nodes: [{ id: node.id }], padding: 0.2, duration: 300 }); });
    } catch (caught) { setError(caught instanceof Error ? caught.message : "Could not create the location image node."); }
  };
  const original = review ? normalizeLocationAnalysis(JSON.parse(review.sourceAnalysis), review.sourceScript).locations : [];
  return <div className="ff-node ff-storyboard-review-node">
    <Handle type="target" position={Position.Top} id="script" style={{ left: "20%" }} />
    <Handle type="target" position={Position.Top} id="locations" style={{ left: "50%" }} />
    <Handle type="target" position={Position.Top} id="storyboard" style={{ left: "80%" }} />
    <div className="ff-head"><span className="ff-node-label">Location review</span></div>
    <div className="ff-node-hint">Inputs: script · locations (from the same script node)</div>
    {!connected && <div className="ff-node-warning">Connect both inputs to the same script node.</div>}
    {connected && !analysis && <div className="ff-node-warning">Analyze the connected script for locations first.</div>}
    {stale && <div className="ff-node-warning" role="alert">The script or location analysis changed. Refresh before approving or using these locations. Existing edits remain until you refresh.</div>}
    {connected && analysis && (!review || stale || reviewError) && <div className="ff-param">
      <button type="button" className="ff-node-run nodrag" disabled={running} onClick={refresh}>
        {review || reviewError ? "Refresh from analysis" : "Load locations"}
      </button>
    </div>}
    {review && <>
      <div className="ff-node-hint">{review.locations.filter((location) => location.approved).length} of {review.locations.length}
        {stale ? " previously approved (inactive)." : " approved."} Editing or merging removes approval.</div>
      <div className="ff-storyboard-review-list nodrag nowheel">
        {review.locations.map((location, index) => <section className="ff-storyboard-review-character" key={location.id}>
          <div className="ff-node-hint"><strong>Location {index + 1}{location.approved ? " · Approved" : " · Not approved"}</strong></div>
          <label className="ff-param"><span>Name</span>
            <input className="nodrag" aria-label={`Location ${index + 1} name`} value={location.name} maxLength={200}
              disabled={running || stale} onChange={(event) => edit(location.id, { name: event.target.value })} />
          </label>
          <label className="ff-param"><span>Visual description</span>
            <textarea className="nodrag nowheel" aria-label={`Location ${index + 1} description`} value={location.description}
              maxLength={3000} rows={3} disabled={running || stale}
              onChange={(event) => edit(location.id, { description: event.target.value })} />
          </label>
          <div className="ff-param"><button type="button" className="ff-node-run nodrag"
            disabled={running || stale || !location.name.trim() || !generateDescription}
            onClick={() => { void generateDescription?.(id, location.id); }}>Generate location description</button></div>
          <div className="ff-node-hint">Sends the script and location name to an AI provider; charges may apply.</div>
          {location.assumptions && <div className="ff-node-hint">The model chose these details; check them against the description: {location.assumptions}</div>}
          {location.sourceIndexes.map((sourceIndex) => <div className="ff-node-hint" key={sourceIndex}>
            Source: {original[sourceIndex].name}
            {original[sourceIndex].appearances.length > 0 && ` · ${original[sourceIndex].appearances.map((appearance) =>
              appearance.shotNumber === null ? appearance.sceneHeading : `Shot ${appearance.shotNumber}`).join(", ")}`}
            {original[sourceIndex].evidence.map((excerpt) => <div key={excerpt}>“{excerpt}”</div>)}
          </div>)}
          <div className="ff-param"><button type="button" className="ff-node-run nodrag" disabled={running || stale}
            onClick={() => change((current) => ({ ...current, locations: current.locations.map((entry) =>
              entry.id === location.id ? { ...entry, approved: !entry.approved } : entry) }))}>
            {location.approved ? "Remove approval" : "Approve location"}
          </button></div>
          {location.approved && !stale && <div className="ff-param">
            <button type="button" className="ff-node-run nodrag" disabled={running}
              onClick={() => openImage(location.id)}>Add / open location image</button>
          </div>}
          {review.locations.length > 1 && <label className="ff-param"><span>Merge this location into</span>
            <select className="nodrag" aria-label={`Merge location ${index + 1} into`} value="" disabled={running || stale}
              onChange={(event) => {
                const targetId = event.target.value;
                const target = review.locations.find((entry) => entry.id === targetId);
                if (!target || !window.confirm(`Merge "${location.name || "unnamed location"}" into "${target.name || "unnamed location"}"? The target's name and description are kept; this location's edited name and description will be removed. Source evidence is retained and target approval is removed.`)) return;
                change((current) => mergeReviewedLocations(current, location.id, targetId));
              }}>
              <option value="">Choose a location</option>
              {review.locations.filter((entry) => entry.id !== location.id).map((entry) =>
                <option key={entry.id} value={entry.id}>{entry.name || "Unnamed location"}</option>)}
            </select>
          </label>}
        </section>)}
      </div>
      {!review.locations.length && <div className="ff-node-hint">No locations found in the analysis.</div>}
      <div className="ff-param"><button type="button" className="ff-node-run nodrag" disabled={running || stale}
        onClick={() => change((current) => ({ ...current, locations: [...current.locations, {
          id: crypto.randomUUID(), sourceIndexes: [], name: "", description: "", approved: false,
        }] }))}>Add location manually</button></div>
    </>}
    {(error || reviewError || (log && log !== "cached")) && <div className={running && !error && !reviewError ? "ff-node-hint" : "ff-node-warning"}
      role={running && !error && !reviewError ? "status" : "alert"}>{error || reviewError || log}</div>}
    <div className="ff-node-hint">Output: approved locations (JSON). Shot linking is not connected yet.</div>
    <Handle type="source" position={Position.Bottom} id="locations" />
  </div>;
}
