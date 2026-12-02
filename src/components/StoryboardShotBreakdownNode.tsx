"use client";

import { useEffect, useState } from "react";
import { Handle, Position, useEdges, useNodesData, useReactFlow } from "@xyflow/react";
import { STORYBOARD_CAMERA_MOVES, STORYBOARD_SHOT_TYPES } from "@/lib/StoryboardData";
import { normalizeShotBreakdown, savedShotBreakdown, type BreakdownShot, type ShotBreakdown } from "@/lib/storyboard2-shot-breakdown";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export default function StoryboardShotBreakdownNode({ id, params, outputs, running, status, log, generate }: {
  id: string;
  params: Record<string, unknown>;
  outputs: unknown;
  running: boolean;
  status: string;
  log: string;
  generate: (id: string) => Promise<void>;
}) {
  const { getNode, updateNodeData } = useReactFlow();
  const edges = useEdges();
  const edge = edges.find((item) => item.target === id && item.targetHandle === "script");
  const source = useNodesData(edge?.source ?? "");
  const connected = edge?.sourceHandle === "script" && source?.data.type === "storyboard2/script"
    && isRecord(source.data.params);
  const script = connected && isRecord(source.data.params) && typeof source.data.params.script === "string"
    ? source.data.params.script : "";
  const [error, setError] = useState("");
  let breakdown: ShotBreakdown | null = null;
  let breakdownError = "";
  if (params.breakdown) {
    try { breakdown = savedShotBreakdown(params, script); } catch (caught) {
      breakdownError = caught instanceof Error ? caught.message : "Saved shot breakdown is invalid.";
    }
  }
  const hasOutput = isRecord(outputs) && Object.keys(outputs).length > 0;
  useEffect(() => {
    if ((!connected || breakdownError) && hasOutput) updateNodeData(id, { outputs: {}, status: "idle", log: "" });
  }, [breakdownError, connected, hasOutput, id, updateNodeData]);
  const editShot = (number: number, patch: Partial<BreakdownShot>) => {
    try {
      const current = getNode(id);
      if (!current || !isRecord(current.data.params)) throw new Error("Shot breakdown node not found.");
      const saved = savedShotBreakdown(current.data.params, script);
      const next = normalizeShotBreakdown({ ...saved, shots: saved.shots.map((shot) =>
        shot.number === number ? { ...shot, ...patch } : shot) });
      updateNodeData(id, { params: { ...current.data.params, breakdown: next },
        outputs: { breakdown: JSON.stringify(next) }, status: "idle", log: "" });
      setError("");
      return true;
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not update the shot.");
      return false;
    }
  };
  const editLocation = (name: string, patch: { name?: string; description?: string }) => {
    try {
      const current = getNode(id);
      if (!current || !isRecord(current.data.params)) throw new Error("Shot breakdown node not found.");
      const saved = savedShotBreakdown(current.data.params, script);
      const newName = patch.name === undefined ? name : patch.name.trim();
      const next = normalizeShotBreakdown({
        locations: saved.locations.map((location) => location.name === name ? { ...location, ...patch, name: newName } : location),
        shots: saved.shots.map((shot) => shot.location === name ? { ...shot, location: newName } : shot),
      });
      updateNodeData(id, { params: { ...current.data.params, breakdown: next },
        outputs: { breakdown: JSON.stringify(next) }, status: "idle", log: "" });
      setError("");
      return true;
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not update the location.");
      return false;
    }
  };
  return (
    <div className="ff-node ff-storyboard-shot-breakdown-node">
      <Handle type="target" position={Position.Top} id="script" />
      <div className="ff-head"><span className="ff-node-label">Shot breakdown</span></div>
      <div className="ff-node-hint">Propose shots, characters and locations from the script. Review the results before using them.</div>
      {!connected && <div className="ff-node-warning">Connect a Script, characters and locations node.</div>}
      {breakdownError && <div className="ff-node-warning" role="alert">{breakdownError}</div>}
      <div className="ff-param">
        <button type="button" className="ff-node-run nodrag" disabled={running || !script.trim()}
          onClick={() => { setError(""); void generate(id); }}>
          {running ? "Working…" : breakdown ? "Regenerate shot breakdown" : "Generate shot breakdown"}
        </button>
      </div>
      <div className="ff-node-hint">Sends the script to Gemini via Atlas Cloud or Google Gemini. Charges may apply.</div>
      {typeof params.provider === "string" && params.provider && <div className="ff-node-hint">{params.provider}</div>}
      {breakdown && <div className="ff-storyboard-review-list nodrag nowheel">
        <div className="ff-node-hint">Text edits save when you leave the field.</div>
        <div className="ff-node-hint"><strong>Locations ({breakdown.locations.length})</strong></div>
        {breakdown.locations.map((location) => {
          const count = breakdown.shots.filter((shot) => shot.location === location.name).length;
          return <section className="ff-storyboard-review-character" key={location.name}>
            <div className="ff-node-hint">{count} {count === 1 ? "shot" : "shots"}</div>
            <label className="ff-param"><span>Location name</span>
              <input className="nodrag" aria-label={`Location ${location.name} name`} defaultValue={location.name} disabled={running}
                onBlur={(event) => {
                  if (!editLocation(location.name, { name: event.target.value })) event.target.value = location.name;
                }} />
            </label>
            <label className="ff-param"><span>Location description</span>
              <textarea className="nodrag nowheel" aria-label={`Location ${location.name} description`} rows={2}
                key={`${location.name}-${location.description}`} defaultValue={location.description} disabled={running}
                onBlur={(event) => {
                  if (!editLocation(location.name, { description: event.target.value })) event.target.value = location.description;
                }} />
            </label>
          </section>;
        })}
        <div className="ff-node-hint"><strong>Shots ({breakdown.shots.length})</strong></div>
        {breakdown.shots.map((shot) => <section className="ff-storyboard-review-character" key={shot.number}>
          <div className="ff-node-hint"><strong>Shot {shot.number}</strong></div>
          <label className="ff-param"><span>Location</span>
            <select className="nodrag" aria-label={`Shot ${shot.number} location`} disabled={running} value={shot.location}
              onChange={(event) => editShot(shot.number, { location: event.target.value })}>
              <option value="">Unspecified</option>
              {breakdown.locations.map((location) => <option key={location.name} value={location.name}>{location.name}</option>)}
            </select>
          </label>
          <label className="ff-param"><span>Action</span>
            <textarea className="nodrag nowheel" aria-label={`Shot ${shot.number} action`} rows={3}
              key={`${shot.number}-action-${shot.action}`} defaultValue={shot.action} disabled={running}
              onBlur={(event) => { if (!editShot(shot.number, { action: event.target.value })) event.target.value = shot.action; }} />
          </label>
          <label className="ff-param"><span>Characters (comma separated)</span>
            <input className="nodrag" aria-label={`Shot ${shot.number} characters`}
              key={`${shot.number}-characters-${shot.characters.join("|")}`} defaultValue={shot.characters.join(", ")} disabled={running}
              onBlur={(event) => {
                if (!editShot(shot.number, { characters: event.target.value.split(",").map((name) => name.trim()).filter(Boolean) })) {
                  event.target.value = shot.characters.join(", ");
                }
              }} />
          </label>
          <label className="ff-param"><span>Shot type</span>
            <select className="nodrag" aria-label={`Shot ${shot.number} shot type`} value={shot.shotType} disabled={running}
              onChange={(event) => editShot(shot.number, { shotType: event.target.value })}>
              <option value="">Unspecified</option>
              {STORYBOARD_SHOT_TYPES.map((item) => <option key={item} value={item}>{item}</option>)}
            </select>
          </label>
          <label className="ff-param"><span>Camera movement</span>
            <select className="nodrag" aria-label={`Shot ${shot.number} camera movement`} value={shot.cameraMove} disabled={running}
              onChange={(event) => editShot(shot.number, { cameraMove: event.target.value })}>
              <option value="">Unspecified</option>
              {STORYBOARD_CAMERA_MOVES.map((item) => <option key={item} value={item}>{item}</option>)}
            </select>
          </label>
          <label className="ff-param"><span>Duration in seconds (optional)</span>
            <input className="nodrag" type="number" min="0.5" max="60" step="0.5"
              aria-label={`Shot ${shot.number} duration`} key={`${shot.number}-duration-${shot.durationSeconds}`}
              defaultValue={shot.durationSeconds ?? ""} disabled={running}
              onBlur={(event) => {
                const raw = event.target.value.trim();
                if (!editShot(shot.number, { durationSeconds: raw ? Number(raw) : null })) event.target.value = String(shot.durationSeconds ?? "");
              }} />
          </label>
        </section>)}
      </div>}
      {(error || (log && log !== "cached" && status !== "running")) && <div className="ff-node-warning" role="alert">{error || log}</div>}
      {log && status === "running" && <div className="ff-node-hint" role="status">{log}</div>}
      <div className="ff-node-hint">Output: shot breakdown (JSON). This is optional for the single-image storyboard.</div>
      <Handle type="source" position={Position.Bottom} id="breakdown" />
    </div>
  );
}
