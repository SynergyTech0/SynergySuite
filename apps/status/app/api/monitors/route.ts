import { body, requireAdmin, route } from "@/lib/api";
import { createMonitor, listMonitors, monitorsNow } from "@/lib/monitors";

export const GET = route(async (_me, req) => ({ monitors: await (new URL(req.url).searchParams.has("now") ? monitorsNow() : listMonitors()) }));

export const POST = route(async (me, req) => {
  requireAdmin(me);
  return { monitor: await createMonitor(await body(req)) };
});
