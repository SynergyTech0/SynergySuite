const GAP = 90;
const SIDE = 50;

const sum = (list, f) => list.reduce((n, v) => n + f(v), 0);

function grid(nodes, gap = 40) {
  const at = new Map();
  const cols = Math.max(1, Math.ceil(Math.sqrt(nodes.length * 1.4)));
  const w = Math.max(0, ...nodes.map((n) => n.w));
  let y = 0;
  for (let i = 0; i < nodes.length; i += cols) {
    const row = nodes.slice(i, i + cols);
    const h = Math.max(...row.map((n) => n.h));
    row.forEach((n, c) => at.set(n.id, { x: c * (w + gap) + (w - n.w) / 2, y: y + (h - n.h) / 2 }));
    y += h + gap;
  }
  return { at, via: new Map() };
}

function shelf(blocks, gap = 80) {
  const at = new Map();
  const wrap = Math.max(1200, Math.sqrt(sum(blocks, (b) => (b.w + gap) * (b.h + gap))) * 1.5);
  let x = 0, y = 0, tall = 0;
  for (const b of blocks) {
    if (x > 0 && x + b.w > wrap) {
      x = 0;
      y += tall + gap;
      tall = 0;
    }
    at.set(b.id, { x, y });
    x += b.w + gap;
    tall = Math.max(tall, b.h);
  }
  return { at, via: new Map() };
}

function spread(want, size, gap) {
  const n = want.length;
  const lo = [], hi = [];
  for (let i = 0; i < n; i++) lo[i] = i ? Math.max(want[i], lo[i - 1] + (size[i - 1] + size[i]) / 2 + gap) : want[i];
  for (let i = n - 1; i >= 0; i--) hi[i] = i < n - 1 ? Math.min(want[i], hi[i + 1] - (size[i] + size[i + 1]) / 2 - gap) : want[i];
  return want.map((_, i) => (lo[i] + hi[i]) / 2);
}

function forwardLinks(nodes, links) {
  const out = new Map(nodes.map((n) => [n.id, []]));
  for (const l of links) out.get(l.from).push(l);
  const state = new Map();
  const edges = [];
  for (const root of nodes) {
    if (state.has(root.id)) continue;
    const stack = [{ id: root.id, next: 0 }];
    state.set(root.id, 1);
    while (stack.length) {
      const top = stack[stack.length - 1];
      const l = out.get(top.id)[top.next++];
      if (!l) {
        state.set(top.id, 2);
        stack.pop();
      } else if (state.get(l.to) === 1) {
        edges.push({ a: l.to, b: l.from, link: l, back: true });
      } else {
        edges.push({ a: l.from, b: l.to, link: l, back: false });
        if (!state.has(l.to)) {
          state.set(l.to, 1);
          stack.push({ id: l.to, next: 0 });
        }
      }
    }
  }
  return edges;
}

