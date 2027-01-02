import { q } from "./db";
import { countsClicks } from "./rules";
import { shortCode } from "./secret";
import { needId, text, UserError, webAddress } from "./util";

export type Link = { id: string; name: string; url: string; counted: boolean; on_page: boolean };

export const listLinks = (owner: string) =>
  q<Link & { clicks: number }>(
    `SELECT l.id, l.name, l.url, l.counted, l.on_page,
       (SELECT COALESCE(sum(c.n), 0)::int FROM clicks c WHERE c.code = l.page_code OR c.code IN (SELECT t.code FROM targets t JOIN posts p ON p.id = t.post_id WHERE p.link_id = l.id)) AS clicks
     FROM links l WHERE l.owner = $1 AND NOT l.removed ORDER BY l.created_at DESC`, [owner]);

export async function addLink(owner: string, b: Record<string, unknown>, onPage = true): Promise<{ id: string }> {
  const name = text(b.name, 80);
  if (!name) throw new UserError("Name the product or store");
  const url = webAddress(b.url);
  const [row] = await q<{ id: string }>("INSERT INTO links (owner, name, url, counted, page_code, on_page) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id", [owner, name, url, countsClicks(url), shortCode(), onPage]);
  return row;
}

export async function editLink(owner: string, id: string, b: Record<string, unknown>): Promise<void> {
  const rows = await q("UPDATE links SET on_page = COALESCE($3, on_page), removed = COALESCE($4, removed) WHERE id = $1 AND owner = $2 RETURNING id", [
    needId(id), owner, typeof b.onPage === "boolean" ? b.onPage : null, b.removed === true ? true : null,
  ]);
  if (!rows.length) throw new UserError("Not found", 404);
}

const ROBOT = /bot|crawl|spider|slurp|preview|facebookexternalhit|facebot|whatsapp|telegram|discord|slack|skype|embed|curl|wget|python|java\/|go-http|headless|monitor|scan/i;

export async function follow(code: string, agent: string | null, prefetch: boolean): Promise<string | null> {
  if (!/^[a-z0-9]{6,20}$/.test(code)) return null;
  const [l] = await q<{ url: string }>(
    `SELECT l.url FROM links l WHERE l.page_code = $1
     UNION ALL SELECT l.url FROM targets t JOIN posts p ON p.id = t.post_id JOIN links l ON l.id = p.link_id WHERE t.code = $1 LIMIT 1`, [code]);
  if (!l) return null;
  const robot = prefetch || !agent || ROBOT.test(agent);
  await q(
    `INSERT INTO clicks (code, day, n, bots) VALUES ($1, current_date, $2, $3)
     ON CONFLICT (code, day) DO UPDATE SET n = clicks.n + EXCLUDED.n, bots = clicks.bots + EXCLUDED.bots`, [code, robot ? 0 : 1, robot ? 1 : 0]).catch((e) => console.error("[social] click:", e.message));
  return l.url;
}
