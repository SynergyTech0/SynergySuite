import { body, type Params, route } from "@/lib/api";
import { settle } from "@/lib/posts";

export const POST = route(async (me, req, { params }: Params<"id">) => settle(me.email, (await params).id, (await body(req)).action));
