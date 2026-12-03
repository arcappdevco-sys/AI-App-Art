/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const Module = require("node:module");
const ts = require("typescript");

require.extensions[".ts"] = (module, filename) => {
  module._compile(ts.transpileModule(fs.readFileSync(filename, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText, filename);
};
const {
  createUnknownMediaAssetMetadata,
  extraWorkflowGeneratedImages,
  collectWorkflowMedia,
  projectMediaFromManifest,
  normalizeMediaAssetMetadata,
  normalizeProjectMediaAsset,
  workflowOutputMediaId,
  workflowImageSnapshotMediaId,
  workflowOutputSnapshotMediaId,
  workflowOutputMediaSource,
} = require(path.join(__dirname, "..", "src", "lib", "project-media.ts"));
const { summarizeProjectMediaStorage } = require(path.join(__dirname, "..", "src", "lib", "project-media-storage.ts"));

test("project media scope excludes browser assets belonging to other projects", () => {
  const assets = [{ id: "project-a" }, { id: "project-b", name: "stale name", revision: 3 }, { id: "browser-only" }];
  const projectAsset = { id: "project-b", name: "Folder video", mediaKind: "video", mimeType: "video/mp4", metadata: {} };
  assert.deepEqual(projectMediaFromManifest(assets, []), []);
  assert.deepEqual(projectMediaFromManifest(assets, [projectAsset]), [{
    ...projectAsset, source: { kind: "storage", storageKey: "project-b" }, revision: 3,
  }]);
  assert.equal(projectMediaFromManifest([], [projectAsset])[0].name, "Folder video");
});

test("collects current workflow media, output versions and shared characters without unrelated files", () => {
  const asset = (id, source = { kind: "storage", storageKey: id }) => ({ id, source });
  const assets = [
    asset("hero"), asset("panel"), asset("character"),
    asset("workflow-output:w1:node1:video:saved:old"),
    asset("workflow-output:w2:node1:video:saved:other"),
    asset("remote", { kind: "url", url: "https://example.test/image.png" }),
    asset("unrelated"),
  ];
  const result = collectWorkflowMedia("w1", [{
    id: "node1", data: { params: { versions: [{ assetId: "hero" }, { assetId: "missing" }],
      savedPanels: { panels: [{ assetId: "panel" }] }, existing: { assetId: "in-project" } },
      outputs: { image: "https://example.test/image.png" } },
  }], {}, [{ referenceImageMediaAssetId: "character" }], assets, ["in-project"]);
  assert.deepEqual(result.assets.map((item) => item.id),
    ["hero", "panel", "character", "workflow-output:w1:node1:video:saved:old", "remote"]);
  assert.deepEqual(result.projectAssetIds, ["in-project"]);
  assert.deepEqual(result.missingIds, ["missing"]);
});

test("legacy assets receive explicit unknown metadata", () => {
  const asset = normalizeProjectMediaAsset({
    id: "shot-frame",
    name: "Shot frame",
    mediaKind: "image",
    source: { kind: "data-url", dataUrl: "data:image/png;base64,ZmFrZQ==" },
  });
  assert.deepEqual(asset.metadata, createUnknownMediaAssetMetadata());
});

test("normalizes rational frame rates and preserves color and alpha interpretation", () => {
  const metadata = normalizeMediaAssetMetadata({
    width: 1920,
    height: 1080,
    durationSeconds: 10,
    frameRate: { numerator: 48000, denominator: 2002 },
    color: { space: "ACEScg", ocioConfig: "studio-v1", sceneLinear: true },
    alphaMode: "premultiplied",
  });
  assert.deepEqual(metadata, {
    width: 1920,
    height: 1080,
    durationSeconds: 10,
    frameRate: { numerator: 24000, denominator: 1001 },
    color: { space: "ACEScg", ocioConfig: "studio-v1", sceneLinear: true },
    alphaMode: "premultiplied",
  });
});

test("rejects invalid frame rates, dimensions, and source references", () => {
  assert.throws(() => normalizeMediaAssetMetadata({ frameRate: { numerator: 24, denominator: 0 } }),
    /Frame-rate denominator/);
  assert.throws(() => normalizeMediaAssetMetadata({ width: 0 }), /Media width/);
  assert.throws(() => normalizeProjectMediaAsset({
    id: "source", name: "Source", mediaKind: "video", source: { kind: "url", url: "file:///local.mp4" },
  }), /HTTP or HTTPS/);
});

test("workflow output asset IDs are stable and require all source identifiers", () => {
  assert.equal(workflowOutputMediaId("workflow-1", "node-1", "video"),
    "workflow-output:workflow-1:node-1:video");
  assert.throws(() => workflowOutputMediaId("", "node-1", "video"), /requires workflow, node, and port IDs/);
});

test("workflow output snapshots have stable, URL-specific asset IDs", async () => {
  const firstUrl = "https://cdn.example/video.mp4?signature=first";
  const firstId = await workflowOutputSnapshotMediaId("workflow-1", "node-1", "video", firstUrl);
  assert.equal(firstId, await workflowOutputSnapshotMediaId("workflow-1", "node-1", "video", firstUrl));
  assert.notEqual(firstId, await workflowOutputSnapshotMediaId(
    "workflow-1",
    "node-1",
    "video",
    "https://cdn.example/video.mp4?signature=second",
  ));
  await assert.rejects(
    workflowOutputSnapshotMediaId("workflow-1", "node-1", "video", "data:video/mp4;base64,ZmFrZQ=="),
    /HTTP or HTTPS URL/,
  );
});

test("workflow image outputs support remote and inline sources", () => {
  assert.deepEqual(workflowOutputMediaSource("image", "https://cdn.example/image.png"), {
    kind: "url",
    url: "https://cdn.example/image.png",
  });
  assert.deepEqual(workflowOutputMediaSource("image", "data:image/png;base64,ZmFrZQ=="), {
    kind: "data-url",
    dataUrl: "data:image/png;base64,ZmFrZQ==",
  });
  assert.equal(workflowOutputMediaSource("video", "data:video/mp4;base64,ZmFrZQ=="), null);
  assert.equal(workflowOutputMediaSource("audio", "https://cdn.example/audio.mp3"), null);
});

test("generated image versions have distinct stable IDs, including inline images", async () => {
  const first = "data:image/png;base64,Zmlyc3Q=";
  const second = "data:image/png;base64,c2Vjb25k";
  const id = await workflowImageSnapshotMediaId("w", "n", "image", first);
  assert.equal(id, await workflowImageSnapshotMediaId("w", "n", "image", first));
  assert.notEqual(id, await workflowImageSnapshotMediaId("w", "n", "image", second));
  await assert.rejects(workflowImageSnapshotMediaId("w", "n", "image", "file:///image.png"));
});

test("collects additional provider images without treating input URLs as outputs", () => {
  const outputs = { image: "https://cdn.example/one.png", json: JSON.stringify({
    images: [{ url: "https://cdn.example/one.png" }, { url: "https://cdn.example/two.png" },
      { url: "https://cdn.example/two.png" }],
    input: { image_url: "https://cdn.example/input.png" },
  }) };
  assert.deepEqual(extraWorkflowGeneratedImages("fal/nano-banana", outputs), ["https://cdn.example/two.png"]);
  assert.deepEqual(extraWorkflowGeneratedImages("image/flux-3", outputs), []);
  assert.throws(() => extraWorkflowGeneratedImages("fal/model", { json: "bad json" }), /provider response/);
});

test("generated images are saved as separate project files and missing existing files are reported", async () => {
  const originalLoad = Module._load;
  const manifest = { id: "project-a", assets: [] };
  const stored = new Map();
  let current = true;
  let missing = false;
  let switchDuringDownload = false;
  Module._load = function (request, ...args) {
    if (request === "./project-folder-storage") return {
      readOrCreateProjectManifest: async () => ({ manifest }),
      readProjectMediaFile: async () => {
        if (missing) throw new Error("Project image is missing");
      },
      addMediaToProjectFolder: async (_handle, _manifest, asset, file) => {
        manifest.assets.push({ id: asset.id, name: asset.name });
        stored.set(asset.id, file);
      },
    };
    if (request === "./project-media-storage") return {
      registerProjectMediaAsset: async (asset, blob) => {
        stored.set(asset.id, blob || new Blob(["remote"], { type: "image/png" }));
        return { ...asset, revision: 1 };
      },
      loadProjectMediaFile: async (id) => {
        if (switchDuringDownload) current = false;
        return new File([stored.get(id)], "image", { type: "image/png" });
      },
    };
    return originalLoad.call(this, request, ...args);
  };
  try {
    const { saveGeneratedWorkflowImage } = require(path.join(__dirname, "..", "src", "lib", "workflow-generated-image.ts"));
    const session = { handle: {}, projectId: "project-a" };
    const save = (image) => saveGeneratedWorkflowImage(session, () => current, "w", "n", "image", image, "Scene");
    const first = "data:image/png;base64,Zmlyc3Q=";
    const second = "data:image/png;base64,c2Vjb25k";
    await save(first);
    await save(second);
    assert.equal(manifest.assets.length, 2);
    assert.notEqual(manifest.assets[0].id, manifest.assets[1].id);
    assert.equal(await stored.get(manifest.assets[0].id).text(), "first");
    await save(first);
    assert.equal(manifest.assets.length, 2);
    missing = true;
    await assert.rejects(save(first), /Project image is missing/);
    switchDuringDownload = true;
    await assert.rejects(save("https://cdn.example/third.png"), /project changed/i);
    assert.equal(manifest.assets.length, 2);
  } finally {
    Module._load = originalLoad;
  }
});

test("shared asset revisions are normalized and validated", () => {
  const asset = normalizeProjectMediaAsset({
    id: "versioned-asset",
    name: "Versioned asset",
    mediaKind: "image",
    source: { kind: "storage", storageKey: "versioned-asset" },
    revision: 3,
  });
  assert.equal(asset.revision, 3);
  assert.throws(() => normalizeProjectMediaAsset({
    id: "invalid-revision",
    name: "Invalid revision",
    mediaKind: "image",
    source: { kind: "storage", storageKey: "invalid-revision" },
    revision: -1,
  }), /non-negative safe integer/);
});

test("browser media storage summary counts only non-empty cached Blobs", () => {
  const summary = summarizeProjectMediaStorage([
    { id: "video", blob: new Blob(["12345"]) },
    { id: "image", blob: new Blob(["123"]) },
    { id: "empty", blob: new Blob([]) },
    { id: "uncached" },
  ]);
  assert.deepEqual(summary, {
    bytes: 8,
    cachedAssets: 2,
    bytesByAssetId: { video: 5, image: 3 },
  });
});
