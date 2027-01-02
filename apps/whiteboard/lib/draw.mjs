import { createHash, randomInt } from "node:crypto";
import { generateKeyBetween } from "fractional-indexing";
import { layout } from "./layout.mjs";

export class DrawError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

export const COLORS = {
  yellow: ["#ffec99", "#f08c00"],
  pink: ["#ffc9c9", "#e03131"],
  red: ["#ffc9c9", "#e03131"],
  green: ["#b2f2bb", "#2f9e44"],
  blue: ["#a5d8ff", "#1971c2"],
  purple: ["#d0bfff", "#6741d9"],
  orange: ["#ffd8a8", "#e8590c"],
  gray: ["#e9ecef", "#495057"],
  white: ["#ffffff", "#1e1e1e"],
  none: ["transparent", "#1e1e1e"],
};
export const TYPES = ["box", "note", "ellipse", "diamond", "text", "line"];
export const LAYOUTS = ["down", "right", "mind", "grid"];

const MAX_ITEMS = 400;
const MAX_LINKS = 800;
const MAX_BOARD = 20_000;
const MAX_TEXT = 2000;
const MAX_AT = 1_000_000;
const INK = "#1e1e1e";
const LINE = 1.25;
const PAD = 28;
const HEAD = 44;
const SHAPE = { box: "rectangle", note: "rectangle", ellipse: "ellipse", diamond: "diamond", text: "text", line: "line" };
const FIT = { ellipse: Math.SQRT2, diamond: 2 };
const NAME = /^[^\u0000-\u001f/*>]{1,80}$/;

const hash = (...parts) => createHash("sha256").update(JSON.stringify(parts)).digest("hex").slice(0, 20);
const fail = (message) => { throw new DrawError(message); };

function charWidth(c) {
  const code = c.codePointAt(0);
  if (code > 0x2e7f) return 1.1;
  if (/[ijl.,:;'|!()[\]tfr ]/.test(c)) return 0.38;
  if (/[mwMW@%]/.test(c)) return 0.9;
  return /[A-Z0-9]/.test(c) ? 0.68 : 0.58;
}

const lineWidth = (line, size) => [...line].reduce((n, c) => n + charWidth(c), 0) * size;

export function wrap(text, width, size) {
  const out = [];
  for (const para of text.split("\n")) {
    let line = "";
    for (const word of para.split(" ")) {
      const joined = line ? `${line} ${word}` : word;
      if (lineWidth(joined, size) <= width) {
        line = joined;
        continue;
      }
      if (line) out.push(line);
      line = "";
      for (const c of word) {
        if (line && lineWidth(line + c, size) > width) {
          out.push(line);
          line = "";
        }
        line += c;
      }
    }
    out.push(line);
  }
  return out.join("\n");
}

function measure(text, size) {
  const lines = text.split("\n");
  return { w: Math.ceil(Math.max(...lines.map((l) => lineWidth(l, size)))), h: Math.ceil(lines.length * size * LINE) };
}

function fit(type, text, w, h) {
  const k = FIT[type] ?? 1;
  let size = 20;
  if (type === "note") {
    const side = w ?? 200;
    while (size > 14 && measure(wrap(text, side - 24, size), size).h > (h ?? side) - 24) size -= 2;
  }
  const inner = type === "note" ? (w ?? 200) - 24 : w ? Math.max(20, w / k - 20) : type === "diamond" ? 150 : 240;
  const lines = wrap(text, inner, size);
  const m = text ? measure(lines, size) : { w: 0, h: 0 };
  const least = type === "note" ? [200, 200] : [140, 64];
  return {
    lines, size, tw: m.w, th: m.h,
    w: Math.round(w ?? Math.max(least[0], m.w * k + 36)),
    h: Math.round(Math.max(h ?? least[1], m.h * k + 24)),
  };
}

function textField(v, what, max = MAX_TEXT) {
  if (v === undefined || v === null) return undefined;
  if (typeof v !== "string" && typeof v !== "number") fail(`${what} must be text`);
  const t = String(v).replace(/\r\n?/g, "\n").replace(/[\u0000-\u0009\u000b-\u001f]/g, " ").trim();
  if (t.length > max) fail(`${what} is longer than ${max} characters`);
  return t;
}

function numberField(v, what, min, max) {
  if (v === undefined || v === null) return undefined;
  if (typeof v !== "number" || !Number.isFinite(v) || v < min || v > max) fail(`${what} must be a number from ${min} to ${max}`);
  return v;
}

function oneOf(v, what, list) {
  if (v === undefined || v === null) return undefined;
  if (!list.includes(v)) fail(`${what} must be one of: ${list.join(", ")}`);
  return v;
}

function nameField(v, what) {
  const t = textField(v, what, 80);
  if (t === undefined) return undefined;
  if (!NAME.test(t)) fail(`${what} must be 1 to 80 characters without / * or >`);
  return t;
}

function listField(v, what, max) {
  if (v === undefined || v === null) return [];
  if (!Array.isArray(v)) fail(`${what} must be a list`);
  if (v.length > max) fail(`At most ${max} ${what} at a time`);
  return v;
}

function readInput(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) fail("Send an object");
  const known = ["area", "title", "items", "links", "remove", "layout", "people"];
  const extra = Object.keys(raw).find((k) => !known.includes(k));
  if (extra) fail(`Unknown field "${extra}". Use: ${known.join(", ")}`);
  const items = listField(raw.items, "items", MAX_ITEMS).map((i, n) => {
    if (!i || typeof i !== "object") fail(`items[${n}] must be an object`);
    const at = `items[${n}]`;
    const points = i.points === undefined ? undefined : listField(i.points, `${at}.points`, 2000).map((p) => {
      if (!Array.isArray(p) || p.length !== 2) fail(`${at}.points must be a list of [x, y]`);
      return [numberField(p[0], `${at}.points x`, -MAX_AT, MAX_AT) ?? 0, numberField(p[1], `${at}.points y`, -MAX_AT, MAX_AT) ?? 0];
    });
    if (points && points.length < 2) fail(`${at}.points needs at least two points`);
    if (typeof i.id !== "string" || !i.id || i.id.length > 200) fail(`${at} needs an id`);
    return {
      id: i.id, points,
      type: oneOf(i.type, `${at}.type`, TYPES),
      text: textField(i.text, `${at}.text`),
      color: oneOf(i.color, `${at}.color`, Object.keys(COLORS)),
      group: i.in === "" ? "" : nameField(i.in, `${at}.in`),
      x: numberField(i.x, `${at}.x`, -MAX_AT, MAX_AT),
      y: numberField(i.y, `${at}.y`, -MAX_AT, MAX_AT),
      w: numberField(i.w, `${at}.w`, 20, 10_000),
      h: numberField(i.h, `${at}.h`, 20, 10_000),
      link: i.link === undefined || i.link === "" ? i.link : webLink(i.link, `${at}.link`),
    };
  });
  const links = listField(raw.links, "links", MAX_LINKS).map((l, n) => {
    const at = `links[${n}]`;
    if (!l || typeof l !== "object" || typeof l.from !== "string" || typeof l.to !== "string") fail(`${at} needs from and to`);
    return {
      from: l.from, to: l.to,
      text: textField(l.text, `${at}.text`, 200),
      color: oneOf(l.color, `${at}.color`, Object.keys(COLORS)),
      style: oneOf(l.style, `${at}.style`, ["solid", "dashed", "dotted"]),
      heads: oneOf(l.heads, `${at}.heads`, ["end", "both", "none"]),
    };
  });
  return {
    area: nameField(raw.area, "area") ?? "main",
    title: textField(raw.title, "title", 120),
    items, links,
    remove: listField(raw.remove, "remove", MAX_ITEMS).map((r) => (typeof r === "string" && r ? r : fail("remove takes ids, \"from>to\" links, or \"*\""))),
    layout: oneOf(raw.layout, "layout", LAYOUTS),
    people: raw.people === true,
  };
}

function webLink(v, what) {
  const t = textField(v, what, 2000);
  if (!/^https?:\/\/[^\s]+$/i.test(t ?? "")) fail(`${what} must be a web address`);
  return t;
}

const isMine = (el) => !!el.customData?.agent;
const keyOf = (el) => el.customData?.key;
const areaOf = (el) => el.customData?.area;
const centre = (el) => ({ x: el.x + el.width / 2, y: el.y + el.height / 2 });
const isShape = (el) => el && !["arrow", "line", "freedraw"].includes(el.type) && !(el.type === "text" && el.containerId);

function rim(el, to) {
  const c = centre(el);
  const dx = to.x - c.x, dy = to.y - c.y;
  const len = Math.hypot(dx, dy);
  if (!len) return c;
  const a = el.width / 2, b = el.height / 2;
  const t = el.type === "ellipse" ? 1 / Math.hypot(dx / a, dy / b)
    : el.type === "diamond" ? 1 / (Math.abs(dx) / a + Math.abs(dy) / b)
      : Math.min(dx ? a / Math.abs(dx) : Infinity, dy ? b / Math.abs(dy) : Infinity);
  const k = Math.min(t + 6 / len, 1);
  return { x: c.x + dx * k, y: c.y + dy * k };
}

function bounds(els) {
  if (!els.length) return null;
  const x = Math.min(...els.map((e) => e.x)), y = Math.min(...els.map((e) => e.y));
  return { x, y, right: Math.max(...els.map((e) => e.x + e.width)), bottom: Math.max(...els.map((e) => e.y + e.height)) };
}

class Sheet {
  constructor(values, agent, now) {
    this.agent = agent;
    this.now = now;
    this.all = new Map();
    this.changed = new Map();
    for (const json of values) {
      try {
        const el = JSON.parse(json);
        if (el && typeof el.id === "string") this.all.set(el.id, el);
      } catch {
        continue;
      }
    }
    const keys = [...this.all.values()].map((e) => e.index).filter((i) => typeof i === "string").sort((a, b) => (a < b ? -1 : 1));
    this.top = keys.at(-1) ?? null;
    this.bottom = keys[0] ?? null;
  }

  get(id) {
    const el = this.all.get(id);
    return el && !el.isDeleted ? el : undefined;
  }

  live() {
    return [...this.all.values()].filter((e) => !e.isDeleted);
  }

  put(id, patch) {
    const old = this.all.get(id);
    const first = this.changed.has(id);
    const el = { ...old, ...patch, id, updated: this.now, version: first ? old.version : (old?.version ?? 0) + 1, versionNonce: randomInt(1, 2 ** 31) };
    this.all.set(id, el);
    this.changed.set(id, el);
    return el;
  }

  add(id, type, patch, { back = false } = {}) {
    let index;
    try {
      index = back ? generateKeyBetween(null, this.bottom) : generateKeyBetween(this.top, null);
    } catch {
      index = null;
    }
    if (index && (back || this.bottom === null)) this.bottom = index;
    if (index && (!back || this.top === null)) this.top = index;
    const old = this.all.get(id);
    this.all.set(id, old ? { id, version: old.version } : { id, version: 0 });
    return this.put(id, {
      type, x: 0, y: 0, width: 0, height: 0, angle: 0, strokeColor: INK, backgroundColor: "transparent", fillStyle: "solid",
      strokeWidth: 2, strokeStyle: "solid", roughness: 0, opacity: 100, groupIds: [], frameId: null, index, roundness: null,
      seed: randomInt(1, 2 ** 31), isDeleted: false, boundElements: [], link: null, locked: false, ...patch,
    });
  }

  drop(id) {
    if (this.get(id)) this.put(id, { isDeleted: true });
  }

  label(el) {
    return (el.boundElements ?? []).map((b) => this.get(b.id)).find((t) => t?.type === "text" && t.containerId === el.id);
  }

  bind(id, ref) {
    const el = this.get(id);
    if (el && !(el.boundElements ?? []).some((b) => b.id === ref.id)) this.put(id, { boundElements: [...(el.boundElements ?? []), ref] });
  }

  unbind(id, ref) {
    const el = this.get(id);
    if (el?.boundElements?.some((b) => b.id === ref)) this.put(id, { boundElements: el.boundElements.filter((b) => b.id !== ref) });
  }

  words(el, text, size, lines) {
    const old = this.label(el);
    if (!text) {
      if (old) {
        this.drop(old.id);
        this.unbind(el.id, old.id);
      }
      return;
    }
    const m = measure(lines, size);
    const c = centre(el);
    const patch = {
      text: lines, originalText: text, fontSize: size, width: m.w, height: m.h, x: c.x - m.w / 2, y: c.y - m.h / 2,
      fontFamily: 5, textAlign: "center", verticalAlign: "middle", containerId: el.id, autoResize: true, lineHeight: LINE,
    };
    if (old) return void this.put(old.id, patch);
    const id = `${el.id}-t`;
    this.add(id, "text", { ...patch, strokeWidth: 1, customData: el.customData ? { ...el.customData, part: "label" } : undefined });
    this.bind(el.id, { id, type: "text" });
  }

  move(id, x, y) {
    const el = this.get(id);
    const dx = x - el.x, dy = y - el.y;
    if (!dx && !dy) return;
    this.put(id, { x, y });
    const label = this.label(el);
    if (label) this.put(label.id, { x: label.x + dx, y: label.y + dy });
  }
}

const itemId = (area, key) => `agent-${hash(area, "item", key)}`;
const linkId = (area, from, to) => `agent-${hash(area, "link", from, to)}`;
const panelId = (area, group) => `agent-${hash(area, "group", group)}`;
const titleId = (area) => `agent-${hash(area, "title")}`;
const bylineId = (area) => `agent-${hash(area, "byline")}`;

function refOf(el) {
  return keyOf(el) !== undefined && el.id === itemId(areaOf(el), keyOf(el)) ? `${areaOf(el)}/${keyOf(el)}` : el.id;
}

function crosses(p, q, el) {
  let t0 = 0, t1 = 1;
  for (const [from, by, low, high] of [[p.x, q.x - p.x, el.x - 8, el.x + el.width + 8], [p.y, q.y - p.y, el.y - 8, el.y + el.height + 8]]) {
    if (!by) {
      if (from < low || from > high) return false;
      continue;
    }
    const a = (low - from) / by, b = (high - from) / by;
    t0 = Math.max(t0, Math.min(a, b));
    t1 = Math.min(t1, Math.max(a, b));
  }
  return t0 < t1;
}

function around(sheet, a, b) {
  const p = centre(a), q = centre(b), len = Math.hypot(q.x - p.x, q.y - p.y);
  const holds = (o, e) => o.x <= e.x && o.y <= e.y && o.x + o.width >= e.x + e.width && o.y + o.height >= e.y + e.height;
  const others = sheet.live().filter((o) => isShape(o) && o.id !== a.id && o.id !== b.id && !holds(o, a) && !holds(o, b) && o.customData?.kind !== "group");
  const hits = others.filter((o) => crosses(p, q, o));
  if (!hits.length || !len) return [];
  const side = { x: -(q.y - p.y) / len, y: (q.x - p.x) / len }, on = { x: (q.x - p.x) / len, y: (q.y - p.y) / len };
  const spots = hits.map((h) => (centre(h).x - p.x) * on.x + (centre(h).y - p.y) * on.y);
  const near = Math.min(...spots), far = Math.max(...spots);
  for (let off = 40; off <= 600; off += 20) {
    for (const way of [off, -off]) {
      const mids = [...new Set([near, far])].map((d) => ({ x: p.x + on.x * d + side.x * way, y: p.y + on.y * d + side.y * way }));
      const line = [p, ...mids, q];
      if (!others.some((o) => line.slice(1).some((to, n) => crosses(line[n], to, o)))) return mids;
    }
  }
  return [];
}

function route(sheet, arrow, via = []) {
  const a = sheet.get(arrow.startBinding?.elementId), b = sheet.get(arrow.endBinding?.elementId);
  if (!a || !b) return;
  let mids = via;
  if (!mids.length && sheet.live().some((o) => o.type === "arrow" && o.startBinding?.elementId === b.id && o.endBinding?.elementId === a.id)) {
    const p = centre(a), q = centre(b), len = Math.hypot(q.x - p.x, q.y - p.y) || 1;
    mids = [{ x: (p.x + q.x) / 2 - ((q.y - p.y) / len) * 36, y: (p.y + q.y) / 2 + ((q.x - p.x) / len) * 36 }];
  }
  if (!mids.length) mids = around(sheet, a, b);
  const points = [rim(a, mids[0] ?? centre(b)), ...mids, rim(b, mids.at(-1) ?? centre(a))];
  const xs = points.map((p) => p.x), ys = points.map((p) => p.y);
  const [start] = points;
  const done = sheet.put(arrow.id, {
    x: start.x, y: start.y, width: Math.max(...xs) - Math.min(...xs), height: Math.max(...ys) - Math.min(...ys),
    points: points.map((p) => [p.x - start.x, p.y - start.y]), roundness: mids.length ? { type: 2 } : null,
  });
  const label = sheet.label(done);
  if (label) {
    const k = points.length / 2;
    const m = points.length % 2 ? points[Math.floor(k)] : { x: (points[k - 1].x + points[k].x) / 2, y: (points[k - 1].y + points[k].y) / 2 };
    sheet.put(label.id, { x: m.x - label.width / 2, y: m.y - label.height / 2 });
  }
}

/** Applies one agent's drawing to a board. Returns the elements to write and a summary. */
export function draw(values, raw, who, now = Date.now()) {
  const input = readInput(raw);
  if (!input.items.length && !input.links.length && !input.remove.length && input.title === undefined && !input.layout) fail("Nothing to draw");
  const sheet = new Sheet(values, who, now);
  const { area } = input;
  const before = bounds(sheet.live());
  const mine = () => sheet.live().filter((e) => isMine(e) && areaOf(e) === area);
  const fresh = !mine().length;
  const origin = mine()[0]?.customData.at ?? [0, 0];
  const data = (key, more) => ({ agent: who, area, key, at: origin, ...more });
  const resolve = (ref) => {
    const slash = ref.indexOf("/");
    return sheet.get(itemId(area, ref)) ?? (slash > 0 ? sheet.get(itemId(ref.slice(0, slash), ref.slice(slash + 1))) : undefined) ?? sheet.get(ref);
  };
  const guard = (el) => {
    if (!isMine(el) && !input.people) {
      throw new DrawError(`"${el.id}" was drawn by a person. Set people to true only if a person asked you to change their drawing`, 403);
    }
  };

  let removed = 0;
  const erase = (el) => {
    guard(el);
    const label = sheet.label(el);
    if (label) sheet.drop(label.id);
    for (const b of el.boundElements ?? []) {
      const arrow = b.type === "arrow" ? sheet.get(b.id) : undefined;
      if (!arrow) continue;
      if (isMine(arrow)) erase(arrow);
      else sheet.put(arrow.id, {
        startBinding: arrow.startBinding?.elementId === el.id ? null : arrow.startBinding,
        endBinding: arrow.endBinding?.elementId === el.id ? null : arrow.endBinding,
      });
    }
    for (const end of [el.startBinding, el.endBinding]) if (end) sheet.unbind(end.elementId, el.id);
    sheet.drop(el.id);
    removed++;
  };
  for (const ref of input.remove) {
    if (ref === "*") {
      for (const el of mine()) if (sheet.get(el.id) && el.customData.part !== "label") erase(el);
      continue;
    }
    const cut = ref.indexOf(">");
    const ends = cut > 0 ? [resolve(ref.slice(0, cut).trim()), resolve(ref.slice(cut + 1).trim())] : null;
    const el = ends
      ? ends[0] && ends[1] && sheet.live().find((e) => e.type === "arrow" && e.startBinding?.elementId === ends[0].id && e.endBinding?.elementId === ends[1].id)
      : resolve(ref);
    if (!el) throw new DrawError(`There is no "${ref}" in ${area} on this board`, 404);
    erase(el);
  }

  const moved = new Set();
  const loose = [];
  let added = 0, updated = 0;
  for (const item of input.items) {
    const old = resolve(item.id);
    if (old) {
      guard(old);
      if (!isShape(old) && old.type !== "line") fail(`"${item.id}" can't be changed here`);
      const kind = old.customData?.kind ?? (old.customData?.sticky ? "note" : Object.keys(SHAPE).find((k) => SHAPE[k] === old.type));
      if (item.type && item.type !== kind) fail(`"${item.id}" is already a ${kind}. Remove it first to change its type`);
      if (item.points) fail(`"${item.id}" is already drawn. Remove it first to change its points`);
      const patch = {};
      if (item.color) {
        const [fill, stroke] = COLORS[item.color];
        Object.assign(patch, kind === "text" ? { strokeColor: stroke } : { backgroundColor: fill, strokeColor: stroke });
      }
      if (item.link !== undefined) patch.link = item.link || null;
      if (item.group !== undefined && old.customData?.key !== undefined) patch.customData = { ...old.customData, in: item.group || undefined };
      let el = Object.keys(patch).length ? sheet.put(old.id, patch) : old;
      const base = isMine(old) ? old.customData.at ?? [0, 0] : [0, 0];
      if (kind === "text") {
        if (item.text) {
          const lines = item.w ? wrap(item.text, item.w, el.fontSize) : item.text;
          const m = measure(lines, el.fontSize);
          el = sheet.put(el.id, { text: lines, originalText: item.text, width: m.w, height: m.h });
        }
      } else if (kind && kind !== "line" && (item.text !== undefined || item.w || item.h)) {
        const label = sheet.label(el);
        const text = item.text ?? label?.originalText ?? label?.text ?? "";
        const f = fit(kind, text, item.w ?? el.width, item.h ?? el.height);
        el = sheet.put(el.id, { width: f.w, height: f.h });
        sheet.words(el, text, f.size, f.lines);
        moved.add(el.id);
      }
      if (item.x !== undefined || item.y !== undefined) {
        sheet.move(old.id, item.x === undefined ? el.x : base[0] + item.x, item.y === undefined ? el.y : base[1] + item.y);
        moved.add(old.id);
      }
      updated++;
      continue;
    }
    if (!NAME.test(item.id)) throw new DrawError(`There is no "${item.id}" on this board`, 404);
    const type = item.type ?? (item.points ? "line" : "box");
    const id = itemId(area, item.id);
    const [fill, stroke] = COLORS[item.color ?? (type === "note" ? "yellow" : type === "text" ? "none" : "white")];
    const more = { link: item.link || null, customData: data(item.id, { kind: type, in: item.group || undefined, ...(type === "note" ? { sticky: true } : {}) }) };
    added++;
    if (type === "line") {
      if (!item.points) fail(`"${item.id}" is a line, so it needs points`);
      const xs = item.points.map((p) => p[0]), ys = item.points.map((p) => p[1]);
      const [x0, y0] = item.points[0];
      const closed = item.points.length > 3 && x0 === xs.at(-1) && y0 === ys.at(-1);
      sheet.add(id, "line", {
        ...more, x: origin[0] + x0, y: origin[1] + y0, width: Math.max(...xs) - Math.min(...xs), height: Math.max(...ys) - Math.min(...ys),
        points: item.points.map(([x, y]) => [x - x0, y - y0]), strokeColor: stroke, backgroundColor: closed ? fill : "transparent",
        lastCommittedPoint: null, startBinding: null, endBinding: null, startArrowhead: null, endArrowhead: null,
      });
      continue;
    }
    if (type === "text") {
      if (!item.text) fail(`"${item.id}" needs text`);
      const lines = wrap(item.text, item.w ?? 480, 20);
      const m = measure(lines, 20);
      sheet.add(id, "text", {
        ...more, width: m.w, height: m.h, text: lines, originalText: item.text, fontSize: 20, fontFamily: 5, textAlign: "left",
        verticalAlign: "top", containerId: null, autoResize: true, lineHeight: LINE, strokeColor: stroke, strokeWidth: 1,
      });
    } else {
      const f = fit(type, item.text ?? "", item.w, item.h);
      const el = sheet.add(id, SHAPE[type], {
        ...more, width: f.w, height: f.h, backgroundColor: fill, strokeColor: stroke, strokeWidth: type === "note" ? 1 : 2,
        roundness: SHAPE[type] === "rectangle" ? { type: 3 } : null,
      });
      sheet.words(el, item.text ?? "", f.size, f.lines);
    }
    if (item.x === undefined || item.y === undefined) loose.push(id);
    else sheet.move(id, origin[0] + item.x, origin[1] + item.y);
    moved.add(id);
  }

  const arrows = [];
  for (const l of input.links) {
    const ends = [l.from, l.to].map((ref) => resolve(ref) ?? fail(`links: there is no "${ref}" in ${area} on this board`));
    if (!ends.every(isShape)) fail(`links: "${l.from}" and "${l.to}" must both be shapes, notes or text`);
    if (ends[0].id === ends[1].id) fail(`links: "${l.from}" can't link to itself`);
    const id = linkId(area, ends[0].id, ends[1].id);
    const old = sheet.get(id);
    const heads = l.heads ?? (old ? undefined : "end");
    const patch = {
      ...(l.color || !old ? { strokeColor: l.color ? COLORS[l.color][1] : "#495057" } : {}),
      ...(l.style || !old ? { strokeStyle: l.style ?? "solid" } : {}),
      ...(heads ? { startArrowhead: heads === "both" ? "arrow" : null, endArrowhead: heads === "none" ? null : "arrow" } : {}),
    };
    const el = old ? sheet.put(id, patch) : sheet.add(id, "arrow", {
      ...patch, points: [[0, 0], [1, 1]], lastCommittedPoint: null, elbowed: false, customData: data(undefined, { kind: "link" }),
      startBinding: { elementId: ends[0].id, focus: 0, gap: 6 }, endBinding: { elementId: ends[1].id, focus: 0, gap: 6 },
    });
    if (!old) for (const e of ends) sheet.bind(e.id, { id, type: "arrow" });
    if (l.text !== undefined) sheet.words(el, l.text, 16, wrap(l.text, 180, 16));
    arrows.push(id);
  }

  const nodesOf = () => mine().filter((e) => isShape(e) && keyOf(e) !== undefined);
  const vias = new Map();
  const arrange = (ids, mode) => {
    const nodes = ids.map((id) => sheet.get(id));
    const links = sheet.live().filter((e) => e.type === "arrow" && e.startBinding && e.endBinding).map((e) => {
      const label = sheet.label(e);
      return { id: e.id, from: e.startBinding.elementId, to: e.endBinding.elementId, w: label?.width, h: label?.height };
    });
    const inside = new Set(ids);
    const pick = mode ?? (links.some((l) => inside.has(l.from) && inside.has(l.to)) ? "down" : "grid");
    const groups = new Map();
    for (const n of nodes) {
      const g = n.customData.in ? `in:${n.customData.in}` : `one:${n.id}`;
      if (!groups.has(g)) groups.set(g, []);
      groups.get(g).push(n);
    }
    const blocks = [...groups].map(([id, els]) => {
      const r = layout(els.map((e) => ({ id: e.id, w: e.width, h: e.height })), links, pick);
      const pad = id.startsWith("in:") ? PAD : 0, head = pad ? HEAD : 0;
      const wide = pad ? Math.max(r.w, lineWidth(id.slice(3), 20) + 10) : r.w;
      return { id, r, dx: pad + (wide - r.w) / 2, dy: pad + head, w: wide + pad * 2, h: r.h + pad * 2 + head };
    });
    const home = new Map([...groups].flatMap(([g, els]) => els.map((e) => [e.id, g])));
    const cross = links.filter((l) => home.has(l.from) && home.has(l.to) && home.get(l.from) !== home.get(l.to))
      .map((l) => ({ ...l, from: home.get(l.from), to: home.get(l.to) }));
    const plan = layout(blocks.map((b) => ({ id: b.id, w: b.w, h: b.h })), cross, pick);
    const at = new Map();
    for (const b of blocks) {
      const spot = plan.at.get(b.id);
      for (const [id, p] of b.r.at) at.set(id, { x: spot.x + b.dx + p.x, y: spot.y + b.dy + p.y });
      for (const [id, ps] of b.r.via) vias.set(id, ps.map((p) => ({ x: spot.x + b.dx + p.x, y: spot.y + b.dy + p.y })));
    }
    for (const [id, ps] of plan.via) vias.set(id, ps);
    return at;
  };
  const shiftVias = (dx, dy) => {
    for (const [id, ps] of vias) vias.set(id, ps.map((p) => ({ x: p.x + dx, y: p.y + dy })));
  };

  if (input.layout && nodesOf().length) {
    const was = bounds(nodesOf().filter((e) => !loose.includes(e.id)));
    const dx = fresh || !was ? origin[0] : was.x, dy = fresh || !was ? origin[1] : was.y;
    for (const [id, p] of arrange(nodesOf().map((e) => e.id), input.layout)) {
      sheet.move(id, dx + p.x, dy + p.y);
      moved.add(id);
    }
    shiftVias(dx, dy);
  } else if (loose.length) {
    const rest = new Set(loose);
    const placed = () => nodesOf().filter((e) => !rest.has(e.id));
    const clash = (x, y, el) => placed().some((o) => x < o.x + o.width + 24 && x + el.width + 24 > o.x && y < o.y + o.height + 24 && y + el.height + 24 > o.y);
    let going = placed().length > 0;
    while (going) {
      going = false;
      for (const id of rest) {
        const el = sheet.get(id);
        const near = placed().find((o) => (el.customData.in && o.customData.in === el.customData.in)
          || (o.boundElements ?? []).some((b) => b.type === "arrow" && (el.boundElements ?? []).some((c) => c.id === b.id)));
        if (!near) continue;
        const c = centre(near);
        let spot;
        for (let ring = 0; !spot && ring < 60; ring++) {
          const right = near.x + near.width + 60 + ring * 40, down = near.y + near.height + 60 + ring * 40;
          spot = [
            { x: right, y: c.y - el.height / 2 }, { x: c.x - el.width / 2, y: down }, { x: right, y: down },
            { x: near.x - 60 - ring * 40 - el.width, y: c.y - el.height / 2 },
          ].find((p) => !clash(p.x, p.y, el));
        }
        spot ??= { x: near.x, y: bounds(placed()).bottom + 60 };
        sheet.move(id, Math.round(spot.x), Math.round(spot.y));
        rest.delete(id);
        going = true;
      }
    }
    if (rest.size) {
      const all = bounds(mine().filter((e) => !rest.has(e.id) && e.type !== "arrow" && e.customData.part !== "label" && e.width));
      const at = arrange([...rest]);
      const dx = all ? all.x : origin[0], dy = all ? all.bottom + 80 : origin[1];
      for (const [id, p] of at) sheet.move(id, dx + p.x, dy + p.y);
      shiftVias(dx, dy);
    }
  }

  const groups = new Map();
  for (const e of nodesOf()) if (e.customData.in) groups.set(e.customData.in, [...(groups.get(e.customData.in) ?? []), e]);
  for (const p of mine().filter((e) => e.customData.kind === "group" && !groups.has(e.customData.in) && e.customData.part !== "label")) erase(p);
  for (const [name, els] of groups) {
    const b = bounds(els), id = panelId(area, name), titled = `${id}-h`;
    const t = measure(name, 20);
    const size = { x: b.x - PAD, y: b.y - PAD - HEAD, width: Math.max(b.right - b.x, t.w) + PAD * 2, height: b.bottom - b.y + PAD * 2 + HEAD };
    if (sheet.get(id)) sheet.put(id, size);
    else sheet.add(id, "rectangle", { ...size, backgroundColor: "#f8f9fa", strokeColor: "#adb5bd", strokeWidth: 1, roundness: { type: 3 }, customData: data(undefined, { kind: "group", in: name }) }, { back: true });
    const words = { x: size.x + PAD, y: size.y + 18 };
    if (sheet.get(titled)) sheet.put(titled, words);
    else sheet.add(titled, "text", {
      ...words, text: name, originalText: name, fontSize: 20, fontFamily: 5, width: t.w, height: t.h, textAlign: "left", verticalAlign: "top",
      containerId: null, autoResize: true, lineHeight: LINE, strokeColor: "#495057", strokeWidth: 1, customData: data(undefined, { kind: "group", in: name }),
    });
  }

  const heading = sheet.get(titleId(area));
  const title = input.title ?? (fresh && added ? area === "main" ? undefined : area : undefined);
  const body = () => bounds(mine().filter((e) => e.type !== "arrow" && !["title", "byline"].includes(e.customData.kind) && e.width + e.height > 0));
  if (title === "") {
    if (heading) erase(heading);
  } else if (title || (heading && input.layout)) {
    const lines = title ?? heading.text;
    const m = measure(lines, 36);
    const b = body();
    const spot = b ? { x: b.x, y: b.y - m.h - 32 } : { x: heading?.x ?? origin[0], y: heading?.y ?? origin[1] };
    const words = { ...spot, text: lines, originalText: lines, width: m.w, height: m.h };
    if (heading) sheet.put(heading.id, words);
    else sheet.add(titleId(area), "text", {
      ...words, fontSize: 36, fontFamily: 5, textAlign: "left", verticalAlign: "top", containerId: null, autoResize: true, lineHeight: LINE,
      strokeWidth: 1, customData: data(undefined, { kind: "title" }),
    });
  }

  if (fresh && before) {
    const own = mine().filter((e) => e.type !== "arrow");
    const b = bounds(own.filter((e) => e.width + e.height > 0));
    if (b) {
      const dx = Math.round(before.x - b.x), dy = Math.round(before.bottom + 160 - b.y);
      for (const e of own) sheet.put(e.id, { x: e.x + dx, y: e.y + dy });
      for (const e of mine()) sheet.put(e.id, { customData: { ...e.customData, at: [dx, dy] } });
      shiftVias(dx, dy);
    }
  }

  const signed = sheet.get(bylineId(area));
  const drawn = body();
  if (!drawn) {
    if (signed) erase(signed);
  } else {
    const names = [...new Set(mine().filter((e) => !["title", "group", "byline"].includes(e.customData.kind)).map((e) => e.customData.agent))].sort();
    const text = wrap(`Drawn by ${names.join(", ")}`, Math.max(drawn.right - drawn.x, 240), 16);
    const m = measure(text, 16);
    const words = { x: drawn.x, y: drawn.bottom + 16, text, originalText: text, width: m.w, height: m.h };
    if (!signed) {
      sheet.add(bylineId(area), "text", {
        ...words, fontSize: 16, fontFamily: 5, textAlign: "left", verticalAlign: "top", containerId: null, autoResize: true, lineHeight: LINE,
        strokeColor: "#868e96", strokeWidth: 1, customData: data(undefined, { kind: "byline" }),
      });
    } else if (Object.entries(words).some(([k, v]) => signed[k] !== v)) sheet.put(signed.id, words);
  }

  const redo = new Set(arrows);
  for (const id of moved) for (const b of sheet.get(id)?.boundElements ?? []) if (b.type === "arrow") redo.add(b.id);
  for (const id of redo) {
    const arrow = sheet.get(id);
    if (!arrow) continue;
    const bent = vias.get(id);
    if (!isMine(arrow) && arrow.points?.length > 2 && !bent) continue;
    route(sheet, arrow, bent);
  }

  if (sheet.live().length > MAX_BOARD) fail(`This board is full (${MAX_BOARD} shapes)`);
  return { changed: [...sheet.changed.values()], area, added, updated, linked: arrows.length, removed, view: read([...sheet.all.values()].map((e) => JSON.stringify(e)), { area }) };
}

/** What is on a board, in the words agents draw with. */
export function read(values, { area } = {}) {
  const sheet = new Sheet(values, "", 0);
  const live = sheet.live();
  const areas = new Map();
  const people = [];
  const links = [];
  const colorOf = (el) => Object.keys(COLORS).find((c) => c !== "red" && COLORS[c][0] === el.backgroundColor && COLORS[c][1] === el.strokeColor);
  for (const el of live) {
    const mine = isMine(el);
    if (mine && !areas.has(areaOf(el))) areas.set(areaOf(el), { area: areaOf(el), title: null, items: [] });
    const own = mine ? areas.get(areaOf(el)) : null;
    if (mine && el.customData.kind === "title") own.title = el.text;
    if (el.type === "arrow") {
      const a = sheet.get(el.startBinding?.elementId), b = sheet.get(el.endBinding?.elementId);
      links.push({ from: a ? refOf(a) : null, to: b ? refOf(b) : null, text: sheet.label(el)?.originalText ?? "", by: mine ? el.customData.agent : "a person", area: mine ? areaOf(el) : null });
      continue;
    }
    if ((el.type === "text" && el.containerId) || (mine && ["title", "group", "byline"].includes(el.customData.kind))) continue;
    const at = mine ? el.customData.at ?? [0, 0] : [0, 0];
    const label = sheet.label(el);
    const item = {
      id: mine && el.id === itemId(areaOf(el), keyOf(el)) ? keyOf(el) : el.id,
      type: el.customData?.kind ?? (el.customData?.sticky ? "note" : { rectangle: "box", freedraw: "pen", image: "picture" }[el.type] ?? el.type),
      text: el.type === "text" ? el.originalText ?? el.text ?? "" : label?.originalText ?? label?.text ?? "",
      x: Math.round(el.x - at[0]), y: Math.round(el.y - at[1]), w: Math.round(el.width), h: Math.round(el.height),
      ...(colorOf(el) ? { color: colorOf(el) } : {}),
      ...(el.customData?.in ? { in: el.customData.in } : {}),
      ...(el.link ? { link: el.link } : {}),
      by: mine ? el.customData.agent : "a person",
    };
    (own ? own.items : people).push(item);
  }
  const wanted = [...areas.values()].filter((a) => !area || a.area === area);
  return {
    areas: wanted, people: area ? [] : people,
    links: links.filter((l) => !area || l.area === area),
    others: area ? [...areas.keys()].filter((a) => a !== area) : [],
  };
}
