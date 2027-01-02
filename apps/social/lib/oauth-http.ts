import { OauthError } from "./ai-apps";

const headers = { "cache-control": "no-store", pragma: "no-cache" };

export const oauth = (fn: (req: Request) => Promise<unknown>, status = 200) => async (req: Request): Promise<Response> => {
  try {
    if (Number(req.headers.get("content-length") ?? 0) > 32_768) throw new OauthError("invalid_request", "That request is too big", 413);
    return Response.json((await fn(req)) ?? {}, { status, headers });
  } catch (e) {
    if (e instanceof OauthError) return Response.json({ error: e.code, error_description: e.message }, { status: e.status, headers });
    console.error("[social] ai sign-in:", e instanceof Error ? e.stack || e.message : e);
    return Response.json({ error: "server_error" }, { status: 500, headers });
  }
};

export async function form(req: Request): Promise<Record<string, string | undefined>> {
  const raw = await req.text();
  let f: Record<string, string | undefined>;
  try {
    f = req.headers.get("content-type")?.includes("json") ? JSON.parse(raw) : Object.fromEntries(new URLSearchParams(raw));
  } catch {
    throw new OauthError("invalid_request", "That request can't be read");
  }
  const basic = /^Basic (.+)$/i.exec(req.headers.get("authorization") ?? "")?.[1];
  if (basic && !f.client_id) f.client_id = Buffer.from(basic, "base64").toString("utf8").split(":")[0];
  return Object.fromEntries(Object.entries(f ?? {}).filter(([, v]) => typeof v === "string"));
}
