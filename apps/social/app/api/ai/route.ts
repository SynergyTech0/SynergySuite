import { allow, refuse } from "@/lib/ai-apps";
import { body, route } from "@/lib/api";

export const POST = route(async (me, req) => {
  const b = await body<{ ask?: Record<string, unknown>; name?: unknown; yes?: unknown }>(req);
  return { url: b.yes === true ? await allow(me.email, b.ask ?? {}, b.name) : await refuse(b.ask ?? {}) };
});
