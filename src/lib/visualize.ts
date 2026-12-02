import type { Edge, Node } from "@xyflow/react";

export type VisualizeNode = Node<{ label: string }, "visualize">;
export type VisualizeGraph = { nodes: VisualizeNode[]; edges: Edge[] };
export const VISUALIZE_HANDLES = ["out-1", "out-2", "out-3", "out-4"] as const;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function normalizeVisualizeGraph(value: unknown): VisualizeGraph {
  if (value === undefined) return { nodes: [], edges: [] };
  if (!isRecord(value) || !Array.isArray(value.nodes) || !Array.isArray(value.edges)) {
    throw new Error("The saved Visualize canvas is invalid.");
  }
  const ids = new Set<string>();
  const nodes: VisualizeNode[] = value.nodes.map((item) => {
    if (!isRecord(item) || typeof item.id !== "string" || !item.id || ids.has(item.id)
      || item.type !== "visualize" || !isRecord(item.data) || typeof item.data.label !== "string"
      || item.data.label.length > 120 || !isRecord(item.position)
      || typeof item.position.x !== "number" || !Number.isFinite(item.position.x)
      || typeof item.position.y !== "number" || !Number.isFinite(item.position.y)) {
      throw new Error("The saved Visualize canvas contains an invalid node.");
    }
    ids.add(item.id);
    return { id: item.id, type: "visualize", position: { x: item.position.x, y: item.position.y }, data: { label: item.data.label } };
  });
  const edgeIds = new Set<string>();
  const edges: Edge[] = value.edges.map((item) => {
    if (!isRecord(item) || typeof item.id !== "string" || !item.id || edgeIds.has(item.id)
      || typeof item.source !== "string" || !ids.has(item.source)
      || typeof item.target !== "string" || !ids.has(item.target)
      || typeof item.sourceHandle !== "string" || !VISUALIZE_HANDLES.some((handle) => handle === item.sourceHandle)
      || item.targetHandle !== "in") {
      throw new Error("The saved Visualize canvas contains an invalid connection.");
    }
    edgeIds.add(item.id);
    return { id: item.id, source: item.source, target: item.target, sourceHandle: item.sourceHandle, targetHandle: "in" };
  });
  return { nodes, edges };
}
