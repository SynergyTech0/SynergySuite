import { describe, expect, it } from "vitest";
import { draw, read } from "../lib/draw.mjs";

type El = { id: string; type: string; x: number; y: number; width: number; height: number; version: number; index: string; isDeleted?: boolean; text?: string; boundElements?: { id: string; type: string }[]; [k: string]: unknown };

class Board {
  els = new Map<string, string>();
  draw(input: unknown, who = "Claude") {
    const r = draw(this.els.values(), input, who);
    for (const e of r.changed) this.els.set(e.id, JSON.stringify(e));
    return r;
  }
  person(el: Partial<El> & { id: string }) {
    this.els.set(el.id, JSON.stringify({ type: "rectangle", x: 0, y: 0, width: 100, height: 100, version: 1, index: "a5", isDeleted: false, boundElements: [], ...el }));
  }
  live() {
    return [...this.els.values()].map((j) => JSON.parse(j) as El).filter((e) => !e.isDeleted);
  }
  view(area?: string) {
    return read(this.els.values(), { area });
  }
  overlaps() {
    const s = this.live().filter((e) => ["rectangle", "ellipse", "diamond"].includes(e.type) && (e.customData as { kind?: string } | undefined)?.kind !== "group");
    return s.flatMap((a, i) => s.slice(i + 1).filter((b) => a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y).map((b) => [a.id, b.id]));
  }
}

const fleet = {
  area: "fleet", title: "Fleet map",
  items: [
    { id: "gateway", text: "MCP gateway", color: "blue", in: "xxl" }, { id: "chat", text: "Chat", in: "xxl" }, { id: "board", text: "Whiteboard", in: "xxl" },
    { id: "db", text: "Postgres", type: "ellipse", in: "xxl" }, { id: "pc", text: "Agents on the PC", type: "note" }, { id: "ok", text: "Signed in?", type: "diamond" },
  ],
  links: [{ from: "pc", to: "ok" }, { from: "ok", to: "gateway", text: "yes" }, { from: "gateway", to: "chat" }, { from: "chat", to: "board" }, { from: "board", to: "db" }, { from: "gateway", to: "db", style: "dashed" }],
};

