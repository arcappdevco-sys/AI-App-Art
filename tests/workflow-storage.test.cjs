/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const ts = require("typescript");

require.extensions[".ts"] = (module, filename) => {
  module._compile(ts.transpileModule(fs.readFileSync(filename, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText, filename);
};
const { archiveLegacyStoryboardNodes, normalizeLegacyStoryboardArchive, stripInvalidWorkflowConnections } = require(
  path.join(__dirname, "..", "src", "lib", "workflow-storage.ts"),
);

test("removes malformed and dangling workflow connections without mutating the saved data", () => {
  const workflow = {
    nodes: [{ id: "source" }, { id: "target" }],
    edges: [
      { id: "valid", source: "source", target: "target", sourceHandle: "image", targetHandle: "image" },
      { id: "missing-target", source: "source", target: "deleted", sourceHandle: "image", targetHandle: "image" },
      { id: "missing-handle", source: "source", target: "target", sourceHandle: null, targetHandle: "image" },
    ],
  };

  const result = stripInvalidWorkflowConnections(workflow);

  assert.equal(result.removed, 2);
  assert.deepEqual(result.workflow.edges.map((edge) => edge.id), ["valid"]);
  assert.equal(workflow.edges.length, 3);
});

test("archives only obsolete storyboard nodes and their connections without losing their data", () => {
  const workflow = {
    nodes: [
      { id: "script", data: { type: "storyboard2/script" } },
      { id: "breakdown", data: { type: "storyboard2/shot-breakdown", params: { breakdown: "keep" } } },
      { id: "old-board", data: { type: "storyboard2/storyboard", params: { style: "colour" } } },
      { id: "old-shot", data: { type: "storyboard2/shot", params: { frameVersions: [{ assetId: "saved-image" }] } } },
      { id: "new-board", data: { type: "storyboard2/storyboard-sheet" } },
    ],
    edges: [
      { id: "script-breakdown", source: "script", target: "breakdown", sourceHandle: "script", targetHandle: "script" },
      { id: "old-link", source: "breakdown", target: "old-board", sourceHandle: "breakdown", targetHandle: "breakdown" },
      { id: "old-shot-link", source: "old-board", target: "old-shot", sourceHandle: "shots", targetHandle: "storyboard" },
      { id: "new-link", source: "script", target: "new-board", sourceHandle: "script", targetHandle: "script" },
    ],
  };
  const result = archiveLegacyStoryboardNodes(workflow);
  assert.equal(result.removed, 2);
  assert.deepEqual(result.workflow.nodes.map((node) => node.id), ["script", "breakdown", "new-board"]);
  assert.deepEqual(result.workflow.edges.map((edge) => edge.id), ["script-breakdown", "new-link"]);
  assert.deepEqual(result.workflow.legacyStoryboardArchive[0].nodes, workflow.nodes.slice(2, 4));
  assert.deepEqual(result.workflow.legacyStoryboardArchive[0].edges, workflow.edges.slice(1, 3));
  assert.equal(workflow.nodes.length, 5);
  const roundTrip = JSON.parse(JSON.stringify(result.workflow));
  assert.deepEqual(archiveLegacyStoryboardNodes(roundTrip), { workflow: roundTrip, removed: 0 });
  assert.equal(roundTrip.legacyStoryboardArchive[0].nodes[1].data.params.frameVersions[0].assetId, "saved-image");
});

test("rejects malformed archives and duplicate node IDs instead of losing saved data", () => {
  assert.throws(() => normalizeLegacyStoryboardArchive([{ nodes: [], edges: null }]), /archived storyboard nodes are invalid/);
  assert.throws(() => archiveLegacyStoryboardNodes({
    nodes: [{ id: "same", data: { type: "storyboard2/shot" } }, { id: "same", data: { type: "storyboard2/script" } }],
    edges: [],
  }), /duplicate node ID/);
});
