const chatUrl = (env) =>
  (env.CHAT_INTERNAL_URL || (env.NODE_ENV === "production" ? "http://chat:3080" : "http://localhost:3080")).replace(/\/+$/, "");

export async function guestFor(ticket, { env = process.env, fetch: f = fetch } = {}) {
  if (typeof ticket !== "string" || !ticket || ticket.length > 1000) return null;
  const res = await f(`${chatUrl(env)}/api/svc/guests/access`, {
    method: "POST",
    headers: { "content-type": "application/json", ...(env.PROXY_SHARED_SECRET ? { "x-proxy-auth-secret": env.PROXY_SHARED_SECRET } : {}) },
    body: JSON.stringify({ ticket }),
    cache: "no-store",
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) throw new Error(`Chat answered ${res.status}`);
  const a = await res.json();
  return a.ok === true && a.source && a.guest?.email ? { source: a.source, email: a.guest.email, name: a.guest.name || "Guest" } : null;
}

export const GUEST_BOARD_SQL = "SELECT 1 FROM boards b WHERE b.id = $1 AND b.source = $2 AND b.held_deleted_at IS NULL";
