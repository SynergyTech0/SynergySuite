import { type Params, route } from "@/lib/api";
import { listVersions } from "@/lib/canvas";

export const GET = route(async (me, _req, { params }: Params<"id">) => listVersions(me, (await params).id));
