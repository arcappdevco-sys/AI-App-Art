"use client";

import { useEffect, useRef, useState } from "react";
import { audioRequest, type AtlasAudioKind } from "@/lib/atlas-audio";
import { pollAtlasAudio, submitAtlasAudio } from "@/lib/atlas-audio-client";
import { saveGeneratedAudio } from "@/lib/generated-audio-storage";
import type { ProjectFolderSession } from "@/lib/project-folder-storage";

type Job = { id: string; status: string; uncertain: boolean; kind: AtlasAudioKind };

function readJob(key: string): Job | null {
  const saved = window.localStorage.getItem(key);
  if (!saved) return null;
  const value: unknown = JSON.parse(saved);
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("The saved audio job is invalid.");
  const job = value as Record<string, unknown>;
  if (typeof job.id !== "string" || typeof job.status !== "string" || typeof job.uncertain !== "boolean"
    || !["effects", "music", "voice"].includes(String(job.kind))) throw new Error("The saved audio job is invalid.");
  return job as Job;
}

export default function AtlasAudioGenerator({ session, ready, onBusyChange, onSaved }: {
  session: ProjectFolderSession | null;
  ready: boolean;
  onBusyChange: (busy: boolean) => void;
  onSaved: () => Promise<void>;
}) {
  const storageKey = `fal-flow:atlas-audio-job:${session?.projectId ?? "local"}`;
  const [kind, setKind] = useState<AtlasAudioKind>("effects");
  const [prompt, setPrompt] = useState("");
  const [duration, setDuration] = useState("5");
  const [musicDuration, setMusicDuration] = useState("120");
  const [loop, setLoop] = useState(false);
  const [instrumental, setInstrumental] = useState(false);
  const [custom, setCustom] = useState(false);
  const [title, setTitle] = useState("");
  const [style, setStyle] = useState("");
  const [job, setJob] = useState<Job | null>(null);
  const [jobReady, setJobReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const controller = useRef<AbortController | null>(null);
  const currentSession = useRef(session?.sessionKey ?? null);
  useEffect(() => {
    currentSession.current = session?.sessionKey ?? null;
    const frame = window.requestAnimationFrame(() => {
      try {
        setJob(readJob(storageKey));
        setJobReady(true);
      } catch (error) {
        setMessage(error instanceof Error ? error.message : "Could not read the saved audio job.");
      }
    });
    return () => { window.cancelAnimationFrame(frame); controller.current?.abort(); };
  }, [session?.sessionKey, storageKey]);

  const saveJob = (next: Job) => {
    window.localStorage.setItem(storageKey, JSON.stringify(next));
    setJob(next);
  };
  const checkAndSave = async (activeJob: Job, signal: AbortSignal) => {
    const urls = await pollAtlasAudio(activeJob.id, {
      signal,
      onStatus: (status) => setMessage(`Atlas status: ${status}`),
      onPrediction: (_id, status) => saveJob({ ...activeJob, status }),
    });
    saveJob({ ...activeJob, status: "saving", uncertain: false });
    const sessionKey = session?.sessionKey ?? null;
    const results = await Promise.allSettled(urls.map((url, index) =>
      saveGeneratedAudio(`generated-audio:${activeJob.id}:${index + 1}`, url,
        `Atlas ${activeJob.kind} ${activeJob.id} - track ${index + 1}`, session,
        () => currentSession.current === sessionKey)));
    const failures = results.flatMap((result) =>
      result.status === "rejected" ? [result.reason instanceof Error ? result.reason.message : String(result.reason)] : []);
    await onSaved();
    if (failures.length) throw new Error(`Could not save all tracks: ${failures.join(" ")} Use Check job / retry saving.`);
    saveJob({ ...activeJob, status: "completed", uncertain: false });
    setMessage(`Saved ${urls.length} audio track${urls.length === 1 ? "" : "s"}.`);
  };
  const run = async (resume: boolean) => {
    if (busy || !jobReady || !ready) return;
    let activeJob = job;
    if (!resume) {
      if (job?.uncertain || (job?.id && !["completed", "failed", "error", "cancelled"].includes(job.status))) {
        setMessage("Check the existing job or clear its uncertainty before starting another.");
        return;
      }
      let body: Record<string, unknown>;
      try {
        body = audioRequest(kind, { prompt, duration: kind === "music" ? musicDuration : duration,
          loop, instrumental, custom, title, style });
      } catch (error) {
        setMessage(error instanceof Error ? error.message : "Audio settings are invalid.");
        return;
      }
      if (!window.confirm("This submits a paid Atlas audio generation. Stopping only stops waiting; the job may still be billed. Continue?")) return;
      try {
        activeJob = { id: "", status: "submitting", uncertain: true, kind };
        saveJob(activeJob);
      } catch (error) {
        setMessage(`Could not save the job before submission: ${error instanceof Error ? error.message : String(error)}`);
        return;
      }
      setBusy(true);
      onBusyChange(true);
      controller.current = new AbortController();
      try {
        const submitted = await submitAtlasAudio(body);
        activeJob = { id: submitted.id, status: "checking", uncertain: false, kind };
        try {
          saveJob(activeJob);
        } catch {
          setJob(activeJob);
          throw new Error(`Atlas job ${submitted.id} started, but its ID could not be saved. Write down the ID and check Atlas before another generation.`);
        }
        await checkAndSave(activeJob, controller.current.signal);
      } catch (error) {
        setMessage(controller.current?.signal.aborted ? "Stopped waiting. The Atlas job may still be billed; use Check job / retry saving."
          : error instanceof Error ? error.message : String(error));
      } finally {
        controller.current = null;
        setBusy(false);
        onBusyChange(false);
      }
      return;
    }
    if (!activeJob?.id) return;
    setBusy(true);
    onBusyChange(true);
    controller.current = new AbortController();
    try {
      await checkAndSave(activeJob, controller.current.signal);
    } catch (error) {
      setMessage(controller.current?.signal.aborted ? "Stopped waiting. The Atlas job may still be billed; use Check job / retry saving."
        : error instanceof Error ? error.message : String(error));
    } finally {
      controller.current = null;
      setBusy(false);
      onBusyChange(false);
    }
  };

  return (
    <details className="ff-editor-media">
      <summary>Generate audio with Atlas</summary>
      <p className="ff-editor-sidebar-note">Charges apply. Stopping only stops waiting; Atlas may still bill the job.</p>
      <label className="ff-param"><span>Generator</span>
        <select value={kind} disabled={busy} onChange={(event) => setKind(event.target.value as AtlasAudioKind)}>
          <option value="effects">Sound effects and ambience</option>
          <option value="music">Music</option>
          <option value="voice">Voice and narration</option>
        </select>
      </label>
      <label className="ff-param"><span>{kind === "voice" ? "Voice direction and text" : kind === "music" && custom ? "Lyrics" : "Prompt"}</span>
        <textarea rows={3} value={prompt} disabled={busy} onChange={(event) => setPrompt(event.target.value)} />
      </label>
      {kind === "effects" && <>
        <label className="ff-param"><span>Duration (1–30 seconds)</span><input type="number" min="1" max="30" value={duration} onChange={(event) => setDuration(event.target.value)} /></label>
        <label className="ff-param"><span>Seamless loop</span><input type="checkbox" checked={loop} onChange={(event) => setLoop(event.target.checked)} /></label>
      </>}
      {kind === "music" && <>
        <label className="ff-param"><span>Instrumental</span><input type="checkbox" checked={instrumental} onChange={(event) => setInstrumental(event.target.checked)} /></label>
        <label className="ff-param"><span>Custom lyrics / style</span><input type="checkbox" checked={custom} onChange={(event) => setCustom(event.target.checked)} /></label>
        {custom && <>
          <label className="ff-param"><span>Style</span><input value={style} onChange={(event) => setStyle(event.target.value)} /></label>
          <label className="ff-param"><span>Song title</span><input value={title} onChange={(event) => setTitle(event.target.value)} /></label>
          <label className="ff-param"><span>Target duration (10–360 seconds)</span><input type="number" min="10" max="360" value={musicDuration} onChange={(event) => setMusicDuration(event.target.value)} /></label>
        </>}
        <p className="ff-editor-sidebar-note">Suno returns two tracks. Custom mode uses the prompt as lyrics.</p>
      </>}
      <button type="button" disabled={busy || !ready || !jobReady} onClick={() => void run(false)}>Generate audio</button>
      {job?.id && <div>Atlas job: {job.id} <button type="button" disabled={busy || !ready} onClick={() => void run(true)}>Check job / retry saving</button></div>}
      {job?.uncertain && <div role="alert">Submission could not be confirmed. Check Atlas before another generation.{" "}
        <button type="button" disabled={busy} onClick={() => {
          if (!window.confirm("Have you checked Atlas for the uncertain submission? Clearing this warning may allow another charged job.")) return;
          try { saveJob({ ...job, uncertain: false, status: "failed" }); }
          catch (error) { setMessage(error instanceof Error ? error.message : String(error)); }
        }}>Clear warning</button></div>}
      {busy && <button type="button" onClick={() => controller.current?.abort()}>Stop waiting</button>}
      {message && <p role="status">{message}</p>}
    </details>
  );
}
