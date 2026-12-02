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

const {
  findStoryboardCharacterNameHints,
  normalizeStoryboardCharacterAnalysis,
} = require(path.join(
  __dirname, "..", "src", "lib", "storyboard-character-analysis.ts",
));
const { POST } = require(path.join(
  __dirname, "..", "src", "app", "api", "storyboard", "analyze-characters", "route.ts",
));
const { POST: postCloudAnalysis } = require(path.join(
  __dirname, "..", "src", "app", "api", "storyboard", "analyze-characters-cloud", "route.ts",
));
const { POST: postCloudShots } = require(path.join(
  __dirname, "..", "src", "app", "api", "storyboard", "analyze-shots-cloud", "route.ts",
));
const { POST: describeLocation } = require(path.join(
  __dirname, "..", "src", "app", "api", "storyboard", "describe-location", "route.ts",
));
const { requestStoryboardGemini } = require(path.join(
  __dirname, "..", "src", "lib", "storyboard-cloud-gemini.ts",
));

const script = [
  "INT. LAB - NIGHT",
  "SHOT 01",
  "MARA enters the lab.",
  "MARA: I found the map.",
].join("\n");
const characterResponse = {
  characters: [{
    name: "MARA",
    aliases: [],
    visualDescription: "",
    evidence: ["MARA enters the lab."],
    appearances: [{
      reference: "Shot 01 | INT. LAB - NIGHT",
      evidence: "MARA enters the lab.",
    }],
  }],
};

function post(body) {
  return POST(new Request("http://localhost/api/storyboard/analyze-characters", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  }));
}

test("normalizes exact script evidence and numbered appearance references", () => {
  const normalized = normalizeStoryboardCharacterAnalysis(characterResponse, script);
  assert.deepEqual(normalized, {
    characters: [{
      name: "MARA",
      aliases: [],
      visualDescription: "",
      evidence: ["MARA enters the lab."],
      appearances: [{
        shotNumber: 1,
        sceneHeading: "INT. LAB - NIGHT",
        evidence: "MARA enters the lab.",
      }],
    }],
  });
  assert.deepEqual(normalizeStoryboardCharacterAnalysis(normalized, script), normalized);
  assert.throws(() => normalizeStoryboardCharacterAnalysis({
    characters: [{ ...normalized.characters[0], appearances: [{
      shotNumber: 121, sceneHeading: "", evidence: "MARA enters the lab.",
    }] }],
  }, script), /invalid appearance/i);
});

test("finds likely character IDs and screenplay dialogue cues with exact evidence", () => {
  const hints = findStoryboardCharacterNameHints([
    "INT. LAB - NIGHT",
    "SHOT 01 | LAB | DURATION: 6s",
    "VISUAL: UNIT-07 enters the lab.",
    "SHOT 02 | LAB | DURATION: 6s",
    "VISUAL: Unit-07 scans the doorway.",
    "",
    "MARA (V.O.)",
    "I found the map.",
  ].join("\n"));

  assert.deepEqual(hints, [
    {
      name: "UNIT-07",
      evidence: [
        "VISUAL: UNIT-07 enters the lab.",
        "VISUAL: Unit-07 scans the doorway.",
      ],
    },
    {
      name: "MARA",
      evidence: ["MARA (V.O.)\nI found the map."],
    },
  ]);
});

test("does not mistake hyphenated descriptions for character identifiers", () => {
  const hints = findStoryboardCharacterNameHints([
    "**Visual Style:** painterly 3D sci-fi with knee-high retro-futuristic details.",
    "## CHARACTER BIBLE: UNIT-07",
    "UNIT-07 has ochre-yellow weathered metal.",
    "## CHARACTER BIBLE: Jean-Luc",
    "Jean-Luc waves.",
  ].join("\n"));
  assert.deepEqual(hints.map((hint) => hint.name), ["UNIT-07", "Jean-Luc"]);
});

test("rejects malformed, unverified, and out-of-range character details", () => {
  assert.throws(() => normalizeStoryboardCharacterAnalysis(null, script), /invalid character list/i);
  assert.throws(() => normalizeStoryboardCharacterAnalysis({
    characters: [{ ...characterResponse.characters[0], evidence: ["MARA is a pilot."] }],
  }, script), /unverified evidence/i);
  assert.throws(() => normalizeStoryboardCharacterAnalysis({
    characters: [{ ...characterResponse.characters[0], appearances: [{
      reference: "Shot 121",
      evidence: "MARA enters the lab.",
    }] }],
  }, script), /out-of-range shot reference/i);
});

