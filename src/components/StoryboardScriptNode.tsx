"use client";

import { useState } from "react";
import { Handle, Position, useEdges, useReactFlow } from "@xyflow/react";
import { STORYBOARD_SCRIPT_MAX_CHARACTERS } from "@/lib/StoryboardData";
import { normalizeStoryboardCharacterAnalysis } from "@/lib/storyboard-character-analysis";
import { createCharacterReview } from "@/lib/storyboard2-character-review";
import { createLocationReview, normalizeLocationAnalysis } from "@/lib/storyboard2-location-review";
import { availableStoryboardPosition, createWorkflowNodes } from "@/lib/workflow-node-factory";
import { registry } from "@/lib/registry";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export default function StoryboardScriptNode({
  id, params, running, onAnalyze, log,
}: {
  id: string;
  params: Record<string, unknown>;
  running: boolean;
  onAnalyze: (id: string, locationsOnly?: boolean) => void;
  log: string;
}) {
  const { getNode, getNodes, addNodes, addEdges, setNodes, updateNodeData, fitView } = useReactFlow();
  const edges = useEdges();
  const [error, setError] = useState("");
  const [reading, setReading] = useState(false);
  const script = typeof params.script === "string" ? params.script : "";
  const fileName = typeof params.fileName === "string" ? params.fileName : "";
  const analysis = typeof params.analysis === "string" ? params.analysis : "";
  const locationAnalysis = typeof params.locationAnalysis === "string" ? params.locationAnalysis : "";
  const storyboardFirst = params.pipeline === "storyboard-first";
  let characters: ReturnType<typeof normalizeStoryboardCharacterAnalysis>["characters"] = [];
  let analysisError = "";
  let locations: ReturnType<typeof normalizeLocationAnalysis>["locations"] = [];
  let locationError = "";
  if (analysis) {
    try {
      characters = normalizeStoryboardCharacterAnalysis(JSON.parse(analysis), script).characters;
    } catch {
      analysisError = "Saved character analysis is invalid. Analyze the script again.";
    }
    if (locationAnalysis) {
      try { locations = normalizeLocationAnalysis(JSON.parse(locationAnalysis), script).locations; }
      catch { locationError = "Saved location analysis is invalid. Analyze the script again."; }
    }
  }
  const updateScript = (text: string, name: string) => {
    const node = getNode(id);
    if (!node || typeof node.data.params !== "object" || node.data.params === null) return;
    updateNodeData(id, {
      params: { ...node.data.params, script: text, fileName: name, analysis: "", locationAnalysis: "", provider: "" },
      outputs: {},
      status: "idle",
      log: "",
    });
    setError("");
  };
  const existingReview = edges.find((edge) => edge.source === id && edge.sourceHandle === "characters"
    && getNode(edge.target)?.data.type === "storyboard2/character-review");
  const existingBreakdown = edges.find((edge) => edge.source === id && edge.sourceHandle === "script"
    && edge.targetHandle === "script" && getNode(edge.target)?.data.type === "storyboard2/shot-breakdown");
  const existingStoryboard = edges.find((edge) => {
    const target = getNode(edge.target);
    return edge.source === id && edge.sourceHandle === "script" && edge.targetHandle === "script"
      && target?.data.type === "storyboard2/storyboard-sheet"
      && (!storyboardFirst || (isRecord(target.data.params) && target.data.params.stage === "first"));
  });
  const existingLocationReview = edges.find((edge) => edge.source === id && edge.sourceHandle === "locations"
    && getNode(edge.target)?.data.type === "storyboard2/location-review");
  const openStoryboard = () => {
    try {
      if (!script.trim()) throw new Error("Upload or paste a script first.");
      if (existingStoryboard) {
        void fitView({ nodes: [{ id: existingStoryboard.target }], padding: 0.2, duration: 300 });
        return;
      }
      const source = getNode(id);
      if (!source) throw new Error("Script node not found.");
      const position = availableStoryboardPosition(getNodes(), storyboardFirst
        ? { x: source.position.x, y: source.position.y + (source.measured?.height ?? source.height ?? 500) + 100 }
        : { x: source.position.x + (source.measured?.width ?? source.width ?? 360) + 140, y: source.position.y });
      const node = createWorkflowNodes("storyboard2/storyboard-sheet", registry, position).nodes[0];
      if (!node) throw new Error("Could not create the storyboard node.");
      if (storyboardFirst && isRecord(node.data.params)) node.data.params = { ...node.data.params, stage: "first" };
      addNodes(node);
      addEdges({ id: `${id}-${node.id}-script`, source: id, sourceHandle: "script", target: node.id, targetHandle: "script" });
      setError("");
      window.requestAnimationFrame(() => { void fitView({ nodes: [{ id: node.id }], padding: 0.2, duration: 300 }); });
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not create the storyboard node.");
    }
  };
  const openBreakdown = () => {
    try {
      if (!script.trim()) throw new Error("Upload or paste a script first.");
      if (existingBreakdown) {
        void fitView({ nodes: [{ id }, { id: existingBreakdown.target }], padding: 0.2, duration: 300 });
        return;
      }
      const source = getNode(id);
      if (!source) throw new Error("Script node not found.");
      const y = Math.max(...getNodes().map((node) =>
        node.position.y + (node.measured?.height ?? node.height ?? 500))) + 100;
      const node = createWorkflowNodes("storyboard2/shot-breakdown", registry, { x: source.position.x, y }).nodes[0];
      if (!node) throw new Error("Could not create the shot breakdown node.");
      addNodes(node);
      addEdges({ id: `${id}-${node.id}-script`, source: id, sourceHandle: "script", target: node.id, targetHandle: "script" });
      setError("");
      window.requestAnimationFrame(() => { void fitView({ nodes: [{ id }, { id: node.id }], padding: 0.2, duration: 300 }); });
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not create the shot breakdown node.");
    }
  };
  const openReview = () => {
    if (existingReview) {
      void fitView({ nodes: [{ id }, { id: existingReview.target }], padding: 0.2, duration: 300 });
      return;
    }
    try {
      const source = getNode(id);
      if (!source) throw new Error("Script node not found.");
      const review = createCharacterReview(script, analysis);
      const y = Math.max(source.position.y + (source.measured?.height ?? source.height ?? 500),
        ...getNodes().map((node) => node.position.y + (node.measured?.height ?? node.height ?? 500))) + 100;
      const graph = createWorkflowNodes("storyboard2/character-review", registry, { x: source.position.x, y });
      const node = graph.nodes[0];
      if (!node) throw new Error("Could not create the character review node.");
      node.data.params = { review };
      addNodes(node);
      addEdges(["script", "characters"].map((handle) => ({
        id: `${id}-${node.id}-${handle}`, source: id, sourceHandle: handle,
        target: node.id, targetHandle: handle,
      })));
      setError("");
      window.requestAnimationFrame(() => {
        void fitView({ nodes: [{ id }, { id: node.id }], padding: 0.2, duration: 300 });
      });
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not create the character review.");
    }
  };
  const openLocationReview = () => {
    if (existingLocationReview) {
      void fitView({ nodes: [{ id: existingLocationReview.target }], padding: 0.2, duration: 300 });
      return;
    }
    try {
      const source = getNode(id);
      if (!source) throw new Error("Script node not found.");
      const review = createLocationReview(script, locationAnalysis);
      const position = availableStoryboardPosition(getNodes(), {
        x: source.position.x + 500, y: source.position.y + (source.measured?.height ?? source.height ?? 500) + 100,
      });
      const node = createWorkflowNodes("storyboard2/location-review", registry, position).nodes[0];
      if (!node) throw new Error("Could not create the location review node.");
      node.data.params = { review };
      addNodes(node);
      addEdges(["script", "locations"].map((handle) => ({
        id: `${id}-${node.id}-${handle}`, source: id, sourceHandle: handle, target: node.id, targetHandle: handle,
      })));
      setError("");
      window.requestAnimationFrame(() => { void fitView({ nodes: [{ id: node.id }], padding: 0.2, duration: 300 }); });
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not create the location review.");
    }
  };
  const moveLocationReview = () => {
    const source = getNode(id);
    const target = existingLocationReview && getNode(existingLocationReview.target);
    if (!source || !target) {
      setError("Could not find the connected location review.");
      return;
    }
    const position = availableStoryboardPosition(getNodes().filter((node) => node.id !== target.id), {
      x: source.position.x + 500, y: source.position.y + (source.measured?.height ?? source.height ?? 500) + 100,
    });
    setNodes((current) => current.map((node) => node.id === target.id ? { ...node, position } : node));
    window.requestAnimationFrame(() => { void fitView({ nodes: [{ id }, { id: target.id }], padding: 0.2, duration: 300 }); });
  };
  const upload = async (file?: File) => {
    if (!file) return;
    setReading(true);
    try {
      const extension = file.name.split(".").pop()?.toLowerCase();
      if (!["txt", "md", "fountain"].includes(extension ?? "")
        && !["text/plain", "text/markdown", "application/octet-stream"].includes(file.type)) {
        throw new Error("Choose a .txt, .md, or .fountain script.");
      }
      if (file.size > STORYBOARD_SCRIPT_MAX_CHARACTERS * 4) {
        throw new Error(`Scripts must be ${STORYBOARD_SCRIPT_MAX_CHARACTERS.toLocaleString()} characters or fewer.`);
      }
      const text = await file.text();
      if (text.length > STORYBOARD_SCRIPT_MAX_CHARACTERS) {
        throw new Error(`Scripts must be ${STORYBOARD_SCRIPT_MAX_CHARACTERS.toLocaleString()} characters or fewer.`);
      }
      updateScript(text, file.name);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not read the script.");
    } finally {
      setReading(false);
    }
  };
  return (
    <div className="ff-node ff-storyboard-script-node">
      <div className="ff-head"><span className="ff-node-label">{storyboardFirst ? "Script upload" : "Script, characters and locations"}</span></div>
      <label className="ff-param">
        <span>Upload script</span>
        <input className="nodrag" type="file" accept=".txt,.md,.fountain,text/plain,text/markdown"
          disabled={running || reading} aria-label="Upload script"
          onChange={(event) => {
            void upload(event.target.files?.[0]);
            event.target.value = "";
          }} />
      </label>
      <label className="ff-param">
        <span>{fileName || "Paste script"}</span>
        <textarea className="nodrag nowheel" aria-label="Storyboard 2 script" value={script}
          maxLength={STORYBOARD_SCRIPT_MAX_CHARACTERS} disabled={running || reading}
          onChange={(event) => updateScript(event.target.value, "")} rows={8} />
      </label>
      <div className="ff-node-hint">{script.length.toLocaleString()} / {STORYBOARD_SCRIPT_MAX_CHARACTERS.toLocaleString()} characters</div>
      {!storyboardFirst && <><div className="ff-param">
        <button type="button" className="ff-node-run nodrag" disabled={running || reading || !script.trim()}
          onClick={() => onAnalyze(id)}>
          {running ? "Working…" : "Analyze with Gemini"}
        </button>
      </div>
      <div className="ff-node-hint">Sends the script to Atlas Cloud or Google Gemini and may incur charges.</div></>}
      {script.trim() && <div className="ff-param">
        <button type="button" className="ff-node-run nodrag" disabled={running || reading}
          onClick={openStoryboard}>{existingStoryboard ? "Open storyboard" : storyboardFirst ? "Add first storyboard" : "Add storyboard"}</button>
      </div>}
      {script.trim() && <div className="ff-param">
        <button type="button" className="ff-node-run nodrag" disabled={running || reading}
          onClick={openBreakdown}>{existingBreakdown ? "Open shot breakdown (optional)" : "Add shot breakdown (optional)"}</button>
      </div>}
      {!storyboardFirst && <>
      {typeof params.provider === "string" && params.provider && <div className="ff-node-hint">{params.provider}</div>}
      {analysis && !analysisError && (
        <div className="ff-node-hint" role="status">
          {characters.length ? characters.map((character) => (
            <div key={character.name}>
              <strong>{character.name}</strong> — {character.visualDescription || "No visual description found"}
              {character.aliases.length > 0 && <div>Aliases: {character.aliases.join(", ")}</div>}
              {character.appearances.length > 0 && <div>{character.appearances.map((appearance) =>
                appearance.shotNumber === null ? appearance.sceneHeading : `Shot ${appearance.shotNumber}`
              ).join(", ")}</div>}
            </div>
          )) : "No characters found. Review the script and analyze again."}
        </div>
      )}
      {analysis && !analysisError && characters.length > 0 && (
        <div className="ff-param">
          <button type="button" className="ff-node-run nodrag" disabled={running}
            onClick={openReview}>
            {existingReview ? "Open character review" : "Add character review"}
          </button>
        </div>
      )}
      {analysis && !analysisError && !locationAnalysis && <>
        <div className="ff-node-hint">This older analysis does not include locations. Find them without changing your character analysis or approvals.</div>
        <div className="ff-param"><button type="button" className="ff-node-run nodrag" disabled={running || reading}
          onClick={() => onAnalyze(id, true)}>Find locations (keep characters)</button></div>
      </>}
      {locationAnalysis && !locationError && <>
        <div className="ff-node-hint" role="status">
          {locations.length ? locations.map((location) => <div key={location.name}>
            <strong>{location.name}</strong> — {location.description || "No visual description found"}
          </div>) : "No locations found. You can add one in location review."}
        </div>
        <div className="ff-param">
          <button type="button" className="ff-node-run nodrag" disabled={running} onClick={openLocationReview}>
            {existingLocationReview ? "Open location review" : "Add location review"}
          </button>
        </div>
        {existingLocationReview && <div className="ff-param">
          <button type="button" className="ff-node-run nodrag" disabled={running} onClick={moveLocationReview}>
            Move location review beside script
          </button>
        </div>}
      </>}
      </>}
      {(error || analysisError || locationError || (log && log !== "cached")) && <div className="ff-node-warning" role="alert">{error || analysisError || locationError || log}</div>}
      {!error && !analysisError && !locationError && log === "cached" && <div className="ff-node-hint" role="status">Using saved analysis.</div>}
      <div className="ff-node-hint">Outputs: script · characters · locations (JSON)</div>
      <Handle type="source" position={Position.Bottom} id="script" style={{ left: "20%" }} />
      <Handle type="source" position={Position.Bottom} id="characters" style={{ left: "50%" }} />
      <Handle type="source" position={Position.Bottom} id="locations" style={{ left: "80%" }} />
    </div>
  );
}
