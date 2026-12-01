import { STORYBOARD_CAMERA_MOVES, STORYBOARD_SHOT_TYPES } from "./StoryboardData";

export type BreakdownLocation = { name: string; description: string };
export type BreakdownShot = {
  number: number;
  location: string;
  characters: string[];
  action: string;
  shotType: string;
  cameraMove: string;
  durationSeconds: number | null;
};
export type ShotBreakdown = { locations: BreakdownLocation[]; shots: BreakdownShot[] };

export const SHOT_BREAKDOWN_SCHEMA = {
  type: "object", additionalProperties: false, required: ["locations", "shots"],
  properties: {
    locations: { type: "array", items: {
      type: "object", additionalProperties: false, required: ["name", "description"],
      properties: { name: { type: "string" }, description: { type: "string" } },
    } },
    shots: { type: "array", items: {
      type: "object", additionalProperties: false,
      required: ["number", "location", "characters", "action", "shotType", "cameraMove", "durationSeconds"],
      properties: {
        number: { type: "integer" }, location: { type: "string" },
        characters: { type: "array", items: { type: "string" } }, action: { type: "string" },
        shotType: { type: "string" }, cameraMove: { type: "string" }, durationSeconds: { type: ["number", "null"] },
      },
    } },
  },
} as const;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function text(value: unknown, field: string, maximum: number, optional = false): string {
  if (typeof value !== "string" || value.length > maximum || (!optional && !value.trim())) {
    throw new Error(`Shot breakdown contains invalid ${field}.`);
  }
  return value.trim();
}

export function normalizeShotBreakdown(value: unknown): ShotBreakdown {
  if (!isRecord(value) || !Array.isArray(value.locations) || value.locations.length > 120
    || !Array.isArray(value.shots) || !value.shots.length || value.shots.length > 120) {
    throw new Error("Shot breakdown has an invalid number of locations or shots.");
  }
  const locations = value.locations.map((location): BreakdownLocation => {
    if (!isRecord(location)) throw new Error("Shot breakdown contains an invalid location.");
    return { name: text(location.name, "location name", 200), description: text(location.description, "location description", 3000, true) };
  });
  const locationNames = new Map<string, string>();
  for (const location of locations) {
    const key = location.name.toLocaleLowerCase();
    if (locationNames.has(key)) throw new Error("Shot breakdown contains duplicate locations.");
    locationNames.set(key, location.name);
  }
  const numbers = new Set<number>();
  const shots = value.shots.map((shot): BreakdownShot => {
    if (!isRecord(shot) || typeof shot.number !== "number" || !Number.isSafeInteger(shot.number)
      || shot.number <= 0 || numbers.has(shot.number)) throw new Error("Shot breakdown contains an invalid or duplicate shot number.");
    numbers.add(shot.number);
    const location = text(shot.location, "shot location", 200, true);
    const knownLocation = location ? locationNames.get(location.toLocaleLowerCase()) : "";
    if (location && !knownLocation) throw new Error(`Shot ${shot.number} references an unknown location.`);
    if (!Array.isArray(shot.characters) || shot.characters.length > 60) throw new Error("Shot breakdown contains invalid characters.");
    const characters = shot.characters.map((name: unknown) => text(name, "character name", 200));
    if (new Set(characters.map((name: string) => name.toLocaleLowerCase())).size !== characters.length) {
      throw new Error(`Shot ${shot.number} contains duplicate characters.`);
    }
    const shotType = text(shot.shotType, "shot type", 100, true);
    const cameraMove = text(shot.cameraMove, "camera movement", 100, true);
    if (shotType && !STORYBOARD_SHOT_TYPES.some((item) => item === shotType)) throw new Error(`Shot ${shot.number} has an unsupported shot type.`);
    if (cameraMove && !STORYBOARD_CAMERA_MOVES.some((item) => item === cameraMove)) throw new Error(`Shot ${shot.number} has an unsupported camera movement.`);
    if (shot.durationSeconds !== null && (typeof shot.durationSeconds !== "number" || !Number.isFinite(shot.durationSeconds)
      || shot.durationSeconds < 0.5 || shot.durationSeconds > 60)) throw new Error(`Shot ${shot.number} has an invalid duration.`);
    return { number: shot.number, location: knownLocation ?? "", characters, action: text(shot.action, "shot action", 4000),
      shotType, cameraMove, durationSeconds: shot.durationSeconds };
  });
  return { locations, shots };
}

export function verifyNumberedShots(breakdown: ShotBreakdown, script: string): void {
  const numbers = script.replace(/\r\n?/g, "\n").split("\n").flatMap((line) => {
    const match = /^\s*(?:#{1,6}\s*)?\*{0,2}shot\s+(\d{1,4})\b(?=\s*(?:[:|.\-—]|$))/i.exec(line);
    return match ? [Number(match[1])] : [];
  });
  if (!numbers.length) return;
  if (new Set(numbers).size !== numbers.length || numbers.length > 120 || numbers.some((number) => number <= 0)) {
    throw new Error("The script's numbered shot headers are duplicated or exceed the supported limit.");
  }
  if (numbers.length !== breakdown.shots.length || numbers.some((number, index) => breakdown.shots[index].number !== number)) {
    throw new Error("The shot breakdown does not contain every numbered script shot in order. Please retry.");
  }
}

export function savedShotBreakdown(params: Record<string, unknown>, script: unknown): ShotBreakdown {
  if (typeof script !== "string" || !script.trim()) throw new Error("Connect a script first.");
  if (!params.breakdown || typeof params.sourceScript !== "string") throw new Error("Generate a shot breakdown first.");
  if (params.sourceScript !== script) throw new Error("The script changed. Generate a new shot breakdown.");
  const breakdown = normalizeShotBreakdown(params.breakdown);
  verifyNumberedShots(breakdown, script);
  return breakdown;
}
