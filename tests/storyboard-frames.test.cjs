/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const Module = require("node:module");
const path = require("node:path");
const test = require("node:test");
const ts = require("typescript");

for (const extension of [".ts", ".tsx"]) {
  require.extensions[extension] = (module, filename) => {
    module._compile(ts.transpileModule(fs.readFileSync(filename, "utf8"), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
    }).outputText, filename);
  };
}
const resolve = Module._resolveFilename;
Module._resolveFilename = function (request, ...args) {
  return resolve.call(this, request.startsWith("@/") ? path.join(__dirname, "..", "src", request.slice(2)) : request, ...args);
};
const { createCharacterReview } = require("../src/lib/storyboard2-character-review.ts");
const { createLocationReview } = require("../src/lib/storyboard2-location-review.ts");
const { heroCharacterSnapshot } = require("../src/lib/storyboard2-hero.ts");
const {
  appendFrameVersion, frameStyleText, frameVersions, shotFramePlan, storyboardShotNodes,
} = require("../src/lib/storyboard2-frames.ts");
const { storyboardSheetPlan } = require("../src/lib/storyboard2-sheet-board.ts");
const { registry } = require("../src/lib/registry.ts");

const MODEL = "gemini-2.5-flash-image";

function fixture() {
  const script = "Shot 1: ROBOT (Unit 7) enters LAB.";
  const characterAnalysis = JSON.stringify({ characters: [{ name: "ROBOT", aliases: ["Unit 7"], visualDescription: "Yellow robot",
    evidence: ["ROBOT"], appearances: [] }] });
  const locationAnalysis = JSON.stringify({ locations: [{ name: "LAB", description: "Stone walls", evidence: ["LAB"], appearances: [] }] });
  const characterReview = createCharacterReview(script, characterAnalysis);
  characterReview.characters[0].approved = true;
  const locationReview = createLocationReview(script, locationAnalysis);
  locationReview.locations[0].approved = true;
  const robot = { id: characterReview.characters[0].id, name: "ROBOT", aliases: ["Unit 7"], visualDescription: "Yellow robot" };
  const lab = { id: locationReview.locations[0].id, name: "LAB", aliases: [], visualDescription: "Stone walls" };
  const approved = (assetId, character) => ({ assetId, characterSnapshot: heroCharacterSnapshot(character), model: MODEL, createdAt: 1 });
  const breakdown = { locations: [{ name: "LAB", description: "Stone walls" }],
    shots: [{ number: 1, location: "LAB", characters: ["ROBOT"], action: "ROBOT enters LAB.", shotType: "", cameraMove: "", durationSeconds: null }] };
  const nodes = [
    { id: "script", data: { type: "storyboard2/script", params: { script, analysis: characterAnalysis, locationAnalysis } } },
    { id: "char-review", data: { type: "storyboard2/character-review", params: { review: characterReview } } },
    { id: "loc-review", data: { type: "storyboard2/location-review", params: { review: locationReview } } },
    { id: "hero", data: { type: "storyboard2/hero", params: { characterId: robot.id, approvedHero: approved("robot-image", robot) } } },
    { id: "loc", data: { type: "storyboard2/location-hero", params: { characterId: lab.id, approvedHero: approved("lab-image", lab) } } },
    { id: "breakdown", data: { type: "storyboard2/shot-breakdown", params: { breakdown, sourceScript: script } } },
    { id: "overview", data: { type: "storyboard2/storyboard", params: { style: "bw-sketch", customStyle: "", model: MODEL, aspectRatio: "16:9" } } },
    { id: "shot", data: { type: "storyboard2/shot", params: { shotNumber: 1 } } },
  ];
  const edges = [
    { source: "script", sourceHandle: "script", target: "char-review", targetHandle: "script" },
    { source: "script", sourceHandle: "characters", target: "char-review", targetHandle: "characters" },
    { source: "script", sourceHandle: "script", target: "loc-review", targetHandle: "script" },
    { source: "script", sourceHandle: "locations", target: "loc-review", targetHandle: "locations" },
    { source: "char-review", sourceHandle: "characters", target: "hero", targetHandle: "characters" },
    { source: "loc-review", sourceHandle: "locations", target: "loc", targetHandle: "locations" },
    { source: "script", sourceHandle: "script", target: "breakdown", targetHandle: "script" },
    { source: "breakdown", sourceHandle: "breakdown", target: "overview", targetHandle: "breakdown" },
    { source: "overview", sourceHandle: "shots", target: "shot", targetHandle: "storyboard" },
  ];
  return { nodes, edges, robot, approved };
}

test("storyboard shots match approved characters and locations automatically", () => {
  const { nodes, edges } = fixture();
  const plan = shotFramePlan("shot", nodes, edges);
  assert.deepEqual(plan.references.map((item) => [item.kind, item.assetId]), [["character", "robot-image"], ["location", "lab-image"]]);
  assert.match(plan.prompt, /black and white/i);
  assert.match(plan.prompt, /shot 1/i);
  assert.deepEqual(storyboardShotNodes("overview", nodes, edges).map((item) => item.shotNumber), [1]);
});

