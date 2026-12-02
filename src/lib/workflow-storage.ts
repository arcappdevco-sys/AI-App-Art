import type { Edge } from "@xyflow/react";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export type LegacyStoryboardArchive = { nodes: unknown[]; edges: unknown[] }[];

export function normalizeLegacyStoryboardArchive(value: unknown): LegacyStoryboardArchive {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.some((entry) => !isRecord(entry)
    || !Array.isArray(entry.nodes) || !Array.isArray(entry.edges))) {
    throw new Error("The archived storyboard nodes are invalid.");
  }
  return value.map((entry) => ({ nodes: entry.nodes, edges: entry.edges }));
}

export function archiveLegacyStoryboardNodes(value: unknown): { workflow: unknown; removed: number } {
  if (!isRecord(value) || !Array.isArray(value.nodes) || !Array.isArray(value.edges)) {
    return { workflow: value, removed: 0 };
  }
  const ids = new Set<string>();
  const seen = new Set<string>();
  for (const node of value.nodes) {
    if (!isRecord(node) || typeof node.id !== "string") continue;
    if (seen.has(node.id)) throw new Error(`Workflow contains a duplicate node ID: ${node.id}.`);
    seen.add(node.id);
    if (isRecord(node.data) && ["storyboard2/storyboard", "storyboard2/shot"].includes(String(node.data.type))) ids.add(node.id);
  }
  if (!ids.size) return { workflow: value, removed: 0 };
  const archive = normalizeLegacyStoryboardArchive(value.legacyStoryboardArchive);
  const isLegacyNode = (node: unknown) => isRecord(node) && typeof node.id === "string" && ids.has(node.id);
  const touchesLegacyNode = (edge: unknown) => isRecord(edge)
    && ((typeof edge.source === "string" && ids.has(edge.source)) || (typeof edge.target === "string" && ids.has(edge.target)));
  const removedNodes = value.nodes.filter(isLegacyNode);
  const removedEdges = value.edges.filter(touchesLegacyNode);
  return {
    workflow: {
      ...value,
      nodes: value.nodes.filter((node) => !isLegacyNode(node)),
      edges: value.edges.filter((edge) => !touchesLegacyNode(edge)),
      legacyStoryboardArchive: [...archive, { nodes: removedNodes, edges: removedEdges }],
    },
    removed: removedNodes.length,
  };
}

export function hasValidWorkflowEdgeReferences(value: unknown, nodeIds: Set<string>): value is Edge {
  return isRecord(value) && typeof value.id === "string" && value.id.length > 0
    && typeof value.source === "string" && nodeIds.has(value.source)
    && typeof value.target === "string" && nodeIds.has(value.target)
    && typeof value.sourceHandle === "string" && typeof value.targetHandle === "string";
}

export function stripInvalidWorkflowConnections(value: unknown): { workflow: unknown; removed: number } {
  if (!isRecord(value) || !Array.isArray(value.nodes) || !Array.isArray(value.edges)) {
    return { workflow: value, removed: 0 };
  }
  const nodeIds = new Set(value.nodes.flatMap((node) =>
    isRecord(node) && typeof node.id === "string" ? [node.id] : []
  ));
  const edges = value.edges.filter((edge) => hasValidWorkflowEdgeReferences(edge, nodeIds));
  return {
    workflow: edges.length === value.edges.length ? value : { ...value, edges },
    removed: value.edges.length - edges.length,
  };
}
