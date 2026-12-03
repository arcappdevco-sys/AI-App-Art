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
const { validateWorkflow } = lib("workflow-validation");
const { storyboardConnectionCompatible } = lib("storyboard-connection-compatibility");
const { commercialPlan, commercialPrompt, commercialRequest } = lib("commercial");
const { collectWorkflowMedia } = lib("project-media");
const { normalizeShotBreakdown, savedShotBreakdown, verifyNumberedShots } = lib("storyboard2-shot-breakdown");
const {
  approvedCharacterOutput,
  createCharacterReview,
  parseCharacterReview,
  updateReviewedCharacter,
} = lib("storyboard2-character-review");
const {
  normalizeLocationAnalysis, createLocationReview, parseLocationReview, mergeReviewedLocations, approvedLocationOutput,
  applyLocationDescription, locationDescriptionTarget,
} = lib("storyboard2-location-review");
const {
  connectedLocationHeroes, connectedLocationSheetSource, connectedLocationVideoSource,
  appendLocationImageVersion, locationImageVersions, buildLocationHeroPrompt, buildLocationMultiViewPrompt, buildLocationSheetPrompt, buildLocationVideoPrompt,
} = lib("storyboard2-location-assets");
const {
  approvedHeroOutput,
  buildHeroPrompt,
  buildCharacterMultiViewPrompt, parseHeroAsset,
  connectedHeroCharacters,
  heroCharacterSnapshot,
} = lib("storyboard2-hero");
const {
  approvedSheetOutput, buildReferenceSheetPrompt, connectedSheetSource, parseSheetAsset, SHEET_MODELS,
} = lib("storyboard2-sheet");
const {
  approvedTurnaroundOutput, buildTurnaroundPrompt, connectedTurnaroundSource, connectedCharacterVideoSource, turnaroundAssetForView,
} = lib("storyboard2-turnaround");
const {
  TURNAROUND_VIDEO_MODELS, turnaroundVideoRequest, turnaroundVideoRequestForPrompt, turnaroundVideoSettings, parseTurnaroundVideoAsset, validateMultiViewVideoModel,
} = lib("storyboard2-turnaround-video");
const { buildWanRequest } = lib("wan");
const { buildMiniMaxRequest } = lib("minimax");
const { buildFlux3VideoRequest } = lib("flux3-video");
const { buildSeedanceRequest } = lib("seedance");
const { buildKlingRequest } = lib("kling");
const { buildVeoRequest } = lib("veo");
const { buildOmniRequest } = lib("omni");
const {
  createFirstLastFrameWorkflowNodes,
  createImageToVideoWorkflowNodes,
  createWorkflowNodes,
  createCommercialPresetWorkflow,
  availableStoryboardPosition,
  createCharacterSheetWorkflowNodes,
  getFirstLastFrameModelOptions,
  getImageToVideoModelOptions,
  getStoryboardVideoParamOverrides,
  videoModelTypes,
} = lib("workflow-node-factory");

test("commercial presets create editable main images and correctly linked optional sheets", () => {
  for (const kind of ["character", "location"]) {
    const graph = createCommercialPresetWorkflow(kind, registry, { x: 10, y: 20 });
    assert.equal(graph.nodes.length, 2);
    assert.equal(graph.nodes[0].data.type, `commercial/${kind}`);
    assert.equal(graph.nodes[1].data.params.kind, kind);
    assert.deepEqual(graph.nodes.map((node) => node.position), [{ x: 10, y: 20 }, { x: 460, y: 20 }]);
    assert.deepEqual([graph.edges[0].source, graph.edges[0].sourceHandle, graph.edges[0].target, graph.edges[0].targetHandle],
      [graph.nodes[0].id, "image", graph.nodes[1].id, "hero"]);
  }
  const product = createCommercialPresetWorkflow("product", registry, { x: 30, y: 40 });
  assert.equal(product.nodes.length, 1);
  assert.equal(product.nodes[0].data.type, "commercial/product");
  assert.deepEqual(product.nodes[0].position, { x: 30, y: 40 });
  assert.equal(product.edges.length, 0);
});

test("commercial models enforce reference limits and explicit text-only consent", () => {
  assert.throws(() => commercialRequest("openai-sunburst", "ad", ["photo"], false), /cannot use reference photos/i);
  assert.deepEqual(commercialRequest("openai-sunburst", "ad", ["photo"], true).inputs, { prompt: "ad" });
  assert.throws(() => commercialRequest("gemini-2.5-flash-image", "ad", ["1", "2", "3", "4"], false), /up to 3/);
  assert.equal(commercialRequest("gemini-3.1-flash-image", "ad", ["1", "2", "3", "4"], false).inputs.image4, "4");
  const flux = commercialRequest("black-forest-labs/flux-3/text-to-image", "ad", ["1", "2"], false);
  assert.equal(flux.params.task, "edit");
  assert.deepEqual(flux.inputs.reference_images, ["1", "2"]);
  assert.throws(() => commercialRequest("black-forest-labs/flux-3/text-to-image", "ad", Array(11).fill("x"), false), /up to 10/);
});

