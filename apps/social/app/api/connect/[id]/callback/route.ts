import { finishConnect, needGroup } from "@/lib/accounts";
import { type Params, route } from "@/lib/api";
import { publicUrl, UserError } from "@/lib/util";

export const GET = route(async (me, req, { params }: Params<"id">) => {
  const back = new URL("/connected", publicUrl());
  try {
    await finishConnect(me.email, needGroup((await params).id), new URL(req.url).searchParams);
  } catch (e) {
    console.error("[social] connect:", (e as Error).message);
    back.searchParams.set("problem", e instanceof UserError ? e.message : "The platform didn't finish the connection. Try again.");
  }
  return new Response(null, { status: 303, headers: { location: back.toString(), "referrer-policy": "no-referrer", "cache-control": "no-store" } });
});
