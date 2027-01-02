import { body, route } from "@/lib/api";
import { addLink, listLinks } from "@/lib/links";

export const GET = route(async (me) => ({ links: await listLinks(me.email) }));
export const POST = route(async (me, req) => addLink(me.email, await body(req)));
