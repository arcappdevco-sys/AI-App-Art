"use client";

import { useEffect, useState } from "react";
import { Handle, Position, useEdges, useNodes, useReactFlow } from "@xyflow/react";
import { COMMERCIAL_MODELS, COMMERCIAL_SHOTS, commercialPlan, type CommercialType } from "@/lib/commercial";

type Asset = { assetId: string; name: string };
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function asset(value: unknown): Asset | null {
  return isRecord(value) && typeof value.assetId === "string" && typeof value.name === "string"
    ? { assetId: value.assetId, name: value.name } : null;
}

function AssetPreview({ value, load, projectKey, onReady }: {
  value: Asset; load: (id: string) => Promise<File>; projectKey: string; onReady?: (id: string, ready: boolean) => void;
}) {
  const [url, setUrl] = useState("");
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    let objectUrl = "";
    void load(value.assetId).then((file) => {
      if (!active) return;
      objectUrl = URL.createObjectURL(file);
      setUrl(objectUrl);
    }).catch((caught: unknown) => {
      if (active) setError(caught instanceof Error ? caught.message : "Could not load the image.");
    });
    return () => { active = false; if (objectUrl) URL.revokeObjectURL(objectUrl); };
  }, [value.assetId, load, projectKey]);
  return <div className="ff-param">
    {url && <img className="ff-media" src={url} alt={value.name} onLoad={() => onReady?.(value.assetId, true)}
      onError={() => { onReady?.(value.assetId, false); setError("The saved image could not be displayed."); }} />}
    {!url && !error && <span>Loading image…</span>}
    {error && <div className="ff-node-warning" role="alert">{error}</div>}
  </div>;
}

