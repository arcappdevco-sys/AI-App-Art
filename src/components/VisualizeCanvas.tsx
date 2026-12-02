"use client";

import { useCallback, useRef } from "react";
import {
  addEdge, applyEdgeChanges, applyNodeChanges, Background, Controls, Handle, MiniMap, Position,
  ReactFlow, ReactFlowProvider, useReactFlow, type Connection, type EdgeChange, type NodeChange,
  type NodeProps, type OnConnectEnd,
} from "@xyflow/react";
import { VISUALIZE_HANDLES, type VisualizeGraph, type VisualizeNode } from "@/lib/visualize";

function BlankNode({ id, data }: NodeProps<VisualizeNode>) {
  const { updateNodeData } = useReactFlow<VisualizeNode>();
  return <div className="ff-visualize-node">
    <Handle type="target" position={Position.Top} id="in" title="Connect another node here" />
    <label>
      <span>Node name</span>
      <input className="nodrag nowheel" aria-label="Node name" maxLength={120} value={data.label}
        placeholder="Name this node" onChange={(event) => updateNodeData(id, { label: event.target.value })} />
    </label>
    <div className="ff-visualize-node-hint">Drag a bottom connector to another node&apos;s top connector, or onto empty canvas to add a node.</div>
    {VISUALIZE_HANDLES.map((handle, index) => <Handle key={handle} type="source" position={Position.Bottom} id={handle}
      title="Drag to connect or add a node" style={{ left: `${20 + index * 20}%` }} />)}
  </div>;
}

const nodeTypes = { visualize: BlankNode };

function VisualizeCanvasInner({ graph, onChange, theme, ready, status, error }: {
  graph: VisualizeGraph;
  onChange: React.Dispatch<React.SetStateAction<VisualizeGraph>>;
  theme: string;
  ready: boolean;
  status: string;
  error: string;
}) {
  const canvas = useRef<HTMLElement>(null);
  const { screenToFlowPosition } = useReactFlow<VisualizeNode>();
  const addNode = useCallback((position: { x: number; y: number }) => {
    const node: VisualizeNode = { id: crypto.randomUUID(), type: "visualize", position, data: { label: "" } };
    onChange((current) => ({ ...current, nodes: [...current.nodes, node] }));
  }, [onChange]);
  const onNodesChange = useCallback((changes: NodeChange<VisualizeNode>[]) => {
    onChange((current) => {
      const nodes = applyNodeChanges(changes, current.nodes);
      const ids = new Set(nodes.map((node) => node.id));
      return { nodes, edges: current.edges.filter((edge) => ids.has(edge.source) && ids.has(edge.target)) };
    });
  }, [onChange]);
  const onEdgesChange = useCallback((changes: EdgeChange[]) => {
    onChange((current) => ({ ...current, edges: applyEdgeChanges(changes, current.edges) }));
  }, [onChange]);
  const onConnect = useCallback((connection: Connection) => {
    onChange((current) => ({ ...current, edges: addEdge(connection, current.edges) }));
  }, [onChange]);
  const onConnectEnd: OnConnectEnd = useCallback((event, connection) => {
    const source = connection.fromHandle;
    if (!source || source.type !== "source" || !source.id || connection.toHandle || connection.toNode) return;
    const point = "changedTouches" in event ? event.changedTouches[0] : event;
    if (!point) return;
    const element = document.elementFromPoint(point.clientX, point.clientY);
    if (!element?.classList.contains("react-flow__pane")) return;
    const position = screenToFlowPosition({ x: point.clientX, y: point.clientY });
    const node: VisualizeNode = { id: crypto.randomUUID(), type: "visualize",
      position: { x: position.x - 125, y: position.y }, data: { label: "" } };
    onChange((current) => ({
      nodes: [...current.nodes, node],
      edges: [...current.edges, { id: crypto.randomUUID(), source: source.nodeId, sourceHandle: source.id,
        target: node.id, targetHandle: "in" }],
    }));
  }, [onChange, screenToFlowPosition]);
  return <div className="ff-workflow-workspace ff-visualize-workspace">
    <aside className="ff-library">
      <div className="ff-library-heading"><span className="ff-overline">VISUALIZE</span><h1>Plan your flow</h1>
        <p>Drag a blank node onto the canvas, then give it a name.</p></div>
      <button type="button" className="ff-utility-node ff-visualize-add" draggable disabled={!ready}
        onDragStart={(event) => { event.dataTransfer.setData("application/x-fal-visualize", "node"); event.dataTransfer.effectAllowed = "copy"; }}
        onClick={() => {
          const bounds = canvas.current?.getBoundingClientRect();
          if (bounds) addNode(screenToFlowPosition({ x: bounds.left + bounds.width / 2 - 125, y: bounds.top + bounds.height / 2 - 50 }));
        }}>
        <span>Blank node<small>Drag onto canvas or click to add</small></span><span aria-hidden="true">+</span>
      </button>
      <div className="ff-library-footer">Drag a bottom connector to another node&apos;s top connector to connect them, or onto empty canvas to create a node. Select a node or connection and press Delete to remove it.</div>
      <div className="ff-visualize-status" role={error ? "alert" : "status"}>{error || status}</div>
    </aside>
    <main className="ff-canvas" ref={canvas}
      onDragOver={(event) => { if (event.dataTransfer.types.includes("application/x-fal-visualize")) { event.preventDefault(); event.dataTransfer.dropEffect = "copy"; } }}
      onDrop={(event) => {
        if (!ready || event.dataTransfer.getData("application/x-fal-visualize") !== "node") return;
        event.preventDefault();
        const position = screenToFlowPosition({ x: event.clientX, y: event.clientY });
        addNode({ x: position.x - 125, y: position.y - 30 });
      }}>
      <ReactFlow nodes={graph.nodes} edges={graph.edges} nodeTypes={nodeTypes}
        onNodesChange={onNodesChange} onEdgesChange={onEdgesChange} onConnect={onConnect} onConnectEnd={onConnectEnd}
        nodesDraggable={ready} nodesConnectable={ready} elementsSelectable={ready}
        colorMode={theme === "light" ? "light" : "dark"} fitView minZoom={0.25} connectionRadius={30}
        deleteKeyCode={["Backspace", "Delete"]}>
        <Background gap={28} size={1} /><Controls /><MiniMap pannable zoomable />
      </ReactFlow>
    </main>
  </div>;
}

export default function VisualizeCanvas(props: React.ComponentProps<typeof VisualizeCanvasInner>) {
  return <ReactFlowProvider><VisualizeCanvasInner {...props} /></ReactFlowProvider>;
}