test("commercial product shots and reference plans require approved compatible assets", () => {
  for (const shot of ["studio", "setting", "character", "detail"]) {
    assert.match(commercialPrompt("commercial/product", "A bottle", shot), /packaging, logos and label/);
  }
  assert.throws(() => commercialPrompt("commercial/product", "A bottle", "toString"), /supported product shot/);
  const product = { id: "p", data: { type: "commercial/product", params: {
    model: "gemini-2.5-flash-image", description: "A bottle", shot: "character", references: [{ assetId: "product" }],
  } } };
  const character = { id: "c", data: { type: "commercial/character", params: { approved: { assetId: "character" } } } };
  const edge = { source: "c", sourceHandle: "image", target: "p", targetHandle: "character" };
  assert.deepEqual(commercialPlan(product, [product, character], [edge]).assetIds, ["product", "character"]);
  assert.throws(() => commercialPlan(product, [product, character], [{ ...edge, targetHandle: "location" }]), /invalid/);
  assert.throws(() => commercialPlan(product, [product, { ...character, data: { ...character.data, params: {} } }], [edge]), /Approve/);
  assert.throws(() => commercialPlan(product, [product, character], []), /character image/);
  const sheet = { id: "s", data: { type: "commercial/sheet", params: {
    model: "gemini-2.5-flash-image", kind: "location",
  } } };
  assert.throws(() => commercialPlan(sheet, [sheet, character], [{ ...edge, target: "s", targetHandle: "hero" }]), /invalid/);
});

test("commercial approvals are execution boundaries, including full workflow runs", async () => {
  const graph = {
    nodes: [
      { id: "character", type: "commercial/character", params: {} },
      { id: "product", type: "commercial/product", params: { resolvedCommercialImage: "approved-image" } },
      { id: "sheet", type: "commercial/sheet", params: {} },
      { id: "preview", type: "output/preview", params: {} },
    ],
    edges: [
      { source: "character", sourceHandle: "image", target: "product", targetHandle: "character" },
      { source: "character", sourceHandle: "image", target: "sheet", targetHandle: "hero" },
      { source: "product", sourceHandle: "image", target: "preview", targetHandle: "media" },
    ],
  };
  for (const targetIds of [["preview"], undefined]) {
    const statuses = [];
    const outputs = {};
    assert.equal(validateWorkflow(graph, targetIds).filter((issue) => issue.severity === "error").length, 0);
    await runGraph(graph, { targetIds, cache: new Map(), onStatus: (id) => statuses.push(id),
      onOutput: (id, value) => { outputs[id] = value; } });
    assert.equal(outputs.preview.media, "approved-image");
    assert.ok(!statuses.includes("character") && !statuses.includes("sheet"));
  }
  const missing = { ...graph, nodes: graph.nodes.map((node) => node.id === "product" ? { ...node, params: {} } : node) };
  assert.match(validateWorkflow(missing, ["preview"]).find((issue) => issue.severity === "error").message, /approve/i);
});

test("commercial references and previous generations are collected with workflow media", () => {
  const ids = ["product-photo", "old-candidate", "current-candidate", "approved"];
  const assets = ids.map((id) => ({ id, name: id, mediaKind: "image", mimeType: "image/png",
    source: { kind: "storage", storageKey: id }, metadata: {} }));
  const nodes = [{ id: "p", data: { params: {
    references: [{ assetId: ids[0] }], candidateHistory: [{ assetId: ids[1] }, { assetId: ids[2] }],
    candidate: { assetId: ids[2] }, approved: { assetId: ids[3] },
  } } }];
  const collected = collectWorkflowMedia("workflow", nodes, {}, [], assets, []);
  assert.deepEqual(collected.assets.map((item) => item.id), ids);
  assert.deepEqual(collected.missingIds, []);
});

test("storyboard connection suggestions distinguish script, character and location data", () => {
  assert.equal(storyboardConnectionCompatible("storyboard2/script", "script", "storyboard2/shot-breakdown", "script"), true);
  assert.equal(storyboardConnectionCompatible("storyboard2/script", "script", "storyboard2/character-review", "characters"), false);
  assert.equal(storyboardConnectionCompatible("storyboard2/script", "characters", "storyboard2/character-review", "characters"), true);
  assert.equal(storyboardConnectionCompatible("storyboard2/character-review", "characters", "storyboard2/hero", "characters"), true);
  assert.equal(storyboardConnectionCompatible("storyboard2/script", "characters", "storyboard2/hero", "characters"), false);
  assert.equal(storyboardConnectionCompatible("storyboard2/location-hero", "image", "storyboard2/reference-sheet", "hero"), false);
  assert.equal(storyboardConnectionCompatible("storyboard2/location-hero", "image", "storyboard2/location-sheet", "hero"), true);
  assert.equal(storyboardConnectionCompatible("input/image", "image", "storyboard2/panel-splitter", "image"), false);
  assert.equal(storyboardConnectionCompatible("input/image", "image", "google/gemini-image", "image1"), true);
});

test("direct multi-view prompts and saved assets preserve view choices and legacy records", () => {
  const character = { id: "robot", name: "Robot", aliases: [], visualDescription: "A yellow robot" };
  const location = { id: "lab", name: "Lab", aliases: [], visualDescription: "Stone walls" };
  const characterPrompt = buildCharacterMultiViewPrompt(character, "watercolor");
  assert.match(characterPrompt, /front view, side view, three-quarter view, and back view/i);
  assert.match(characterPrompt, /watercolor/i);
  const base = buildLocationMultiViewPrompt(location, "", false);
  assert.match(base, /exterior front view, an exterior side view, and an interior view/i);
  assert.doesNotMatch(base, /overhead top view/i);
  assert.match(buildLocationMultiViewPrompt(location, "", true), /interior view, and an overhead top view/i);
  const legacy = { assetId: "old", characterSnapshot: "snapshot", model: "gemini-2.5-flash-image", createdAt: 1 };
  const sheet = { ...legacy, assetId: "new", layout: "location-sheet", includesTopView: true };
  assert.deepEqual(locationImageVersions({ approvedHero: legacy, locationImageVersions: [sheet] }), [sheet, legacy]);
  assert.deepEqual(parseHeroAsset(sheet), sheet);
  assert.throws(() => parseHeroAsset({ ...sheet, includesTopView: "yes" }), /invalid/i);
  assert.throws(() => locationImageVersions({ locationImageVersions: [sheet], approvedHero: { ...sheet, includesTopView: false } }), /conflicting/i);
});

