import type { Edge, Node } from "@xyflow/react";
import { registry } from "./registry";
import { availableStoryboardPosition, createWorkflowNodes } from "./workflow-node-factory";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function automaticPanelSplitter(nodes: Node[], edges: Edge[]) {
  for (const image of nodes) {
    if (image.data.type !== "storyboard2/storyboard-image" || !isRecord(image.data.params)
      || image.data.params.stage !== "updated" || image.data.params.autoPanelSplitterHandled === true) continue;
    const existing = edges.find((edge) => edge.source === image.id && edge.sourceHandle === "image"
      && edge.targetHandle === "image" && nodes.some((node) =>
        node.id === edge.target && node.data.type === "storyboard2/panel-splitter"));
    if (existing) return { imageId: image.id, node: null, edge: null };
    const bottom = Math.max(...nodes.map((node) => node.position.y + (node.measured?.height ?? node.height ?? 500)));
    const position = availableStoryboardPosition(nodes, {
      x: image.position.x,
      y: Math.max(bottom, image.position.y + 1000) + 100,
    });
    const node = createWorkflowNodes("storyboard2/panel-splitter", registry, position).nodes[0];
    if (!node) throw new Error("Could not create the panel splitter.");
    const edge: Edge = {
      id: `${image.id}-${node.id}-image`, source: image.id, sourceHandle: "image", target: node.id, targetHandle: "image",
    };
    return { imageId: image.id, node, edge };
  }
  return null;
}
