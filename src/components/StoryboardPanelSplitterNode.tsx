"use client";

import { useEffect, useRef, useState, type PointerEvent } from "react";
import { Handle, Position, useEdges, useNodesData, useReactFlow } from "@xyflow/react";
import { addSavedImageToEditorUploads, openEditorUploads } from "@/lib/editor-upload-bridge";
import { parseHeroAsset } from "@/lib/storyboard2-hero";
import { detectStoryboardPanels, parsePanelRects, type PanelRect } from "@/lib/storyboard-panel-crops";

type SavedPanel = { rectId: string; assetId: string; name: string };
type SavedDraft = { sourceId: string; signature: string; panels: SavedPanel[]; sentIds: string[] };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function savedDraft(value: unknown): SavedDraft | null {
  if (value === undefined || value === null) return null;
  if (!isRecord(value) || typeof value.sourceId !== "string" || typeof value.signature !== "string"
    || !Array.isArray(value.panels) || !Array.isArray(value.sentIds)) throw new Error("The saved panel records are invalid.");
  const panels = value.panels.map((panel): SavedPanel => {
    if (!isRecord(panel) || typeof panel.rectId !== "string" || !panel.rectId
      || typeof panel.assetId !== "string" || !panel.assetId || typeof panel.name !== "string" || !panel.name) {
      throw new Error("A saved panel record is invalid.");
    }
    return { rectId: panel.rectId, assetId: panel.assetId, name: panel.name };
  });
  if (new Set(panels.map((panel) => panel.rectId)).size !== panels.length
    || value.sentIds.some((id: unknown) => typeof id !== "string" || !panels.some((panel) => panel.assetId === id))) {
    throw new Error("The saved panel records contain invalid references.");
  }
  return { sourceId: value.sourceId, signature: value.signature, panels, sentIds: value.sentIds };
}