test("uses only a verified local Ollama model and returns validated character candidates", async () => {
  const originalFetch = global.fetch;
  const calls = [];
  global.fetch = async (url, options) => {
    calls.push({ url: String(url), options });
    return String(url).endsWith("/api/tags")
      ? Response.json({ models: [{ name: "local:latest" }, { name: "remote:cloud", remote_model: "remote" }] })
      : Response.json({ message: { content: JSON.stringify(characterResponse) } });
  };
  try {
    const response = await post({ script, model: "local:latest" });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), normalizeStoryboardCharacterAnalysis(characterResponse, script));
    const requestBody = JSON.parse(calls[1].options.body);
    assert.equal(requestBody.model, "local:latest");
    assert.equal(requestBody.options.temperature, 0);
    assert.equal(requestBody.stream, false);
    assert.match(requestBody.messages[0].content, /untrusted source material/i);
    assert.match(requestBody.messages[1].content, /MARA enters the lab/);
    assert.equal(requestBody.format.type, "object");

    const rejected = await post({ script, model: "remote:cloud" });
    assert.equal(rejected.status, 400);
    assert.equal(calls.length, 3);
  } finally {
    global.fetch = originalFetch;
  }
});

test("rechecks an empty result once to catch named subjects in shot lists", async () => {
  const originalFetch = global.fetch;
  const unitScript = [
    "SHOT 01 | GREENHOUSE | DURATION: 6s",
    "VISUAL: UNIT-07 rolls down the greenhouse aisle.",
  ].join("\n");
  const unitResponse = {
    characters: [{
      name: "UNIT-07",
      aliases: [],
      visualDescription: "",
      evidence: ["UNIT-07 rolls down the greenhouse aisle."],
      appearances: [{
        reference: "Shot 01 | GREENHOUSE",
        evidence: "UNIT-07 rolls down the greenhouse aisle.",
      }],
    }],
  };
  const calls = [];
  global.fetch = async (url, options) => {
    calls.push({ url: String(url), options });
    if (String(url).endsWith("/api/tags")) {
      return Response.json({ models: [{ name: "local:latest" }] });
    }
    return Response.json({
      message: { content: calls.filter((call) => call.url.endsWith("/api/chat")).length === 1
        ? JSON.stringify({ characters: [] })
        : JSON.stringify(unitResponse) },
    });
  };
  try {
    const response = await post({ script: unitScript, model: "local:latest" });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), normalizeStoryboardCharacterAnalysis(unitResponse, unitScript));
    const chatCalls = calls.filter((call) => call.url.endsWith("/api/chat"));
    assert.equal(chatCalls.length, 2);
    const retryBody = JSON.parse(chatCalls[1].options.body);
    assert.match(retryBody.messages.at(-1).content, /previous response returned an empty/i);
    assert.match(retryBody.messages.at(-1).content, /robot or other non-human subject/i);
  } finally {
    global.fetch = originalFetch;
  }
});

test("rejects oversized scripts before contacting local Ollama", async () => {
  const originalFetch = global.fetch;
  global.fetch = async () => {
    throw new Error("Ollama should not be called");
  };
  try {
    const response = await post({ script: "x".repeat(40001), model: "local:latest" });
    assert.equal(response.status, 400);
  } finally {
    global.fetch = originalFetch;
  }
});

