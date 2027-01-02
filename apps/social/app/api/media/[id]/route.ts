import { type Params, route } from "@/lib/api";
import { q } from "@/lib/db";
import { thumb, videoResponse } from "@/lib/store";
import { needId, UserError } from "@/lib/util";

export const GET = route(async (me, req, { params }: Params<"id">) => {
  const id = needId((await params).id);
  if (!(await q("SELECT 1 FROM media WHERE id = $1 AND owner = $2", [id, me.email])).length) throw new UserError("Not found", 404);
  if (!new URL(req.url).searchParams.has("thumb")) return videoResponse(req, id);
  const jpg = await thumb(id);
  return jpg ? new Response(new Uint8Array(jpg), { headers: { "content-type": "image/jpeg", "cache-control": "private, max-age=3600" } }) : new Response("Not found", { status: 404 });
});
