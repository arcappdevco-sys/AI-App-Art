import {
  normalizeStoryboardCharacterAnalysis,
  type StoryboardCharacterCandidate,
} from "./storyboard-character-analysis";

export type CharacterReviewEntry = {
  id: string;
  sourceIndex: number;
  name: string;
  aliases: string;
  visualDescription: string;
  approved: boolean;
};

export type CharacterReview = {
  sourceScript: string;
  sourceAnalysis: string;
  characters: CharacterReviewEntry[];
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function sourceCharacters(script: string, analysis: string): StoryboardCharacterCandidate[] {
  if (!script.trim() || !analysis) throw new Error("Analyze the connected script first.");
  let parsed: unknown;
  try {
    parsed = JSON.parse(analysis);
  } catch {
    throw new Error("The connected character analysis is invalid. Analyze the script again.");
  }
  return normalizeStoryboardCharacterAnalysis(parsed, script).characters;
}

export function createCharacterReview(script: string, analysis: string): CharacterReview {
  const characters = sourceCharacters(script, analysis);
  return {
    sourceScript: script,
    sourceAnalysis: analysis,
    characters: characters.map((character, sourceIndex) => ({
      id: crypto.randomUUID(),
      sourceIndex,
      name: character.name,
      aliases: character.aliases.join(", "),
      visualDescription: character.visualDescription,
      approved: false,
    })),
  };
}

export function parseCharacterReview(value: unknown): CharacterReview {
  if (!isRecord(value) || typeof value.sourceScript !== "string"
    || typeof value.sourceAnalysis !== "string" || !Array.isArray(value.characters)) {
    throw new Error("Character review data is invalid. Refresh it from the script.");
  }
  const source = sourceCharacters(value.sourceScript, value.sourceAnalysis);
  if (value.characters.length !== source.length) throw new Error("Character review data is incomplete. Refresh it from the script.");
  const ids = new Set<string>();
  const indexes = new Set<number>();
  const characters = value.characters.map((entry): CharacterReviewEntry => {
    if (!isRecord(entry) || typeof entry.id !== "string" || !entry.id
      || typeof entry.sourceIndex !== "number" || !Number.isInteger(entry.sourceIndex)
      || entry.sourceIndex < 0 || entry.sourceIndex >= source.length
      || typeof entry.name !== "string" || entry.name.length > 200
      || typeof entry.aliases !== "string" || entry.aliases.length > 3000
      || typeof entry.visualDescription !== "string" || entry.visualDescription.length > 3000
      || typeof entry.approved !== "boolean" || ids.has(entry.id) || indexes.has(entry.sourceIndex)) {
      throw new Error("Character review data is invalid. Refresh it from the script.");
    }
    ids.add(entry.id);
    indexes.add(entry.sourceIndex);
    return {
      id: entry.id,
      sourceIndex: entry.sourceIndex,
      name: entry.name,
      aliases: entry.aliases,
      visualDescription: entry.visualDescription,
      approved: entry.approved,
    };
  });
  return { sourceScript: value.sourceScript, sourceAnalysis: value.sourceAnalysis, characters };
}

export function updateReviewedCharacter(
  review: CharacterReview,
  id: string,
  patch: Partial<Pick<CharacterReviewEntry, "name" | "aliases" | "visualDescription">>,
): CharacterReview {
  return {
    ...review,
    characters: review.characters.map((character) => character.id === id
      ? { ...character, ...patch, approved: false } : character),
  };
}

export function approvedCharacterOutput(
  value: unknown,
  script: unknown,
  analysis: unknown,
): { characters: (StoryboardCharacterCandidate & { id: string })[] } {
  const review = parseCharacterReview(value);
  if (script !== review.sourceScript || analysis !== review.sourceAnalysis) {
    throw new Error("The connected script or analysis changed. Refresh the character review before using it.");
  }
  const approved = review.characters.filter((character) => character.approved);
  if (!approved.length) throw new Error("Approve at least one character before using this review.");
  if (approved.some((character) => !character.name.trim() || !character.visualDescription.trim())) {
    throw new Error("Approved characters need a name and visual description.");
  }
  if (new Set(approved.map((character) => character.name.trim().toLocaleLowerCase())).size !== approved.length) {
    throw new Error("Approved character names must be unique.");
  }
  const source = sourceCharacters(review.sourceScript, review.sourceAnalysis);
  return {
    characters: approved.map((character) => ({
      ...source[character.sourceIndex],
      id: character.id,
      name: character.name.trim(),
      aliases: character.aliases.split(",").map((alias) => alias.trim()).filter(Boolean),
      visualDescription: character.visualDescription.trim(),
    })),
  };
}