test("generated location descriptions preserve other approvals and keep assumptions out of image inputs", () => {
  const script = "LAB and HALL.";
  const analysis = JSON.stringify({ locations: [
    { name: "LAB", description: "Stone", evidence: ["LAB"], appearances: [] },
    { name: "HALL", description: "Brick", evidence: ["HALL"], appearances: [] },
  ] });
  const review = createLocationReview(script, analysis);
  review.locations.forEach((location) => { location.approved = true; });
  const nodes = [
    { id: "script", data: { type: "storyboard2/script", params: { script, locationAnalysis: analysis } } },
    { id: "review", data: { type: "storyboard2/location-review", params: { review } } },
  ];
  const edges = [
    { source: "script", sourceHandle: "script", target: "review", targetHandle: "script" },
    { source: "script", sourceHandle: "locations", target: "review", targetHandle: "locations" },
  ];
  const id = review.locations[0].id;
  assert.equal(locationDescriptionTarget("review", id, nodes, edges).location.name, "LAB");
  const updated = applyLocationDescription(review, id, "A new room.", "dimensions; lighting");
  assert.equal(updated.locations[0].approved, false);
  assert.equal(updated.locations[1].approved, true);
  assert.equal(parseLocationReview(updated).locations[0].assumptions, "dimensions; lighting");
  updated.locations[0].approved = true;
  const output = approvedLocationOutput(updated, script, analysis).locations[0];
  assert.equal(output.description, "A new room.");
  assert.equal(output.assumptions, undefined);
  assert.doesNotMatch(buildLocationMultiViewPrompt({ id, name: output.name, aliases: [], visualDescription: output.description }, "", false), /dimensions; lighting/);
  const noMarker = applyLocationDescription(updated, id, "A simpler room.");
  assert.equal(noMarker.locations[0].assumptions, undefined);
  nodes[0].data.params.script = "changed";
  assert.throws(() => locationDescriptionTarget("review", id, nodes, edges), /changed/i);
});

test("direct character sheets are reference-only inputs for turnaround videos", () => {
  const script = "ROBOT returns.";
  const analysis = JSON.stringify({ characters: [{ name: "ROBOT", aliases: [], visualDescription: "Yellow robot",
    evidence: ["ROBOT"], appearances: [] }] });
  const review = createCharacterReview(script, analysis);
  review.characters[0].approved = true;
  const character = approvedCharacterOutput(review, script, analysis).characters[0];
  const hero = { assetId: "sheet", characterSnapshot: heroCharacterSnapshot(character),
    model: "gemini-2.5-flash-image", createdAt: 1, layout: "character-sheet" };
  const nodes = [
    { id: "script", data: { type: "storyboard2/script", params: { script, analysis } } },
    { id: "review", data: { type: "storyboard2/character-review", params: { review } } },
    { id: "hero", data: { type: "storyboard2/hero", params: { characterId: character.id, approvedHero: hero } } },
    { id: "video", data: { type: "storyboard2/turnaround-video", params: {} } },
  ];
  const edges = [
    { source: "script", sourceHandle: "script", target: "review", targetHandle: "script" },
    { source: "script", sourceHandle: "characters", target: "review", targetHandle: "characters" },
    { source: "review", sourceHandle: "characters", target: "hero", targetHandle: "characters" },
    { source: "hero", sourceHandle: "image", target: "video", targetHandle: "sheet" },
  ];
  assert.equal(connectedCharacterVideoSource("video", nodes, edges).asset.assetId, "sheet");
  const referenceModel = TURNAROUND_VIDEO_MODELS.find((item) => item.label === "Veo 3.1");
  const frameModel = TURNAROUND_VIDEO_MODELS.find((item) => item.label === "Veo 3.1 Fast");
  assert.throws(() => validateMultiViewVideoModel(hero, frameModel), /reference-to-video/i);
  assert.throws(() => validateMultiViewVideoModel({ ...hero, layout: "location-sheet" }, frameModel), /reference-to-video/i);
  assert.doesNotThrow(() => validateMultiViewVideoModel({ ...hero, layout: undefined }, frameModel));
  assert.doesNotThrow(() => validateMultiViewVideoModel(hero, referenceModel));
  const request = turnaroundVideoRequest(referenceModel, registry, character, "sheet-image", "", undefined, undefined, true);
  assert.equal(request.inputs.ingredient_1, "sheet-image");
  assert.match(request.inputs.prompt, /multi-view character sheet as a visual reference/i);
  assert.throws(() => turnaroundVideoRequest(frameModel, registry, character, "sheet-image", "", undefined, undefined, true), /reference-to-video/i);
  const video = { assetId: "video", heroAssetId: "sheet", characterSnapshot: hero.characterSnapshot,
    model: referenceModel.id, sourceKind: "character-sheet" };
  assert.deepEqual(parseTurnaroundVideoAsset(video), video);
  assert.throws(() => parseTurnaroundVideoAsset({ ...video, sourceKind: undefined }), /invalid/i);
  nodes[2].data.params.approvedHero = { ...hero, layout: undefined };
  assert.throws(() => connectedCharacterVideoSource("video", nodes, edges), /single-view hero/i);
  nodes[2].data.params.approvedHero = { ...hero, characterSnapshot: "stale" };
  assert.throws(() => connectedCharacterVideoSource("video", nodes, edges), /inactive/i);
});

