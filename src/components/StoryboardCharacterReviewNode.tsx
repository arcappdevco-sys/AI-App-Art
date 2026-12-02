"use client";

import { useEffect, useState } from "react";
import { Handle, Position, useEdges, useNodesData, useReactFlow } from "@xyflow/react";
import { normalizeStoryboardCharacterAnalysis } from "@/lib/storyboard-character-analysis";
import {
  approvedCharacterOutput,
  createCharacterReview,
  parseCharacterReview,
  updateReviewedCharacter,
  type CharacterReview,
  type CharacterReviewEntry,
} from "@/lib/storyboard2-character-review";
import { createWorkflowNodes } from "@/lib/workflow-node-factory";
import { registry } from "@/lib/registry";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export default function StoryboardCharacterReviewNode({
  id, params, outputs, running, log,
}: {
  id: string;
  params: Record<string, unknown>;
  outputs: unknown;
  running: boolean;
  log: string;
}) {
  const { getNode, getNodes, addNodes, addEdges, updateNodeData, fitView } = useReactFlow();
  const edges = useEdges();
  const scriptEdge = edges.find((edge) => edge.target === id && edge.targetHandle === "script");
  const characterEdge = edges.find((edge) => edge.target === id && edge.targetHandle === "characters");
  const source = useNodesData(scriptEdge?.source ?? "");
  const [error, setError] = useState("");
  const sourceParams = isRecord(source?.data.params) ? source.data.params : {};
  const connected = scriptEdge?.sourceHandle === "script" && characterEdge?.sourceHandle === "characters"
    && scriptEdge.source === characterEdge.source && source?.data.type === "storyboard2/script";
  const script = connected && typeof sourceParams.script === "string" ? sourceParams.script : "";
  const analysis = connected && typeof sourceParams.analysis === "string" ? sourceParams.analysis : "";

  let review: CharacterReview | null = null;
  let reviewError = "";
  if (params.review != null && params.review !== "") {
    try {
      review = parseCharacterReview(params.review);
    } catch (caught) {
      reviewError = caught instanceof Error ? caught.message : "Character review data is invalid.";
    }
  }
  const stale = Boolean(review && (!connected || script !== review.sourceScript || analysis !== review.sourceAnalysis));
  const hasOutput = isRecord(outputs) && Object.keys(outputs).length > 0;
  useEffect(() => {
    if ((!connected || stale || reviewError) && hasOutput) {
      updateNodeData(id, { outputs: {}, status: "idle", log: "" });
    }
  }, [connected, stale, reviewError, hasOutput, id, updateNodeData]);

  const saveReview = (next: CharacterReview) => {
    const node = getNode(id);
    if (!node || !isRecord(node.data.params)) throw new Error("Character review node not found.");
    const nextOutputs = next.characters.some((character) => character.approved)
      ? { characters: JSON.stringify(approvedCharacterOutput(next, script, analysis)) } : {};
    updateNodeData(id, {
      params: { ...node.data.params, review: next },
      outputs: nextOutputs, status: "idle", log: "",
    });
    setError("");
  };
  const refresh = () => {
    if ((review || reviewError) && !window.confirm("Replace the current review and approvals with the connected analysis? Your edits will be lost.")) return;
    try {
      saveReview(createCharacterReview(script, analysis));
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not load the character analysis.");
    }
  };
  const edit = (characterId: string, patch: Partial<Pick<CharacterReviewEntry, "name" | "aliases" | "visualDescription">>) => {
    try {
      const currentParams = getNode(id)?.data.params;
      const current = parseCharacterReview(isRecord(currentParams) ? currentParams.review : null);
      saveReview(updateReviewedCharacter(current, characterId, patch));
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not update the character.");
    }
  };
  const toggleApproval = (characterId: string) => {
    try {
      const currentParams = getNode(id)?.data.params;
      const current = parseCharacterReview(isRecord(currentParams) ? currentParams.review : null);
      saveReview({
        ...current,
        characters: current.characters.map((character) => character.id === characterId
          ? { ...character, approved: !character.approved } : character),
      });
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not update approval.");
    }
  };
  const openHero = (characterId: string) => {
    try {
      const source = getNode(id);
      if (!source || !isRecord(source.data.params)) throw new Error("Character review node not found.");
      const characters = approvedCharacterOutput(source.data.params.review, script, analysis).characters;
      if (!characters.some((character) => character.id === characterId)) throw new Error("Approve this character first.");
      const existing = edges.find((edge) => {
        const target = getNode(edge.target);
        return edge.source === id && edge.sourceHandle === "characters" && edge.targetHandle === "characters"
          && target?.data.type === "storyboard2/hero" && isRecord(target.data.params)
          && target.data.params.characterId === characterId;
      });
      if (existing) {
        void fitView({ nodes: [{ id }, { id: existing.target }], padding: 0.2, duration: 300 });
        return;
      }
      const y = Math.max(...getNodes().map((node) =>
        node.position.y + (node.measured?.height ?? node.height ?? 500))) + 100;
      const graph = createWorkflowNodes("storyboard2/hero", registry, { x: source.position.x, y });
      const node = graph.nodes[0];
      if (!node || !isRecord(node.data.params)) throw new Error("Could not create the hero image node.");
      const storyboardEdge = edges.find((edge) => edge.target === id && edge.targetHandle === "storyboard" && edge.sourceHandle === "image");
      if (source.data.params.firstStoryboardRequired === true && !storyboardEdge) throw new Error("Reconnect the first storyboard image before creating a character image.");
      node.data.params = { ...node.data.params, characterId, ...(storyboardEdge ? { firstStoryboardRequired: true, aspectRatio: "16:9" } : {}) };
      addNodes(node);
      addEdges([{ id: `${id}-${node.id}-characters`, source: id, sourceHandle: "characters",
        target: node.id, targetHandle: "characters" },
        ...(storyboardEdge ? [{ id: `${storyboardEdge.source}-${node.id}-storyboard`, source: storyboardEdge.source,
          sourceHandle: "image", target: node.id, targetHandle: "storyboard" }] : [])]);
      setError("");
      window.requestAnimationFrame(() => {
        void fitView({ nodes: [{ id }, { id: node.id }], padding: 0.2, duration: 300 });
      });
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not create the hero image node.");
    }
  };
  const originalCharacters = review
    ? normalizeStoryboardCharacterAnalysis(JSON.parse(review.sourceAnalysis), review.sourceScript).characters : [];

  return (
    <div className="ff-node ff-storyboard-review-node">
      <Handle type="target" position={Position.Top} id="script" style={{ left: "20%" }} />
      <Handle type="target" position={Position.Top} id="characters" style={{ left: "50%" }} />
      <Handle type="target" position={Position.Top} id="storyboard" style={{ left: "80%" }} />
      <div className="ff-head"><span className="ff-node-label">Character review</span></div>
      <div className="ff-node-hint">Inputs: script · characters (from the same script node)</div>
      {!connected && <div className="ff-node-warning">Connect both inputs to the same script node.</div>}
      {connected && !analysis && <div className="ff-node-warning">Analyze the connected script first.</div>}
      {stale && <div className="ff-node-warning" role="alert">The script or analysis changed. Refresh before approving or using these characters. Existing edits remain until you refresh.</div>}
      {connected && analysis && (!review || stale || reviewError) && (
        <div className="ff-param">
          <button type="button" className="ff-node-run nodrag" disabled={running} onClick={refresh}>
            {review || reviewError ? "Refresh from analysis" : "Load characters"}
          </button>
        </div>
      )}
      {review && (
        <>
          <div className="ff-node-hint">
            {review.characters.filter((character) => character.approved).length} of {review.characters.length}
            {stale ? " previously approved (inactive)." : " approved."}
            {" "}Editing a character removes its approval. Unapproved characters are excluded from the output.
          </div>
          <div className="ff-storyboard-review-list nodrag nowheel">
            {review.characters.map((character, index) => {
              const original = originalCharacters[character.sourceIndex];
              return (
                <section className="ff-storyboard-review-character" key={character.id}>
                  <div className="ff-node-hint"><strong>Character {index + 1}{character.approved ? " · Approved" : " · Not approved"}</strong></div>
                  <label className="ff-param">
                    <span>Name</span>
                    <input className="nodrag" type="text" aria-label={`Character ${index + 1} name`}
                      value={character.name} maxLength={200} disabled={running || stale}
                      onChange={(event) => edit(character.id, { name: event.target.value })} />
                  </label>
                  <label className="ff-param">
                    <span>Aliases (comma separated)</span>
                    <input className="nodrag" type="text" aria-label={`Character ${index + 1} aliases`}
                      value={character.aliases} maxLength={3000} disabled={running || stale}
                      onChange={(event) => edit(character.id, { aliases: event.target.value })} />
                  </label>
                  <label className="ff-param">
                    <span>Baseline visual description</span>
                    <textarea className="nodrag nowheel" aria-label={`Character ${index + 1} visual description`}
                      value={character.visualDescription} maxLength={3000} rows={4} disabled={running || stale}
                      onChange={(event) => edit(character.id, { visualDescription: event.target.value })} />
                  </label>
                  <div className="ff-node-hint">
                    {original.appearances.length
                      ? original.appearances.map((appearance) => appearance.shotNumber === null
                        ? appearance.sceneHeading : `Shot ${appearance.shotNumber}`).join(", ")
                      : "No shot appearances identified"}
                  </div>
                  <div className="ff-param">
                    <button type="button" className="ff-node-run nodrag" disabled={running || stale}
                      onClick={() => toggleApproval(character.id)}>
                      {character.approved ? "Remove approval" : "Approve character"}
                    </button>
                  </div>
                  {character.approved && !stale && (
                    <div className="ff-param">
                      <button type="button" className="ff-node-run nodrag" disabled={running}
                        onClick={() => openHero(character.id)}>Add / open {params.firstStoryboardRequired === true ? "character sheet" : "hero image"}</button>
                    </div>
                  )}
                </section>
              );
            })}
          </div>
          {!review.characters.length && <div className="ff-node-hint">No characters found in the analysis.</div>}
        </>
      )}
      {(error || reviewError || (log && log !== "cached")) && <div className="ff-node-warning" role="alert">{error || reviewError || log}</div>}
      {!error && !reviewError && log === "cached" && <div className="ff-node-hint" role="status">Using saved review.</div>}
      <div className="ff-node-hint">Output: approved characters (JSON).</div>
      <Handle type="source" position={Position.Bottom} id="characters" />
    </div>
  );
}
