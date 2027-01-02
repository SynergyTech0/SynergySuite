import { needGroup, savePlatformApp } from "@/lib/accounts";
import { body, type Params, requireAdmin, route } from "@/lib/api";

export const PUT = route(async (me, req, { params }: Params<"id">) => {
  requireAdmin(me);
  return savePlatformApp(me.email, needGroup((await params).id), await body(req));
});
