import type { Me } from "./api";
import { q, tx } from "./db";
import { canEdit, dropWorkspace, isUuid, pageRole, ydoc } from "./loop";
import { UserError, cleanEmail, text } from "./util";

export type CanvasPerson = { email: string; name: string; role: "editor" | "viewer" };

const SOURCE = /^chat:\d{1,18}$/;

export function canvasSource(v: unknown): string {
  if (typeof v !== "string" || !SOURCE.test(v)) throw new UserError("Bad source");
  return v;
}

function people(v: unknown): CanvasPerson[] {
  const seen = new Map<string, CanvasPerson>();
  for (const raw of Array.isArray(v) ? v.slice(0, 2000) : []) {
    const p = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
    const email = cleanEmail(p.email);
    seen.set(email, { email, name: text(p.name, 120), role: p.role === "viewer" ? "viewer" : "editor" });
  }
  return [...seen.values()];
}

export async function linkedCanvas(input: { source?: unknown; title?: unknown; people?: unknown }): Promise<{ id: string; workspaceId: string; created: boolean }> {
  const source = canvasSource(input.source);
  const title = text(input.title, 120) || "Canvas";
  const who = people(input.people);
  return tx(async (tq) => {
    const [made] = await tq<{ id: string }>(
      "INSERT INTO workspaces (owner, name, source) VALUES ($1, $2, $1) ON CONFLICT (source) DO NOTHING RETURNING id",
      [source, title],
    );
    const [w] = await tq<{ id: string; main_page: string | null }>("SELECT id, main_page FROM workspaces WHERE source = $1 FOR UPDATE", [source]);
    if (!w) throw new UserError("That canvas was deleted", 410);
    await tq("UPDATE workspaces SET name = $2 WHERE id = $1 AND name <> $2", [w.id, title]);
    let page = w.main_page;
    if (!page) {
      const [p] = await tq<{ id: string }>(
        "INSERT INTO pages (workspace_id, title, ydoc, created_by) VALUES ($1, 'Canvas', $2, $3) RETURNING id",
        [w.id, Buffer.from(ydoc.seededState("page")), source],
      );
      page = p.id;
      await tq("UPDATE workspaces SET main_page = $2 WHERE id = $1", [w.id, page]);
    }
    await tq("DELETE FROM workspace_members WHERE workspace_id = $1 AND NOT (email = ANY($2::text[]))", [w.id, who.map((p) => p.email)]);
    for (const p of who) {
      await tq(
        `INSERT INTO workspace_members (workspace_id, email, role, name, added_by) VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (workspace_id, email) DO UPDATE SET role = EXCLUDED.role, name = EXCLUDED.name`,
        [w.id, p.email, p.role, p.name, source],
      );
    }
    return { id: page, workspaceId: w.id, created: !!made };
  });
}

export async function dropCanvas(sourceIn: unknown): Promise<{ kept: boolean }> {
  const [w] = await q<{ id: string }>("SELECT id FROM workspaces WHERE source = $1", [canvasSource(sourceIn)]);
  return w ? dropWorkspace(w.id) : { kept: false };
}

export type Version = { id: string; editors: string[]; started_at: string; saved_at: string };

async function readable(me: Me, pageId: string) {
  const role = await pageRole(pageId, me.email);
  if (!role) throw new UserError("That page isn't there, or you don't have access to it", 404);
  return role;
}

export async function listVersions(me: Me, pageId: string): Promise<{ versions: Version[]; canRestore: boolean }> {
  const role = await readable(me, pageId);
  const versions = await q<Version>("SELECT id, editors, started_at, saved_at FROM page_versions WHERE page_id = $1 ORDER BY id DESC LIMIT 100", [pageId]);
  return { versions, canRestore: canEdit(role) };
}

export async function getVersion(me: Me, pageId: string, versionId: string): Promise<{ state: string }> {
  await readable(me, pageId);
  if (!isUuid(pageId) || !/^\d{1,18}$/.test(versionId)) throw new UserError("That version isn't there any more", 404);
  const [v] = await q<{ ydoc: Buffer }>("SELECT ydoc FROM page_versions WHERE id = $1 AND page_id = $2", [versionId, pageId]);
  if (!v) throw new UserError("That version isn't there any more", 404);
  return { state: v.ydoc.toString("base64") };
}
