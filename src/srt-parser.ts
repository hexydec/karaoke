import type { Cue } from './types';

export function parseSRT(text: string): Cue[] {
  const blocks = text.trim().split(/\r?\n\r?\n/);
  return blocks.map(parseBlock).filter((c): c is Cue => c !== null);
}

function parseBlock(block: string): Cue | null {
  const lines = block.trim().split(/\r?\n/);
  if (lines.length < 3) return null;

  const id = parseInt(lines[0].trim(), 10);
  if (isNaN(id)) return null;

  const timeParts = lines[1].split(' --> ');
  if (timeParts.length !== 2) return null;

  const start = parseTimestamp(timeParts[0].trim());
  const end = parseTimestamp(timeParts[1].trim());
  if (isNaN(start) || isNaN(end)) return null;

  const textLines = lines.slice(2).filter(l => l.trim() !== '');
  if (textLines.length === 0) return null;

  return { id, start, end, lines: textLines };
}

function parseTimestamp(ts: string): number {
  // Accept both comma and dot as millisecond separator
  const match = ts.match(/^(\d{2}):(\d{2}):(\d{2})[,.](\d{3})$/);
  if (!match) return NaN;
  const h = parseInt(match[1], 10);
  const m = parseInt(match[2], 10);
  const s = parseInt(match[3], 10);
  const ms = parseInt(match[4], 10);
  return h * 3600 + m * 60 + s + ms / 1000;
}