test("turnaround video supports each available model and uses the correct reference inputs", () => {
  const character = { id: "robot", name: "Robot", aliases: [], visualDescription: "A yellow robot" };
  const imageHeader = Buffer.alloc(24);
  imageHeader.writeUInt32BE(1024, 16);
  imageHeader.writeUInt32BE(1024, 20);
  const hero = `data:image/png;base64,${imageHeader.toString("base64")}`;
  imageHeader.writeUInt32BE(768, 16);
  const sheet = `data:image/png;base64,${imageHeader.toString("base64")}`;
  assert.equal(new Set(TURNAROUND_VIDEO_MODELS.map((item) => item.id)).size, TURNAROUND_VIDEO_MODELS.length);
  for (const type of videoModelTypes) assert.ok(TURNAROUND_VIDEO_MODELS.some((item) => item.type === type));
  for (const [type, source, key] of [
    ["video/wan-3.0", "wan", "WAN_MODELS"],
    ["video/minimax-h3", "minimax", "MINIMAX_MODELS"],
    ["video/seedance", "seedance", "SEEDANCE_MODELS"],
    ["video/kling", "kling", "KLING_MODELS"],
    ["video/veo", "veo", "VEO_MODELS"],
    ["video/google-omni", "omni", "OMNI_MODELS"],
  ]) {
    assert.deepEqual(TURNAROUND_VIDEO_MODELS.filter((item) => item.type === type).map((item) => item.model),
      Object.values(lib(source)[key]), type);
  }
  for (const option of TURNAROUND_VIDEO_MODELS) {
    if (option.unavailable) {
      assert.throws(() => turnaroundVideoRequest(option, registry, character, hero, sheet), /integrated|requires/i);
      continue;
    }
    const request = turnaroundVideoRequest(option, registry, character, hero, sheet);
    assert.match(request.inputs.prompt, /360.degree/);
    const { inputs, params } = request;
    const locationPrompt = buildLocationVideoPrompt(character, "orbit", option.mode === "references");
    const locationRequest = turnaroundVideoRequestForPrompt(option, registry, locationPrompt, hero, sheet);
    assert.equal(locationRequest.inputs.prompt, locationPrompt);
    assert.match(locationRequest.inputs.prompt, /orbit around the location/i);
    assert.ok(JSON.stringify(locationRequest.inputs).includes(hero));
    assert.equal(JSON.stringify(locationRequest.inputs).includes(sheet), option.mode === "references");
    const directPrompt = buildLocationVideoPrompt(character, "pan", false, option.mode === "references");
    const direct = turnaroundVideoRequestForPrompt(option, registry, directPrompt, hero, "");
    assert.ok(JSON.stringify(direct.inputs).includes(hero), option.label);
    assert.ok(!JSON.stringify(direct.inputs).includes(sheet), option.label);
    let directBody;
    if (option.type === "video/wan-3.0") directBody = buildWanRequest({ params: direct.params }, {
      prompt: direct.inputs.prompt, references: [{ type: "image", value: direct.inputs.reference_image_1 }],
    });
    else if (option.type === "video/minimax-h3") directBody = buildMiniMaxRequest({ params: direct.params }, {
      prompt: direct.inputs.prompt, image: direct.inputs.image,
      refers: (direct.inputs.references ?? []).map((value) => ({ type: "image", value })),
    });
    else if (option.type === "video/flux-3") directBody = buildFlux3VideoRequest({ params: direct.params }, direct.inputs);
    else if (option.type === "video/seedance") directBody = buildSeedanceRequest({ params: direct.params }, direct.inputs);
    else if (option.type === "video/kling") directBody = buildKlingRequest({ params: direct.params }, direct.inputs);
    else if (option.type === "video/veo") directBody = buildVeoRequest({ params: direct.params }, direct.inputs);
    else if (option.type === "video/google-omni") directBody = buildOmniRequest({ params: direct.params }, direct.inputs);
    assert.deepEqual(directBody.errors ?? [], [], `${option.label} direct location image`);
    if (option.mode === "references") {
      assert.ok(JSON.stringify(inputs).includes(hero));
      assert.ok(JSON.stringify(inputs).includes(sheet));
    } else {
      assert.ok(JSON.stringify(inputs).includes(hero));
      assert.ok(!JSON.stringify(inputs).includes(sheet));
    }
    if (option.type === "video/wan-3.0") {
      const result = buildWanRequest({ params }, { prompt: inputs.prompt, references: [
        { type: "image", value: hero }, { type: "image", value: sheet },
      ] });
      assert.deepEqual(result.errors, [], option.label);
    } else if (option.type === "video/minimax-h3") {
      const result = buildMiniMaxRequest({ params }, { prompt: inputs.prompt, image: inputs.image,
        refers: (inputs.references ?? []).map((value) => ({ type: "image", value })) });
      assert.deepEqual(result.errors, [], option.label);
    } else if (option.type === "video/flux-3") {
      const result = buildFlux3VideoRequest({ params }, inputs);
      assert.deepEqual(result.errors, [], option.label);
    } else if (option.type === "video/seedance") buildSeedanceRequest({ params }, inputs);
    else if (option.type === "video/kling") buildKlingRequest({ params }, inputs);
    else if (option.type === "video/veo") buildVeoRequest({ params }, inputs);
    else if (option.type === "video/google-omni") buildOmniRequest({ params }, inputs);
  }
  assert.throws(() => parseTurnaroundVideoAsset({ assetId: "video" }), /invalid/i);
});

