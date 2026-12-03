"use client";

import { addMediaToProjectFolder, readOrCreateProjectManifest, readProjectMediaFile } from "./project-folder-storage";
import {
  createUnknownMediaAssetMetadata,
  workflowImageSnapshotMediaId,
  workflowOutputMediaSource,
  type ProjectMediaAsset,
} from "./project-media";
import { loadProjectMediaFile, registerProjectMediaAsset } from "./project-media-storage";

export async function saveGeneratedWorkflowImage(
  session: { handle: FileSystemDirectoryHandle; projectId: string },
  isCurrentSession: () => boolean,
  workflowId: string,
  nodeId: string,
  port: string,
  value: string,
  name: string,
): Promise<void> {
  const source = workflowOutputMediaSource("image", value);
  if (!source || source.kind === "storage") throw new Error("Generated image source is not supported.");
  const id = await workflowImageSnapshotMediaId(workflowId, nodeId, port, value);
  const { manifest } = await readOrCreateProjectManifest(session.handle);
  if (manifest.id !== session.projectId || !isCurrentSession()) {
    throw new Error("The project changed before the generated image could be saved.");
  }
  const existing = manifest.assets.find((entry) => entry.id === id);
  if (existing) {
    await readProjectMediaFile(session.handle, existing);
    return;
  }

  const safeName = name.replace(/[<>:"/\\|?*\u0000-\u001f]/g, "_").replace(/[. ]+$/g, "").slice(0, 100)
    || "Generated image";
  const asset: ProjectMediaAsset = {
    id, name: safeName, mediaKind: "image", mimeType: null,
    source: source.kind === "data-url" ? { kind: "storage", storageKey: id } : source,
    metadata: createUnknownMediaAssetMetadata(),
  };
  let blob: Blob | undefined;
  if (source.kind === "data-url") {
    const response = await fetch(source.dataUrl);
    if (!response.ok) throw new Error(`Could not read generated image "${safeName}".`);
    blob = await response.blob();
  }
  const registered = await registerProjectMediaAsset(asset, blob);
  const file = await loadProjectMediaFile(id, registered.revision);
  if (!file.type.startsWith("image/")) throw new Error(`Generated output "${safeName}" is not an image.`);
  if (!isCurrentSession()) throw new Error("The project changed while the generated image was being saved.");
  const extension = file.type === "image/jpeg" ? "jpg" : file.type === "image/webp" ? "webp"
    : file.type === "image/png" ? "png" : file.type === "image/gif" ? "gif" : "image";
  const fileName = `${safeName} - ${new Date().toISOString().replace(/[:.]/g, "-")}.${extension}`;
  const projectFile = new File([file], fileName, { type: file.type });
  await addMediaToProjectFolder(session.handle, manifest, { ...asset, name: fileName, mimeType: file.type }, projectFile);
}
