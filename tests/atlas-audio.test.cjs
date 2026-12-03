/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const ts = require("typescript");
const Module = require("node:module");

require.extensions[".ts"] = (module, filename) => {
  module._compile(ts.transpileModule(fs.readFileSync(filename, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText, filename);
};
const { ATLAS_AUDIO_MODELS, audioRequest, validateAtlasAudioRequest, workflowAudioAssetId } = require(path.join(__dirname, "..", "src", "lib", "atlas-audio.ts"));
const { executeAtlasAudio, pollAtlasAudio } = require("../src/lib/atlas-audio-client.ts");
const { readWorkflowAudioJob, writeWorkflowAudioJob } = require("../src/lib/atlas-audio-job-storage.ts");
const originalResolve = Module._resolveFilename;
Module._resolveFilename = function (request, ...args) {
  return originalResolve.call(this, request.startsWith("@/") ? path.join(__dirname, "..", "src", request.slice(2)) : request, ...args);
};
const { POST } = require("../src/app/api/atlas/wan/route.ts");
Module._resolveFilename = originalResolve;

test("accepts supported sound, music and voice requests", () => {
  assert.deepEqual(validateAtlasAudioRequest({ model: ATLAS_AUDIO_MODELS.effects, prompt: "Rain", duration: 30, loop: true }), []);
  assert.deepEqual(validateAtlasAudioRequest({ model: ATLAS_AUDIO_MODELS.music, prompt: "A quiet song", custom: false, instrumental: true }), []);
  assert.deepEqual(validateAtlasAudioRequest({ model: ATLAS_AUDIO_MODELS.music, prompt: "[Verse]\nWords", custom: true, style: "cinematic", duration: 120 }), []);
  assert.deepEqual(validateAtlasAudioRequest({ model: ATLAS_AUDIO_MODELS.music, custom: true, instrumental: true }), []);
  assert.deepEqual(validateAtlasAudioRequest({ model: ATLAS_AUDIO_MODELS.voice, text: "Welcome", format: "mp3", sample_rate: 24000 }), []);
});

test("rejects unsupported, invalid or silently ignored audio parameters", () => {
  assert.ok(validateAtlasAudioRequest({ model: "other", prompt: "test" }).length);
  assert.ok(validateAtlasAudioRequest({ model: ATLAS_AUDIO_MODELS.effects, prompt: " ", duration: 31 }).length >= 2);
  assert.ok(validateAtlasAudioRequest({ model: ATLAS_AUDIO_MODELS.effects, prompt: "x", loop: "false" }).length);
  assert.ok(validateAtlasAudioRequest({ model: ATLAS_AUDIO_MODELS.music, custom: false, prompt: "song", duration: 60 }).length);
  assert.ok(validateAtlasAudioRequest({ model: ATLAS_AUDIO_MODELS.music, custom: true, instrumental: false, prompt: "" }).length);
  assert.ok(validateAtlasAudioRequest({ model: ATLAS_AUDIO_MODELS.voice, text: "x", references: [] }).length);
  assert.ok(validateAtlasAudioRequest({ model: ATLAS_AUDIO_MODELS.voice, text: "x", sample_rate: "24000" }).length);
});

test("audio proxy validates before submitting and reports ambiguous submissions", async () => {
  const previousKey = process.env.ATLASCLOUD_API_KEY;
  const previousFetch = global.fetch;
  process.env.ATLASCLOUD_API_KEY = "test-key";
  let calls = 0;
  const request = (body) => new Request("http://localhost/api/atlas/wan", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ action: "audio_generate", body }),
  });

  try {
    global.fetch = async (url, options) => {
      calls++;
      assert.equal(url, "https://api.atlascloud.ai/api/v1/model/generateAudio");
      assert.deepEqual(JSON.parse(options.body), { model: ATLAS_AUDIO_MODELS.music, prompt: "song" });
      assert.equal(options.headers.Authorization, "Bearer test-key");
      return Response.json({ data: { id: "job-1", status: "processing" } });
    };
    const invalid = await POST(request({ model: ATLAS_AUDIO_MODELS.music, prompt: "" }));
    assert.equal(invalid.status, 400);
    assert.equal(calls, 0);
    const submitted = await POST(request({ model: ATLAS_AUDIO_MODELS.music, prompt: "song" }));
    assert.deepEqual(await submitted.json(), { predictionId: "job-1", status: "processing" });
    assert.equal(calls, 1);
    global.fetch = async () => { calls++; throw new Error("network error"); };
    const ambiguous = await POST(request({ model: ATLAS_AUDIO_MODELS.music, prompt: "song" }));
    assert.equal(ambiguous.status, 502);
    assert.match((await ambiguous.json()).error, /may still be billed.*do not retry automatically/i);
    assert.equal(calls, 2);
    global.fetch = async () => Response.json({ message: "Upstream error test-key" }, { status: 503 });
    const unavailable = await POST(request({ model: ATLAS_AUDIO_MODELS.music, prompt: "song" }));
    const unavailableError = (await unavailable.json()).error;
    assert.match(unavailableError, /may still be billed/);
    assert.doesNotMatch(unavailableError, /test-key/);
  } finally {
    global.fetch = previousFetch;
    if (previousKey === undefined) delete process.env.ATLASCLOUD_API_KEY;
    else process.env.ATLASCLOUD_API_KEY = previousKey;
  }
});

