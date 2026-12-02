import { NextResponse } from "next/server";
import { STORYBOARD_SCRIPT_MAX_CHARACTERS } from "../../../../lib/StoryboardData";
import { requestStoryboardGemini, STORYBOARD_CLOUD_PROVIDERS } from "../../../../lib/storyboard-cloud-gemini";
import { LOCATION_DESCRIPTION_INSTRUCTIONS, splitLocationDescription } from "../../../../lib/storyboard2-location-description";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export async function POST(request: Request) {
  let payload: unknown;
  try { payload = await request.json(); }
  catch { return NextResponse.json({ error: "Request body must be valid JSON." }, { status: 400 }); }
  if (!isRecord(payload) || typeof payload.script !== "string" || !payload.script.trim()
    || payload.script.length > STORYBOARD_SCRIPT_MAX_CHARACTERS
    || typeof payload.locationName !== "string" || !payload.locationName.trim() || payload.locationName.length > 200
    || (payload.storyboardNote !== undefined && (typeof payload.storyboardNote !== "string" || payload.storyboardNote.length > 1000))) {
    return NextResponse.json({ error: "Provide a valid script, location name, and optional storyboard note." }, { status: 400 });
  }
  const provider = STORYBOARD_CLOUD_PROVIDERS.find((item) => Boolean(process.env[item.keyName]));
  const key = provider && process.env[provider.keyName];
  if (!provider || !key) return NextResponse.json({ error: "Set ATLASCLOUD_API_KEY or GEMINI_API_KEY before generating a location description." }, { status: 500 });
  const source = `Location name: ${JSON.stringify(payload.locationName.trim())}\n\nSCRIPT\n${payload.script}`
    + (typeof payload.storyboardNote === "string" && payload.storyboardNote.trim()
      ? `\n\nSTORYBOARD NOTE\n${payload.storyboardNote.trim()}` : "");
  try {
    const result = await requestStoryboardGemini(source, provider.url, key, provider.name, LOCATION_DESCRIPTION_INSTRUCTIONS,
      { type: "object", additionalProperties: false, required: ["result"], properties: { result: { type: "string" } } }, 8192);
    if (!isRecord(result)) throw new Error("The provider returned an invalid location description.");
    return NextResponse.json({ ...splitLocationDescription(result.result), provider: provider.name });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown error.";
    console.error(`${provider.name} location description failed:`, message);
    return NextResponse.json({ error: `Location description failed: ${message}` }, { status: 502 });
  }
}