test("turnaround lengths produce supported requests and match the displayed base estimate", () => {
  const character = { id: "robot", name: "Robot", aliases: [], visualDescription: "A yellow robot" };
  const bytes = Buffer.alloc(24);
  bytes.writeUInt32BE(1024, 16);
  bytes.writeUInt32BE(1024, 20);
  const image = `data:image/png;base64,${bytes.toString("base64")}`;
  for (const option of TURNAROUND_VIDEO_MODELS.filter((item) => !item.unavailable)) {
    const defaults = turnaroundVideoSettings(option, registry);
    for (const seconds of defaults.choices) {
      const durationSettings = turnaroundVideoSettings(option, registry, seconds);
      for (const resolution of durationSettings.resolutions.length ? durationSettings.resolutions : [null]) {
        const settings = turnaroundVideoSettings(option, registry, seconds, resolution);
        const { params, inputs } = turnaroundVideoRequest(option, registry, character, image, image, seconds, resolution);
        assert.equal(Number(params.duration), seconds, option.label);
        assert.deepEqual(params, settings.params);
        assert.ok(settings.estimate > 0, option.label);
        let request;
        if (option.type === "video/wan-3.0") {
          request = buildWanRequest({ params }, { prompt: inputs.prompt, references: [
            { type: "image", value: image }, { type: "image", value: image },
          ] });
        } else if (option.type === "video/minimax-h3") {
          request = buildMiniMaxRequest({ params }, { prompt: inputs.prompt, image: inputs.image,
            refers: (inputs.references ?? []).map((value) => ({ type: "image", value })) });
        } else if (option.type === "video/flux-3") request = buildFlux3VideoRequest({ params }, inputs);
        else if (option.type === "video/seedance") request = buildSeedanceRequest({ params }, inputs);
        else if (option.type === "video/kling") request = buildKlingRequest({ params }, inputs);
        else if (option.type === "video/veo") request = buildVeoRequest({ params }, inputs);
        else if (option.type === "video/google-omni") request = buildOmniRequest({ params }, inputs);
        assert.deepEqual(request.errors ?? [], [], `${option.label}, ${seconds}s`);
        assert.equal(Number(request.body.duration), seconds, `${option.label}, ${seconds}s`);
        if (resolution === null) assert.equal(request.body.resolution, undefined, option.label);
        else assert.equal(String(request.body.resolution).toLowerCase(), resolution.toLowerCase(), `${option.label}, ${seconds}s`);
      }
    }
    assert.throws(() => turnaroundVideoSettings(option, registry, 999), /supported.*duration/i);
    assert.throws(() => turnaroundVideoSettings(option, registry, undefined, "invalid"), /resolution/i);
  }
  const veo = TURNAROUND_VIDEO_MODELS.find((item) => item.label === "Veo 3.1 Fast");
  assert.equal(turnaroundVideoSettings(veo, registry, 4).params.resolution, "720p");
  assert.equal(turnaroundVideoSettings(veo, registry, 8).params.resolution, "1080p");
  assert.deepEqual(turnaroundVideoSettings(veo, registry, 4).resolutions, ["720p"]);
  assert.throws(() => turnaroundVideoSettings(veo, registry, 4, "1080p"), /supported resolution/i);
  assert.throws(() => turnaroundVideoSettings(veo, registry, 6, "4K"), /supported resolution/i);
  assert.ok(turnaroundVideoSettings(veo, registry, 8, "4K").resolutions.includes("4K"));
  const liteVeo = TURNAROUND_VIDEO_MODELS.find((item) => item.label === "Veo 3.1 Lite");
  assert.throws(() => turnaroundVideoSettings(liteVeo, registry, 8, "4K"), /supported resolution/i);
  assert.equal(turnaroundVideoSettings(veo, registry, 4).estimate, 0.32);
  const fullVeo = TURNAROUND_VIDEO_MODELS.find((item) => item.label === "Veo 3.1");
  assert.deepEqual(turnaroundVideoSettings(fullVeo, registry).choices, [8]);
  assert.throws(() => turnaroundVideoSettings(fullVeo, registry, 4), /supported.*duration/i);
  const oldAsset = { assetId: "video", heroAssetId: "hero", sheetAssetId: "sheet", characterSnapshot: "{}", model: "model" };
  assert.deepEqual(parseTurnaroundVideoAsset(oldAsset), oldAsset);
  assert.deepEqual(parseTurnaroundVideoAsset({ ...oldAsset, resolution: "720p" }), { ...oldAsset, resolution: "720p" });
  assert.throws(() => parseTurnaroundVideoAsset({ ...oldAsset, resolution: "" }), /invalid/i);
});

