import * as Y from "yjs";

export const MAX_TEXT = 50_000;

export class CanvasError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

function delta(text) {
  return text.toDelta().filter((op) => typeof op.insert === "string");
}

function inlineMarkdown(node) {
  if (node instanceof Y.XmlText) {
    return delta(node)
      .map(({ insert, attributes: a = {} }) => {
        const [, before, core, after] = /^(\s*)([\s\S]*?)(\s*)$/.exec(insert);
        if (!core) return insert;
        let out = core;
        if (a.code) out = `\`${out}\``;
        if (a.bold) out = `**${out}**`;
        if (a.italic) out = `_${out}_`;
        if (a.strike) out = `~~${out}~~`;
        if (a.link?.href && a.link.href !== core) out = `[${out}](${a.link.href})`;
        return before + out + after;
      })
      .join("");
  }
  if (!(node instanceof Y.XmlElement)) return "";
  if (node.nodeName === "mention") return `@${node.getAttribute("label") || node.getAttribute("email") || ""}`;
  if (node.nodeName === "hardBreak") return "\n";
  return node.toArray().map(inlineMarkdown).join("");
}

const inlineOf = (el) => el.toArray().map(inlineMarkdown).join("").trim();

function plain(node) {
  if (node instanceof Y.XmlText) return delta(node).map((op) => op.insert).join("");
  if (!(node instanceof Y.XmlElement)) return "";
  if (node.nodeName === "mention") return `@${node.getAttribute("label") || ""}`;
  return node.toArray().map(plain).join(node.nodeName === "paragraph" || node.nodeName === "heading" ? "" : " ");
}

const LISTS = new Set(["bulletList", "orderedList", "taskList"]);

function listMarkdown(list, depth) {
  const lines = [];
  let n = Number(list.getAttribute("start")) || 1;
  for (const item of list.toArray()) {
    if (!(item instanceof Y.XmlElement)) continue;
    const mark = list.nodeName === "orderedList" ? `${n++}.` : list.nodeName === "taskList" ? `- [${item.getAttribute("checked") ? "x" : " "}]` : "-";
    const own = [];
    const nested = [];
    for (const child of item.toArray()) {
      if (child instanceof Y.XmlElement && LISTS.has(child.nodeName)) nested.push(listMarkdown(child, depth + 1));
      else if (child instanceof Y.XmlElement) own.push(inlineOf(child));
    }
    lines.push(`${"  ".repeat(depth)}${mark} ${own.join(" ").replace(/\n/g, " ")}`.trimEnd(), ...nested);
  }
  return lines.join("\n");
}

function tableMarkdown(table) {
  const rows = table.toArray().filter((r) => r instanceof Y.XmlElement).map((r) =>
    r.toArray().filter((c) => c instanceof Y.XmlElement).map((c) => c.toArray().map((p) => (p instanceof Y.XmlElement ? inlineOf(p) : "")).join(" ").replace(/\n/g, " ").replace(/\|/g, "\\|")));
  if (!rows.length) return "";
  const line = (cells) => `| ${cells.join(" | ")} |`;
  return [line(rows[0]), line(rows[0].map(() => "---")), ...rows.slice(1).map(line)].join("\n");
}

function blockMarkdown(el) {
  if (!(el instanceof Y.XmlElement)) return inlineMarkdown(el);
  const name = el.nodeName;
  if (name === "heading") return `${"#".repeat(Math.max(1, (Number(el.getAttribute("level")) || 2) - 1))} ${inlineOf(el)}`;
  if (LISTS.has(name)) return listMarkdown(el, 0);
  if (name === "table") return tableMarkdown(el);
  if (name === "blockquote") return el.toArray().map((c) => `> ${blockMarkdown(c)}`).join("\n");
  if (name === "codeBlock") return `\`\`\`\n${plain(el)}\n\`\`\``;
  if (name === "horizontalRule") return "---";
  if (name === "loopComponent") return "[Live component]";
  return inlineOf(el);
}

