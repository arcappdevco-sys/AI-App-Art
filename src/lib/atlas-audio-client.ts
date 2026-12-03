import { getWanPrediction } from "./wan-api";
import { audioRequest, type AtlasAudioKind } from "./atlas-audio";
import type { ExecCtx } from "./types";

type AudioJobCallbacks = {
  onPrediction: (id: string, status: string) => void;
  onStatus: (status: string) => void;
  signal?: AbortSignal;
};

export async function submitAtlasAudio(body: Record<string, unknown>): Promise<{ id: string; status: string }> {
  let response: Response;
  try {
    response = await fetch("/api/atlas/wan", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "audio_generate", body }),
    });
  } catch {
    throw new Error("The submission result is unknown. The job may be billed; check Atlas before submitting again.");
  }
  let result: unknown;
  try {
    result = await response.json();
  } catch {
    throw new Error("The submission result is unknown. The job may be billed; check Atlas before submitting again.");
  }
  if (!result || typeof result !== "object" || Array.isArray(result)) {
    throw new Error("The submission result is unknown. The job may be billed; check Atlas before submitting again.");
  }
  const data = result as Record<string, unknown>;
  if (!response.ok) throw new Error(typeof data.error === "string" ? data.error : "Atlas audio submission failed.");
  if (typeof data.predictionId !== "string" || !data.predictionId) {
    throw new Error("Atlas returned no prediction ID. The job may be billed; check Atlas before submitting again.");
  }
  return { id: data.predictionId, status: typeof data.status === "string" ? data.status : "created" };
}

function wait(signal?: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    if (signal?.aborted) { reject(new Error("Stopped waiting; the Atlas job may still be billed.")); return; }
    const timer = setTimeout(() => { signal?.removeEventListener("abort", abort); resolve(); }, 3000);
    const abort = () => { clearTimeout(timer); reject(new Error("Stopped waiting; the Atlas job may still be billed.")); };
    signal?.addEventListener("abort", abort, { once: true });
  });
}

export async function pollAtlasAudio(id: string, callbacks: AudioJobCallbacks): Promise<string[]> {
  const started = Date.now();
  while (Date.now() - started < 30 * 60_000) {
    callbacks.signal?.throwIfAborted();
    const prediction = await getWanPrediction(id, callbacks.signal);
    const status = prediction.status.toLowerCase();
    callbacks.onStatus(status || "processing");
    if (["completed", "succeeded", "success"].includes(status)) {
      if (!Array.isArray(prediction.outputs) || !prediction.outputs.length
        || prediction.outputs.some((url) => typeof url !== "string" || !/^https?:\/\/\S+$/i.test(url))) {
        throw new Error(`Atlas job ${id} completed without valid audio URLs. Check the job in Atlas.`);
      }
      return prediction.outputs as string[];
    }
    if (["failed", "error", "cancelled"].includes(status)) {
      callbacks.onPrediction(id, status);
      throw new Error(typeof prediction.error === "string" ? prediction.error : `Atlas audio job ${status}.`);
    }
    await wait(callbacks.signal);
  }
  throw new Error(`Atlas job ${id} is still running. Resume checking without submitting another job.`);
}

export async function executeAtlasAudio(kind: AtlasAudioKind, ctx: ExecCtx): Promise<Record<string, string>> {
  const { params, inputs, updateParams, signal } = ctx;
  if (params.submission_uncertain) {
    throw new Error("Check Atlas for the uncertain submission before clearing the warning and generating again.");
  }
  if (params.prediction_id && !["completed", "succeeded", "success", "failed", "error", "cancelled"].includes(String(params.last_status ?? "").toLowerCase())) {
    throw new Error("This node has an unfinished Atlas job. Resume checking instead of submitting another.");
  }
  const body = audioRequest(kind, params, inputs.prompt);
  signal?.throwIfAborted();
  try {
    updateParams?.({ submission_uncertain: true, prediction_id: "", last_status: "submitting" });
  } catch {
    throw new Error("Could not save audio job recovery information. Nothing was submitted.");
  }
  const submitted = await submitAtlasAudio(body);
  try {
    updateParams?.({ prediction_id: submitted.id, last_status: "checking", submission_uncertain: false });
  } catch {
    throw new Error(`Atlas job ${submitted.id} started, but its ID could not be saved. Write down the ID and check Atlas before another generation.`);
  }
  const urls = await pollAtlasAudio(submitted.id, {
    signal,
    onPrediction: (id, status) => updateParams?.({ prediction_id: id, last_status: status }),
    onStatus: (status) => ctx.log(`Atlas status: ${status}`),
  });
  updateParams?.({ last_status: "saving", last_audio_urls: urls });
  return Object.fromEntries(urls.map((url, index) => [index === 0 ? "audio" : `audio_${index + 1}`, url]));
}