test("storyboard script node exposes its analyzed data without calling a provider during workflow execution", async () => {
  const node = registry["storyboard2/script"];
  const graph = createWorkflowNodes(node.type, registry, { x: 0, y: 0 });
  assert.equal(graph.nodes.length, 1);
  assert.deepEqual(node.outputs, { script: "text", characters: "text", locations: "text" });
  assert.deepEqual(await node.execute({ params: { script: "A robot" } }), { script: "A robot", characters: "", locations: "" });
  const analysis = JSON.stringify({ characters: [{
    name: "Robot", aliases: [], visualDescription: "", evidence: ["Robot"], appearances: [],
  }] });
  assert.deepEqual(await node.execute({ params: { script: "A Robot", analysis } }), {
    script: "A Robot", characters: analysis, locations: "",
  });
  await assert.rejects(() => node.execute({ params: { script: "A bird", analysis } }), /could not be verified/i);
});

test("location review merges sources, approves edits, and rejects stale or invalid results", async () => {
  const script = "Shot 1: ROBOT enters LAB.\nShot 2: ROBOT exits LABORATORY.";
  const analysis = JSON.stringify(normalizeLocationAnalysis({ locations: [
    { name: "LAB", description: "A laboratory", evidence: ["Shot 1: ROBOT enters LAB."],
      appearances: [{ reference: "Shot 1", evidence: "Shot 1: ROBOT enters LAB." }] },
    { name: "LABORATORY", description: "Same place", evidence: ["Shot 2: ROBOT exits LABORATORY."],
      appearances: [{ reference: "Shot 2", evidence: "Shot 2: ROBOT exits LABORATORY." }] },
  ] }, script));
  const review = createLocationReview(script, analysis);
  const [first, second] = review.locations;
  assert.throws(() => approvedLocationOutput(review, script, analysis), /approve at least one/i);
  const merged = mergeReviewedLocations(review, second.id, first.id);
  assert.equal(merged.locations.length, 1);
  assert.deepEqual(merged.locations[0].sourceIndexes, [0, 1]);
  assert.equal(merged.locations[0].approved, false);
  merged.locations[0].approved = true;
  const result = approvedLocationOutput(merged, script, analysis);
  assert.equal(result.locations[0].id, first.id);
  assert.deepEqual(result.locations[0].appearances.map((appearance) => appearance.shotNumber), [1, 2]);
  assert.deepEqual(result.locations[0].evidence, ["Shot 1: ROBOT enters LAB.", "Shot 2: ROBOT exits LABORATORY."]);
  assert.deepEqual(parseLocationReview(JSON.parse(JSON.stringify(merged))), merged);
  assert.throws(() => approvedLocationOutput(merged, `${script} Edited`, analysis), /changed/i);
  assert.throws(() => approvedLocationOutput(merged, script, ""), /changed/i);
  assert.throws(() => parseLocationReview({ ...merged, locations: [] }), /missing source/i);
  assert.throws(() => mergeReviewedLocations(merged, first.id, first.id), /different locations/i);
  assert.throws(() => normalizeLocationAnalysis({ locations: [{
    name: "LAB", description: "", evidence: ["invented"], appearances: [],
  }] }, script), /unverified/i);
  const manual = createLocationReview(script, JSON.stringify({ locations: [] }));
  manual.locations.push({ id: "manual", sourceIndexes: [], name: "Garden", description: "Stone walls", approved: true });
  assert.equal(approvedLocationOutput(manual, script, manual.sourceAnalysis).locations[0].name, "Garden");
  const node = registry["storyboard2/location-review"];
  assert.deepEqual(JSON.parse((await node.execute({ inputs: { script, locations: analysis }, params: { review: merged } })).locations), result);
  const characterAnalysis = JSON.stringify({ characters: [{
    name: "ROBOT", aliases: [], visualDescription: "A yellow robot", evidence: ["ROBOT"], appearances: [],
  }] });
  const characterReview = createCharacterReview(script, characterAnalysis);
  characterReview.characters[0].approved = true;
  const scriptOutput = await registry["storyboard2/script"].execute({ params: { script, analysis: characterAnalysis, locationAnalysis: analysis } });
  assert.equal(scriptOutput.locations, analysis);
  assert.equal(scriptOutput.characters, characterAnalysis);
  assert.equal(approvedCharacterOutput(characterReview, scriptOutput.script, scriptOutput.characters).characters[0].name, "ROBOT");
  const graph = {
    nodes: [
      { id: "script", type: "storyboard2/script", params: { script, locationAnalysis: analysis } },
      { id: "review", type: "storyboard2/location-review", params: { review: merged } },
    ],
    edges: ["script", "locations"].map((handle) => ({
      source: "script", sourceHandle: handle, target: "review", targetHandle: handle,
    })),
  };
  assert.deepEqual(validateWorkflow(graph, ["review"]).filter((issue) => issue.severity === "error"), []);
  const outputs = {};
  await runGraph(graph, { cache: new Map(), targetIds: ["review"], onStatus: () => {},
    onOutput: (id, value) => { outputs[id] = value; } });
  assert.deepEqual(JSON.parse(outputs.review.locations), result);
});

