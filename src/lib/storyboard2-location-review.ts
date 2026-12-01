import { parseAppearance, sourceContains, type StoryboardCharacterAppearance } from "./storyboard-character-analysis";

export type LocationCandidate = {
  name: string;
  description: string;
  evidence: string[];
  appearances: StoryboardCharacterAppearance[];
};

export const LOCATION_ANALYSIS_SCHEMA = {
  type: "object", additionalProperties: false, required: ["locations"],
  properties: { locations: { type: "array", items: {
    type: "object", additionalProperties: false, required: ["name", "description", "evidence", "appearances"],
    properties: {
      name: { type: "string" }, description: { type: "string" },
      evidence: { type: "array", items: { type: "string" } },
      appearances: { type: "array", items: {
        type: "object", additionalProperties: false, required: ["reference", "evidence"],
        properties: { reference: { type: "string" }, evidence: { type: "string" } },
      } },
    },
  } } },
} as const;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function normalizeLocationAnalysis(value: unknown, script: string): { locations: LocationCandidate[] } {
  if (!isRecord(value) || !Array.isArray(value.locations) || value.locations.length > 120) {
    throw new Error("Location analysis contains an invalid location list.");
  }
  const names = new Set<string>();
  const locations = value.locations.map((item): LocationCandidate => {
    if (!isRecord(item) || typeof item.name !== "string" || !item.name.trim() || item.name.length > 200
      || typeof item.description !== "string" || item.description.length > 3000
      || !Array.isArray(item.evidence) || !item.evidence.length || item.evidence.length > 12
      || !Array.isArray(item.appearances) || item.appearances.length > 120) {
      throw new Error("Location analysis contains an invalid location.");
    }
    const name = item.name.trim();
    const key = name.toLocaleLowerCase();
    if (names.has(key)) throw new Error("Location analysis contains duplicate names.");
    names.add(key);
    if (!sourceContains(script, name) || item.evidence.some((excerpt: unknown) =>
      typeof excerpt !== "string" || !excerpt.trim() || excerpt.length > 1000 || !sourceContains(script, excerpt))) {
      throw new Error(`Location "${name}" has missing or unverified script evidence.`);
    }
    return {
      name, description: item.description.trim(),
      evidence: item.evidence.map((excerpt: string) => excerpt.trim()),
      appearances: item.appearances.map((appearance: unknown) => parseAppearance(appearance, script)),
    };
  });
  return { locations };
}

export type LocationReviewEntry = {
  id: string;
  sourceIndexes: number[];
  name: string;
  description: string;
  approved: boolean;
};
export type LocationReview = { sourceScript: string; sourceAnalysis: string; locations: LocationReviewEntry[] };

function sourceLocations(script: string, analysis: string): LocationCandidate[] {
  if (!script.trim() || !analysis) throw new Error("Analyze the connected script for locations first.");
  let parsed: unknown;
  try { parsed = JSON.parse(analysis); } catch { throw new Error("The connected location analysis is invalid. Analyze the script again."); }
  return normalizeLocationAnalysis(parsed, script).locations;
}

export function createLocationReview(script: string, analysis: string): LocationReview {
  return {
    sourceScript: script, sourceAnalysis: analysis,
    locations: sourceLocations(script, analysis).map((location, index) => ({
      id: crypto.randomUUID(), sourceIndexes: [index], name: location.name, description: location.description, approved: false,
    })),
  };
}

export function parseLocationReview(value: unknown): LocationReview {
  if (!isRecord(value) || typeof value.sourceScript !== "string" || typeof value.sourceAnalysis !== "string"
    || !Array.isArray(value.locations) || value.locations.length > 120) {
    throw new Error("Location review data is invalid.");
  }
  const source = sourceLocations(value.sourceScript, value.sourceAnalysis);
  const ids = new Set<string>();
  const indexes = new Set<number>();
  const locations = value.locations.map((entry): LocationReviewEntry => {
    if (!isRecord(entry) || typeof entry.id !== "string" || !entry.id || ids.has(entry.id)
      || !Array.isArray(entry.sourceIndexes) || typeof entry.name !== "string" || entry.name.length > 200
      || typeof entry.description !== "string" || entry.description.length > 3000 || typeof entry.approved !== "boolean") {
      throw new Error("Location review data is invalid.");
    }
    ids.add(entry.id);
    const sourceIndexes = entry.sourceIndexes.map((index: unknown) => {
      if (typeof index !== "number" || !Number.isInteger(index) || index < 0 || index >= source.length || indexes.has(index)) {
        throw new Error("Location review has invalid source references.");
      }
      indexes.add(index);
      return index;
    });
    return { id: entry.id, sourceIndexes, name: entry.name, description: entry.description, approved: entry.approved };
  });
  if (indexes.size !== source.length) throw new Error("Location review is missing source locations.");
  return { sourceScript: value.sourceScript, sourceAnalysis: value.sourceAnalysis, locations };
}

export function mergeReviewedLocations(review: LocationReview, sourceId: string, targetId: string): LocationReview {
  const source = review.locations.find((entry) => entry.id === sourceId);
  const target = review.locations.find((entry) => entry.id === targetId);
  if (!source || !target || sourceId === targetId) throw new Error("Choose two different locations to merge.");
  return { ...review, locations: review.locations.filter((entry) => entry.id !== sourceId).map((entry) =>
    entry.id === targetId ? { ...entry, sourceIndexes: [...entry.sourceIndexes, ...source.sourceIndexes], approved: false } : entry) };
}

export function approvedLocationOutput(value: unknown, script: unknown, analysis: unknown) {
  const review = parseLocationReview(value);
  if (script !== review.sourceScript || analysis !== review.sourceAnalysis) {
    throw new Error("The connected script or analysis changed. Refresh the location review before using it.");
  }
  const approved = review.locations.filter((entry) => entry.approved);
  if (!approved.length) throw new Error("Approve at least one location before using this review.");
  if (approved.some((entry) => !entry.name.trim() || !entry.description.trim())) {
    throw new Error("Approved locations need a name and description.");
  }
  if (new Set(approved.map((entry) => entry.name.trim().toLocaleLowerCase())).size !== approved.length) {
    throw new Error("Approved location names must be unique.");
  }
  const source = sourceLocations(review.sourceScript, review.sourceAnalysis);
  return { locations: approved.map((entry) => ({
    id: entry.id, name: entry.name.trim(), description: entry.description.trim(),
    evidence: [...new Set(entry.sourceIndexes.flatMap((index) => source[index].evidence))],
    appearances: entry.sourceIndexes.flatMap((index) => source[index].appearances),
  })) };
}
