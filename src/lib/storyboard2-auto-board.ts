import type { Edge, Node } from "@xyflow/react";
import { registry } from "./registry";
import { approvedReferenceCandidates } from "./storyboard2-frames";
import { firstStoryboardImage } from "./storyboard2-sheet-board";
import { availableStoryboardPosition, createWorkflowNodes } from "./workflow-node-factory";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function automaticUpdatedStoryboard(nodes: Node[], edges: Edge[]) {
  const candidates = approvedReferenceCandidates(nodes, edges);
  for (const image of nodes) {
    const params = image.data.params;
    if (image.data.type !== "storyboard2/storyboard-image" || !isRecord(params)
      || params.stage !== "first" || params.autoUpdatedStoryboardHandled === true) continue;

    let first;
    try {
      first = firstStoryboardImage(image.id, nodes, edges);
    } catch {
      // Incomplete or stale first storyboards cannot be used for a new board.
      continue;
    }
    const matches = candidates.filter((candidate) => {
      const source = nodes.find((node) => node.id === candidate.nodeId);
      if (!source || !isRecord(source.data.params) || source.data.params.firstStoryboardRequired !== true) return false;
      if (candidate.kind === "character" && (!isRecord(source.data.params.approvedHero)
        || source.data.params.approvedHero.layout !== "character-sheet")) return false;
      const firstEdges = edges.filter((edge) => edge.target === source.id && edge.targetHandle === "storyboard");
      if (firstEdges.length !== 1 || firstEdges[0].source !== image.id || firstEdges[0].sourceHandle !== "image") return false;
      const review = edges.find((edge) => edge.target === source.id
        && edge.targetHandle === (candidate.kind === "character" ? "characters" : "locations"));
      return edges.some((edge) => edge.target === review?.source && edge.targetHandle === "script"
        && edge.source === first.scriptId && edge.sourceHandle === "script");
    });
    const character = matches.find((candidate) => candidate.kind === "character");
    const location = matches.find((candidate) => candidate.kind === "location");
    if (!character || !location) continue;

    const existingEdge = edges.find((edge) => edge.source === image.id && edge.sourceHandle === "image"
      && edge.targetHandle === "storyboard" && nodes.some((node) => node.id === edge.target
        && node.data.type === "storyboard2/storyboard-sheet" && isRecord(node.data.params)
        && node.data.params.stage === "updated"));
    let board = existingEdge ? nodes.find((node) => node.id === existingEdge.target) : undefined;
    const additions: Edge[] = [];
    if (board) {
      if (!isRecord(board.data.params)) throw new Error("The updated storyboard settings are invalid.");
      const boardParams = board.data.params;
      const firstEdges = edges.filter((edge) => edge.target === board?.id && edge.targetHandle === "storyboard");
      const scriptEdges = edges.filter((edge) => edge.target === board?.id && edge.targetHandle === "script");
      if (firstEdges.length !== 1 || scriptEdges.length > 1
        || (scriptEdges.length === 1 && (scriptEdges[0].source !== first.scriptId || scriptEdges[0].sourceHandle !== "script"))) continue;
      if (!scriptEdges.length) additions.push({
        id: `${first.scriptId}-${board.id}-script`, source: first.scriptId, sourceHandle: "script", target: board.id, targetHandle: "script",
      });
      const assetBottom = Math.max(...matches.map((candidate) => {
        const node = nodes.find((item) => item.id === candidate.nodeId);
        if (!node) throw new Error("An approved reference node was not found.");
        return node.position.y + (node.measured?.height ?? node.height ?? 500);
      }));
      if (board.position.y <= assetBottom && !edges.some((edge) => edge.source === board?.id && edge.sourceHandle === "result")) {
        const otherNodes = nodes.filter((node) => node.id !== board?.id);
        const bottom = Math.max(...otherNodes.map((node) => node.position.y + (node.measured?.height ?? node.height ?? 500)));
        const position = availableStoryboardPosition(otherNodes, { x: board.position.x, y: bottom + 100 });
        board = { ...board, position, data: { ...board.data, params: { ...boardParams, autoPlacement: position } } };
      }
    } else {
      const bottom = Math.max(...nodes.map((node) => node.position.y + Math.max(
        node.measured?.height ?? node.height ?? 500,
        matches.some((candidate) => candidate.nodeId === node.id) ? 1200 : 500,
      )));
      const position = availableStoryboardPosition(nodes, { x: image.position.x, y: bottom + 100 });
      board = createWorkflowNodes("storyboard2/storyboard-sheet", registry, position).nodes[0];
      if (!board || !isRecord(board.data.params)) throw new Error("Could not create the updated storyboard node.");
      board.data.params = { ...board.data.params, stage: "updated", model: "gemini-3.1-flash-image", autoPlacement: position };
      additions.push(
        { id: `${image.id}-${board.id}-storyboard`, source: image.id, sourceHandle: "image", target: board.id, targetHandle: "storyboard" },
        { id: `${first.scriptId}-${board.id}-script`, source: first.scriptId, sourceHandle: "script", target: board.id, targetHandle: "script" },
      );
    }

    const connected = edges.filter((edge) => edge.target === board?.id && /^reference[123]$/.test(edge.targetHandle ?? ""));
    if (!isRecord(board.data.params)) throw new Error("The updated storyboard settings are invalid.");
    const maxReferences = ["gemini-3.1-flash-image", "fal-ai/nano-banana-2"].includes(String(board.data.params.model)) ? 3 : 2;
    const ordered = [character, location, ...matches.filter((candidate) => candidate !== character && candidate !== location)];
    for (const candidate of ordered) {
      if (connected.some((edge) => edge.source === candidate.nodeId) || additions.some((edge) => edge.source === candidate.nodeId)) continue;
      if (connected.length + additions.filter((edge) => /^reference[123]$/.test(edge.targetHandle ?? "")).length >= maxReferences) break;
      const handle = ["reference1", "reference2", "reference3"].find((slot) =>
        !connected.some((edge) => edge.targetHandle === slot) && !additions.some((edge) => edge.targetHandle === slot));
      if (!handle) break;
      additions.push({ id: `${candidate.nodeId}-${board.id}-${handle}`, source: candidate.nodeId, sourceHandle: "image",
        target: board.id, targetHandle: handle });
    }
    return { imageId: image.id, board, isNew: !existingEdge, edges: additions };
  }
  return null;
}

export function adjustAutomaticStoryboardPosition(nodes: Node[], edges: Edge[]) {
  for (const board of nodes) {
    const params = board.data.params;
    if (board.data.type !== "storyboard2/storyboard-sheet" || !isRecord(params) || params.stage !== "updated"
      || !isRecord(params.autoPlacement) || params.autoPlacement.x !== board.position.x || params.autoPlacement.y !== board.position.y
      || edges.some((edge) => edge.source === board.id && edge.sourceHandle === "result")) continue;
    const sources = edges.filter((edge) => edge.target === board.id
      && (edge.targetHandle === "storyboard" || /^reference[123]$/.test(edge.targetHandle ?? "")))
      .flatMap((edge) => nodes.filter((node) => node.id === edge.source));
    if (!sources.length) continue;
    const bottom = Math.max(...sources.map((node) => node.position.y + (node.measured?.height ?? node.height ?? 500)));
    if (board.position.y >= bottom + 100) continue;
    const otherNodes = nodes.filter((node) => node.id !== board.id);
    const position = availableStoryboardPosition(otherNodes, { x: board.position.x, y: bottom + 100 });
    return { boardId: board.id, position };
  }
  return null;
}