test("location image, sheet and video use approved matching references", async () => {
  const script = "Shot 1: LAB has stone walls.";
  const analysis = JSON.stringify({ locations: [{ name: "LAB", description: "Stone walls",
    evidence: ["LAB has stone walls"], appearances: [] }] });
  const review = createLocationReview(script, analysis);
  review.locations[0].approved = true;
  const nodes = [
    { id: "script", data: { type: "storyboard2/script", params: { script, locationAnalysis: analysis } } },
    { id: "review", data: { type: "storyboard2/location-review", params: { review } } },
    { id: "hero", data: { type: "storyboard2/location-hero", params: { characterId: review.locations[0].id } } },
    { id: "sheet", data: { type: "storyboard2/location-sheet", params: {} } },
    { id: "video", data: { type: "storyboard2/location-video", params: {} } },
  ];
  const edges = [
    { source: "script", sourceHandle: "script", target: "review", targetHandle: "script" },
    { source: "script", sourceHandle: "locations", target: "review", targetHandle: "locations" },
    { source: "review", sourceHandle: "locations", target: "hero", targetHandle: "locations" },
    { source: "hero", sourceHandle: "image", target: "sheet", targetHandle: "hero" },
    { source: "sheet", sourceHandle: "image", target: "video", targetHandle: "sheet" },
  ];
  const [location] = connectedLocationHeroes("hero", nodes, edges);
  assert.match(buildLocationHeroPrompt(location, "watercolor"), /location LAB.*stone walls.*watercolor/i);
  assert.match(buildLocationSheetPrompt(location), /same place.*front view, side view, three-quarter view and back view/i);
  assert.match(buildLocationSheetPrompt(location, ["front", "interior"]), /exactly 2 views.*front view and interior view/i);
  assert.throws(() => buildLocationSheetPrompt(location, ["front"]), /at least two/);
  const snapshot = heroCharacterSnapshot(location);
  const hero = { assetId: "location-image", characterSnapshot: snapshot, model: "gemini-2.5-flash-image", createdAt: 1 };
  const sheet = { assetId: "location-sheet", heroAssetId: hero.assetId, characterSnapshot: snapshot,
    model: "gemini-2.5-flash-image", createdAt: 2 };
  nodes[2].data.params.approvedHero = hero;
  nodes[3].data.params.approvedSheet = sheet;
  assert.equal(connectedLocationSheetSource("sheet", nodes, edges).asset.assetId, hero.assetId);
  assert.equal(connectedLocationVideoSource("video", nodes, edges).sheet.assetId, sheet.assetId);
  const directEdges = [...edges.slice(0, 3), { source: "hero", sourceHandle: "image", target: "video", targetHandle: "sheet" }];
  const directSource = connectedLocationVideoSource("video", nodes, directEdges);
  assert.equal(directSource.asset.assetId, hero.assetId);
  assert.equal(directSource.sheet, null);
  const image = "data:image/png;base64,abcd";
  const graph = {
    nodes: [
      { id: "script", type: "storyboard2/script", params: { script, locationAnalysis: analysis } },
      { id: "review", type: "storyboard2/location-review", params: { review } },
      { id: "hero", type: "storyboard2/location-hero", params: {
        characterId: location.id, approvedHero: hero, resolvedHeroImage: image,
      } },
      { id: "sheet", type: "storyboard2/location-sheet", params: {
        approvedSheet: sheet, sourceHeroAssetId: hero.assetId, sourceHeroSnapshot: snapshot, resolvedSheetImage: image,
      } },
      { id: "preview", type: "output/preview", params: {} },
    ],
    edges: [...edges.slice(0, 4), { source: "sheet", sourceHandle: "image", target: "preview", targetHandle: "media" }],
  };
  assert.deepEqual(validateWorkflow(graph, ["preview"]).filter((issue) => issue.severity === "error"), []);
  const outputs = {};
  await runGraph(graph, { cache: new Map(), targetIds: ["preview"], onStatus: () => {},
    onOutput: (id, value) => { outputs[id] = value; } });
  assert.deepEqual(outputs.preview, { media: image });
  const directGraph = { nodes: [...graph.nodes.slice(0, 3), { id: "video", type: "storyboard2/location-video", params: {} }],
    edges: directEdges };
  assert.deepEqual(validateWorkflow(directGraph, ["video"]).filter((issue) => issue.severity === "error"), []);
  await runGraph(directGraph, { cache: new Map(), targetIds: ["video"], onStatus: () => {} });
  const option = TURNAROUND_VIDEO_MODELS.find((item) => item.label === "Veo 3.1 Fast");
  for (const motion of ["pan", "orbit"]) {
    const prompt = buildLocationVideoPrompt(location, motion, false);
    assert.match(prompt, motion === "pan" ? /camera in one position/i : /orbit around the location/i);
    const request = turnaroundVideoRequestForPrompt(option, registry, prompt, image, "", 8, "1080p");
    assert.equal(buildVeoRequest({ params: request.params }, request.inputs).body.prompt, prompt);
  }
  assert.throws(() => buildLocationVideoPrompt(location, "fly", false), /camera movement/i);
  const savedVideo = { assetId: "video", heroAssetId: hero.assetId, sheetAssetId: sheet.assetId,
    characterSnapshot: snapshot, model: option.id, cameraMotion: "orbit" };
  assert.equal(parseTurnaroundVideoAsset(savedVideo).cameraMotion, "orbit");
  const { sheetAssetId, ...directVideo } = savedVideo;
  assert.deepEqual(parseTurnaroundVideoAsset(directVideo), directVideo);
  assert.throws(() => parseTurnaroundVideoAsset({ ...directVideo, cameraMotion: undefined }), /invalid/i);
  assert.throws(() => parseTurnaroundVideoAsset({ ...savedVideo, cameraMotion: "fly" }), /invalid/i);
  nodes[2].data.params.approvedHero = { ...hero, assetId: "new-image" };
  assert.throws(() => connectedLocationVideoSource("video", nodes, edges), /inactive/i);
  nodes[2].data.params.approvedHero = hero;
  nodes[2].data.params.approvedHero = null;
  assert.throws(() => connectedLocationVideoSource("video", nodes, directEdges), /approve/i);
  nodes[2].data.params.approvedHero = hero;
  review.locations[0].description = "Changed walls";
  assert.throws(() => connectedLocationSheetSource("sheet", nodes, edges), /inactive/i);
  review.locations[0].approved = false;
  assert.throws(() => connectedLocationHeroes("hero", nodes, edges), /approve at least one/i);
});

