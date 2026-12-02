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

test("first storyboard creates linked branches and conditions their generated image nodes", () => {
  const script = "ROBOT enters LAB.";
  const analysis = JSON.stringify({ characters: [{ name: "ROBOT", aliases: [], visualDescription: "Yellow robot",
    evidence: ["ROBOT"], appearances: [] }] });
  const locationAnalysis = JSON.stringify({ locations: [{ name: "LAB", description: "Stone walls",
    evidence: ["LAB"], appearances: [] }] });
  const nodes = [
    { id: "script", position: { x: 0, y: 0 }, data: { type: "storyboard2/script", params: { script, analysis, locationAnalysis } } },
    { id: "first", position: { x: 0, y: 500 }, data: { type: "storyboard2/storyboard-sheet", params: { stage: "first" } } },
    { id: "image", position: { x: 0, y: 1000 }, data: { type: "storyboard2/storyboard-image", params: {
      stage: "first", sourceScript: script,
      asset: { assetId: "first-image", characterSnapshot: "storyboard-sheet", model: "gemini-2.5-flash-image", createdAt: 1 },
    } } },
  ];
  const edges = [
    { source: "script", sourceHandle: "script", target: "first", targetHandle: "script" },
    { source: "first", sourceHandle: "result", target: "image", targetHandle: "storyboard" },
  ];
  const getNode = (id) => nodes.find((node) => node.id === id);
  const flow = {
    getNode, getNodes: () => nodes, addNodes: (node) => nodes.push(node),
    addEdges: (added) => edges.push(...(Array.isArray(added) ? added : [added])),
    updateNodeData: (id, patch) => Object.assign(getNode(id).data, patch), fitView: () => {},
  };
  const originalLoad = Module._load;
  const originalWindow = global.window;
  global.window = { requestAnimationFrame: (callback) => callback(), confirm: () => true };
  Module._load = function (request, ...args) {
    if (request === "react") return { ...React, useEffect: () => {}, useState: (initial) => [initial, () => {}] };
    if (request === "@xyflow/react") return {
      Handle: () => null, Position: { Top: "top", Bottom: "bottom" }, useEdges: () => edges,
      useNodesData: (ids) => Array.isArray(ids) ? ids.map(getNode).filter(Boolean) : getNode(ids),
      useReactFlow: () => flow,
    };
    return originalLoad.call(this, request, ...args);
  };
  const elements = (tree) => !tree || typeof tree !== "object" ? []
    : Array.isArray(tree) ? tree.flatMap(elements) : [tree, ...elements(tree.props?.children)];
  const click = (tree, label) => {
    const button = elements(tree).find((element) => element.type === "button"
      && [element.props.children].flat().join("") === label);
    assert.ok(button, label);
    button.props.onClick();
  };
  try {
    const { StoryboardSheetImageNode } = require("../src/components/StoryboardSheetNode.tsx");
    const imageTree = () => StoryboardSheetImageNode({ id: "image", params: getNode("image").data.params,
      loadFile: async () => {}, projectKey: "test", running: false, onAnalyze: () => {} });
    click(imageTree(), "Add / open characters");
    click(imageTree(), "Add / open locations");
    click(imageTree(), "Add / open updated storyboard");
    const character = nodes.find((node) => node.data.type === "storyboard2/character-review");
    const location = nodes.find((node) => node.data.type === "storyboard2/location-review");
    const updated = nodes.find((node) => node.data.params.stage === "updated");
    for (const target of [character, location, updated]) {
      assert.ok(edges.some((edge) => edge.source === "image" && edge.target === target.id && edge.targetHandle === "storyboard"));
      assert.ok(edges.some((edge) => edge.source === "script" && edge.target === target.id && edge.targetHandle === "script"));
    }
    assert.equal(updated.data.params.model, "gemini-3.1-flash-image");
    character.data.params.review.characters[0].approved = true;
    location.data.params.review.locations[0].approved = true;
    const CharacterReview = require("../src/components/StoryboardCharacterReviewNode.tsx").default;
    const LocationReview = require("../src/components/StoryboardLocationReviewNode.tsx").default;
    click(CharacterReview({ id: character.id, params: character.data.params, outputs: {}, running: false, log: "" }), "Add / open character sheet");
    let requested;
    location.data.params.review.locations[0].assumptions = "dimensions; lighting";
    const locationReviewTree = LocationReview({ id: location.id, params: location.data.params, outputs: {}, running: false, log: "",
      generateDescription: async (...args) => { requested = args; } });
    click(locationReviewTree, "Generate location description");
    assert.deepEqual(requested, [location.id, location.data.params.review.locations[0].id]);
    assert.ok(elements(locationReviewTree).some((item) => item.props?.children?.includes?.("The model chose these details; check them against the description: ")));
    click(locationReviewTree, "Add / open location image");
    for (const type of ["storyboard2/hero", "storyboard2/location-hero"]) {
      const target = nodes.find((node) => node.data.type === type);
      assert.equal(target.data.params.firstStoryboardRequired, true);
      assert.ok(edges.some((edge) => edge.source === "image" && edge.target === target.id && edge.targetHandle === "storyboard"));
    }
    const hero = nodes.find((node) => node.data.type === "storyboard2/hero");
    const locationImage = nodes.find((node) => node.data.type === "storyboard2/location-hero");
    assert.equal(hero.data.params.aspectRatio, "16:9");
    const HeroNode = require("../src/components/StoryboardHeroNode.tsx").default;
    const locationTree = () => HeroNode({ id: locationImage.id, params: locationImage.data.params, running: false,
      status: "idle", log: "", generate: async () => {}, loadFile: async () => {}, projectKey: "test", locationMode: true });
    const checkbox = elements(locationTree()).find((element) => element.type === "input" && element.props.type === "checkbox");
    assert.equal(checkbox.props.checked, false);
    checkbox.props.onChange({ target: { checked: true } });
    assert.equal(locationImage.data.params.includeTopView, true);
    assert.equal(elements(locationTree()).find((element) => element.type === "input" && element.props.type === "checkbox").props.checked, true);
    const { heroCharacterSnapshot } = require("../src/lib/storyboard2-hero.ts");
    const { approvedCharacterOutput } = require("../src/lib/storyboard2-character-review.ts");
    const approvedCharacter = approvedCharacterOutput(character.data.params.review, script, analysis).characters[0];
    hero.data.params.approvedHero = { assetId: "direct-sheet", characterSnapshot: heroCharacterSnapshot(approvedCharacter),
      model: "gemini-2.5-flash-image", createdAt: 1, layout: "character-sheet" };
    const heroTree = HeroNode({ id: hero.id, params: hero.data.params, running: false,
      status: "idle", log: "", generate: async () => {}, loadFile: async () => {}, projectKey: "test" });
    click(heroTree, "Add / open turnaround video");
    assert.ok(edges.some((edge) => edge.source === hero.id && edge.targetHandle === "sheet"
      && getNode(edge.target)?.data.type === "storyboard2/turnaround-video"));
    click(imageTree(), "Add / open characters");
    assert.equal(nodes.filter((node) => node.data.type === "storyboard2/character-review").length, 1);
  } finally {
    Module._load = originalLoad;
    global.window = originalWindow;
  }
});