test("music requests distinguish inspiration from custom lyrics and validate duration", () => {
  assert.deepEqual(audioRequest("effects", { prompt: "rain", duration: "5", loop: true }), {
    model: ATLAS_AUDIO_MODELS.effects, prompt: "rain", duration: 5, loop: true, output_format: "mp3",
  });
  assert.deepEqual(audioRequest("voice", { prompt: "Welcome" }), {
    model: ATLAS_AUDIO_MODELS.voice, text: "Welcome", format: "mp3",
  });
  assert.deepEqual(audioRequest("music", { prompt: "soft piano", duration: 120 }), {
    model: ATLAS_AUDIO_MODELS.music, prompt: "soft piano", custom: false, instrumental: false,
  });
  assert.deepEqual(audioRequest("music", { prompt: "words", custom: true, style: "pop", title: "Song", duration: "30" }), {
    model: ATLAS_AUDIO_MODELS.music, prompt: "words", custom: true, instrumental: false,
    style: "pop", title: "Song", duration: 30,
  });
  assert.throws(() => audioRequest("effects", { prompt: "rain", duration: "31" }), /duration/);
});

test("audio workflow preserves both tracks and retains job ID before polling", async () => {
  const previousFetch = global.fetch;
  const updates = [];
  const requests = [];
  try {
    global.fetch = async (url, options) => {
      requests.push([url, options?.method ?? "GET"]);
      if (options?.method === "POST") return Response.json({ predictionId: "job-22", status: "processing" });
      assert.equal(updates.at(-1).prediction_id, "job-22");
      return Response.json({ data: { status: "completed", outputs: [
        "https://cdn.example.com/one.mp3", "https://cdn.example.com/two.mp3",
      ] } });
    };
    const outputs = await executeAtlasAudio("music", {
      inputs: {}, params: { prompt: "cinematic", custom: false }, log: () => {},
      updateParams: (patch) => updates.push(patch),
    });
    assert.deepEqual(outputs, { audio: "https://cdn.example.com/one.mp3", audio_2: "https://cdn.example.com/two.mp3" });
    assert.deepEqual(updates[0], { submission_uncertain: true, prediction_id: "", last_status: "submitting" });
    assert.deepEqual(requests.map((entry) => entry[1]), ["POST", "GET"]);
    assert.deepEqual(updates.at(-1).last_audio_urls, Object.values(outputs));
    assert.equal(updates.at(-1).last_status, "saving");
  } finally { global.fetch = previousFetch; }
});

test("unfinished or uncertain workflow jobs cannot automatically submit again", async () => {
  const previousFetch = global.fetch;
  try {
    global.fetch = async () => { throw new Error("Unexpected request"); };
    const ctx = { inputs: {}, log: () => {}, params: { prompt: "rain", submission_uncertain: true } };
    await assert.rejects(executeAtlasAudio("effects", ctx), /uncertain submission/i);
    ctx.params = { prompt: "rain", prediction_id: "job-1", last_status: "checking" };
    await assert.rejects(executeAtlasAudio("effects", ctx), /Resume checking/);
    ctx.params.last_status = "saving";
    await assert.rejects(executeAtlasAudio("effects", ctx), /Resume checking/);
  } finally { global.fetch = previousFetch; }
});

test("workflow audio assets distinguish jobs and reject invalid IDs", () => {
  const asset = workflowAudioAssetId("workflow", "node", "audio", "job-1");
  assert.notEqual(asset, workflowAudioAssetId("workflow", "node", "audio", "job-2"));
  assert.notEqual(asset, workflowAudioAssetId("workflow", "node", "audio_2", "job-1"));
  assert.throws(() => workflowAudioAssetId("workflow", "node", "audio", ""), /valid Atlas job ID/);
});

test("workflow job recovery stays project-scoped and surfaces storage failures", () => {
  const previousWindow = global.window;
  const records = new Map();
  global.window = { localStorage: {
    getItem: (key) => records.get(key) ?? null,
    setItem: (key, value) => records.set(key, value),
  } };
  try {
    writeWorkflowAudioJob("project-a", "workflow", "node", { prediction_id: "job-1", last_status: "checking" });
    writeWorkflowAudioJob("project-a", "workflow", "node", { last_status: "saving" });
    assert.deepEqual(readWorkflowAudioJob("project-a", "workflow", "node"), { prediction_id: "job-1", last_status: "saving" });
    assert.equal(readWorkflowAudioJob("project-b", "workflow", "node"), null);
    global.window.localStorage.setItem = () => { throw new Error("storage full"); };
    assert.throws(() => writeWorkflowAudioJob("project-a", "workflow", "node", { last_status: "completed" }), /storage full/);
  } finally { global.window = previousWindow; }
});

test("recovery storage failure prevents submission and preserves a submitted job ID", async () => {
  const previousFetch = global.fetch;
  let requests = 0;
  try {
    global.fetch = async () => { requests++; return Response.json({ predictionId: "job-42" }); };
    const ctx = { inputs: {}, params: { prompt: "rain" }, log: () => {},
      updateParams: () => { throw new Error("storage full"); } };
    await assert.rejects(executeAtlasAudio("effects", ctx), /Nothing was submitted/);
    assert.equal(requests, 0);
    ctx.updateParams = (patch) => { if (patch.prediction_id) throw new Error("storage full"); };
    await assert.rejects(executeAtlasAudio("effects", ctx), /job-42.*Write down the ID/);
    assert.equal(requests, 1);
  } finally { global.fetch = previousFetch; }
});

test("checking an existing job does not submit again and rejects invalid output", async () => {
  const previousFetch = global.fetch;
  let calls = 0;
  try {
    global.fetch = async (_url, options) => {
      calls++;
      assert.notEqual(options?.method, "POST");
      return Response.json({ data: { status: "completed", outputs: ["not-a-url"] } });
    };
    await assert.rejects(pollAtlasAudio("job-1", { onPrediction: () => {}, onStatus: () => {} }), /without valid audio URLs/);
    assert.equal(calls, 1);
  } finally { global.fetch = previousFetch; }
});