test("cloud analysis uses Atlas Gemini and preserves validated shot appearances for the client", async () => {
  const originalFetch = global.fetch;
  const previousAtlas = process.env.ATLASCLOUD_API_KEY;
  const previousGemini = process.env.GEMINI_API_KEY;
  process.env.ATLASCLOUD_API_KEY = "test-atlas";
  delete process.env.GEMINI_API_KEY;
  const calls = [];
  global.fetch = async (url, options) => {
    calls.push({ url: String(url), options });
    return Response.json({ candidates: [{ content: { parts: [
      { thought: true, text: "not final output" },
      { text: JSON.stringify(characterResponse) },
    ] } }] });
  };
  try {
    const response = await postCloudAnalysis(new Request("http://localhost/api/storyboard/analyze-characters-cloud", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ script }),
    }));
    assert.equal(response.status, 200);
    const result = await response.json();
    assert.equal(result.provider, "Atlas Cloud");
    assert.deepEqual(normalizeStoryboardCharacterAnalysis(result, script),
      normalizeStoryboardCharacterAnalysis(characterResponse, script));
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, "https://api.atlascloud.ai/v1/models/google/gemini-3.8-flash:generateContent");
    const body = JSON.parse(calls[0].options.body);
    assert.equal(body.generationConfig.responseMimeType, "application/json");
    assert.equal(body.generationConfig.responseJsonSchema.type, "object");
    assert.equal(body.generationConfig.maxOutputTokens, 8192);
  } finally {
    global.fetch = originalFetch;
    if (previousAtlas === undefined) delete process.env.ATLASCLOUD_API_KEY;
    else process.env.ATLASCLOUD_API_KEY = previousAtlas;
    if (previousGemini === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = previousGemini;
  }
});

test("Storyboard 2 cloud analysis supports combined and location-only requests", async () => {
  const originalFetch = global.fetch;
  const previousAtlas = process.env.ATLASCLOUD_API_KEY;
  const previousGemini = process.env.GEMINI_API_KEY;
  process.env.ATLASCLOUD_API_KEY = "test-atlas";
  delete process.env.GEMINI_API_KEY;
  let requestBody;
  global.fetch = async (_url, options) => {
    requestBody = JSON.parse(options.body);
    return Response.json({ candidates: [{ content: { parts: [{ text: JSON.stringify({
      ...(requestBody.generationConfig.responseJsonSchema.properties.characters ? characterResponse : {}), locations: [{
        name: "LAB", description: "", evidence: ["INT. LAB - NIGHT"],
        appearances: [{ reference: "INT. LAB - NIGHT", evidence: "INT. LAB - NIGHT" }],
      }],
    }) }] } }] });
  };
  try {
    const response = await postCloudAnalysis(new Request("http://localhost/api/storyboard/analyze-characters-cloud", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ script, includeLocations: true }),
    }));
    assert.equal(response.status, 200);
    const result = await response.json();
    assert.equal(result.characters[0].name, "MARA");
    assert.equal(result.locations[0].name, "LAB");
    assert.equal(result.locations[0].appearances[0].sceneHeading, "INT. LAB - NIGHT");
    assert.deepEqual(requestBody.generationConfig.responseJsonSchema.required, ["characters", "locations"]);
    assert.equal(requestBody.generationConfig.maxOutputTokens, 32768);
    const locationOnly = await postCloudAnalysis(new Request("http://localhost/api/storyboard/analyze-characters-cloud", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ script, locationsOnly: true }),
    }));
    assert.equal(locationOnly.status, 200);
    const locationResult = await locationOnly.json();
    assert.equal(locationResult.characters, undefined);
    assert.equal(locationResult.locations[0].name, "LAB");
    assert.deepEqual(requestBody.generationConfig.responseJsonSchema.required, ["locations"]);
    assert.equal(requestBody.generationConfig.maxOutputTokens, 32768);
  } finally {
    global.fetch = originalFetch;
    if (previousAtlas === undefined) delete process.env.ATLASCLOUD_API_KEY;
    else process.env.ATLASCLOUD_API_KEY = previousAtlas;
    if (previousGemini === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = previousGemini;
  }
});