export function toMarkdown(doc) {
  return doc.getXmlFragment("default").toArray().map(blockMarkdown).filter((b) => b.trim()).join("\n\n");
}

function element(name, attrs = {}, children = []) {
  const e = new Y.XmlElement(name);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  if (children.length) e.insert(0, children);
  return e;
}

const INLINE = /`([^`\n]+)`|\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)|\*\*(?! )([^*\n]+)(?<! )\*\*|~~(?! )([^~\n]+)(?<! )~~|(?<![\p{L}\p{N}_])_(?! )([^_\n]+)(?<! )_(?![\p{L}\p{N}_])|(?<![*\p{L}\p{N}])\*(?! )([^*\n]+)(?<! )\*(?![*\p{L}\p{N}])|(https?:\/\/[^\s<>"'`]+[^\s<>"'`.,;:!?)\]])/gu;

function runs(source, marks = {}) {
  const out = [];
  let at = 0;
  for (const m of source.matchAll(INLINE)) {
    if (m.index > at) out.push({ text: source.slice(at, m.index), marks });
    const link = (href) => ({ ...marks, link: { href, target: "_blank", rel: "noopener noreferrer", class: null } });
    if (m[1]) out.push({ text: m[1], marks: { ...marks, code: {} } });
    else if (m[2]) out.push(...runs(m[2], link(m[3])));
    else if (m[4]) out.push(...runs(m[4], { ...marks, bold: {} }));
    else if (m[5]) out.push(...runs(m[5], { ...marks, strike: {} }));
    else if (m[6] || m[7]) out.push(...runs(m[6] || m[7], { ...marks, italic: {} }));
    else if (m[8]) out.push({ text: m[8], marks: marks.link ? marks : link(m[8]) });
    at = m.index + m[0].length;
  }
  if (at < source.length) out.push({ text: source.slice(at), marks });
  return out;
}

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

function inlineNodes(source, people) {
  const named = people.filter((p) => p.name).sort((a, b) => b.name.length - a.name.length);
  const who = named.length ? new RegExp(`(?<![\\p{L}\\p{N}_])@(${named.map((p) => escapeRe(p.name)).join("|")})(?![\\p{L}\\p{N}_-])`, "giu") : null;
  const nodes = [];
  let text = null;
  const write = (s, marks) => {
    if (!s) return;
    if (!text) nodes.push((text = { node: new Y.XmlText(), parts: [] }));
    text.parts.push({ insert: s, attributes: marks });
  };
  for (const run of runs(source)) {
    let at = 0;
    if (who && !run.marks.code && !run.marks.link) {
      for (const m of run.text.matchAll(who)) {
        write(run.text.slice(at, m.index), run.marks);
        const p = named.find((x) => x.name.toLowerCase() === m[1].toLowerCase());
        nodes.push({ node: element("mention", { email: p.email, label: p.name, mid: crypto.randomUUID() }) });
        text = null;
        at = m.index + m[0].length;
      }
    }
    write(run.text.slice(at), run.marks);
  }
  for (const n of nodes) if (n.parts) n.node.applyDelta(n.parts);
  return nodes.length ? nodes.map((n) => n.node) : [new Y.XmlText()];
}

const ITEM = /^(\s*)(?:([-*•])\s+(?:\[([ xX])\]\s+)?|(\d+)[.)]\s+)(.*)$/;
const kindOf = (m) => (m[4] ? "orderedList" : m[3] !== undefined ? "taskList" : "bulletList");
const indentOf = (s) => s.replace(/\t/g, "  ").length;

