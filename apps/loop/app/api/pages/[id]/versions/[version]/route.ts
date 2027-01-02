import { type Params, route } from "@/lib/api";
import { getVersion } from "@/lib/canvas";

export const GET = route(async (me, _req, { params }: Params<"id" | "version">) => {
  const { id, version } = await params;
  return getVersion(me, id, version);
});
