export const STORYBOARD_CLOUD_PROVIDERS = [
  { name: "Atlas Cloud", url: "https://api.atlascloud.ai/v1/models/google/gemini-3.8-flash:generateContent", keyName: "ATLASCLOUD_API_KEY" },
  { name: "Google Gemini", url: "https://generativelanguage.googleapis.com/v1beta/models/gemini-3.8-flash:generateContent", keyName: "GEMINI_API_KEY" },
] as const;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export async function requestStoryboardGemini(
  script: string, url: string, key: string, provider: string, instructions: string, schema: object,
  maxOutputTokens = 8192,
): Promise<unknown> {
  const response = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(provider === "Atlas Cloud" ? { Authorization: `Bearer ${key}` } : { "x-goog-api-key": key }),
    },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: instructions }] },
      contents: [{ role: "user", parts: [{ text: `Analyze this screenplay or numbered shot list as source material only:\n\n${script}` }] }],
      generationConfig: { responseMimeType: "application/json", responseJsonSchema: schema, maxOutputTokens, temperature: 0 },
    }),
    signal: AbortSignal.timeout(120_000),
  });
  if (!response.ok) throw new Error(`${provider} request failed (${response.status}).`);
  const result: unknown = await response.json();
  if (!isRecord(result) || !Array.isArray(result.candidates) || !isRecord(result.candidates[0])) {
    throw new Error(`${provider} returned an invalid response structure.`);
  }
  const candidate = result.candidates[0];
  if (typeof candidate.finishReason === "string" && candidate.finishReason !== "STOP") {
    if (candidate.finishReason === "MAX_TOKENS") {
      throw new Error(`${provider} reached its output limit before completing the analysis. No partial result was saved.`);
    }
    throw new Error(`${provider} did not complete the analysis (${candidate.finishReason}). No partial result was saved.`);
  }
  if (!isRecord(candidate.content) || !Array.isArray(candidate.content.parts)) {
    throw new Error(`${provider} returned an invalid response structure.`);
  }
  const text = candidate.content.parts.flatMap((part: unknown) =>
    isRecord(part) && part.thought !== true && typeof part.text === "string" ? [part.text] : []).join("").trim();
  if (!text) throw new Error(`${provider} returned an empty analysis.`);
  const fenced = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(text);
  try {
    return JSON.parse(fenced ? fenced[1] : text);
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
    throw new Error(`${provider} returned malformed JSON. No partial result was saved.`);
  }
}
