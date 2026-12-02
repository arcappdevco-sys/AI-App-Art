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
const { firstStoryboardReference, storyboardSheetPlan } = require("../src/lib/storyboard2-sheet-board.ts");
const { adjustAutomaticStoryboardPosition, automaticUpdatedStoryboard } = require("../src/lib/storyboard2-auto-board.ts");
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

function automaticBoardFixture() {
  const { nodes, edges } = fixture();
  const script = nodes.find((node) => node.id === "script").data.params.script;
  for (const [index, node] of nodes.entries()) node.position = { x: 0, y: index * 600 };
  const hero = nodes.find((node) => node.id === "hero");
  hero.data.params = { ...hero.data.params, firstStoryboardRequired: true,
    approvedHero: { ...hero.data.params.approvedHero, layout: "character-sheet" } };
  const loc = nodes.find((node) => node.id === "loc");
  loc.data.params = { ...loc.data.params, firstStoryboardRequired: true };
  nodes.push(
    { id: "first", position: { x: 0, y: 600 }, data: { type: "storyboard2/storyboard-sheet", params: { stage: "first" } } },
    { id: "first-image", position: { x: 0, y: 1200 }, data: { type: "storyboard2/storyboard-image", params: {
      stage: "first", sourceScript: script,
      asset: { assetId: "first-asset", characterSnapshot: "storyboard-sheet", model: MODEL, createdAt: 1 },
    } } },
  );
  edges.push(
    { source: "script", sourceHandle: "script", target: "first", targetHandle: "script" },
    { source: "first", sourceHandle: "result", target: "first-image", targetHandle: "storyboard" },
    { source: "first-image", sourceHandle: "image", target: "hero", targetHandle: "storyboard" },
    { source: "first-image", sourceHandle: "image", target: "loc", targetHandle: "storyboard" },
  );
  return { nodes, edges };
}

test("updated storyboard is prepared below already-approved assets without videos", () => {
  const { nodes, edges } = automaticBoardFixture();
  const plan = automaticUpdatedStoryboard(nodes, edges);
  assert.ok(plan.isNew);
  assert.ok(plan.board.position.y > Math.max(...nodes.map((node) => node.position.y + 500)));
  assert.deepEqual(plan.edges.map((edge) => [edge.source, edge.targetHandle]),
    [["first-image", "storyboard"], ["script", "script"], ["hero", "reference1"], ["loc", "reference2"]]);
  const result = storyboardSheetPlan(plan.board.id, [...nodes, plan.board], [...edges, ...plan.edges]);
  assert.deepEqual(result.references.map((reference) => reference.assetId), ["first-asset", "robot-image", "lab-image"]);
  const image = nodes.find((node) => node.id === "first-image");
  image.data.params = { ...image.data.params, autoUpdatedStoryboardHandled: true };
  assert.equal(automaticUpdatedStoryboard(nodes, edges), null);
});

test("automatic storyboard waits for both valid approvals in either order", () => {
  for (const last of ["hero", "loc"]) {
    const { nodes, edges } = automaticBoardFixture();
    const target = nodes.find((node) => node.id === last);
    const approved = target.data.params.approvedHero;
    target.data.params = { ...target.data.params, approvedHero: null };
    assert.equal(automaticUpdatedStoryboard(nodes, edges), null);
    target.data.params = { ...target.data.params, approvedHero: approved };
    assert.ok(automaticUpdatedStoryboard(nodes, edges));
    target.data.params = { ...target.data.params, approvedHero: { ...approved, characterSnapshot: "stale" } };
    assert.equal(automaticUpdatedStoryboard(nodes, edges), null);
  }
});

test("automatic positioning follows loaded reference heights but respects manual movement", () => {
  const { nodes, edges } = automaticBoardFixture();
  const plan = automaticUpdatedStoryboard(nodes, edges);
  const currentNodes = [...nodes, plan.board];
  const currentEdges = [...edges, ...plan.edges];
  assert.equal(adjustAutomaticStoryboardPosition(currentNodes, currentEdges), null);
  const location = nodes.find((node) => node.id === "loc");
  location.measured = { height: plan.board.position.y - location.position.y + 500 };
  const adjustment = adjustAutomaticStoryboardPosition(currentNodes, currentEdges);
  assert.ok(adjustment.position.y >= location.position.y + location.measured.height + 100);
  plan.board.position = { x: 25, y: plan.board.position.y };
  assert.equal(adjustAutomaticStoryboardPosition(currentNodes, currentEdges), null);
});