function layered(nodes, links, across) {
  const edges = forwardLinks(nodes, links);
  const rank = new Map(nodes.map((n) => [n.id, 0]));
  const waiting = new Map(nodes.map((n) => [n.id, 0]));
  const next = new Map(nodes.map((n) => [n.id, []]));
  for (const e of edges) {
    waiting.set(e.b, waiting.get(e.b) + 1);
    next.get(e.a).push(e.b);
  }
  const ready = nodes.filter((n) => !waiting.get(n.id)).map((n) => n.id);
  const sources = [...ready];
  for (let i = 0; i < ready.length; i++) {
    for (const b of next.get(ready[i])) {
      rank.set(b, Math.max(rank.get(b), rank.get(ready[i]) + 1));
      waiting.set(b, waiting.get(b) - 1);
      if (!waiting.get(b)) ready.push(b);
    }
  }
  for (const s of sources) if (next.get(s).length) rank.set(s, Math.min(...next.get(s).map((b) => rank.get(b))) - 1);

  const layers = Array.from({ length: Math.max(...rank.values()) + 1 }, () => []);
  const cells = new Map();
  const near = new Map();
  const addCell = (c) => {
    cells.set(c.id, c);
    near.set(c.id, { up: [], down: [] });
    layers[c.rank].push(c.id);
  };
  const order = new Map(ready.map((id, i) => [id, i]));
  for (const n of [...nodes].sort((a, b) => order.get(a.id) - order.get(b.id))) {
    addCell({ id: n.id, rank: rank.get(n.id), wide: across ? n.h : n.w, deep: across ? n.w : n.h });
  }
  const chains = [];
  edges.forEach((e, i) => {
    const chain = [e.a];
    for (let r = rank.get(e.a) + 1; r < rank.get(e.b); r++) {
      const id = `\u0000${i}:${r}`;
      addCell({ id, rank: r, wide: 20, deep: 0 });
      chain.push(id);
    }
    chain.push(e.b);
    for (let k = 1; k < chain.length; k++) {
      near.get(chain[k - 1]).down.push(chain[k]);
      near.get(chain[k]).up.push(chain[k - 1]);
    }
    chains.push({ link: e.link, back: e.back, mid: chain.slice(1, -1) });
  });

  const slot = new Map();
  const number = (layer) => layer.forEach((id, i) => slot.set(id, i));
  layers.forEach(number);
  const mean = (ids, f) => (ids.length ? sum(ids, f) / ids.length : null);
  for (let sweep = 0; sweep < 8; sweep++) {
    const side = sweep % 2 ? "down" : "up";
    for (const layer of sweep % 2 ? [...layers].reverse() : layers) {
      const score = new Map(layer.map((id) => [id, mean(near.get(id)[side], (o) => slot.get(o)) ?? slot.get(id)]));
      layer.sort((a, b) => score.get(a) - score.get(b) || slot.get(a) - slot.get(b));
      number(layer);
    }
  }

  const centre = new Map();
  for (const layer of layers) {
    let x = -sum(layer, (id) => cells.get(id).wide + SIDE) / 2;
    for (const id of layer) {
      centre.set(id, x + cells.get(id).wide / 2);
      x += cells.get(id).wide + SIDE;
    }
  }
  for (let sweep = 0; sweep < 10; sweep++) {
    const side = sweep % 2 ? "down" : "up";
    for (const layer of sweep % 2 ? [...layers].reverse() : layers) {
      const want = layer.map((id) => mean(near.get(id)[side], (o) => centre.get(o)) ?? centre.get(id));
      spread(want, layer.map((id) => cells.get(id).wide), SIDE).forEach((v, i) => centre.set(layer[i], v));
    }
  }

  const gap = Math.max(GAP, ...links.map((l) => (across ? l.w ?? 0 : l.h ?? 0) + 60));
  const middle = [];
  let depth = 0;
  for (const layer of layers) {
    const deep = Math.max(0, ...layer.map((id) => cells.get(id).deep));
    middle.push(depth + deep / 2);
    depth += deep + gap;
  }
  const point = (id) => {
    const c = centre.get(id), m = middle[cells.get(id).rank];
    return across ? { x: m, y: c } : { x: c, y: m };
  };
  const at = new Map(nodes.map((n) => {
    const p = point(n.id);
    return [n.id, { x: p.x - n.w / 2, y: p.y - n.h / 2 }];
  }));
  const via = new Map();
  for (const c of chains) {
    if (!c.mid.length) continue;
    const points = c.mid.map(point);
    via.set(c.link.id, c.back ? points.reverse() : points);
  }
  return { at, via };
}

