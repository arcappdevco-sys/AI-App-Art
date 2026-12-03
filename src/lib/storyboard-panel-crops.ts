export type PanelRect = { id: string; x: number; y: number; width: number; height: number };

type Band = { start: number; end: number };

function bands(values: boolean[], minimum: number): Band[] {
  const result: Band[] = [];
  let start = -1;
  for (let index = 0; index <= values.length; index += 1) {
    if (index < values.length && values[index]) {
      if (start < 0) start = index;
    } else if (start >= 0) {
      if (index - start >= minimum) result.push({ start, end: index });
      start = -1;
    }
  }
  return result;
}

export function detectStoryboardPanels(image: Pick<ImageData, "data" | "width" | "height">): Omit<PanelRect, "id">[] {
  const { width, height, data } = image;
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 40 || height < 40
    || data.length !== width * height * 4) throw new Error("The storyboard image has invalid dimensions.");
  const whiteColumns = new Array<number>(width).fill(0);
  const whiteRows = new Array<number>(height).fill(0);
  const darkRows = new Array<number>(height).fill(0);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const index = (y * width + x) * 4;
      const alpha = data[index + 3] / 255;
      const red = data[index] * alpha + 255 * (1 - alpha);
      const green = data[index + 1] * alpha + 255 * (1 - alpha);
      const blue = data[index + 2] * alpha + 255 * (1 - alpha);
      if (red >= 235 && green >= 235 && blue >= 235) {
        whiteColumns[x] += 1;
        whiteRows[y] += 1;
      }
      if (red < 70 && green < 70 && blue < 70) darkRows[y] += 1;
    }
  }
  const gutters = bands(whiteColumns.map((count) => count / height >= 0.8), Math.max(2, Math.floor(width * 0.003)));
  const columns: Band[] = [];
  let last = 0;
  for (const gutter of gutters) {
    if (gutter.start - last >= width * 0.06) columns.push({ start: last, end: gutter.start });
    last = gutter.end;
  }
  if (width - last >= width * 0.06) columns.push({ start: last, end: width });
  if (!columns.length || columns.length > 10) return [];

  const whiteNear = (y: number, direction: -1 | 1) => {
    for (let offset = 1; offset <= 4; offset += 1) {
      const row = y + offset * direction;
      if (row < 0 || row >= height || whiteRows[row] / width >= 0.65) return true;
    }
    return false;
  };
  const lines = bands(darkRows.map((count) => count / width >= 0.65), 1);
  const rows: Band[] = [];
  let top: number | null = null;
  for (const line of lines) {
    if (top === null && whiteNear(line.start, -1)) top = line.start;
    if (top !== null && line.end - top >= height * 0.07 && whiteNear(line.end - 1, 1)) {
      rows.push({ start: top, end: line.end });
      top = null;
    }
  }
  if (!rows.length || rows.length * columns.length > 40) return [];
  return rows.flatMap((row) => columns.map((column) => ({
    x: column.start, y: row.start, width: column.end - column.start, height: row.end - row.start,
  })));
}

export function parsePanelRects(value: unknown, width: number, height: number): PanelRect[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > 40) throw new Error("The saved panel crops are invalid.");
  const ids = new Set<string>();
  return value.map((item) => {
    if (typeof item !== "object" || item === null || Array.isArray(item)) throw new Error("A saved panel crop is invalid.");
    const rect = item as Record<string, unknown>;
    if (typeof rect.id !== "string" || !rect.id || ids.has(rect.id)
      || typeof rect.x !== "number" || !Number.isInteger(rect.x)
      || typeof rect.y !== "number" || !Number.isInteger(rect.y)
      || typeof rect.width !== "number" || !Number.isInteger(rect.width)
      || typeof rect.height !== "number" || !Number.isInteger(rect.height)
      || rect.x < 0 || rect.y < 0 || rect.width < 1 || rect.height < 1
      || rect.x + rect.width > width || rect.y + rect.height > height) {
      throw new Error("A saved panel crop is outside the storyboard image.");
    }
    ids.add(rect.id);
    return { id: rect.id, x: rect.x, y: rect.y, width: rect.width, height: rect.height };
  });
}
