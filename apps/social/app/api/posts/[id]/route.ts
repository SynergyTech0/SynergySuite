import { body, type Params, route } from "@/lib/api";
import { approve, editPost, getPost, removePost, takeBack, writeCaptions } from "@/lib/posts";
import { UserError } from "@/lib/util";

export const GET = route(async (me, _req, { params }: Params<"id">) => getPost(me.email, (await params).id));
export const PATCH = route(async (me, req, { params }: Params<"id">) => editPost(me.email, (await params).id, await body(req)));
export const DELETE = route(async (me, _req, { params }: Params<"id">) => removePost(me.email, (await params).id));
export const POST = route(async (me, req, { params }: Params<"id">) => {
  const { id } = await params;
  const b = await body(req);
  if (b.action === "write") return writeCaptions(me.email, id);
  if (b.action === "approve") return approve(me.email, id, b);
  if (b.action === "take-back") return takeBack(me.email, id);
  throw new UserError("Bad request body");
});