function listFrom(lines, at, people) {
  const first = ITEM.exec(lines[at]);
  const indent = indentOf(first[1]);
  const kind = kindOf(first);
  const items = [];
  while (at < lines.length) {
    const m = ITEM.exec(lines[at]);
    if (!m) break;
    const depth = indentOf(m[1]);
    if (depth < indent || (depth === indent && kindOf(m) !== kind)) break;
    if (depth > indent && items.length) {
      const inner = listFrom(lines, at, people);
      items[items.length - 1].children.push(inner.node);
      at = inner.at;
      continue;
    }
    items.push({ checked: /x/i.test(m[3] ?? ""), children: [element("paragraph", {}, inlineNodes(m[5], people))] });
    at++;
  }
  const node = element(kind, kind === "orderedList" ? { start: Number(first[4]) || 1 } : {},
    items.map((i) => element(kind === "taskList" ? "taskItem" : "listItem", kind === "taskList" ? { checked: i.checked } : {}, i.children)));
  return { node, at };
}

const cells = (line) => line.trim().replace(/^\||\|$/g, "").split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, "|"));
const RULE = /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/;

export function blocksFrom(markdown, people = []) {
  const lines = String(markdown).replace(/\r/g, "").replace(/\u0000/g, "").split("\n");
  const out = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    const heading = /^(#{1,6})\s+(.*)$/.exec(line);
    if (!line.trim()) i++;
    else if (/^```/.test(line)) {
      const code = [];
      for (i++; i < lines.length && !/^```/.test(lines[i]); i++) code.push(lines[i]);
      i++;
      const text = new Y.XmlText();
      if (code.length) text.insert(0, code.join("\n"));
      out.push(element("codeBlock", {}, [text]));
    } else if (heading) {
      out.push(element("heading", { level: heading[1].length === 1 ? 2 : 3 }, inlineNodes(heading[2], people)));
      i++;
    } else if (/^\s*(-{3,}|\*{3,})\s*$/.test(line)) {
      out.push(element("horizontalRule"));
      i++;
    } else if (ITEM.test(line)) {
      const list = listFrom(lines, i, people);
      out.push(list.node);
      i = list.at;
    } else if (line.includes("|") && RULE.test(lines[i + 1] ?? "")) {
      const head = cells(line);
      const rows = [];
      for (i += 2; i < lines.length && lines[i].includes("|") && lines[i].trim(); i++) rows.push(cells(lines[i]));
      const row = (list, name) => element("tableRow", {}, head.map((_, n) => element(name, { colspan: 1, rowspan: 1 }, [element("paragraph", {}, inlineNodes(list[n] ?? "", people))])));
      out.push(element("table", {}, [row(head, "tableHeader"), ...rows.map((r) => row(r, "tableCell"))]));
    } else if (/^\s*>/.test(line)) {
      const quoted = [];
      for (; i < lines.length && /^\s*>/.test(lines[i]); i++) quoted.push(element("paragraph", {}, inlineNodes(lines[i].replace(/^\s*>\s?/, ""), people)));
      out.push(element("blockquote", {}, quoted));
    } else {
      out.push(element("paragraph", {}, inlineNodes(line.trim(), people)));
      i++;
    }
  }
  return out;
}

const norm = (s) => s.replace(/\s+/g, " ").trim().toLowerCase();

function section(fragment, title) {
  const all = fragment.toArray();
  const headings = all.filter((e) => e instanceof Y.XmlElement && e.nodeName === "heading");
  const found = headings.filter((h) => norm(plain(h)) === norm(title));
  const names = headings.map((h) => plain(h).trim()).filter(Boolean);
  if (!found.length) throw new CanvasError(names.length ? `There is no heading “${title}”. The headings are: ${names.join("; ")}` : "This canvas has no headings yet.", 404);
  if (found.length > 1) throw new CanvasError(`More than one heading is called “${title}”.`, 409);
  const start = all.indexOf(found[0]);
  const level = Number(found[0].getAttribute("level")) || 2;
  let end = start + 1;
  while (end < all.length && !(all[end] instanceof Y.XmlElement && all[end].nodeName === "heading" && (Number(all[end].getAttribute("level")) || 2) <= level)) end++;
  let next = start + 1;
  while (next < end && !(all[next] instanceof Y.XmlElement && all[next].nodeName === "heading")) next++;
  return { start, end, next };
}

