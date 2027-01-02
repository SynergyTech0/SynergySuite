import { follow } from "@/lib/links";

const headers = { "cache-control": "no-store", "x-robots-tag": "noindex", "referrer-policy": "strict-origin-when-cross-origin" };

export async function GET(req: Request, { params }: { params: Promise<{ code: string }> }) {
  const early = /prefetch|prerender/i.test(`${req.headers.get("purpose")} ${req.headers.get("sec-purpose")}`);
  const url = await follow((await params).code, req.headers.get("user-agent"), early || req.method === "HEAD").catch(() => null);
  return url ? new Response(null, { status: 302, headers: { ...headers, location: url } }) : new Response("This link isn't here any more.", { status: 404, headers });
}
