/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const test = require("node:test");
const ts = require("typescript");

require.extensions[".ts"] = (module, filename) => {
  module._compile(ts.transpileModule(fs.readFileSync(filename, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  }).outputText, filename);
};
const { detectStoryboardPanels, parsePanelRects } = require("../src/lib/storyboard-panel-crops.ts");
const { automaticPanelSplitter } = require("../src/lib/storyboard-panel-auto.ts");
const { registerEditorUploadBridge, addSavedImageToEditorUploads } = require("../src/lib/editor-upload-bridge.ts");

function grid() {
  const width = 840, height = 540;
  const data = new Uint8ClampedArray(width * height * 4).fill(255);
  const pixel = (x, y, value) => {
    const index = (y * width + x) * 4;
    data[index] = data[index + 1] = data[index + 2] = value;
  };
  for (let row = 0; row < 3; row += 1) {
    for (let col = 0; col < 4; col += 1) {
      const left = 10 + col * 207, top = 10 + row * 175;
      for (let y = top; y < top + 145; y += 1) {
        for (let x = left; x < left + 195; x += 1) {
          pixel(x, y, x === left || x === left + 194 || y === top || y === top + 144 || (row === 0 && col === 0) ? 0 : 160);
        }
      }
      for (let x = left; x < left + 80; x += 1) pixel(x, top + 160, 0);
    }
  }
  return { data, width, height };
}

test("detects bordered storyboard panels in reading order without captions", () => {
  const found = detectStoryboardPanels(grid());
  assert.equal(found.length, 12);
  assert.deepEqual(found[0], { x: 10, y: 10, width: 195, height: 145 });
  assert.deepEqual(found[11], { x: 631, y: 360, width: 195, height: 145 });
});

test("unknown layouts need manual crops and invalid crops are rejected", () => {
  const image = grid();
  image.data.fill(255);
  assert.deepEqual(detectStoryboardPanels(image), []);
  const rect = { id: "one", x: 1, y: 2, width: 10, height: 20 };
  assert.deepEqual(parsePanelRects([rect], image.width, image.height), [rect]);
  assert.throws(() => parsePanelRects([rect, rect], image.width, image.height), /invalid|outside/i);
  assert.throws(() => parsePanelRects([{ ...rect, x: 839 }], image.width, image.height), /outside/i);
});

test("adds one splitter to an existing updated image and respects a deleted splitter", () => {
  const image = { id: "image", position: { x: 5, y: 100 }, data: { type: "storyboard2/storyboard-image",
    params: { stage: "updated" } } };
  const plan = automaticPanelSplitter([image], []);
  assert.equal(plan.node.data.type, "storyboard2/panel-splitter");
  assert.equal(plan.edge.source, image.id);
  assert.equal(plan.edge.target, plan.node.id);
  assert.ok(plan.node.position.y > image.position.y);
  assert.equal(automaticPanelSplitter([image, plan.node], [plan.edge]).node, null);
  image.data.params = { ...image.data.params, autoPanelSplitterHandled: true };
  assert.equal(automaticPanelSplitter([image], []), null);
  image.data.params = { stage: "first" };
  assert.equal(automaticPanelSplitter([image], []), null);
});

test("saved-panel transfers retry failures and deduplicate concurrent sends", async () => {
  let calls = 0;
  const file = { name: "panel.png" };
  const unregister = registerEditorUploadBridge(() => {}, () => {}, async (sentFile, assetId) => {
    calls += 1;
    assert.equal(sentFile, file);
    assert.equal(assetId, "asset");
    if (calls === 1) throw new Error("editor failed");
  });
  try {
    await assert.rejects(addSavedImageToEditorUploads("test-panel", file, "asset"), /editor failed/);
    const results = await Promise.all([
      addSavedImageToEditorUploads("test-panel", file, "asset"),
      addSavedImageToEditorUploads("test-panel", file, "asset"),
    ]);
    assert.deepEqual(results, [true, false]);
    assert.equal(calls, 2);
    assert.equal(await addSavedImageToEditorUploads("test-panel", file, "asset"), false);
  } finally {
    unregister();
  }
});
