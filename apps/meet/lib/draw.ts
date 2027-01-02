export type Point = [number, number];
export type Stroke = { id: string; share: string; points: Point[]; by: string; color: string; at: number };
export type Box = { left: number; top: number; width: number; height: number };

const COLORS = ["#ff5c5c", "#ffb020", "#3ddc84", "#4cc2ff", "#c58bff", "#ff7ac6"];
export const FADE_AFTER = 5000;
export const FADE_FOR = 1000;
const MAX_POINTS = 400;
const MAX_STROKES = 200;

export function colorOf(identity: string): string {
  let h = 0;
  for (const c of identity) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return COLORS[h % COLORS.length];
}

export function pictureBox(width: number, height: number, videoWidth: number, videoHeight: number): Box | null {
  if (!width || !height || !videoWidth || !videoHeight) return null;
  const scale = Math.min(width / videoWidth, height / videoHeight);
  const w = videoWidth * scale;
  const h = videoHeight * scale;
  return { left: (width - w) / 2, top: (height - h) / 2, width: w, height: h };
}

export function pointIn(box: Box, x: number, y: number): Point | null {
  const px = (x - box.left) / box.width;
  const py = (y - box.top) / box.height;
  return px < 0 || px > 1 || py < 0 || py > 1 ? null : [Math.round(px * 1e4) / 1e4, Math.round(py * 1e4) / 1e4];
}

export function readStroke(payload: Uint8Array): { id: string; share: string; points: Point[] } | null {
  try {
    const m = JSON.parse(new TextDecoder().decode(payload));
    if (typeof m.id !== "string" || typeof m.share !== "string" || m.id.length > 60 || m.share.length > 60) return null;
    if (!Array.isArray(m.points) || !m.points.length || m.points.length > MAX_POINTS) return null;
    const ok = m.points.every((p: unknown) => Array.isArray(p) && p.length === 2 && p.every((n) => typeof n === "number" && n >= 0 && n <= 1));
    return ok ? { id: m.id, share: m.share, points: m.points } : null;
  } catch {
    return null;
  }
}

export function addStroke(list: Stroke[], from: { identity: string; name?: string }, part: { id: string; share: string; points: Point[] }, now: number): Stroke[] {
  const id = `${from.identity}:${part.id}`;
  const had = list.find((s) => s.id === id);
  if (had) {
    if (had.points.length + part.points.length > MAX_POINTS * 5) return list;
    return list.map((s) => (s === had ? { ...s, points: [...s.points, ...part.points], at: now } : s));
  }
  return [...list, { id, share: part.share, points: part.points, by: from.name || from.identity, color: colorOf(from.identity), at: now }].slice(-MAX_STROKES);
}

export const still = (list: Stroke[], now: number) => list.filter((s) => now - s.at < FADE_AFTER + FADE_FOR);
export const opacityOf = (s: Stroke, now: number) => Math.max(0, Math.min(1, 1 - (now - s.at - FADE_AFTER) / FADE_FOR));