test("automatic storyboard reuses an existing board and preserves manual references", () => {
  const { nodes, edges } = automaticBoardFixture();
  const board = { id: "existing", position: { x: 10, y: 100 }, data: { type: "storyboard2/storyboard-sheet",
    params: { stage: "updated", style: "colour", model: MODEL } } };
  nodes.push(board);
  edges.push(
    { source: "first-image", sourceHandle: "image", target: "existing", targetHandle: "storyboard" },
    { source: "script", sourceHandle: "script", target: "existing", targetHandle: "script" },
    { source: "loc", sourceHandle: "image", target: "existing", targetHandle: "reference1" },
  );
  const plan = automaticUpdatedStoryboard(nodes, edges);
  assert.equal(plan.isNew, false);
  assert.equal(plan.board.id, "existing");
  assert.equal(plan.board.data.params.style, "colour");
  assert.ok(plan.board.position.y > nodes.find((node) => node.id === "loc").position.y + 500);
  assert.deepEqual(plan.edges.map((edge) => [edge.source, edge.targetHandle]), [["hero", "reference2"]]);
  edges.push({ source: "hero", sourceHandle: "image", target: "existing", targetHandle: "reference2" });
  const extra = nodes.find((node) => node.id === "loc");
  nodes.push({ ...extra, id: "loc-extra", data: { ...extra.data, params: { ...extra.data.params,
    approvedHero: { ...extra.data.params.approvedHero, assetId: "extra" } } } });
  edges.push({ source: "loc-review", sourceHandle: "locations", target: "loc-extra", targetHandle: "locations" },
    { source: "first-image", sourceHandle: "image", target: "loc-extra", targetHandle: "storyboard" });
  assert.deepEqual(automaticUpdatedStoryboard(nodes, edges).edges, []);
  edges.push({ source: "existing", sourceHandle: "result", target: "old-result", targetHandle: "storyboard" });
  assert.equal(automaticUpdatedStoryboard(nodes, edges).board.position.y, 100);
});

test("automatic storyboard limits references and excludes other first images and scripts", () => {
  const { nodes, edges } = automaticBoardFixture();
  const location = nodes.find((node) => node.id === "loc");
  for (const id of ["loc-2", "loc-3", "other-first"]) {
    nodes.push({ ...location, id, data: { ...location.data, params: { ...location.data.params,
      approvedHero: { ...location.data.params.approvedHero, assetId: id } } } });
    edges.push({ source: "loc-review", sourceHandle: "locations", target: id, targetHandle: "locations" },
      { source: id === "other-first" ? "another-image" : "first-image", sourceHandle: "image", target: id, targetHandle: "storyboard" });
  }
  const plan = automaticUpdatedStoryboard(nodes, edges);
  assert.deepEqual(plan.edges.filter((edge) => edge.targetHandle.startsWith("reference")).map((edge) => edge.source),
    ["hero", "loc", "loc-2"]);
  edges.find((edge) => edge.target === "loc-review" && edge.targetHandle === "script").source = "different-script";
  assert.equal(automaticUpdatedStoryboard(nodes, edges), null);
});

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

