"use client";

import { useState } from "react";
import { Handle, Position, useEdges, useNodes, useReactFlow } from "@xyflow/react";
import { HeroPreview } from "@/components/StoryboardHeroNode";
import {
  approvedReferenceCandidates, connectedShotOverview, connectedStoryboardBreakdown, frameVersions,
  resolveShotReferences, type ReferenceChoice,
} from "@/lib/storyboard2-frames";
import type { HeroAsset } from "@/lib/storyboard2-hero";
import type { BreakdownShot } from "@/lib/storyboard2-shot-breakdown";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

const STATUS_TEXT: Record<ReferenceChoice["status"], string> = {
  matched: "Matched automatically", manual: "Chosen by you", none: "No reference",
  missing: "No approved image found", ambiguous: "Several matches. Choose one",
};

export default function StoryboardShotNode({ id, params, running, status, log, generate, loadFile, projectKey }: {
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
  const nodes = useNodes();
  const edges = useEdges();
  const [error, setError] = useState("");
  let shot: BreakdownShot | null = null;
  let sourceError = "";
  let choices: ReferenceChoice[] = [];
  try {
    const overview = connectedShotOverview(id, nodes, edges);
    shot = connectedStoryboardBreakdown(overview.id, nodes, edges).shots.find((item) => item.number === params.shotNumber) ?? null;
    if (!shot) sourceError = "This shot is no longer in the shot breakdown.";
    else choices = resolveShotReferences(shot, approvedReferenceCandidates(nodes, edges), params);
  } catch (caught) {
    sourceError = caught instanceof Error ? caught.message : "Could not read the storyboard.";
  }
  let versions: HeroAsset[] = [];
  let versionError = "";
  try { versions = frameVersions(params); } catch (caught) {
    versionError = caught instanceof Error ? caught.message : "The saved storyboard frames are invalid.";
  }
  const update = (patch: Record<string, unknown>) => {
    try {
      const current = getNode(id);
      if (!current || !isRecord(current.data.params)) throw new Error("Shot node not found.");
      updateNodeData(id, { params: { ...current.data.params, ...patch }, status: "idle", log: "" });
      setError("");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not update the shot.");
    }
  };
  const setReference = (choice: ReferenceChoice, value: string) => {
    const current = getNode(id);
    const currentParams = current && isRecord(current.data.params) ? current.data.params : {};
    if (choice.kind === "location") { update({ locationRef: value }); return; }
    const refs = isRecord(currentParams.characterRefs) ? { ...currentParams.characterRefs } : {};
    if (value) refs[choice.name] = value; else delete refs[choice.name];
    update({ characterRefs: refs });
  };
  const deleteVersion = (assetId: string) => {
    if (!window.confirm("Delete this frame version from the shot? The saved media file will remain in project or browser storage.")) return;
    update({ frameVersions: versions.filter((item) => item.assetId !== assetId),
      ...(params.approvedFrameId === assetId ? { approvedFrameId: "" } : {}) });
  };
  return (
    <div className="ff-node ff-storyboard-shot-node">
      <Handle type="target" position={Position.Top} id="storyboard" />
      <div className="ff-head"><span className="ff-node-label">Shot {typeof params.shotNumber === "number" ? params.shotNumber : ""}</span></div>
      {sourceError && <div className="ff-node-warning" role="alert">{sourceError}</div>}
      {shot && <>
        <div className="ff-node-hint">{shot.action}</div>
        <div className="ff-node-hint">{[shot.shotType, shot.cameraMove, shot.durationSeconds ? `${shot.durationSeconds}s` : "", shot.location]
          .filter(Boolean).join(" · ")}</div>
        {choices.map((choice) => <label className="ff-param" key={`${choice.kind}:${choice.name}`}>
          <span>{choice.kind === "location" ? "Location" : "Character"}: {choice.name} · {STATUS_TEXT[choice.status]}</span>
          <select className="nodrag" aria-label={`Reference for ${choice.name}`} disabled={running}
            value={choice.status === "none" ? "none" : choice.status === "manual" ? choice.candidate?.nodeId ?? "" : ""}
            onChange={(event) => setReference(choice, event.target.value)}>
            <option value="">{choice.status === "matched" ? `Automatic (${choice.candidate?.name})` : "Choose a reference"}</option>
            {choice.options.map((option) => <option key={option.nodeId} value={option.nodeId}>{option.name}</option>)}
            <option value="none">No reference</option>
          </select>
        </label>)}
        <div className="ff-param"><button type="button" className="ff-node-run nodrag" disabled={running}
          onClick={() => { setError(""); void generate(id); }}>{running ? "Working…" : versions.length ? "Generate another version" : "Generate this shot"}</button></div>
        <div className="ff-node-hint">Existing frames are kept. Sends the shot text and reference images to the provider set on the Storyboard node. Charges may apply.</div>
      </>}
      {versions.length > 0 && <div className="ff-storyboard-review-list nodrag nowheel">
        {[...versions].reverse().map((version, index) => {
          const isApproved = params.approvedFrameId === version.assetId;
          return <section className="ff-storyboard-review-character" key={version.assetId}>
            <HeroPreview key={`${projectKey}:${version.assetId}`} asset={version} loadFile={loadFile} projectKey={projectKey}
              label={`Frame ${versions.length - index}${isApproved ? " · Approved" : ""}`} />
            <div className="ff-param"><button type="button" className="ff-node-run nodrag" disabled={running || isApproved}
              onClick={() => update({ approvedFrameId: version.assetId })}>{isApproved ? "Frame approved" : "Approve frame"}</button></div>
            <div className="ff-param"><button type="button" className="ff-node-run nodrag" disabled={running}
              aria-label={`Delete frame ${versions.length - index}`} onClick={() => deleteVersion(version.assetId)}>Delete version</button></div>
          </section>;
        })}
      </div>}
      {(error || versionError || (log && log !== "cached" && status !== "running")) && <div className="ff-node-warning" role="alert">{error || versionError || log}</div>}
      {log && status === "running" && <div className="ff-node-hint" role="status">{log}</div>}
    </div>
  );
}
