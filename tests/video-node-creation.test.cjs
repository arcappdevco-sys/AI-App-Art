const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const ts = require("typescript");

require.extensions[".ts"] = (module, filename) => {
  module._compile(ts.transpileModule(fs.readFileSync(filename, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  }).outputText, filename);
};
const lib = (name) => require(path.join(__dirname, "..", "src", "lib", `${name}.ts`));
const { registry } = lib("registry");
const { runGraph } = lib("executor");
const {
  approvedCharacterOutput,
  createCharacterReview,
  parseCharacterReview,
  updateReviewedCharacter,
} = lib("storyboard2-character-review");
const {
  approvedHeroOutput,
  buildHeroPrompt,
  connectedHeroCharacters,
  heroCharacterSnapshot,
} = lib("storyboard2-hero");
const {
  approvedSheetOutput, buildReferenceSheetPrompt, connectedSheetSource, parseSheetAsset, SHEET_MODELS,
} = lib("storyboard2-sheet");
const {
  approvedTurnaroundOutput, buildTurnaroundPrompt, connectedTurnaroundSource, turnaroundAssetForView,
} = lib("storyboard2-turnaround");
const {
  createFirstLastFrameWorkflowNodes,
  createImageToVideoWorkflowNodes,
  createWorkflowNodes,
  createCharacterSheetWorkflowNodes,
  getFirstLastFrameModelOptions,
  getImageToVideoModelOptions,
  getStoryboardVideoParamOverrides,
  videoModelTypes,
} = lib("workflow-node-factory");

test("storyboard script node exposes its analyzed data without calling a provider during workflow execution", async () => {
  const node = registry["storyboard2/script"];
  const graph = createWorkflowNodes(node.type, registry, { x: 0, y: 0 });
  assert.equal(graph.nodes.length, 1);
  assert.deepEqual(node.outputs, { script: "text", characters: "text" });
  await assert.rejects(() => node.execute({ params: { script: "A robot" } }), /Analyze/);
  const analysis = JSON.stringify({ characters: [{
    name: "Robot", aliases: [], visualDescription: "", evidence: ["Robot"], appearances: [],
  }] });
  assert.deepEqual(await node.execute({ params: { script: "A Robot", analysis } }), {
    script: "A Robot", characters: analysis,
  });
  await assert.rejects(() => node.execute({ params: { script: "A bird", analysis } }), /could not be verified/i);
});

test("storyboard character review outputs only approved edits with their original appearances", async () => {
  const script = "Shot 1: ROBOT meets MAYA. Shot 2: ROBOT returns.";
  const analysis = JSON.stringify({ characters: [
    { name: "ROBOT", aliases: [], visualDescription: "Yellow robot", evidence: ["ROBOT"],
      appearances: [{ shotNumber: 2, sceneHeading: "", evidence: "ROBOT returns" }] },
    { name: "MAYA", aliases: [], visualDescription: "A pilot", evidence: ["MAYA"], appearances: [] },
  ] });
  const review = createCharacterReview(script, analysis);
  assert.throws(() => approvedCharacterOutput(review, script, analysis), /Approve at least one/);
  const first = review.characters[0];
  const updated = updateReviewedCharacter(review, first.id, {
    name: "Unit 07", aliases: "Robot, Seven", visualDescription: "Yellow and gray robot",
  });
  updated.characters[0].approved = true;
  const restored = parseCharacterReview(JSON.parse(JSON.stringify(updated)));
  const result = await registry["storyboard2/character-review"].execute({
    inputs: { script, characters: analysis }, params: { review: restored },
  });
  assert.deepEqual(JSON.parse(result.characters).characters, [{
    id: first.id, name: "Unit 07", aliases: ["Robot", "Seven"],
    visualDescription: "Yellow and gray robot", evidence: ["ROBOT"],
    appearances: [{ shotNumber: 2, sceneHeading: "", evidence: "ROBOT returns" }],
  }]);
  assert.equal(updateReviewedCharacter(restored, first.id, { name: "New name" }).characters[0].approved, false);
  assert.throws(() => approvedCharacterOutput(restored, `${script} Edited`, analysis), /changed/);
  assert.throws(() => approvedCharacterOutput(restored, script, ""), /changed/);
  assert.throws(() => approvedCharacterOutput({ ...restored, characters: [] }, script, analysis), /incomplete/);
});

