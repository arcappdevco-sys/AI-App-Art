export function storyboardConnectionCompatible(
  sourceType: string, sourceHandle: string, targetType: string, targetHandle: string,
) {
  if (!targetType.startsWith("storyboard2/")) return true;
  const sourceIs = (types: string[], handle: string) => types.includes(sourceType) && sourceHandle === handle;
  switch (targetType) {
    case "storyboard2/shot-breakdown":
    case "storyboard2/character-review":
    case "storyboard2/location-review":
      if (targetHandle === "storyboard") return sourceIs(["storyboard2/storyboard-image"], "image");
      return sourceIs(["storyboard2/script"], targetHandle);
    case "storyboard2/storyboard":
      return sourceIs(["storyboard2/shot-breakdown"], "breakdown");
    case "storyboard2/shot":
      return sourceIs(["storyboard2/storyboard"], "shots");
    case "storyboard2/storyboard-sheet":
      if (targetHandle === "script") return sourceIs(["storyboard2/script"], "script");
      if (targetHandle === "storyboard") return sourceIs(["storyboard2/storyboard-image"], "image");
      return sourceIs(["storyboard2/hero", "storyboard2/reference-sheet", "storyboard2/location-hero", "storyboard2/location-sheet"], "image");
    case "storyboard2/storyboard-image":
      return sourceIs(["storyboard2/storyboard-sheet"], "result");
    case "storyboard2/panel-splitter":
      return sourceIs(["storyboard2/storyboard-image"], "image");
    case "storyboard2/hero":
      return targetHandle === "storyboard" ? sourceIs(["storyboard2/storyboard-image"], "image")
        : sourceIs(["storyboard2/character-review"], "characters");
    case "storyboard2/location-hero":
      return targetHandle === "storyboard" ? sourceIs(["storyboard2/storyboard-image"], "image")
        : sourceIs(["storyboard2/location-review"], "locations");
    case "storyboard2/reference-sheet":
      return sourceIs(["storyboard2/hero"], "image");
    case "storyboard2/location-sheet":
      return sourceIs(["storyboard2/location-hero"], "image");
    case "storyboard2/turnaround":
    case "storyboard2/turnaround-video":
      return sourceIs(["storyboard2/hero", "storyboard2/reference-sheet"], "image");
    case "storyboard2/location-video":
      return sourceIs(["storyboard2/location-hero", "storyboard2/location-sheet"], "image");
    default:
      return false;
  }
}