const isEmpty = (e) => e instanceof Y.XmlElement && e.nodeName === "paragraph" && !plain(e).trim() && !e.toArray().some((c) => c instanceof Y.XmlElement);

function beforeBlanks(fragment, start, end) {
  const all = fragment.toArray();
  while (end > start && isEmpty(all[end - 1])) end--;
  return end;
}

function tasks(node, out = []) {
  for (const c of node.toArray()) {
    if (!(c instanceof Y.XmlElement)) continue;
    if (c.nodeName === "taskItem") out.push(c);
    tasks(c, out);
  }
  return out;
}

const ownText = (item) => item.toArray().filter((c) => c instanceof Y.XmlElement && !LISTS.has(c.nodeName)).map(plain).join(" ");

function tick(fragment, wanted, checked) {
  const found = tasks(fragment).filter((t) => norm(ownText(t)) === norm(wanted));
  if (!found.length) throw new CanvasError(`There is no checklist item “${wanted}”.`, 404);
  if (found.length > 1) throw new CanvasError(`More than one checklist item says “${wanted}”.`, 409);
  found[0].setAttribute("checked", checked);
}

const given = (v) => (typeof v === "string" && v.trim() ? v : null);
const many = (v) => (Array.isArray(v) ? v : [v]).filter((x) => given(x)).slice(0, 100);

export function readEdit(input) {
  const i = input && typeof input === "object" ? input : {};
  const edit = { add: given(i.add), under: given(i.under), replace: given(i.replace), text: typeof i.with === "string" ? i.with : null, check: many(i.check), uncheck: many(i.uncheck) };
  if (edit.replace && edit.text === null) throw new CanvasError('Send the new text for that heading in "with".');
  if (!edit.add && !edit.replace && !edit.check.length && !edit.uncheck.length) throw new CanvasError('Send "add" with Markdown to write, "replace" and "with" to rewrite what is under a heading, or "check" to tick a checklist item.');
  if ((edit.add?.length ?? 0) + (edit.text?.length ?? 0) > MAX_TEXT) throw new CanvasError(`Send up to ${MAX_TEXT} characters at a time.`, 413);
  return edit;
}

export function applyEdit(doc, edit, people = []) {
  const fragment = doc.getXmlFragment("default");
  for (const t of edit.check) tick(fragment, t, true);
  for (const t of edit.uncheck) tick(fragment, t, false);
  if (edit.replace) {
    const { start, end } = section(fragment, edit.replace);
    if (end > start + 1) fragment.delete(start + 1, end - start - 1);
    const blocks = blocksFrom(edit.text, people);
    fragment.insert(start + 1, blocks.length ? blocks : [element("paragraph", {}, [new Y.XmlText()])]);
  }
  if (edit.add) {
    const where = edit.under ? section(fragment, edit.under) : { start: -1, next: fragment.length };
    fragment.insert(beforeBlanks(fragment, where.start + 1, where.next), blocksFrom(edit.add, people));
  }
}

export function mentionsIn(doc) {
  const out = [];
  const visit = (node, block) => {
    for (const c of node.toArray()) {
      if (!(c instanceof Y.XmlElement)) continue;
      if (c.nodeName === "mention") {
        const mid = c.getAttribute("mid");
        const email = c.getAttribute("email");
        if (mid && email) out.push({ mid: String(mid), email: String(email).toLowerCase(), text: plain(block).replace(/\s+/g, " ").trim().slice(0, 300) });
      } else visit(c, c.nodeName === "paragraph" || c.nodeName === "heading" ? c : block);
    }
  };
  const fragment = doc.getXmlFragment("default");
  visit(fragment, fragment);
  return out;
}
