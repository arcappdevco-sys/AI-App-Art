"use client";

type AddEditorUpload = (file: File) => void | Promise<void>;
type AddSavedEditorUpload = (file: File, assetId: string) => Promise<void>;
type FocusEditorUploads = () => void;

let addEditorUpload: AddEditorUpload | null = null;
let addSavedEditorUpload: AddSavedEditorUpload | null = null;
let focusEditorUploads: FocusEditorUploads | null = null;
let version = 0;
const sentSources = new Set<string>();
const inFlightSources = new Map<string, Promise<void>>();
const listeners = new Set<() => void>();

function notify() {
  version++;
  listeners.forEach((listener) => listener());
}

export function registerEditorUploadBridge(
  addUpload: AddEditorUpload,
  focusUploads: FocusEditorUploads,
  addSavedUpload?: AddSavedEditorUpload,
) {
  addEditorUpload = addUpload;
  focusEditorUploads = focusUploads;
  addSavedEditorUpload = addSavedUpload ?? null;
  return () => {
    if (addEditorUpload === addUpload) addEditorUpload = null;
    if (focusEditorUploads === focusUploads) focusEditorUploads = null;
    if (addSavedEditorUpload === addSavedUpload) addSavedEditorUpload = null;
  };
}

function sendToEditor(sourceUrl: string, action: () => void | Promise<void>, resend: boolean): Promise<boolean> {
  if (!resend && sentSources.has(sourceUrl)) return Promise.resolve(false);
  const pending = inFlightSources.get(sourceUrl);
  if (pending) return pending.then(() => false);
  const request = Promise.resolve().then(action).then(() => {
    sentSources.add(sourceUrl);
    notify();
  });
  inFlightSources.set(sourceUrl, request);
  return request.then(() => true).finally(() => {
    if (inFlightSources.get(sourceUrl) === request) inFlightSources.delete(sourceUrl);
  });
}

export function addFileToEditorUploads(sourceUrl: string, file: File, resend = false): Promise<boolean> {
  const add = addEditorUpload;
  if (!add) return Promise.reject(new Error("The video editor is not ready yet."));
  return sendToEditor(sourceUrl, () => add(file), resend);
}

export function addSavedImageToEditorUploads(sourceUrl: string, file: File, assetId: string, resend = false): Promise<boolean> {
  const add = addSavedEditorUpload;
  if (!add) return Promise.reject(new Error("The video editor is not ready yet."));
  return sendToEditor(sourceUrl, () => add(file, assetId), resend);
}

export function openEditorUploads() {
  focusEditorUploads?.();
}

export function isEditorUploadSourceSent(sourceUrl: string) {
  return sentSources.has(sourceUrl);
}

export function subscribeToEditorUploadChanges(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getEditorUploadVersion() {
  return version;
}
