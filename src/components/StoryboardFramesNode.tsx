"use client";

import { useState } from "react";
import { Handle, Position, useEdges, useNodes, useReactFlow } from "@xyflow/react";
import {
  connectedStoryboardBreakdown, FRAME_RATIOS, FRAME_STYLES, overviewShotSummary, storyboardShotNodes,
} from "@/lib/storyboard2-frames";
import { SHEET_MODELS } from "@/lib/storyboard2-sheet";
import type { ShotBreakdown } from "@/lib/storyboard2-shot-breakdown";
import { availableStoryboardPosition, createWorkflowNodes } from "@/lib/workflow-node-factory";
import { registry } from "@/lib/registry";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export default function StoryboardFramesNode({ id, params, running, status, log, generateAll }: {
  id: string;
  params: Record<string, unknown>;
  running: boolean;
  status: string;
  log: string;
  generateAll: (id: string) => Promise<void>;
}) {
  const { getNode, getNodes, addNodes, addEdges, updateNodeData } = useReactFlow();
  const nodes = useNodes();
  const edges = useEdges();
  const [error, setError] = useState("");
  let breakdown: ShotBreakdown | null = null;
  let sourceError = "";
  try { breakdown = connectedStoryboardBreakdown(id, nodes, edges); } catch (caught) {
    sourceError = caught instanceof Error ? caught.message : "Could not read the shot breakdown.";
  }
  const shotNodes = storyboardShotNodes(id, nodes, edges);
  const missingNodes = breakdown?.shots.filter((shot) => !shotNodes.some((node) => node.shotNumber === shot.number)) ?? [];
  const staleNodes = breakdown ? shotNodes.filter((node) => !breakdown.shots.some((shot) => shot.number === node.shotNumber)) : [];
  const withoutFrames = shotNodes.filter((node) => breakdown?.shots.some((shot) => shot.number === node.shotNumber)
    && overviewShotSummary(node.params).versions === 0);
  const updateParams = (patch: Record<string, unknown>) => {
    const current = getNode(id);
    if (!current || !isRecord(current.data.params)) return;
    updateNodeData(id, { params: { ...current.data.params, ...patch }, status: "idle", log: "" });
  };
  const createShotNodes = () => {
    try {
      const source = getNode(id);
      if (!source || !breakdown) throw new Error("Connect a Shot breakdown node first.");
      const placed = [...getNodes()];
      const created = missingNodes.map((shot, index) => {
        const node = createWorkflowNodes("storyboard2/shot", registry, { x: 0, y: 0 }).nodes[0];
        const base = { x: source.position.x + (index % 3) * 500,
          y: source.position.y + (source.measured?.height ?? source.height ?? 500) + 120 + Math.floor(index / 3) * 900 };
        const next = { ...node, position: availableStoryboardPosition(placed, base),
          data: { ...node.data, params: { ...(isRecord(node.data.params) ? node.data.params : {}), shotNumber: shot.number } } };
        placed.push(next);
        return next;
      });
      addNodes(created);
      addEdges(created.map((node) => ({ id: `${id}-${node.id}-shot`, source: id, sourceHandle: "shots",
        target: node.id, targetHandle: "storyboard" })));
      setError("");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not create the shot nodes.");
    }
  };
  const style = typeof params.style === "string" ? params.style : "";
  return (
    <div className="ff-node ff-storyboard-frames-node">
      <Handle type="target" position={Position.Top} id="breakdown" />
      <div className="ff-head"><span className="ff-node-label">Storyboard</span></div>
      <div className="ff-node-hint">Create a frame for each shot using your approved character and location images.</div>
      {sourceError && <div className="ff-node-warning" role="alert">{sourceError}</div>}
      <label className="ff-param"><span>Frame style</span>
        <select className="nodrag" aria-label="Storyboard frame style" value={style} disabled={running}
          onChange={(event) => updateParams({ style: event.target.value })}>
          {FRAME_STYLES.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
        </select>
      </label>
      {style === "custom" && <label className="ff-param"><span>Custom style</span>
        <textarea className="nodrag nowheel" aria-label="Storyboard custom style" rows={3} maxLength={2000} disabled={running}
          value={typeof params.customStyle === "string" ? params.customStyle : ""}
          onChange={(event) => updateParams({ customStyle: event.target.value })} />
      </label>}
      <label className="ff-param"><span>Image model</span>
        <select className="nodrag" aria-label="Storyboard image model" value={typeof params.model === "string" ? params.model : ""} disabled={running}
          onChange={(event) => updateParams({ model: event.target.value })}>
          {SHEET_MODELS.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
        </select>
      </label>
      <label className="ff-param"><span>Aspect ratio</span>
        <select className="nodrag" aria-label="Storyboard aspect ratio" value={typeof params.aspectRatio === "string" ? params.aspectRatio : ""} disabled={running}
          onChange={(event) => updateParams({ aspectRatio: event.target.value })}>
          {FRAME_RATIOS.map((item) => <option key={item} value={item}>{item}</option>)}
        </select>
      </label>
      {breakdown && <>
        <div className="ff-param"><button type="button" className="ff-node-run nodrag" disabled={running || !missingNodes.length}
          onClick={createShotNodes}>{missingNodes.length ? `Create ${missingNodes.length} shot ${missingNodes.length === 1 ? "node" : "nodes"}` : "All shot nodes created"}</button></div>
        <div className="ff-param"><button type="button" className="ff-node-run nodrag" disabled={running || !withoutFrames.length}
          onClick={() => { setError(""); void generateAll(id); }}>
          {running ? "Working…" : `Generate all missing frames (${withoutFrames.length})`}</button></div>
        <div className="ff-node-hint">Only shots with no frame yet are generated. Each frame sends the shot text and reference images to the selected provider. Charges may apply.</div>
        {staleNodes.length > 0 && <div className="ff-node-warning">Shot node{staleNodes.length === 1 ? "" : "s"} {staleNodes.map((node) => node.shotNumber).join(", ")} no longer match the breakdown.</div>}
        <div className="ff-storyboard-review-list nodrag nowheel">
          {breakdown.shots.map((shot) => {
            const node = shotNodes.find((item) => item.shotNumber === shot.number);
            const summary = node ? overviewShotSummary(node.params) : null;
            return <div className="ff-node-hint" key={shot.number}>
              <strong>Shot {shot.number}</strong> · {shot.action.length > 80 ? `${shot.action.slice(0, 80)}…` : shot.action}
              {" — "}{!summary ? "no node yet" : summary.approved ? "approved" : summary.versions ? `${summary.versions} version${summary.versions === 1 ? "" : "s"}` : "no frame"}
            </div>;
          })}
        </div>
      </>}
      {(error || (log && log !== "cached" && status !== "running")) && <div className="ff-node-warning" role="alert">{error || log}</div>}
      {log && status === "running" && <div className="ff-node-hint" role="status">{log}</div>}
      <Handle type="source" position={Position.Bottom} id="shots" />
    </div>
  );
}