test("character approval rejects missing descriptions and duplicate names", () => {
  const script = "ROBOT meets MAYA.";
  const analysis = JSON.stringify({ characters: [
    { name: "ROBOT", aliases: [], visualDescription: "", evidence: ["ROBOT"], appearances: [] },
    { name: "MAYA", aliases: [], visualDescription: "Pilot", evidence: ["MAYA"], appearances: [] },
  ] });
  const review = createCharacterReview(script, analysis);
  review.characters[0].approved = true;
  assert.throws(() => approvedCharacterOutput(review, script, analysis), /name and visual description/);
  review.characters[0].visualDescription = "Robot";
  review.characters[1].name = "robot";
  review.characters[1].approved = true;
  assert.throws(() => approvedCharacterOutput(review, script, analysis), /unique/);
});

test("hero uses only a currently approved character and approved saved image", async () => {
  const script = "Shot 1: ROBOT returns.";
  const analysis = JSON.stringify({ characters: [{
    name: "ROBOT", aliases: [], visualDescription: "Yellow robot",
    evidence: ["ROBOT"], appearances: [],
  }] });
  const review = createCharacterReview(script, analysis);
  review.characters[0].approved = true;
  const nodes = [
    { id: "script", data: { type: "storyboard2/script", params: { script, analysis } } },
    { id: "review", data: { type: "storyboard2/character-review", params: { review } } },
    { id: "hero", data: { type: "storyboard2/hero", params: {} } },
  ];
  const edges = [
    { source: "script", sourceHandle: "script", target: "review", targetHandle: "script" },
    { source: "script", sourceHandle: "characters", target: "review", targetHandle: "characters" },
    { source: "review", sourceHandle: "characters", target: "hero", targetHandle: "characters" },
  ];
  const [character] = connectedHeroCharacters("hero", nodes, edges);
  assert.match(buildHeroPrompt(character, "stop motion"), /Yellow robot.*stop motion.*head to toe/i);
  const asset = {
    assetId: "hero-asset", characterSnapshot: heroCharacterSnapshot(character),
    model: "gemini-2.5-flash-image", createdAt: 123,
  };
  const input = JSON.stringify(approvedCharacterOutput(review, script, analysis));
  const params = {
    characterId: character.id, approvedHero: asset, resolvedHeroImage: "data:image/png;base64,abcd",
  };
  assert.equal(approvedHeroOutput(params, input), params.resolvedHeroImage);
  assert.deepEqual(await registry["storyboard2/hero"].execute({ inputs: { characters: input }, params }), {
    image: params.resolvedHeroImage,
  });
  assert.throws(() => approvedHeroOutput({ ...params, approvedHero: null }, input), /Generate and approve/);
  assert.throws(() => approvedHeroOutput({ ...params, resolvedHeroImage: "" }, input), /could not be loaded/);
  const changed = updateReviewedCharacter(review, character.id, { visualDescription: "Blue robot" });
  changed.characters[0].approved = true;
  const changedInput = JSON.stringify(approvedCharacterOutput(changed, script, analysis));
  assert.throws(() => approvedHeroOutput(params, changedInput), /different or changed character/);
  review.characters[0].approved = false;
  assert.throws(() => connectedHeroCharacters("hero", nodes, edges), /Approve at least one/);
  review.characters[0].approved = true;
  nodes[0].data.params.script = "Edited script";
  assert.throws(() => connectedHeroCharacters("hero", nodes, edges), /changed/);
  assert.throws(() => connectedHeroCharacters("hero", nodes, edges.slice(0, 2)), /Connect a Character review/);
});

