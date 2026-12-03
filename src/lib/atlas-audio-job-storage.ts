"use client";

type AudioJob = {
  prediction_id?: string;
  last_status?: string;
  submission_uncertain?: boolean;
  last_audio_urls?: string[];
};

function storageKey(projectId: string | null, workflowId: string, nodeId: string) {
  return `fal-flow:atlas-audio-workflow-job:${encodeURIComponent(projectId ?? "local")}:${encodeURIComponent(workflowId)}:${encodeURIComponent(nodeId)}`;
}

export function readWorkflowAudioJob(projectId: string | null, workflowId: string, nodeId: string): AudioJob | null {
  const raw = window.localStorage.getItem(storageKey(projectId, workflowId, nodeId));
  if (!raw) return null;
  const value: unknown = JSON.parse(raw);
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Saved audio job information is invalid.");
  const job = value as Record<string, unknown>;
  if ((job.prediction_id !== undefined && typeof job.prediction_id !== "string")
    || (job.last_status !== undefined && typeof job.last_status !== "string")
    || (job.submission_uncertain !== undefined && typeof job.submission_uncertain !== "boolean")
    || (job.last_audio_urls !== undefined && (!Array.isArray(job.last_audio_urls)
      || job.last_audio_urls.some((url) => typeof url !== "string")))) {
    throw new Error("Saved audio job information is invalid.");
  }
  return job as AudioJob;
}

export function writeWorkflowAudioJob(
  projectId: string | null, workflowId: string, nodeId: string, patch: AudioJob,
) {
  const next = { ...readWorkflowAudioJob(projectId, workflowId, nodeId), ...patch };
  window.localStorage.setItem(storageKey(projectId, workflowId, nodeId), JSON.stringify(next));
}
