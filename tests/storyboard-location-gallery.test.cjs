/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const Module = require("node:module");
const path = require("node:path");
const test = require("node:test");
const ts = require("typescript");
const React = require("react");

for (const extension of [".ts", ".tsx"]) {
  require.extensions[extension] = (module, filename) => {
    module._compile(ts.transpileModule(fs.readFileSync(filename, "utf8"), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
        jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
    }).outputText, filename);
  };
}
const resolve = Module._resolveFilename;
Module._resolveFilename = function (request, ...args) {
  return resolve.call(this, request.startsWith("@/") ? path.join(__dirname, "..", "src", request.slice(2)) : request, ...args);
};
const { createLocationReview } = require("../src/lib/storyboard2-location-review.ts");
const { heroCharacterSnapshot } = require("../src/lib/storyboard2-hero.ts");
const { connectedLocationSheetSource, locationImageVersions, appendLocationImageVersion } = require("../src/lib/storyboard2-location-assets.ts");

test("location gallery approves and deletes individual versions safely", () => {
  const script = "Shot 1: LAB has stone walls.";
  const analysis = JSON.stringify({ locations: [{ name: "LAB", description: "Stone walls",
    evidence: ["LAB has stone walls"], appearances: [] }] });
  const review = createLocationReview(script, analysis);
  review.locations[0].approved = true;
  const character = { id: review.locations[0].id, name: "LAB", aliases: [], visualDescription: "Stone walls" };
  const asset = (assetId, createdAt) => ({ assetId, characterSnapshot: heroCharacterSnapshot(character),
    model: "gemini-2.5-flash-image", createdAt });
  const first = asset("first", 1);
  const second = asset("second", 2);
  const nodes = [
    { id: "script", data: { type: "storyboard2/script", params: { script, locationAnalysis: analysis } } },
    { id: "review", data: { type: "storyboard2/location-review", params: { review } } },
    { id: "image", data: { type: "storyboard2/location-hero", params: {
      characterId: character.id, model: first.model, aspectRatio: "16:9", style: "",
      approvedHero: first, candidateHero: second,
    } } },
    { id: "sheet", data: { type: "storyboard2/location-sheet", params: {} } },
    { id: "preview", data: { type: "output/preview", outputs: { media: "old-image" } } },
  ];
  const edges = [
    { source: "script", sourceHandle: "script", target: "review", targetHandle: "script" },
    { source: "script", sourceHandle: "locations", target: "review", targetHandle: "locations" },
    { source: "review", sourceHandle: "locations", target: "image", targetHandle: "locations" },
    { source: "image", sourceHandle: "image", target: "sheet", targetHandle: "hero" },
    { source: "image", sourceHandle: "image", target: "preview", targetHandle: "media" },
  ];
  nodes.forEach((node, index) => { node.position = { x: index * 500, y: 0 }; });
  const getNode = (id) => nodes.find((node) => node.id === id);
  const flow = { getNode, getNodes: () => nodes, updateNodeData: (id, patch) => Object.assign(getNode(id).data, patch),
    addNodes: (node) => nodes.push(node), addEdges: (edge) => edges.push(edge), fitView: () => {} };
  const state = [];
  let stateIndex = 0;
  let confirm = false;
  const originalWindow = global.window;
  global.window = { confirm: () => confirm, requestAnimationFrame: (callback) => callback() };
  const originalLoad = Module._load;
  Module._load = function (request, ...args) {
    if (request === "react") return { ...React, useEffect: () => {}, useState: (initial) => {
      const index = stateIndex++;
      if (!(index in state)) state[index] = typeof initial === "function" ? initial() : initial;
      return [state[index], (value) => { state[index] = typeof value === "function" ? value(state[index]) : value; }];
    } };
    if (request === "@xyflow/react") return {
      Handle: () => null, Position: { Top: "top", Bottom: "bottom" },
      useEdges: () => edges, useNodesData: (ids) => ids.map(getNode).filter(Boolean), useReactFlow: () => flow,
    };
    return originalLoad.call(this, request, ...args);
  };
  try {
    const component = require("../src/components/StoryboardHeroNode.tsx");
    const render = () => {
      stateIndex = 0;
      return component.default({ id: "image", params: getNode("image").data.params, running: false,
        status: "idle", log: "", generate: async () => {}, loadFile: async () => {}, projectKey: "test", locationMode: true });
    };
    const elements = (tree) => {
      if (!tree || typeof tree !== "object") return [];
      if (Array.isArray(tree)) return tree.flatMap(elements);
      return [tree, ...elements(tree.props?.children)];
    };
    const versionSection = (tree, id) => elements(tree).find((element) => element.type === "section"
      && elements(element).some((item) => item.type === component.HeroPreview && item.props.asset.assetId === id));
    const button = (section) => elements(section).find((element) => element.type === "button");
    let tree = render();
    assert.equal(button(versionSection(tree, "second")).props.disabled, true);
    const preview = elements(versionSection(tree, "second")).find((item) => item.type === component.HeroPreview);
    preview.props.onLoaded("second", true);
    tree = render();
    assert.equal(button(versionSection(tree, "second")).props.disabled, false);
    button(versionSection(tree, "second")).props.onClick();
    assert.equal(getNode("image").data.params.approvedHero.assetId, "first");
    confirm = true;
    button(versionSection(tree, "second")).props.onClick();
    assert.equal(getNode("image").data.params.approvedHero.assetId, "second");
    assert.deepEqual(getNode("image").data.params.locationImageVersions, [first, second]);
    assert.deepEqual(getNode("preview").data.outputs, {});
    tree = render();
    assert.equal(button(versionSection(tree, "second")).props.disabled, true);
    assert.ok(versionSection(tree, "first"));
    const videoButton = elements(tree).find((element) => element.type === "button"
      && element.props.children === "Add / open 360° location video");
    assert.ok(videoButton);
    videoButton.props.onClick();
    const videoNode = nodes.find((node) => node.data.type === "storyboard2/location-video");
    assert.ok(videoNode);
    assert.ok(edges.some((edge) => edge.source === "image" && edge.target === videoNode.id && edge.targetHandle === "sheet"));
    videoButton.props.onClick();
    assert.equal(nodes.filter((node) => node.data.type === "storyboard2/location-video").length, 1);
    const videoComponent = require("../src/components/StoryboardTurnaroundVideoNode.tsx").default;
    const option = require("../src/lib/storyboard2-turnaround-video.ts").TURNAROUND_VIDEO_MODELS.find((item) => item.label === "Veo 3.1 Fast");
    videoNode.data.params.videoModel = option.id;
    stateIndex = 0;
    const videoTree = videoComponent({ id: videoNode.id, params: videoNode.data.params, running: false,
      log: "", generate: async () => {}, loadFile: async () => {}, projectKey: "test", locationMode: true });
    const generateVideo = elements(videoTree).find((element) => element.type === "button"
      && element.props.children === "Generate location video");
    assert.ok(generateVideo);
    assert.equal(generateVideo.props.disabled, false);
    review.locations[0].description = "Changed walls";
    tree = render();
    assert.equal(button(versionSection(tree, "second")).props.disabled, true);
    review.locations[0].description = "Stone walls";
    tree = render();
    const deleteButton = (section) => elements(section).find((element) => element.type === "button"
      && element.props.children === "Delete version");
    confirm = false;
    deleteButton(versionSection(tree, "first")).props.onClick();
    assert.deepEqual(getNode("image").data.params.locationImageVersions, [first, second]);
    confirm = true;
    deleteButton(versionSection(tree, "first")).props.onClick();
    assert.deepEqual(getNode("image").data.params.locationImageVersions, [second]);
    assert.equal(getNode("image").data.params.approvedHero.assetId, "second");
    tree = render();
    assert.equal(versionSection(tree, "first"), undefined);
    getNode("preview").data.outputs = { media: "approved-image" };
    assert.equal(connectedLocationSheetSource("sheet", nodes, edges).asset.assetId, "second");
    deleteButton(versionSection(tree, "second")).props.onClick();
    assert.deepEqual(getNode("image").data.params.locationImageVersions, []);
    assert.equal(getNode("image").data.params.approvedHero, null);
    assert.equal(getNode("image").data.params.candidateHero, null);
    assert.deepEqual(getNode("preview").data.outputs, {});
    assert.throws(() => connectedLocationSheetSource("sheet", nodes, edges), /approve/i);
    assert.equal(versionSection(render(), "second"), undefined);

    getNode("image").data.params = { characterId: character.id, approvedHero: first, candidateHero: second };
    tree = render();
    deleteButton(versionSection(tree, "second")).props.onClick();
    assert.deepEqual(getNode("image").data.params.locationImageVersions, [first]);
    assert.equal(getNode("image").data.params.candidateHero, null);
    assert.equal(versionSection(render(), "second"), undefined);
    const restored = JSON.parse(JSON.stringify(getNode("image").data.params));
    assert.deepEqual(locationImageVersions(restored), [first]);
    assert.deepEqual(appendLocationImageVersion(restored, asset("third", 3)), [first, asset("third", 3)]);
  } finally {
    Module._load = originalLoad;
    global.window = originalWindow;
  }
});