test("reference sheet requires the approved hero and becomes inactive when that hero changes", async () => {
  const script = "Shot 1: ROBOT returns.";
  const analysis = JSON.stringify({ characters: [{
    name: "ROBOT", aliases: [], visualDescription: "Yellow robot",
    evidence: ["ROBOT"], appearances: [],
  }] });
  const review = createCharacterReview(script, analysis);
  review.characters[0].approved = true;
  const character = approvedCharacterOutput(review, script, analysis).characters[0];
  const snapshot = heroCharacterSnapshot(character);
  const hero = { assetId: "hero-1", characterSnapshot: snapshot, model: "gemini-2.5-flash-image", createdAt: 1 };
  const nodes = [
    { id: "script", data: { type: "storyboard2/script", params: { script, analysis } } },
    { id: "review", data: { type: "storyboard2/character-review", params: { review } } },
    { id: "hero", data: { type: "storyboard2/hero", params: { characterId: character.id, approvedHero: hero } } },
    { id: "sheet", data: { type: "storyboard2/reference-sheet", params: {} } },
  ];
  const edges = [
    { source: "script", sourceHandle: "script", target: "review", targetHandle: "script" },
    { source: "script", sourceHandle: "characters", target: "review", targetHandle: "characters" },
    { source: "review", sourceHandle: "characters", target: "hero", targetHandle: "characters" },
    { source: "hero", sourceHandle: "image", target: "sheet", targetHandle: "hero" },
  ];
  const source = connectedSheetSource("sheet", nodes, edges);
  assert.equal(source.asset.assetId, hero.assetId);
  assert.match(buildReferenceSheetPrompt(source.character), /front view, side view, and back view/i);
  assert.match(buildReferenceSheetPrompt(source.character), /supplied hero image/i);
  assert.ok(SHEET_MODELS.every((model) => model.nodeType !== "image/flux-3"));
  const sheet = { assetId: "sheet-1", heroAssetId: "hero-1", characterSnapshot: snapshot,
    model: "gemini-2.5-flash-image", createdAt: 2 };
  const image = "data:image/png;base64,abcd";
  const params = { approvedSheet: sheet, sourceHeroAssetId: "hero-1",
    sourceHeroSnapshot: snapshot, resolvedSheetImage: image };
  assert.deepEqual(await registry["storyboard2/reference-sheet"].execute({ inputs: { hero: image }, params }), { image });
  const outputs = {};
  const graph = {
    nodes: [
      { id: "script", type: "storyboard2/script", params: { script, analysis } },
      { id: "review", type: "storyboard2/character-review", params: { review } },
      { id: "hero", type: "storyboard2/hero", params: { characterId: character.id, approvedHero: hero, resolvedHeroImage: image } },
      { id: "sheet", type: "storyboard2/reference-sheet", params },
      { id: "preview", type: "output/preview", params: {} },
    ],
    edges: [...edges, { source: "sheet", sourceHandle: "image", target: "preview", targetHandle: "media" }],
  };
  await runGraph(graph, { cache: new Map(), targetIds: ["preview"], onStatus: () => {},
    onOutput: (id, value) => { outputs[id] = value; } });
  assert.deepEqual(outputs.preview, { media: image });
  assert.throws(() => approvedSheetOutput(params, ""), /hero image is unavailable/);
  assert.throws(() => approvedSheetOutput({ ...params, sourceHeroAssetId: "hero-2" }, image), /different hero/);
  assert.throws(() => approvedSheetOutput({ ...params, sourceHeroSnapshot: "changed" }, image), /different hero/);
  assert.throws(() => approvedSheetOutput({ ...params, resolvedSheetImage: "" }, image), /could not be loaded/);
  assert.throws(() => parseSheetAsset({ ...sheet, model: "black-forest-labs/flux-3/text-to-image" }), /invalid/);
  nodes[2].data.params.approvedHero = null;
  assert.throws(() => connectedSheetSource("sheet", nodes, edges), /approve the connected hero/);
  nodes[2].data.params.approvedHero = hero;
  review.characters[0].approved = false;
  assert.throws(() => connectedSheetSource("sheet", nodes, edges), /Approve at least one/);
  assert.throws(() => connectedSheetSource("sheet", nodes, edges.slice(0, 3)), /Connect an approved Hero/);
});