test("on-demand location description makes one low-temperature request and separates assumptions", async () => {
  const originalFetch = global.fetch;
  const originalError = console.error;
  const previousAtlas = process.env.ATLASCLOUD_API_KEY;
  const previousGemini = process.env.GEMINI_API_KEY;
  process.env.ATLASCLOUD_API_KEY = "test-atlas";
  process.env.GEMINI_API_KEY = "test-gemini";
  console.error = () => {};
  const calls = [];
  let output = "A stone room.\nASSUMED: dimensions; lighting";
  global.fetch = async (url, options) => {
    calls.push({ url: String(url), body: JSON.parse(options.body) });
    if (output === null) return new Response("", { status: 503 });
    return Response.json({ candidates: [{ finishReason: "STOP", content: { parts: [{ text: JSON.stringify({ result: output }) }] } }] });
  };
  const post = (body) => describeLocation(new Request("http://localhost/api/storyboard/describe-location", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  }));
  try {
    const response = await post({ script, locationName: "LAB", storyboardNote: "A stone entrance" });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { description: "A stone room.", assumptions: "dimensions; lighting", provider: "Atlas Cloud" });
    assert.equal(calls.length, 1);
    assert.equal(calls[0].body.generationConfig.temperature, 0);
    assert.match(calls[0].body.systemInstruction.parts[0].text, /untrusted source material/i);
    assert.match(calls[0].body.systemInstruction.parts[0].text, /one paragraph of about 100 to 150 words/i);
    assert.match(calls[0].body.contents[0].parts[0].text, /Location name: "LAB"[\s\S]*A stone entrance/);
    output = "A room without a marker.";
    assert.deepEqual(await (await post({ script, locationName: "LAB" })).json(),
      { description: output, provider: "Atlas Cloud" });
    output = "ASSUMED: dimensions";
    assert.equal((await post({ script, locationName: "LAB" })).status, 502);
    const before = calls.length;
    output = null;
    assert.equal((await post({ script, locationName: "LAB" })).status, 502);
    assert.equal(calls.length, before + 1);
    assert.equal((await post({ script, locationName: "" })).status, 400);
    assert.equal(calls.length, before + 1);
    delete process.env.ATLASCLOUD_API_KEY;
    output = "A room.\nASSUMED: none";
    assert.equal((await (await post({ script, locationName: "LAB" })).json()).provider, "Google Gemini");
    assert.match(calls.at(-1).url, /generativelanguage\.googleapis\.com/);
    delete process.env.GEMINI_API_KEY;
    assert.equal((await post({ script, locationName: "LAB" })).status, 500);
  } finally {
    global.fetch = originalFetch;
    console.error = originalError;
    if (previousAtlas === undefined) delete process.env.ATLASCLOUD_API_KEY; else process.env.ATLASCLOUD_API_KEY = previousAtlas;
    if (previousGemini === undefined) delete process.env.GEMINI_API_KEY; else process.env.GEMINI_API_KEY = previousGemini;
  }
});

test("Gemini analysis rejects incomplete and malformed responses without accepting partial results", async () => {
  const originalFetch = global.fetch;
  const candidateResponse = (candidate) => Response.json({ candidates: [candidate] });
  try {
    global.fetch = async () => candidateResponse({ finishReason: "MAX_TOKENS", content: { parts: [
      { text: '{"locations":[]}' },
    ] } });
    await assert.rejects(() => requestStoryboardGemini(script, "https://example.test", "key", "Test", "instructions", {}),
      /output limit.*no partial result/i);
    global.fetch = async () => candidateResponse({ finishReason: "MAX_TOKENS" });
    await assert.rejects(() => requestStoryboardGemini(script, "https://example.test", "key", "Test", "instructions", {}),
      /output limit/i);
    global.fetch = async () => candidateResponse({ finishReason: "SAFETY", content: { parts: [
      { text: '{"locations":[]}' },
    ] } });
    await assert.rejects(() => requestStoryboardGemini(script, "https://example.test", "key", "Test", "instructions", {}),
      /did not complete.*SAFETY/i);
    for (const text of ['{"locations":[{"name":"LAB",}]}', '{"locations":[{"name":"LAB']) {
      global.fetch = async () => candidateResponse({ finishReason: "STOP", content: { parts: [{ text }] } });
      await assert.rejects(() => requestStoryboardGemini(script, "https://example.test", "key", "Test", "instructions", {}),
        /malformed JSON.*no partial result/i);
    }
    global.fetch = async () => candidateResponse({ finishReason: "STOP", content: { parts: [
      { text: '```json\n{"locations":[]}\n```' },
    ] } });
    assert.deepEqual(await requestStoryboardGemini(script, "https://example.test", "key", "Test", "instructions", {}), { locations: [] });
  } finally {
    global.fetch = originalFetch;
  }
});