export default function StoryboardPanelSplitterNode({ id, params, running, loadFile, savePanel, projectKey, openEditor }: {
  id: string;
  params: Record<string, unknown>;
  running: boolean;
  loadFile: (assetId: string) => Promise<File>;
  savePanel: (file: File, width: number, height: number) => Promise<string>;
  projectKey: string;
  openEditor: () => void;
}) {
  const { getNode, getNodes, getEdges, updateNodeData } = useReactFlow();
  const edges = useEdges();
  const inputEdges = edges.filter((edge) => edge.target === id && edge.targetHandle === "image");
  const source = useNodesData(inputEdges[0]?.source ?? "");
  const [loaded, setLoaded] = useState<{ id: string; projectKey: string; file: File; url: string; width: number; height: number } | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [selectedId, setSelectedId] = useState("");
  const [status, setStatus] = useState("");
  const frameRef = useRef<HTMLDivElement>(null);
  const drag = useRef<{ id: string; mode: "move" | "resize"; x: number; y: number; rect: PanelRect } | null>(null);
  const projectRef = useRef(projectKey);
  const mountedRef = useRef(false);
  useEffect(() => { mountedRef.current = true; return () => { mountedRef.current = false; }; }, []);
  useEffect(() => { projectRef.current = projectKey; }, [projectKey]);

  let sourceId = "";
  let sourceError = "";
  try {
    if (inputEdges.length !== 1 || inputEdges[0].sourceHandle !== "image" || source?.data.type !== "storyboard2/storyboard-image"
      || !isRecord(source.data.params) || source.data.params.stage !== "updated") {
      throw new Error("Connect one updated storyboard image to the panel splitter.");
    }
    sourceId = parseHeroAsset(source.data.params.asset).assetId;
  } catch (caught) {
    sourceError = caught instanceof Error ? caught.message : "The storyboard image is invalid.";
  }
  useEffect(() => {
    if (!sourceId) return;
    let active = true;
    let url = "";
    void (async () => {
      const file = await loadFile(sourceId);
      const bitmap = await createImageBitmap(file);
      const width = bitmap.width;
      const height = bitmap.height;
      bitmap.close();
      if (!active) return;
      url = URL.createObjectURL(file);
      setLoaded({ id: sourceId, projectKey, file, url, width, height });
      setError("");
    })().catch((caught: unknown) => {
      if (active) setError(caught instanceof Error ? caught.message : "Could not load the storyboard image.");
    });
    return () => { active = false; if (url) URL.revokeObjectURL(url); };
  }, [sourceId, loadFile, projectKey]);

  const image = loaded?.id === sourceId && loaded.projectKey === projectKey ? loaded : null;
  let rects: PanelRect[] = [];
  let records: SavedDraft | null = null;
  let dataError = "";
  try {
    if (image && params.panelSource === sourceId) rects = parsePanelRects(params.crops, image.width, image.height);
    records = savedDraft(params.savedPanels);
  } catch (caught) {
    dataError = caught instanceof Error ? caught.message : "The saved panel data is invalid.";
  }
  const signature = JSON.stringify(rects);
  const currentDraft = records?.sourceId === sourceId && records.signature === signature ? records : null;
  const complete = Boolean(currentDraft && rects.length && currentDraft.panels.length === rects.length
    && rects.every((rect) => currentDraft.panels.some((panel) => panel.rectId === rect.id)));
  const allSent = Boolean(complete && currentDraft && currentDraft.panels.every((panel) => currentDraft.sentIds.includes(panel.assetId)));

  const update = (patch: Record<string, unknown>) => {
    const node = getNode(id);
    if (!node || !isRecord(node.data.params)) throw new Error("The panel splitter is no longer available.");
    updateNodeData(id, { params: { ...node.data.params, ...patch }, status: "idle", log: "" });
  };
  const updateRects = (next: PanelRect[]) => {
    try {
      if (!image) throw new Error("Load the storyboard image before editing panels.");
      parsePanelRects(next, image.width, image.height);
      update({ panelSource: sourceId, crops: next });
      setError("");
      setStatus("");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not update the crop.");
    }
  };
  const replaceRects = (next: PanelRect[]) => {
    if (params.panelSource && Array.isArray(params.crops) && params.crops.length
      && !window.confirm("Replace the current crop boxes? Previously saved panel images will be kept.")) return;
    updateRects(next);
    setSelectedId(next[0]?.id ?? "");
  };
  const detect = async () => {
    if (!image) return;
    setBusy(true);
    setError("");
    try {
      const bitmap = await createImageBitmap(image.file);
      const canvas = document.createElement("canvas");
      canvas.width = bitmap.width;
      canvas.height = bitmap.height;
      const context = canvas.getContext("2d", { willReadFrequently: true });
      if (!context) { bitmap.close(); throw new Error("Image processing is unavailable in this browser."); }
      context.drawImage(bitmap, 0, 0);
      bitmap.close();
      const detected = detectStoryboardPanels(context.getImageData(0, 0, canvas.width, canvas.height));
      if (!detected.length) throw new Error("Could not detect bordered panels. Add crop boxes manually.");
      replaceRects(detected.map((rect) => ({ id: crypto.randomUUID(), ...rect })));
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not detect panels.");
    } finally { setBusy(false); }
  };

  const checkTarget = (expectedSignature: string, expectedSource: string, expectedProject: string) => {
    if (!mountedRef.current || projectRef.current !== expectedProject) throw new Error("The project or workflow changed. Please try again.");
    const node = getNode(id);
    const incoming = getEdges().filter((edge) => edge.target === id && edge.targetHandle === "image");
    const connected = getNodes().find((item) => item.id === incoming[0]?.source);
    if (!node || !isRecord(node.data.params) || node.data.params.panelSource !== expectedSource
      || JSON.stringify(node.data.params.crops) !== expectedSignature || incoming.length !== 1
      || incoming[0].sourceHandle !== "image" || connected?.data.type !== "storyboard2/storyboard-image"
      || !isRecord(connected.data.params) || parseHeroAsset(connected.data.params.asset).assetId !== expectedSource) {
      throw new Error("The storyboard or crop boxes changed. Please try again.");
    }
  };
  const save = async () => {
    if (!image || !rects.length) return;
    setBusy(true);
    setError("");
    let draft: SavedDraft = currentDraft ?? { sourceId, signature, panels: [], sentIds: [] };
    try {
      checkTarget(signature, sourceId, projectKey);
      const bitmap = await createImageBitmap(image.file);
      try {
        for (const [index, rect] of rects.entries()) {
          if (draft.panels.some((panel) => panel.rectId === rect.id)) continue;
          checkTarget(signature, sourceId, projectKey);
          const canvas = document.createElement("canvas");
          canvas.width = rect.width;
          canvas.height = rect.height;
          const context = canvas.getContext("2d");
          if (!context) throw new Error("Image cropping is unavailable in this browser.");
          context.drawImage(bitmap, rect.x, rect.y, rect.width, rect.height, 0, 0, rect.width, rect.height);
          const blob = await new Promise<Blob>((resolve, reject) => canvas.toBlob((result) =>
            result ? resolve(result) : reject(new Error("Could not save a cropped panel.")), "image/png"));
          const name = `storyboard-panel-${String(index + 1).padStart(2, "0")}.png`;
          const assetId = await savePanel(new File([blob], name, { type: "image/png" }), rect.width, rect.height);
          checkTarget(signature, sourceId, projectKey);
          draft = { ...draft, panels: [...draft.panels, { rectId: rect.id, assetId, name }] };
          update({ savedPanels: draft });
        }
      } finally { bitmap.close(); }
      setStatus(`Saved ${draft.panels.length} panels. The original storyboard is unchanged.`);
    } catch (caught) {
      setError(`${caught instanceof Error ? caught.message : "Could not save panels."} ${draft.panels.length} panel(s) saved; retry to continue.`);
    } finally { setBusy(false); }
  };
  const send = async (resend = false) => {
    if (!currentDraft || !complete) return;
    setBusy(true);
    setError("");
    let draft = currentDraft;
    try {
      for (const rect of rects) {
        const panel = draft.panels.find((item) => item.rectId === rect.id);
        if (!panel) throw new Error("A saved panel is missing.");
        if (!resend && draft.sentIds.includes(panel.assetId)) continue;
        checkTarget(signature, sourceId, projectKey);
        const file = await loadFile(panel.assetId);
        checkTarget(signature, sourceId, projectKey);
        await addSavedImageToEditorUploads(`${projectKey}:${panel.assetId}`, new File([file], panel.name, { type: file.type }), panel.assetId, resend);
        checkTarget(signature, sourceId, projectKey);
        draft = { ...draft, sentIds: [...new Set([...draft.sentIds, panel.assetId])] };
        update({ savedPanels: draft });
      }
      setStatus("Panels sent to Video editor Footage. Open the editor to make still clips.");
    } catch (caught) {
      setError(`${caught instanceof Error ? caught.message : "Could not send panels."} ${draft.sentIds.length} panel(s) sent; retry to continue.`);
    } finally { setBusy(false); }
  };
  const startDrag = (event: PointerEvent<HTMLDivElement>, rect: PanelRect, mode: "move" | "resize") => {
    if (busy || running) return;
    event.preventDefault();
    event.stopPropagation();
    setSelectedId(rect.id);
    drag.current = { id: rect.id, mode, x: event.clientX, y: event.clientY, rect };
    event.currentTarget.setPointerCapture(event.pointerId);
  };
  const moveDrag = (event: PointerEvent<HTMLDivElement>) => {
    const active = drag.current;
    const bounds = frameRef.current?.getBoundingClientRect();
    if (!active || !bounds || !image || !bounds.width || !bounds.height) return;
    const dx = Math.round((event.clientX - active.x) * image.width / bounds.width);
    const dy = Math.round((event.clientY - active.y) * image.height / bounds.height);
    const original = active.rect;
    const next = active.mode === "move"
      ? { ...original, x: Math.max(0, Math.min(image.width - original.width, original.x + dx)),
        y: Math.max(0, Math.min(image.height - original.height, original.y + dy)) }
      : { ...original, width: Math.max(1, Math.min(image.width - original.x, original.width + dx)),
        height: Math.max(1, Math.min(image.height - original.y, original.height + dy)) };
    updateRects(rects.map((rect) => rect.id === active.id ? next : rect));
  };
  const selected = rects.find((rect) => rect.id === selectedId);
  const disabled = busy || running;
  return <div className="ff-node ff-panel-splitter-node">
    <Handle type="target" position={Position.Top} id="image" />
    <div className="ff-head"><span className="ff-node-label">Panel splitter</span></div>
    <div className="ff-node-hint">Detect bordered panels locally, then review and adjust every crop. Captions outside the boxes are excluded.</div>
    {sourceError && <div className="ff-node-warning" role="alert">{sourceError}</div>}
    {sourceId && !image && !error && <div className="ff-node-hint">Loading storyboard…</div>}
    {image && <>
      {params.panelSource && params.panelSource !== sourceId && <div className="ff-node-warning">The connected image changed. Detect or add new crops; previous panel images remain saved.</div>}
      <div className="ff-panel-canvas nodrag nowheel" ref={frameRef}>
        <img src={image.url} alt="Storyboard to split" draggable={false} />
        {rects.map((rect, index) => <div key={rect.id}
          className={`ff-panel-box${selectedId === rect.id ? " ff-panel-box-selected" : ""}`}
          style={{ left: `${100 * rect.x / image.width}%`, top: `${100 * rect.y / image.height}%`,
            width: `${100 * rect.width / image.width}%`, height: `${100 * rect.height / image.height}%` }}
          onPointerDown={(event) => startDrag(event, rect, "move")} onPointerMove={moveDrag}
          onPointerUp={() => { drag.current = null; }} onPointerCancel={() => { drag.current = null; }}>
          <span>{index + 1}</span>
          <div className="ff-panel-resize" onPointerDown={(event) => startDrag(event, rect, "resize")}
            onPointerMove={moveDrag} onPointerUp={() => { drag.current = null; }} onPointerCancel={() => { drag.current = null; }} />
        </div>)}
      </div>
      <div className="ff-node-hint">{image.width} × {image.height} px · {rects.length} crop(s). Drag a box to move it; drag its lower-right corner to resize.</div>
      <div className="ff-panel-actions">
        <button type="button" className="ff-node-run nodrag" disabled={disabled} onClick={() => { void detect(); }}>Detect panels</button>
        <button type="button" className="ff-node-run nodrag" disabled={disabled || rects.length >= 40} onClick={() => {
          const next = { id: crypto.randomUUID(), x: 0, y: 0, width: Math.max(1, Math.floor(image.width / 2)), height: Math.max(1, Math.floor(image.height / 2)) };
          updateRects([...rects, next]); setSelectedId(next.id);
        }}>Add crop</button>
      </div>
      {rects.length > 0 && <label className="ff-param"><span>Selected panel</span>
        <select className="nodrag" aria-label="Select panel crop" disabled={disabled}
          value={selected?.id ?? ""} onChange={(event) => setSelectedId(event.target.value)}>
          <option value="">Select a panel</option>
          {rects.map((rect, index) => <option key={rect.id} value={rect.id}>Panel {index + 1}</option>)}
        </select>
      </label>}
      {selected && <div className="ff-panel-selection">
        <div className="ff-node-hint">Selected panel {rects.findIndex((rect) => rect.id === selected.id) + 1}. Adjust in pixels or drag the box.</div>
        <div className="ff-panel-fields">{(["x", "y", "width", "height"] as const).map((field) =>
          <label key={field}>{field}<input type="number" className="nodrag" disabled={disabled} value={selected[field]}
            onChange={(event) => {
              const value = Number(event.target.value);
              if (!Number.isInteger(value)) return;
              const max = field === "x" ? image.width - selected.width : field === "y" ? image.height - selected.height
                : field === "width" ? image.width - selected.x : image.height - selected.y;
              updateRects(rects.map((rect) => rect.id === selected.id
                ? { ...rect, [field]: Math.max(field === "x" || field === "y" ? 0 : 1, Math.min(max, value)) } : rect));
            }} /></label>)}</div>
        <div className="ff-panel-actions">
          <button type="button" className="ff-node-run nodrag" disabled={disabled || rects[0]?.id === selected.id} onClick={() => {
            const index = rects.findIndex((rect) => rect.id === selected.id); const next = [...rects];
            [next[index - 1], next[index]] = [next[index], next[index - 1]]; updateRects(next);
          }}>Move earlier</button>
          <button type="button" className="ff-node-run nodrag" disabled={disabled || rects[rects.length - 1]?.id === selected.id} onClick={() => {
            const index = rects.findIndex((rect) => rect.id === selected.id); const next = [...rects];
            [next[index + 1], next[index]] = [next[index], next[index + 1]]; updateRects(next);
          }}>Move later</button>
          <button type="button" className="ff-node-run nodrag" disabled={disabled} onClick={() => {
            updateRects(rects.filter((rect) => rect.id !== selected.id)); setSelectedId("");
          }}>Remove crop</button>
        </div>
      </div>}
      <div className="ff-panel-actions">
        <button type="button" className="ff-node-run nodrag" disabled={disabled || !rects.length || Boolean(dataError)}
          onClick={() => { void save(); }}>{busy ? "Working…" : complete ? "Panels saved" : "Save panels"}</button>
        <button type="button" className="ff-node-run nodrag" disabled={disabled || !complete}
          onClick={() => { void send(); }}>{allSent ? "Panels sent" : "Send panels to video editor"}</button>
        {allSent && <button type="button" className="ff-node-run nodrag" disabled={disabled} onClick={() => { openEditor(); openEditorUploads(); }}>Open video editor</button>}
      </div>
      {allSent && <button type="button" className="ff-node-run nodrag" disabled={disabled} onClick={() => {
        if (window.confirm("Send these panels to the editor again? This adds another copy to Footage.")) void send(true);
      }}>Send another copy</button>}
    </>}
    {(error || dataError) && <div className="ff-node-warning" role="alert">{error || dataError}</div>}
    {status && <div className="ff-node-hint" role="status">{status}</div>}
  </div>;
}