describe("agents drawing on a board", () => {
  it("lays out a map without overlaps, with arrows joined at both ends", () => {
    for (const layout of [undefined, "down", "right", "mind", "grid"]) {
      const b = new Board();
      const r = b.draw({ ...fleet, ...(layout ? { layout } : {}) });
      expect(r).toMatchObject({ area: "fleet", added: 6, linked: 6, removed: 0 });
      expect(b.overlaps()).toEqual([]);
      const byId = new Map(b.live().map((e) => [e.id, e]));
      for (const a of b.live().filter((e) => e.type === "arrow")) {
        for (const end of [a.startBinding, a.endBinding] as { elementId: string }[]) {
          expect(byId.get(end.elementId)!.boundElements).toContainEqual({ id: a.id, type: "arrow" });
        }
      }
      const order = b.live().map((e) => e.index);
      expect(order.every((i) => typeof i === "string")).toBe(true);
      expect(new Set(order).size).toBe(order.length);
      const v = b.view();
      expect(v.areas[0]).toMatchObject({ area: "fleet", title: "Fleet map" });
      expect(v.links).toContainEqual({ from: "fleet/ok", to: "fleet/gateway", text: "yes", by: "Claude", area: "fleet" });
    }
  });

  it("bends a line around a box in its way", () => {
    const b = new Board();
    b.draw({ items: [{ id: "a", text: "A", x: 0, y: 0 }, { id: "mid", text: "Middle", x: 0, y: 200 }, { id: "z", text: "Z", x: 0, y: 400 }], links: [{ from: "a", to: "z" }] });
    const arrow = b.live().find((e) => e.type === "arrow") as El & { points: [number, number][] };
    const mid = b.live().find((e) => (e.customData as { key?: string }).key === "mid" && e.type !== "text")!;
    expect(arrow.points.length).toBeGreaterThan(2);
    for (let n = 1; n < arrow.points.length; n++) {
      for (let t = 0; t <= 1; t += 0.02) {
        const x = arrow.x + arrow.points[n - 1][0] * (1 - t) + arrow.points[n][0] * t, y = arrow.y + arrow.points[n - 1][1] * (1 - t) + arrow.points[n][1] * t;
        expect(x > mid.x && x < mid.x + mid.width && y > mid.y && y < mid.y + mid.height).toBe(false);
      }
    }
  });

  it("handles loops, two-way links and lone items", () => {
    const b = new Board();
    b.draw({ items: ["a", "b", "c", "d", "e"].map((id) => ({ id, text: id })), links: [{ from: "a", to: "b" }, { from: "b", to: "c" }, { from: "c", to: "a" }, { from: "b", to: "a" }], layout: "right" });
    expect(b.overlaps()).toEqual([]);
    for (const e of b.live()) for (const n of [e.x, e.y, e.width, e.height]) expect(Number.isFinite(n)).toBe(true);
  });

  it("lays out a large map quickly", () => {
    const items = Array.from({ length: 300 }, (_, i) => ({ id: `n${i}`, text: `Node ${i}` }));
    const links = items.slice(1).map((n, i) => ({ from: `n${Math.floor(i / 3)}`, to: n.id }));
    for (const layout of ["down", "mind"]) {
      const b = new Board();
      const t = Date.now();
      b.draw({ items, links, layout });
      expect(Date.now() - t).toBeLessThan(5000);
      expect(b.overlaps()).toEqual([]);
    }
  });

  it("changes, moves and removes its own items, keeping links attached", () => {
    const b = new Board();
    b.draw(fleet);
    const was = b.view("fleet").areas[0].items.find((i) => i.id === "chat")!;
    const r = b.draw({ area: "fleet", items: [{ id: "chat", text: "Chat is live", color: "green" }, { id: "pc", x: -900, y: 40 }] }, "Codex");
    expect(r).toMatchObject({ added: 0, updated: 2 });
    const now = b.view("fleet").areas[0].items;
    expect(now.find((i) => i.id === "chat")).toMatchObject({ text: "Chat is live", color: "green", x: was.x, y: was.y, by: "Claude" });
    expect(now.find((i) => i.id === "pc")).toMatchObject({ x: -900, y: 40 });
    b.draw({ area: "fleet", remove: ["chat", "ok>gateway"] });
    const v = b.view("fleet");
    expect(v.areas[0].items.map((i) => i.id)).not.toContain("chat");
    expect(v.links).toHaveLength(3);
    expect(b.live().some((e) => e.text === "Chat is live")).toBe(false);
    b.draw({ area: "fleet", items: [{ id: "chat", text: "Back" }], links: [{ from: "gateway", to: "chat" }] });
    expect(b.view("fleet").areas[0].items.find((i) => i.id === "chat")).toMatchObject({ text: "Back" });
    expect(b.overlaps()).toEqual([]);
    b.draw({ area: "fleet", remove: ["*"] });
    expect(b.live()).toEqual([]);
  });

  it("shows who drew it under the drawing", () => {
    const b = new Board();
    const byline = () => b.live().filter((e) => (e.customData as { kind?: string } | undefined)?.kind === "byline");
    b.draw(fleet);
    b.draw({ area: "plan", items: [{ id: "a", text: "Next" }] }, "Codex");
    expect(byline().map((e) => e.text)).toEqual(["Drawn by Claude", "Drawn by Codex"]);
    b.draw({ area: "fleet", items: [{ id: "extra", text: "Backups" }], links: [{ from: "chat", to: "extra" }] }, "Codex");
    const [fleetLine] = byline();
    expect(fleetLine.text).toBe("Drawn by Claude, Codex");
    const shapes = b.live().filter((e) => ["rectangle", "ellipse", "diamond"].includes(e.type) && (e.customData as { area?: string }).area === "fleet");
    expect(fleetLine.y).toBeGreaterThan(Math.max(...shapes.map((e) => e.y + e.height)));
    expect(b.view().areas.flatMap((a) => a.items).some((i) => i.text.startsWith("Drawn by"))).toBe(false);
    b.draw({ area: "plan", remove: ["*"] }, "Codex");
    expect(byline()).toHaveLength(1);
  });

  it("leaves people's drawings alone unless a person asked", () => {
    const b = new Board();
    b.person({ id: "theirs", x: 10, y: 10, width: 300, height: 200 });
    expect(() => b.draw({ items: [{ id: "theirs", text: "mine now" }] })).toThrow(/drawn by a person/);
    expect(() => b.draw({ remove: ["theirs"] })).toThrow(/drawn by a person/);
    b.draw({ remove: ["*"], title: "Notes" });
    expect(b.view().people.map((i) => i.id)).toEqual(["theirs"]);
    b.draw({ area: "plan", items: [{ id: "a", text: "Next" }], links: [{ from: "a", to: "theirs" }] });
    expect(b.overlaps()).toEqual([]);
    expect(b.live().find((e) => e.id === "theirs")).toMatchObject({ x: 10, y: 10, width: 300 });
    b.draw({ items: [{ id: "theirs", text: "As asked" }], people: true });
    expect(b.view().people[0].text).toBe("As asked");
  });

  it("keeps two areas with the same ids apart", () => {
    const b = new Board();
    b.draw({ area: "one", items: [{ id: "start", text: "First" }] });
    b.draw({ area: "two", items: [{ id: "start", text: "Second" }], links: [{ from: "start", to: "one/start" }] }, "Codex");
    expect(b.view().areas.map((a) => a.items[0].text)).toEqual(["First", "Second"]);
    expect(b.view("two").links).toEqual([{ from: "two/start", to: "one/start", text: "", by: "Codex", area: "two" }]);
    expect(b.overlaps()).toEqual([]);
  });

  it("places items where it is told, and draws outlines", () => {
    const b = new Board();
    b.draw({ area: "site", items: [{ id: "lot", points: [[0, 0], [800, 0], [800, 500], [0, 500], [0, 0]], color: "green" }, { id: "door", text: "Door", x: 340, y: 430, w: 120, h: 60 }] });
    const items = b.view("site").areas[0].items;
    expect(items.find((i) => i.id === "lot")).toMatchObject({ type: "line", x: 0, y: 0, w: 800, h: 500 });
    expect(items.find((i) => i.id === "door")).toMatchObject({ x: 340, y: 430, w: 120, h: 60 });
  });

  it("says what is wrong and changes nothing", () => {
    const b = new Board();
    for (const [input, why] of [
      [{}, /Nothing to draw/], [{ items: [{ text: "x" }] }, /needs an id/], [{ items: [{ id: "a", type: "star" }] }, /must be one of/],
      [{ items: [{ id: "a", x: 1e9, y: 0 }] }, /must be a number/], [{ items: [{ id: "a", link: "javascript:alert(1)" }] }, /web address/],
      [{ items: [{ id: "a" }], links: [{ from: "a", to: "nope" }] }, /no "nope"/], [{ remove: ["nope"] }, /no "nope"/], [{ nodes: [] }, /Unknown field/],
      [{ items: [{ id: "a", type: "line" }] }, /needs points/],
    ] as const) expect(() => b.draw(input)).toThrow(why);
    expect(b.live()).toEqual([]);
  });
});