test("missing or ambiguous references block generation until the user chooses", () => {
  const { nodes, edges, robot, approved } = fixture();
  const shot = nodes.find((node) => node.id === "shot").data.params;
  const setParams = (id, patch) => { const node = nodes.find((item) => item.id === id); node.data.params = { ...node.data.params, ...patch }; };
  setParams("hero", { approvedHero: null });
  assert.throws(() => shotFramePlan("shot", nodes, edges), /Choose a reference for ROBOT/);
  shot.characterRefs = { ROBOT: "none" };
  assert.deepEqual(shotFramePlan("shot", nodes, edges).references.map((item) => item.kind), ["location"]);

  shot.characterRefs = {};
  setParams("hero", { approvedHero: approved("robot-image", robot) });
  nodes.push({ id: "hero-2", data: { type: "storyboard2/hero", params: { characterId: robot.id, approvedHero: approved("robot-image-2", robot) } } });
  edges.push({ source: "char-review", sourceHandle: "characters", target: "hero-2", targetHandle: "characters" });
  assert.throws(() => shotFramePlan("shot", nodes, edges), /Choose a reference for ROBOT/);
  shot.characterRefs = { ROBOT: "hero-2" };
  assert.equal(shotFramePlan("shot", nodes, edges).references[0].assetId, "robot-image-2");
});

test("frame versions append without overwriting and styles validate", () => {
  const first = { assetId: "a", characterSnapshot: "s", model: MODEL, createdAt: 1 };
  const second = { ...first, assetId: "b", createdAt: 2 };
  const versions = appendFrameVersion({ frameVersions: [first] }, second);
  assert.deepEqual(versions.map((item) => item.assetId), ["a", "b"]);
  assert.throws(() => frameVersions({ frameVersions: [first, first] }), /duplicates/);
  assert.throws(() => frameStyleText({ style: "custom", customStyle: " " }), /custom frame style/);
  assert.equal(frameStyleText({ style: "custom", customStyle: "Ink wash" }), "Ink wash");
});

function sheetFixture() {
  const { nodes, edges, robot } = fixture();
  nodes.push(
    { id: "sheet", data: { type: "storyboard2/reference-sheet", params: {
      approvedSheet: { assetId: "robot-sheet", heroAssetId: "robot-image",
        characterSnapshot: heroCharacterSnapshot(robot), model: MODEL, createdAt: 1 },
    } } },
    { id: "board", data: { type: "storyboard2/storyboard-sheet", params: { style: "bw-sketch", model: MODEL } } },
  );
  edges.push(
    { source: "hero", sourceHandle: "image", target: "sheet", targetHandle: "hero" },
    { source: "script", sourceHandle: "script", target: "board", targetHandle: "script" },
    { source: "sheet", sourceHandle: "image", target: "board", targetHandle: "reference1" },
    { source: "loc", sourceHandle: "image", target: "board", targetHandle: "reference2" },
  );
  return { nodes, edges };
}

test("single-image storyboard uses the script and approved references in order", () => {
  const { nodes, edges } = sheetFixture();
  const plan = storyboardSheetPlan("board", nodes, edges);
  assert.deepEqual(plan.references.map(({ kind, assetId }) => [kind, assetId]),
    [["character", "robot-sheet"], ["location", "lab-image"]]);
  assert.match(plan.prompt, /one flattened storyboard sheet/i);
  assert.match(plan.prompt, /black and white/i);
  assert.match(plan.prompt, /ROBOT \(Unit 7\) enters LAB/);
  nodes.find((node) => node.id === "board").data.params.style = "colour";
  assert.match(storyboardSheetPlan("board", nodes, edges).prompt, /coloured storyboard/i);
  assert.equal(registry["storyboard2/storyboard-sheet"].outputs.result, "text");
  assert.equal(registry["storyboard2/storyboard-image"].inputs.storyboard, "text");
  assert.equal(registry["storyboard2/storyboard-image"].outputs.image, "image");
});

test("single-image storyboard rejects missing, stale and cross-script references", () => {
  const { nodes, edges } = sheetFixture();
  const sheet = nodes.find((node) => node.id === "sheet");
  const approvedSheet = sheet.data.params.approvedSheet;
  sheet.data.params.approvedSheet = null;
  assert.throws(() => storyboardSheetPlan("board", nodes, edges), /Approve the connected reference sheet/);
  sheet.data.params.approvedSheet = { ...approvedSheet, heroAssetId: "old" };
  assert.throws(() => storyboardSheetPlan("board", nodes, edges), /inactive/);
  sheet.data.params.approvedSheet = approvedSheet;
  edges.splice(edges.findIndex((edge) => edge.target === "board" && edge.targetHandle === "reference2"), 1);
  assert.throws(() => storyboardSheetPlan("board", nodes, edges), /at least one approved character sheet and one approved location/);
  edges.push({ source: "loc", sourceHandle: "image", target: "board", targetHandle: "reference2" });
  nodes.push({ id: "other-script", data: { type: "storyboard2/script", params: { script: "other" } } });
  edges.find((edge) => edge.target === "board" && edge.targetHandle === "script").source = "other-script";
  assert.throws(() => storyboardSheetPlan("board", nodes, edges), /same script|connected script/);
});

test("single-image storyboard accepts an approved location sheet and detects reference changes", () => {
  const { nodes, edges } = sheetFixture();
  const original = storyboardSheetPlan("board", nodes, edges);
  const location = nodes.find((node) => node.id === "loc").data.params.approvedHero;
  nodes.push({ id: "loc-sheet", data: { type: "storyboard2/location-sheet", params: {
    approvedSheet: { ...location, assetId: "garden-sheet", heroAssetId: location.assetId },
  } } });
  edges.push({ source: "loc", sourceHandle: "image", target: "loc-sheet", targetHandle: "hero" });
  edges.find((edge) => edge.target === "board" && edge.targetHandle === "reference2").source = "loc-sheet";
  const next = storyboardSheetPlan("board", nodes, edges);
  assert.equal(next.references[1].assetId, "garden-sheet");
  assert.notEqual(next.signature, original.signature);
});