test("turnaround views require both current approved references and keep separate approvals", async () => {
  const script = "Shot 1: ROBOT returns.";
  const analysis = JSON.stringify({ characters: [{
    name: "ROBOT", aliases: [], visualDescription: "Yellow robot",
    evidence: ["ROBOT"], appearances: [],
  }] });
  const review = createCharacterReview(script, analysis);
  review.characters[0].approved = true;
  const character = approvedCharacterOutput(review, script, analysis).characters[0];
  const snapshot = heroCharacterSnapshot(character);
  const hero = { assetId: "hero-1", characterSnapshot: snapshot, model: "gemini-2.5-flash-image", createdAt: 1 };
  const sheet = { assetId: "sheet-1", heroAssetId: hero.assetId, characterSnapshot: snapshot,
    model: "gemini-2.5-flash-image", createdAt: 2 };
  const view = { assetId: "view-1", heroAssetId: hero.assetId, sheetAssetId: sheet.assetId,
    characterSnapshot: snapshot, view: "three-quarter", model: "gemini-2.5-flash-image", createdAt: 3 };
  const front = { ...view, assetId: "view-2", view: "front" };
  const nodes = [
    { id: "script", data: { type: "storyboard2/script", params: { script, analysis } } },
    { id: "review", data: { type: "storyboard2/character-review", params: { review } } },
    { id: "hero", data: { type: "storyboard2/hero", params: { characterId: character.id, approvedHero: hero } } },
    { id: "sheet", data: { type: "storyboard2/reference-sheet", params: { approvedSheet: sheet } } },
    { id: "turn", data: { type: "storyboard2/turnaround", params: {} } },
  ];
  const edges = [
    { source: "script", sourceHandle: "script", target: "review", targetHandle: "script" },
    { source: "script", sourceHandle: "characters", target: "review", targetHandle: "characters" },
    { source: "review", sourceHandle: "characters", target: "hero", targetHandle: "characters" },
    { source: "hero", sourceHandle: "image", target: "sheet", targetHandle: "hero" },
    { source: "sheet", sourceHandle: "image", target: "turn", targetHandle: "sheet" },
  ];
  const source = connectedTurnaroundSource("turn", nodes, edges);
  assert.equal(source.sheet.assetId, sheet.assetId);
  assert.match(buildTurnaroundPrompt(source.character, "three-quarter"), /first reference image.*second/i);
  assert.match(buildTurnaroundPrompt(source.character, "three-quarter"), /approximately 45 degrees/i);
  const image = "data:image/png;base64,abcd";
  const params = { view: "three-quarter", approvedViews: { "three-quarter": view, front },
    sourceHeroAssetId: hero.assetId, sourceSheetAssetId: sheet.assetId,
    sourceCharacterSnapshot: snapshot, resolvedTurnaroundImage: image };
  assert.deepEqual(await registry["storyboard2/turnaround"].execute({ inputs: { sheet: image }, params }), { image });
  const outputs = {};
  const graph = {
    nodes: [
      { id: "script", type: "storyboard2/script", params: { script, analysis } },
      { id: "review", type: "storyboard2/character-review", params: { review } },
      { id: "hero", type: "storyboard2/hero", params: { characterId: character.id, approvedHero: hero, resolvedHeroImage: image } },
      { id: "sheet", type: "storyboard2/reference-sheet", params: { approvedSheet: sheet,
        sourceHeroAssetId: hero.assetId, sourceHeroSnapshot: snapshot, resolvedSheetImage: image } },
      { id: "turn", type: "storyboard2/turnaround", params },
      { id: "preview", type: "output/preview", params: {} },
    ],
    edges: [...edges, { source: "turn", sourceHandle: "image", target: "preview", targetHandle: "media" }],
  };
  await runGraph(graph, { cache: new Map(), targetIds: ["preview"], onStatus: () => {},
    onOutput: (id, value) => { outputs[id] = value; } });
  assert.deepEqual(outputs.preview, { media: image });
  assert.equal(turnaroundAssetForView(params.approvedViews, "front").assetId, "view-2");
  assert.throws(() => approvedTurnaroundOutput({ ...params, view: "back" }, image), /approve this turnaround/);
  assert.throws(() => approvedTurnaroundOutput({ ...params, sourceSheetAssetId: "sheet-2" }, image), /different hero or sheet/);
  assert.throws(() => approvedTurnaroundOutput({ ...params, sourceHeroAssetId: "hero-2" }, image), /different hero or sheet/);
  assert.throws(() => approvedTurnaroundOutput(params, ""), /reference sheet is unavailable/);
  assert.throws(() => turnaroundAssetForView({ front: view }, "front"), /invalid/);
  nodes[3].data.params.approvedSheet = { ...sheet, heroAssetId: "other" };
  assert.throws(() => connectedTurnaroundSource("turn", nodes, edges), /inactive/);
  nodes[3].data.params.approvedSheet = null;
  assert.throws(() => connectedTurnaroundSource("turn", nodes, edges), /approve the connected reference sheet/);
  assert.throws(() => connectedTurnaroundSource("turn", nodes, edges.slice(0, 4)), /Connect an approved/);
});