test("location nodes choose a nearby position without overlapping existing nodes", () => {
  const nodes = [
    { id: "script", position: { x: 100, y: 0 }, measured: { width: 360, height: 500 } },
    { id: "character", position: { x: 600, y: 600 }, measured: { width: 360, height: 500 } },
  ];
  assert.deepEqual(availableStoryboardPosition(nodes, { x: 600, y: 600 }), { x: 1100, y: 600 });
});

test("location image versions preserve older approvals and candidates across generations", () => {
  const asset = (assetId, createdAt) => ({ assetId, characterSnapshot: "location",
    model: "gemini-2.5-flash-image", createdAt });
  const first = asset("first", 1);
  const second = asset("second", 2);
  const third = asset("third", 3);
  const legacy = { approvedHero: first, candidateHero: second };
  assert.deepEqual(locationImageVersions(legacy), [first, second]);
  const history = appendLocationImageVersion(legacy, third);
  const saved = { locationImageVersions: history, approvedHero: first, candidateHero: third };
  assert.deepEqual(locationImageVersions(saved), [first, second, third]);
  assert.deepEqual(locationImageVersions({ ...saved, approvedHero: second }), [first, second, third]);
  assert.deepEqual(locationImageVersions({ ...saved, approvedHero: null }), [first, second, third]);
  assert.deepEqual(locationImageVersions({ candidateHero: first, approvedHero: first }), [first]);
  assert.throws(() => locationImageVersions({ locationImageVersions: "invalid" }), /invalid/i);
  assert.throws(() => locationImageVersions({ locationImageVersions: [null] }), /invalid/i);
  assert.throws(() => locationImageVersions({ locationImageVersions: [first], candidateHero: { ...first, createdAt: 9 } }), /conflicting/i);
});

test("shot breakdown runs from script without analysis and rejects stale or invalid results", async () => {
  const script = "Shot 1: ROBOT enters LAB.";
  const breakdown = { locations: [{ name: "LAB", description: "A laboratory" }], shots: [{
    number: 1, location: "LAB", characters: ["ROBOT"], action: "ROBOT enters the lab",
    shotType: "Wide", cameraMove: "Static", durationSeconds: null,
  }] };
  const params = { sourceScript: script, breakdown };
  assert.deepEqual(savedShotBreakdown(params, script), breakdown);
  const outputs = {};
  const graph = {
    nodes: [
      { id: "script", type: "storyboard2/script", params: { script, analysis: "" } },
      { id: "shots", type: "storyboard2/shot-breakdown", params },
    ],
    edges: [{ source: "script", sourceHandle: "script", target: "shots", targetHandle: "script" }],
  };
  await runGraph(graph, { cache: new Map(), targetIds: ["shots"], onStatus: () => {},
    onOutput: (id, value) => { outputs[id] = value; } });
  assert.deepEqual(JSON.parse(outputs.shots.breakdown), breakdown);
  assert.throws(() => savedShotBreakdown(params, `${script} Edited`), /script changed/i);
  assert.throws(() => normalizeShotBreakdown({ ...breakdown, shots: [breakdown.shots[0], breakdown.shots[0]] }), /duplicate shot number/i);
  assert.throws(() => normalizeShotBreakdown({ ...breakdown, shots: [{ ...breakdown.shots[0], location: "Unknown" }] }), /unknown location/i);
  assert.throws(() => normalizeShotBreakdown({ ...breakdown, shots: [{ ...breakdown.shots[0], durationSeconds: -1 }] }), /invalid duration/i);
  assert.throws(() => verifyNumberedShots(breakdown, `${script}\nShot 2: ROBOT exits.`), /every numbered script shot/i);
  assert.throws(() => verifyNumberedShots(breakdown, `${script}\nShot 1: ROBOT exits.`), /duplicated/i);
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
  assert.match(buildReferenceSheetPrompt(source.character), /front view, side view, three-quarter view, and back view/i);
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

test("existing turnaround nodes use video controls while retaining saved view records", async () => {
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
  assert.deepEqual(registry["storyboard2/turnaround"].outputs, {});
  assert.deepEqual(await registry["storyboard2/turnaround"].execute({ inputs: { sheet: image }, params }), {});
  assert.equal(params.approvedViews.front.assetId, "view-2");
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
  assert.ok(validateWorkflow(graph, ["preview"]).some((issue) => /invalid or incompatible port/i.test(issue.message)));
  graph.edges.pop();
  await runGraph(graph, { cache: new Map(), targetIds: ["turn"], onStatus: () => {},
    onOutput: (id, value) => { outputs[id] = value; } });
  assert.deepEqual(outputs.turn, {});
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
