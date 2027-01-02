import { needGroup, startConnect } from "@/lib/accounts";
import { type Params, route } from "@/lib/api";

export const POST = route(async (me, _req, { params }: Params<"id">) => ({ url: await startConnect(me.email, needGroup((await params).id)) }));