test("character sheet workflow connects an editable prompt and image model to a linked preview", () => {
  const graph = createCharacterSheetWorkflowNodes(registry, "A distinctive robot", "character-1", "storyboard-1");
  const [prompt, model, preview] = graph.nodes;
  assert.deepEqual(graph.nodes.map((node) => node.data.type), ["input/prompt", "google/gemini-image", "output/preview"]);
  assert.equal(prompt.data.params.text, "A distinctive robot");
  assert.deepEqual(graph.edges.map(({ source, sourceHandle, target, targetHandle }) => ({
    source, sourceHandle, target, targetHandle,
  })), [
    { source: prompt.id, sourceHandle: "text", target: model.id, targetHandle: "prompt" },
    { source: model.id, sourceHandle: "image", target: preview.id, targetHandle: "media" },
  ]);
  assert.deepEqual(JSON.parse(JSON.stringify(preview.data.characterSheetTarget)), {
    characterId: "character-1", storyboardWorkflowId: "storyboard-1",
  });
  assert.throws(() => createCharacterSheetWorkflowNodes(registry, "", "character-1", "storyboard-1"), /required/);
});

test("every video model creates connected prompt and preview nodes", () => {
  assert.equal(videoModelTypes.length, 7);
  for (const type of videoModelTypes) {
    const result = createWorkflowNodes(type, registry, { x: 100, y: 200 });
    const [prompt, model, preview] = result.nodes;
    assert.deepEqual(result.nodes.map((node) => node.data.type), ["input/prompt", type, "output/preview"]);
    assert.deepEqual(result.nodes.map((node) => node.position), [
      { x: 100, y: 200 }, { x: 460, y: 200 }, { x: 820, y: 200 },
    ]);
    assert.deepEqual(result.edges.map(({ source, sourceHandle, target, targetHandle }) => ({
      source, sourceHandle, target, targetHandle,
    })), [
      { source: prompt.id, sourceHandle: "text", target: model.id, targetHandle: "prompt" },
      { source: model.id, sourceHandle: "video", target: preview.id, targetHandle: "media" },
    ]);
    assert.equal(registry[type].inputs.prompt, "text");
    assert.equal(registry[type].outputs.video, "video");
  }
});

test("non-video node creation retains its prior behavior", () => {
  const image = createWorkflowNodes("image/flux-3", registry, { x: 0, y: 0 });
  assert.deepEqual(image.nodes.map((node) => node.data.type), ["input/prompt", "image/flux-3"]);
  assert.equal(image.edges.length, 1);
  const preview = createWorkflowNodes("output/preview", registry, { x: 0, y: 0 });
  assert.equal(preview.nodes.length, 1);
  assert.equal(preview.edges.length, 0);
});