export default function CommercialNode({ id, type, params, running, log, projectKey, saveReference, loadReference, generate }: {
  id: string; type: CommercialType; params: Record<string, unknown>; running: boolean; log: string;
  projectKey: string; saveReference: (file: File) => Promise<string>; loadReference: (id: string) => Promise<File>;
  generate: (id: string) => Promise<void>;
}) {
  const { getNode, getNodes, getEdges, updateNodeData } = useReactFlow();
  const nodes = useNodes();
  const edges = useEdges();
  const [error, setError] = useState("");
  const [uploading, setUploading] = useState(false);
  const [loaded, setLoaded] = useState("");
  const current = nodes.find((node) => node.id === id);
  const candidate = asset(params.candidate);
  const approved = asset(params.approved);
  const history = Array.isArray(params.candidateHistory) ? params.candidateHistory.filter(isRecord) : [];
  const references = Array.isArray(params.references) ? params.references.map(asset).filter((item): item is Asset => item !== null) : [];
  const model = COMMERCIAL_MODELS.find((item) => item.id === params.model);
  let signature = "";
  let planError = "";
  try { if (current) signature = commercialPlan(current, nodes, edges).signature; }
  catch (caught) { planError = caught instanceof Error ? caught.message : "The commercial settings are invalid."; }
  const candidateMatches = isRecord(params.candidate) && params.candidate.signature === signature && Boolean(signature);
  const update = (patch: Record<string, unknown>) => {
    const node = getNode(id);
    if (!node || !isRecord(node.data.params)) throw new Error("The commercial node is no longer available.");
    if ("approved" in patch) {
      for (const edge of getEdges()) {
        const target = getNode(edge.target);
        if (edge.source === id && edge.sourceHandle === "image" && edge.targetHandle === "media"
          && target?.data.type === "output/preview") {
          updateNodeData(target.id, { outputs: {}, status: "idle", log: "" });
        }
      }
    }
    updateNodeData(id, { params: { ...node.data.params, ...patch }, outputs: {}, status: "idle", log: "" });
  };
  const safeUpdate = (patch: Record<string, unknown>) => {
    try { update(patch); setError(""); }
    catch (caught) { setError(caught instanceof Error ? caught.message : "Could not update the commercial node."); }
  };
  const upload = async (files: FileList | null) => {
    if (!files?.length) return;
    setUploading(true);
    setError("");
    try {
      if (references.length + files.length > 10) throw new Error("Add at most 10 reference photos.");
      const selected = Array.from(files);
      for (const file of selected) {
        if (!["image/png", "image/jpeg", "image/webp"].includes(file.type) || file.size <= 0 || file.size > 20 * 1024 * 1024) {
          throw new Error("Reference photos must be PNG, JPEG or WebP and no larger than 20 MB.");
        }
      }
      const added = [...references];
      for (const file of selected) {
        added.push({ assetId: await saveReference(file), name: file.name });
        update({ references: [...added] });
      }
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not save reference photos.");
    } finally { setUploading(false); }
  };
  const approve = () => {
    try {
      if (!candidate || !candidateMatches || loaded !== `${projectKey}:${candidate.assetId}`) {
        throw new Error("Review a loaded image for the current settings before approving it.");
      }
      const currentNode = getNode(id);
      if (!currentNode || commercialPlan(currentNode, getNodes(), getEdges()).signature !== signature) {
        throw new Error("The settings or references changed. Generate a new candidate before approving it.");
      }
      if (approved && approved.assetId !== candidate.assetId && !window.confirm("Replace the approved image?")) return;
      update({ approved: candidate });
      setError("");
    } catch (caught) { setError(caught instanceof Error ? caught.message : "Could not approve the image."); }
  };
  const title = type === "commercial/character" ? "Commercial character" : type === "commercial/location"
    ? "Commercial location" : type === "commercial/product" ? "Commercial product" : "Commercial reference sheet";
  return <div className="ff-node">
    {type === "commercial/sheet" && <div className="ff-port ff-in"><Handle type="target" position={Position.Left} id="hero" />Approved character or location</div>}
    {type === "commercial/product" && <>
      <div className="ff-port ff-in"><Handle type="target" position={Position.Left} id="character" />Approved character</div>
      <div className="ff-port ff-in"><Handle type="target" position={Position.Left} id="location" />Approved location</div>
    </>}
    <div className="ff-head"><span className="ff-node-label">{title}</span></div>
    <label className="ff-param"><span>{type === "commercial/sheet" ? "Additional guidance (optional)" : "Description"}</span>
      <textarea className="nodrag nowheel" aria-label={`${title} description`} value={String(params.description ?? "")}
        disabled={running} onChange={(event) => safeUpdate({ description: event.target.value })} /></label>
    {type === "commercial/product" && <label className="ff-param"><span>Shot type</span>
      <select className="nodrag" aria-label="Product shot type" value={String(params.shot ?? "studio")} disabled={running}
        onChange={(event) => safeUpdate({ shot: event.target.value })}>
        {Object.entries(COMMERCIAL_SHOTS).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
      </select></label>}
    {type !== "commercial/sheet" && <div className="ff-param">
      <span>Reference photos ({references.length}/10)</span>
      <input className="nodrag" type="file" accept="image/png,image/jpeg,image/webp" multiple
        aria-label={`${title} reference photos`} disabled={running || uploading}
        onChange={(event) => { void upload(event.target.files); event.target.value = ""; }} />
      {references.map((item, index) => <div key={`${item.assetId}-${index}`}>
        {item.name} <button type="button" className="nodrag" disabled={running || uploading}
          onClick={() => safeUpdate({ references: references.filter((_, position) => position !== index) })}>Remove</button>
      </div>)}
    </div>}
    <label className="ff-param"><span>Image model</span>
      <select className="nodrag" aria-label={`${title} image model`} value={String(params.model ?? "")} disabled={running}
        onChange={(event) => safeUpdate({ model: event.target.value, textOnly: false })}>
        {COMMERCIAL_MODELS.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
      </select></label>
    <div className="ff-node-hint">{model?.maxReferences === 0
      ? "ChatGPT Image is text-only and cannot use reference photos or connected images."
      : `This model accepts up to ${model?.maxReferences ?? 0} reference images, including connected images.`}</div>
    {model?.maxReferences === 0 && <label className="ff-param"><span>
      <input type="checkbox" className="nodrag" checked={params.textOnly === true} disabled={running}
        onChange={(event) => safeUpdate({ textOnly: event.target.checked })} /> I understand references will not be sent
    </span></label>}
    {type === "commercial/product" && <div className="ff-node-hint">Review the product shape, packaging, logos and labels against the original photos.</div>}
    {planError && <div className="ff-node-hint">{planError}</div>}
    <button type="button" className="ff-node-run nodrag" disabled={running || uploading}
      onClick={() => { void generate(id); }}>Generate image</button>
    {log && <div className="ff-node-hint" role="status">{log}</div>}
    {isRecord(params.commercialJob) && typeof params.commercialJob.prediction_id === "string"
      && params.commercialJob.prediction_id && <div className="ff-node-hint">
        Atlas job ID: {params.commercialJob.prediction_id} · {String(params.commercialJob.last_status ?? "submitted")}
      </div>}
    {error && <div className="ff-node-warning" role="alert">{error}</div>}
    {candidate && <><strong>Candidate</strong>
      <AssetPreview key={`${projectKey}:${candidate.assetId}`} value={candidate} load={loadReference} projectKey={projectKey}
        onReady={(assetId, ready) => setLoaded(ready ? `${projectKey}:${assetId}` : "")} />
      {!candidateMatches && <div className="ff-node-warning">Settings or references changed. Generate a new candidate before approving.</div>}
      <button type="button" className="nodrag" disabled={running || !candidateMatches || loaded !== `${projectKey}:${candidate.assetId}`}
        onClick={approve}>Approve image</button>
    </>}
    {history.length > 1 && <details className="ff-param nodrag"><summary>Previous generations</summary>
      {history.filter((item) => item.assetId !== candidate?.assetId).map((item, index) => {
        const previous = asset(item);
        if (!previous) return <div key={index} className="ff-node-warning">A saved image record is invalid.</div>;
        return <div key={`${previous.assetId}-${index}`}>
          <AssetPreview value={previous} load={loadReference} projectKey={projectKey} />
          <button type="button" className="nodrag" disabled={running}
            onClick={() => safeUpdate({ candidate: item })}>Review this generation</button>
        </div>;
      })}
    </details>}
    {approved && <><strong>Approved image</strong>
      <AssetPreview key={`${projectKey}:${approved.assetId}`} value={approved} load={loadReference} projectKey={projectKey} />
      <button type="button" className="nodrag" disabled={running} onClick={() => safeUpdate({ approved: null })}>Revoke approval</button>
    </>}
    <div className="ff-port ff-out">Approved image<Handle type="source" position={Position.Right} id="image" /></div>
  </div>;
}
