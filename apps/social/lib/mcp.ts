import { type Caller, callerOf } from "./ai-apps";
import { INSTRUCTIONS, runTool, toolList, TOOLS } from "./ai-tools";
import { publicUrl } from "./util";

const NEW = "2026-07-28";
const OLD = ["2025-11-25", "2025-06-18", "2025-03-26"];
const META = "io.modelcontextprotocol/";
const SERVER = { name: "synergy-social", title: "Synergy Social", version: "1.0.0" };
const MAX_BODY = 256 * 1024;
const PER_MINUTE = 120;

const seen = new Map<string, { at: number; n: number }>();
function tooFast(id: string): boolean {
  const now = Date.now();
  if (seen.size > 5000) for (const [k, v] of seen) if (now - v.at > 60_000) seen.delete(k);
  const s = seen.get(id);
  if (!s || now - s.at > 60_000) {
    seen.set(id, { at: now, n: 1 });
    return false;
  }
  return ++s.n > PER_MINUTE;
}

const reply = (body: unknown, status = 200, headers: Record<string, string> = {}) => Response.json(body, { status, headers: { "cache-control": "no-store", ...headers } });
const wrong = (id: unknown, code: number, message: string, status = 400, data?: unknown) => reply({ jsonrpc: "2.0", id: id ?? null, error: { code, message, ...(data ? { data } : {}) } }, status);

function plainHeader(v: string | null): string | null {
  const m = /^=\?base64\?([A-Za-z0-9+/=]*)\?=$/.exec(v ?? "");
  return m ? Buffer.from(m[1], "base64").toString("utf8") : v;
}

function goodOrigin(v: string | null): boolean {
  if (!v) return true;
  try {
    return new URL(v).protocol === "https:" || v === publicUrl();
  } catch {
    return false;
  }
}

async function readBody(req: Request): Promise<string | null> {
  const parts: Uint8Array[] = [];
  let n = 0;
  for await (const c of (req.body ?? []) as unknown as AsyncIterable<Uint8Array>) {
    if ((n += c.length) > MAX_BODY) return null;
    parts.push(c);
  }
  return Buffer.concat(parts).toString("utf8");
}

type Message = { jsonrpc?: unknown; id?: unknown; method?: unknown; params?: Record<string, unknown> };

async function answer(method: string, params: Record<string, unknown>, who: Caller): Promise<Record<string, unknown> | undefined> {
  if (method === "tools/list") return { tools: toolList };
  if (method === "tools/call") {
    const tool = TOOLS.find((t) => t.name === params.name);
    if (!tool) return undefined;
    const args = params.arguments && typeof params.arguments === "object" && !Array.isArray(params.arguments) ? (params.arguments as Record<string, unknown>) : {};
    return runTool(tool, who.owner, args, who.name);
  }
  return undefined;
}

export async function serve(req: Request): Promise<Response> {
  if (!goodOrigin(req.headers.get("origin"))) return wrong(null, -32600, "This web page can't use the connector", 403);
  const who = await callerOf(req.headers.get("authorization"));
  if (!who) {
    const expired = req.headers.has("authorization") ? 'error="invalid_token", ' : "";
    return reply({ error: "invalid_token", error_description: "Sign in to Social first" }, 401, { "www-authenticate": `Bearer ${expired}resource_metadata="${publicUrl()}/.well-known/oauth-protected-resource/mcp", scope="social"` });
  }
  if (tooFast(who.id)) return reply({ error: "slow_down" }, 429, { "retry-after": "60" });
  const raw = await readBody(req);
  if (raw === null) return wrong(null, -32600, "That request is too big", 413);
  let m: Message;
  try {
    m = JSON.parse(raw);
  } catch {
    return wrong(null, -32700, "That isn't valid JSON");
  }
  if (!m || Array.isArray(m) || m.jsonrpc !== "2.0" || typeof m.method !== "string") return wrong(null, -32600, "Send one JSON-RPC request at a time");
  if (m.id === undefined) return new Response(null, { status: 202 });
  if (typeof m.id !== "string" && typeof m.id !== "number") return wrong(null, -32600, "The request needs an id");
  const params = m.params && typeof m.params === "object" ? m.params : {};
  const meta = (params._meta && typeof params._meta === "object" ? params._meta : {}) as Record<string, unknown>;
  const header = req.headers.get("mcp-protocol-version");
  const asked = meta[`${META}protocolVersion`];
  const modern = asked !== undefined || header === NEW || m.method === "server/discover";

  if (!modern) {
    if (m.method === "initialize") {
      const version = OLD.includes(String(params.protocolVersion)) ? params.protocolVersion : OLD[0];
      return reply({ jsonrpc: "2.0", id: m.id, result: { protocolVersion: version, capabilities: { tools: {} }, serverInfo: SERVER, instructions: INSTRUCTIONS } });
    }
    if (header && !OLD.includes(header)) return wrong(m.id, -32022, "Unsupported protocol version", 400, { supported: [NEW, ...OLD], requested: header });
    if (m.method === "ping") return reply({ jsonrpc: "2.0", id: m.id, result: {} });
    const result = await answer(m.method, params, who);
    if (result) return reply({ jsonrpc: "2.0", id: m.id, result });
    return m.method === "tools/call" ? wrong(m.id, -32602, "There is no such tool", 200) : wrong(m.id, -32601, "Method not found", 200);
  }

  const version = asked ?? header;
  if (version !== NEW) return wrong(m.id, -32022, "Unsupported protocol version", 400, { supported: [NEW, ...OLD], requested: String(version ?? "") });
  if (asked === undefined || !meta[`${META}clientCapabilities`]) return wrong(m.id, -32602, "The request is missing its version or capabilities");
  if (header !== NEW || req.headers.get("mcp-method") !== m.method || (m.method === "tools/call" && plainHeader(req.headers.get("mcp-name")) !== params.name)) return wrong(m.id, -32020, "The request headers don't match the request");
  const stamp = { resultType: "complete", _meta: { [`${META}serverInfo`]: SERVER } };
  if (m.method === "server/discover") return reply({ jsonrpc: "2.0", id: m.id, result: { ...stamp, supportedVersions: [NEW, ...OLD], capabilities: { tools: {} }, instructions: INSTRUCTIONS, ttlMs: 3600_000, cacheScope: "public" } });
  const result = await answer(m.method, params, who);
  if (!result) return m.method === "tools/call" ? wrong(m.id, -32602, "There is no such tool") : wrong(m.id, -32601, "Method not found", 404);
  return reply({ jsonrpc: "2.0", id: m.id, result: { ...stamp, ...result, ...(m.method === "tools/list" ? { ttlMs: 3600_000, cacheScope: "public" } : {}) } });
}