test("every video model can create a connected image-to-video workflow", () => {
  const options = getImageToVideoModelOptions(registry);
  assert.deepEqual(options.map((option) => option.type), videoModelTypes);

  const expectedImageHandles = {
    "video/wan-3.0": "image",
    "video/minimax-h3": "image",
    "video/flux-3": "image",
    "video/seedance": "image",
    "video/kling": "image",
    "video/veo": "first_frame",
    "video/google-omni": "image",
  };
  for (const option of options) {
    assert.equal(option.task, "image-to-video");
    assert.equal(option.imageHandle, expectedImageHandles[option.type]);
    const result = createImageToVideoWorkflowNodes(option.type, registry, { x: 100, y: 200 });
    const model = result.nodes.find((node) => node.data.type === option.type);
    assert.equal(model.data.params.task, "image-to-video");
    if (option.type === "video/flux-3") {
      assert.equal(model.data.params.model, "black-forest-labs/flux-3/image-to-video");
    }
    assert.deepEqual(result.nodes.map((node) => node.data.type), [
      "input/prompt", option.type, "output/preview",
    ]);
    assert.deepEqual(result.edges.map(({ sourceHandle, targetHandle }) => ({ sourceHandle, targetHandle })), [
      { sourceHandle: "text", targetHandle: "prompt" },
      { sourceHandle: "video", targetHandle: "media" },
    ]);
  }
});

test("every video model can create a connected first-and-last-frame workflow", () => {
  const options = getFirstLastFrameModelOptions(registry);
  assert.deepEqual(options.map((option) => option.type), videoModelTypes);

  const expectedFrameHandles = {
    "video/wan-3.0": ["image", "last_image"],
    "video/minimax-h3": ["image", "end_image"],
    "video/flux-3": ["start_image", "end_image"],
    "video/seedance": ["image", "last_image"],
    "video/kling": ["image", "last_image"],
    "video/veo": ["first_frame", "last_frame"],
    "video/google-omni": ["image", "last_image"],
  };
  for (const option of options) {
    assert.deepEqual([option.firstFrameHandle, option.lastFrameHandle], expectedFrameHandles[option.type]);
    const result = createFirstLastFrameWorkflowNodes(option.type, registry, { x: 100, y: 200 });
    const model = result.nodes.find((node) => node.data.type === option.type);
    assert.equal(model.data.params.task, option.type === "video/flux-3"
      ? "first-last-frame-to-video"
      : "image-to-video");
    assert.deepEqual(result.nodes.map((node) => node.data.type), [
      "input/prompt", option.type, "output/preview",
    ]);
  }
  assert.equal(
    createFirstLastFrameWorkflowNodes("video/veo", registry, { x: 0, y: 0 })
      .nodes.find((node) => node.data.type === "video/veo").data.params.model,
    "google/veo3.1-lite",
  );
  assert.equal(
    createFirstLastFrameWorkflowNodes("video/google-omni", registry, { x: 0, y: 0 })
      .nodes.find((node) => node.data.type === "video/google-omni").data.params.model,
    "google/gemini-omni-1.2-flash",
  );
});

test("storyboard duration and aspect ratio map to supported video-model settings", () => {
  const options = getFirstLastFrameModelOptions(registry);
  const settings = { aspectRatio: "4:3", durationSeconds: 7, hasLastFrame: true };
  const expectedDurations = {
    "video/wan-3.0": 7,
    "video/minimax-h3": 7,
    "video/flux-3": 7,
    "video/seedance": "7",
    "video/kling": "7",
    "video/veo": "6",
    "video/google-omni": "7",
  };
  for (const option of options) {
    const overrides = getStoryboardVideoParamOverrides(option.type, registry, option.params, settings);
    assert.equal(overrides.duration, expectedDurations[option.type]);
    if (["video/flux-3", "video/veo", "video/google-omni"].includes(option.type)) {
      assert.equal(overrides.aspect_ratio, option.type === "video/flux-3" ? "4:3" : "16:9");
    } else {
      assert.equal("aspect_ratio" in overrides, false);
    }
  }

  const omni = options.find((option) => option.type === "video/google-omni");
  assert.equal(getStoryboardVideoParamOverrides(
    "video/google-omni",
    registry,
    omni.params,
    { ...settings, durationSeconds: 12 },
  ).duration, "10");
});
