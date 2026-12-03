/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const Module = require("node:module");
const path = require("node:path");
const test = require("node:test");
const ts = require("typescript");

require.extensions[".ts"] = (module, filename) => {
  module._compile(ts.transpileModule(fs.readFileSync(filename, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText, filename);
};

test("project references use the selected folder and do not fall back to another browser asset", async () => {
  const originalLoad = Module._load;
  const projectFile = { name: "project.png" };
  const browserFile = { name: "browser.png" };
  let projectMissing = false;
  let browserReads = 0;
  Module._load = function (request, ...args) {
    if (request === "./project-folder-storage") return {
      readProjectMediaAssetFile: async () => {
        if (projectMissing) throw new Error("Project media is missing");
        return projectFile;
      },
    };
    if (request === "./project-media-storage") return {
      loadProjectMediaFile: async () => { browserReads += 1; return browserFile; },
    };
    if (request === "./StoryboardImages") return { storyboardReferenceImageDataUrl: async () => "" };
    return originalLoad.call(this, request, ...args);
  };
  try {
    const { loadCharacterReferenceFile } = require(path.join(__dirname, "..", "src", "lib", "project-character-reference.ts"));
    const project = { handle: {}, projectId: "project-a" };
    assert.equal(await loadCharacterReferenceFile("asset", project), projectFile);
    projectMissing = true;
    await assert.rejects(loadCharacterReferenceFile("asset", project), /Project media is missing/);
    assert.equal(browserReads, 0);
    assert.equal(await loadCharacterReferenceFile("asset", null), browserFile);
  } finally {
    Module._load = originalLoad;
  }
});
