import { disconnectAi } from "@/lib/ai-apps";
import { type Params, route } from "@/lib/api";

export const DELETE = route(async (me, _req, { params }: Params<"id">) => disconnectAi(me.email, (await params).id));
