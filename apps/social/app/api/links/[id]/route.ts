import { body, type Params, route } from "@/lib/api";
import { editLink } from "@/lib/links";

export const PATCH = route(async (me, req, { params }: Params<"id">) => editLink(me.email, (await params).id, await body(req)));
