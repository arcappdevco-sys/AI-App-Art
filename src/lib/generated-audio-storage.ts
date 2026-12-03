"use client";

import { addMediaToProjectFolder, readOrCreateProjectManifest, readProjectMediaFile, type ProjectFolderSession } from "./project-folder-storage";
import { createUnknownMediaAssetMetadata, type ProjectMediaAsset } from "./project-media";
import { listProjectMediaAssets, loadProjectMediaFile, registerProjectMediaAsset } from "./project-media-storage";

export async function saveGeneratedAudio(
  id: string,
  url: string,
  name: string,
  session: ProjectFolderSession | null,
  isCurrentSession: () => boolean,
): Promise<ProjectMediaAsset> {
  if (!/^https?:\/\/\S+$/i.test(url)) throw new Error("Generated audio URL is invalid.");
  if (!isCurrentSession()) throw new Error("The project changed before the audio could be saved.");
  const project = session ? await readOrCreateProjectManifest(session.handle) : null;
  if (project && project.manifest.id !== session?.projectId) throw new Error("The selected project folder changed.");
  const existingProjectFile = project?.manifest.assets.find((entry) => entry.id === id);
  if (existingProjectFile && session) {
    await readProjectMediaFile(session.handle, existingProjectFile);
    return {
      ...existingProjectFile,
      source: { kind: "storage", storageKey: id },
    };
  }
  const existing = (await listProjectMediaAssets()).find((asset) => asset.id === id);
  if (existing && (existing.source.kind !== "url" || existing.source.url !== url)) {
    throw new Error("The generated audio does not match the existing media record.");
  }
  const safeName = name.replace(/[<>:"/\\|?*\u0000-\u001f]/g, "_").replace(/[. ]+$/g, "").slice(0, 100) || "Generated audio";
  const asset = existing ?? await registerProjectMediaAsset({
    id, name: `${safeName}.mp3`, mediaKind: "audio", mimeType: null,
    source: { kind: "url", url }, metadata: createUnknownMediaAssetMetadata(),
  });
  const downloaded = await loadProjectMediaFile(id, asset.revision);
  const mime = downloaded.type.split(";")[0].toLowerCase();
  if (!mime.startsWith("audio/")) {
    throw new Error(`Generated media "${name}" is not recognized as audio (${mime || "unknown type"}).`);
  }
  const extension = mime === "audio/wav" || mime === "audio/x-wav" ? "wav"
    : mime === "audio/ogg" ? "ogg" : mime === "audio/mp4" ? "m4a"
      : mime === "audio/mpeg" || mime === "audio/mp3" ? "mp3" : "audio";
  const file = new File([downloaded], `${safeName}.${extension}`, { type: mime });
  if (!isCurrentSession()) throw new Error("The project changed while the audio was being saved.");
  const finalAsset = { ...asset, name: file.name, mimeType: mime };
  if (session && project) await addMediaToProjectFolder(session.handle, project.manifest, finalAsset, file);
  return registerProjectMediaAsset(finalAsset, file);
}