function mind(nodes, links) {
  const size = new Map(nodes.map((n) => [n.id, n]));
  const near = new Map(nodes.map((n) => [n.id, []]));
  for (const l of links) {
    near.get(l.from).push(l.to);
    near.get(l.to).push(l.from);
  }
  const root = nodes[0].id;
  const kids = new Map([[root, []]]);
  const queue = [root];
  for (let i = 0; i < queue.length; i++) {
    for (const k of near.get(queue[i])) {
      if (kids.has(k)) continue;
      kids.set(k, []);
      kids.get(queue[i]).push(k);
      queue.push(k);
    }
  }
  const tall = new Map();
  for (const id of [...queue].reverse()) {
    const own = kids.get(id);
    tall.set(id, Math.max(size.get(id).h, sum(own, (k) => tall.get(k) + 30) - (own.length ? 30 : 0)));
  }
  const at = new Map([[root, { x: -size.get(root).w / 2, y: -size.get(root).h / 2 }]]);
  const sides = [{ dir: 1, ids: [], h: 0 }, { dir: -1, ids: [], h: 0 }];
  for (const k of kids.get(root)) {
    const s = sides[0].h <= sides[1].h ? sides[0] : sides[1];
    s.ids.push(k);
    s.h += tall.get(k) + 30;
  }
  for (const { dir, ids } of sides) {
    let level = ids.map((id) => ({ id }));
    let edge = size.get(root).w / 2 + GAP;
    let y = -(sum(ids, (k) => tall.get(k) + 30) - 30) / 2;
    for (const item of level) {
      item.y = y;
      y += tall.get(item.id) + 30;
    }
    while (level.length) {
      const wide = Math.max(...level.map((i) => size.get(i.id).w));
      const below = [];
      for (const { id, y: top } of level) {
        const n = size.get(id);
        at.set(id, { x: dir > 0 ? edge : -edge - n.w, y: top + (tall.get(id) - n.h) / 2 });
        const own = kids.get(id);
        let ky = top + (tall.get(id) - (sum(own, (k) => tall.get(k) + 30) - 30)) / 2;
        for (const k of own) {
          below.push({ id: k, y: ky });
          ky += tall.get(k) + 30;
        }
      }
      edge += wide + GAP;
      level = below;
    }
  }
  return { at, via: new Map() };
}

function components(nodes, links) {
  const head = new Map(nodes.map((n) => [n.id, n.id]));
  const find = (id) => {
    while (head.get(id) !== id) {
      head.set(id, head.get(head.get(id)));
      id = head.get(id);
    }
    return id;
  };
  for (const l of links) head.set(find(l.to), find(l.from));
  const parts = new Map();
  for (const n of nodes) {
    const key = find(n.id);
    if (!parts.has(key)) parts.set(key, []);
    parts.get(key).push(n);
  }
  return [...parts.values()];
}

function box(nodes, at, via) {
  const xs = nodes.flatMap((n) => [at.get(n.id).x, at.get(n.id).x + n.w]);
  const ys = nodes.flatMap((n) => [at.get(n.id).y, at.get(n.id).y + n.h]);
  for (const points of via.values()) for (const p of points) { xs.push(p.x); ys.push(p.y); }
  const x = Math.min(...xs), y = Math.min(...ys);
  return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
}

/**
 * @param {{ id: string, w: number, h: number }[]} nodes
 * @param {{ id: string, from: string, to: string, w?: number, h?: number }[]} links
 * @param {"down" | "right" | "mind" | "grid"} mode
 * @returns {{ at: Map<string, { x: number, y: number }>, via: Map<string, { x: number, y: number }[]>, w: number, h: number }}
 */
export function layout(nodes, links, mode) {
  if (!nodes.length) return { at: new Map(), via: new Map(), w: 0, h: 0 };
  const known = new Set(nodes.map((n) => n.id));
  const inner = links.filter((l) => known.has(l.from) && known.has(l.to) && l.from !== l.to);
  const parts = mode === "grid" ? [nodes] : components(nodes, inner);
  const alone = parts.length > 1 ? parts.filter((p) => p.length === 1).flat() : [];
  const groups = [...parts.filter((p) => parts.length === 1 || p.length > 1), ...(alone.length ? [alone] : [])];
  const done = groups.map((part, i) => {
    const ids = new Set(part.map((n) => n.id));
    const own = inner.filter((l) => ids.has(l.from));
    const r = mode === "grid" || part === alone ? grid(part) : mode === "mind" ? mind(part, own) : layered(part, own, mode === "right");
    return { id: String(i), ...r, box: box(part, r.at, r.via) };
  });
  const spots = shelf(done.map((d) => ({ id: d.id, w: d.box.w, h: d.box.h }))).at;
  const at = new Map(), via = new Map();
  for (const d of done) {
    const dx = spots.get(d.id).x - d.box.x, dy = spots.get(d.id).y - d.box.y;
    for (const [id, p] of d.at) at.set(id, { x: Math.round(p.x + dx), y: Math.round(p.y + dy) });
    for (const [id, points] of d.via) via.set(id, points.map((p) => ({ x: Math.round(p.x + dx), y: Math.round(p.y + dy) })));
  }
  const all = box(nodes, at, via);
  return { at, via, w: all.x + all.w, h: all.y + all.h };
}