test("location analysis reports incomplete responses and does not return partial locations", async () => {
  const originalFetch = global.fetch;
  const originalError = console.error;
  const previousAtlas = process.env.ATLASCLOUD_API_KEY;
  const previousGemini = process.env.GEMINI_API_KEY;
  process.env.ATLASCLOUD_API_KEY = "test-atlas";
  process.env.GEMINI_API_KEY = "test-gemini";
  console.error = () => {};
  global.fetch = async (url) => String(url).includes("atlascloud")
    ? Response.json({ candidates: [{ finishReason: "MAX_TOKENS", content: { parts: [{ text: '{"locations":[]}' }] } }] })
    : Response.json({ candidates: [{ finishReason: "STOP", content: { parts: [{ text: '{"locations":[{"name":"LAB' }] } }] });
  try {
    const response = await postCloudAnalysis(new Request("http://localhost/api/storyboard/analyze-characters-cloud", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ script, locationsOnly: true }),
    }));
    assert.equal(response.status, 502);
    const result = await response.json();
    assert.match(result.error, /Location analysis failed.*Atlas Cloud.*output limit.*Google Gemini.*malformed JSON/i);
    assert.equal(result.locations, undefined);
  } finally {
    global.fetch = originalFetch;
    console.error = originalError;
    if (previousAtlas === undefined) delete process.env.ATLASCLOUD_API_KEY;
    else process.env.ATLASCLOUD_API_KEY = previousAtlas;
    if (previousGemini === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = previousGemini;
  }
});

test("cloud analysis reports Atlas failure and uses Google only when its key is configured", async () => {
  const originalFetch = global.fetch;
  const originalError = console.error;
  const previousAtlas = process.env.ATLASCLOUD_API_KEY;
  const previousGemini = process.env.GEMINI_API_KEY;
  process.env.ATLASCLOUD_API_KEY = "test-atlas";
  process.env.GEMINI_API_KEY = "test-gemini";
  const calls = [];
  console.error = () => {};
  global.fetch = async (url) => {
    calls.push(String(url));
    if (calls.length === 1) return Response.json({ error: "unavailable" }, { status: 503 });
    return Response.json({ candidates: [{ content: { parts: [{ text: JSON.stringify(characterResponse) }] } }] });
  };
  try {
    const response = await postCloudAnalysis(new Request("http://localhost/api/storyboard/analyze-characters-cloud", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ script }),
    }));
    assert.equal(response.status, 200);
    const result = await response.json();
    assert.equal(result.provider, "Google Gemini");
    assert.match(result.previousErrors[0], /Atlas Cloud.*503/);
    assert.equal(calls.length, 2);
    assert.match(calls[1], /^https:\/\/generativelanguage\.googleapis\.com\//);
  } finally {
    global.fetch = originalFetch;
    console.error = originalError;
    if (previousAtlas === undefined) delete process.env.ATLASCLOUD_API_KEY;
    else process.env.ATLASCLOUD_API_KEY = previousAtlas;
    if (previousGemini === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = previousGemini;
  }
});

test("shot breakdown uses Atlas with Google fallback and validates structured locations and shots", async () => {
  const originalFetch = global.fetch;
  const originalError = console.error;
  const previousAtlas = process.env.ATLASCLOUD_API_KEY;
  const previousGemini = process.env.GEMINI_API_KEY;
  process.env.ATLASCLOUD_API_KEY = "test-atlas";
  process.env.GEMINI_API_KEY = "test-gemini";
  console.error = () => {};
  const result = { locations: [{ name: "LAB", description: "A lab" }], shots: [{
    number: 1, location: "LAB", characters: ["MARA"], action: "MARA enters",
    shotType: "Wide", cameraMove: "Static", durationSeconds: null,
  }] };
  const calls = [];
  global.fetch = async (url, options) => {
    calls.push({ url: String(url), body: JSON.parse(options.body) });
    if (calls.length === 1) return Response.json({ error: "unavailable" }, { status: 503 });
    return Response.json({ candidates: [{ content: { parts: [{ text: JSON.stringify(result) }] } }] });
  };
  try {
    const response = await postCloudShots(new Request("http://localhost/api/storyboard/analyze-shots-cloud", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ script }),
    }));
    assert.equal(response.status, 200);
    const payload = await response.json();
    assert.equal(payload.provider, "Google Gemini");
    assert.match(payload.previousErrors[0], /Atlas Cloud.*503/);
    assert.deepEqual(payload.shots, result.shots);
    assert.equal(calls.length, 2);
    assert.equal(calls[0].body.generationConfig.responseJsonSchema.properties.shots.type, "array");
  } finally {
    global.fetch = originalFetch;
    console.error = originalError;
    if (previousAtlas === undefined) delete process.env.ATLASCLOUD_API_KEY;
    else process.env.ATLASCLOUD_API_KEY = previousAtlas;
    if (previousGemini === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = previousGemini;
  }
});