test("storyboard accepts a direct approved multi-view character sheet, but not a legacy hero", () => {
  const { nodes, edges } = sheetFixture();
  const edge = edges.find((item) => item.target === "board" && item.targetHandle === "reference1");
  edge.source = "hero";
  assert.throws(() => storyboardSheetPlan("board", nodes, edges), /not a single-view hero/i);
  const params = nodes.find((node) => node.id === "hero").data.params;
  params.approvedHero = { ...params.approvedHero, layout: "character-sheet" };
  assert.equal(storyboardSheetPlan("board", nodes, edges).references[0].assetId, "robot-image");
  params.approvedHero = { ...params.approvedHero, characterSnapshot: "old" };
  assert.throws(() => storyboardSheetPlan("board", nodes, edges), /inactive/i);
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

test("storyboard-first generation needs only a script and preserves the first image as context", () => {
  const { nodes, edges } = sheetFixture();
  const script = nodes.find((node) => node.id === "script").data.params.script;
  nodes.push(
    { id: "first", data: { type: "storyboard2/storyboard-sheet", params: { style: "bw-sketch", model: MODEL, stage: "first" } } },
    { id: "first-image", data: { type: "storyboard2/storyboard-image", params: {
      stage: "first", sourceScript: script,
      asset: { assetId: "first-image-asset", characterSnapshot: "storyboard-sheet", model: MODEL, createdAt: 1 },
    } } },
  );
  edges.push(
    { source: "script", sourceHandle: "script", target: "first", targetHandle: "script" },
    { source: "first", sourceHandle: "result", target: "first-image", targetHandle: "storyboard" },
    { source: "first-image", sourceHandle: "image", target: "board", targetHandle: "storyboard" },
  );
  const initial = storyboardSheetPlan("first", nodes, edges);
  assert.equal(initial.stage, "first");
  assert.deepEqual(initial.references, []);
  const board = nodes.find((node) => node.id === "board");
  board.data.params.stage = "updated";
  const plan = storyboardSheetPlan("board", nodes, edges);
  assert.deepEqual(plan.references.map(({ kind, assetId }) => [kind, assetId]),
    [["storyboard", "first-image-asset"], ["character", "robot-sheet"], ["location", "lab-image"]]);
  assert.match(plan.prompt, /first storyboard, use its story sequence/i);
  assert.equal(firstStoryboardReference("board", nodes, edges).scriptId, "script");
  nodes.find((node) => node.id === "script").data.params.script = "A changed script";
  assert.throws(() => storyboardSheetPlan("board", nodes, edges), /script changed/i);
});

test("four-image updated storyboards require a supported model and pass all references", async () => {
  const { nodes, edges } = sheetFixture();
  const script = nodes.find((node) => node.id === "script").data.params.script;
  const location = nodes.find((node) => node.id === "loc");
  nodes.push(
    { id: "first", data: { type: "storyboard2/storyboard-sheet", params: { style: "bw-sketch", model: MODEL, stage: "first" } } },
    { id: "first-image", data: { type: "storyboard2/storyboard-image", params: {
      stage: "first", sourceScript: script,
      asset: { assetId: "first-asset", characterSnapshot: "storyboard-sheet", model: MODEL, createdAt: 1 },
    } } },
    { id: "loc2", data: { type: "storyboard2/location-hero", params: {
      ...location.data.params, approvedHero: { ...location.data.params.approvedHero, assetId: "second-location" },
    } } },
  );
  edges.push(
    { source: "script", sourceHandle: "script", target: "first", targetHandle: "script" },
    { source: "first", sourceHandle: "result", target: "first-image", targetHandle: "storyboard" },
    { source: "first-image", sourceHandle: "image", target: "board", targetHandle: "storyboard" },
    { source: "loc-review", sourceHandle: "locations", target: "loc2", targetHandle: "locations" },
    { source: "loc2", sourceHandle: "image", target: "board", targetHandle: "reference3" },
  );
  const board = nodes.find((node) => node.id === "board");
  board.data.params.stage = "updated";
  assert.throws(() => storyboardSheetPlan("board", nodes, edges), /Four reference images require Nano Banana 2/);
  board.data.params.model = "gemini-3.1-flash-image";
  const plan = storyboardSheetPlan("board", nodes, edges);
  assert.deepEqual(plan.references.map((reference) => reference.assetId),
    ["first-asset", "robot-sheet", "lab-image", "second-location"]);
  const originalFetch = global.fetch;
  let payload;
  global.fetch = async (_url, options) => {
    payload = JSON.parse(options.body);
    return new Response(JSON.stringify({ image: "result" }), { status: 200 });
  };
  try {
    await registry[plan.model.nodeType].execute({
      inputs: { prompt: plan.prompt, image1: "first", image2: "character", image3: "location-one", image4: "location-two" },
      params: { model: plan.model.model, aspect_ratio: "16:9" }, log() {},
    });
    assert.deepEqual(payload.images, ["first", "character", "location-one", "location-two"]);
    assert.equal(payload.model, "gemini-3.1-flash-image");
  } finally {
    global.fetch = originalFetch;
  }
});

test("Gemini route accepts four reference images only for Nano Banana 2", async () => {
  const { POST } = require("../src/app/api/gemini/route.ts");
  const previousKey = process.env.GEMINI_API_KEY;
  const originalFetch = global.fetch;
  let sent;
  process.env.GEMINI_API_KEY = "test-key";
  global.fetch = async (_url, options) => {
    sent = JSON.parse(options.body);
    return new Response(JSON.stringify({ candidates: [{ content: { parts: [
      { inlineData: { mimeType: "image/png", data: "YQ==" } },
    ] } }] }), { status: 200 });
  };
  const request = (model) => new Request("http://localhost/api/gemini", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ model, prompt: "Draw a storyboard", images: Array(4).fill("data:image/png;base64,YQ==") }),
  });
  try {
    const accepted = await POST(request("gemini-3.1-flash-image"));
    assert.equal(accepted.status, 200);
    assert.equal(sent.contents[0].parts.length, 5);
    sent = undefined;
    const rejected = await POST(request("gemini-2.5-flash-image"));
    assert.equal(rejected.status, 400);
    assert.equal(sent, undefined);
  } finally {
    global.fetch = originalFetch;
    if (previousKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = previousKey;
  }
});
