import { disconnect, tiktokCreator } from "@/lib/accounts";
import { type Params, route } from "@/lib/api";
import { UserError } from "@/lib/util";

export const GET = route(async (me, _req, { params }: Params<"id">) => {
  try {
    return await tiktokCreator(me.email, (await params).id);
  } catch (e) {
    throw e instanceof UserError ? e : new UserError((e as Error).message.slice(0, 200), 409);
  }
});
export const DELETE = route(async (me, _req, { params }: Params<"id">) => disconnect(me.email, (await params).id));
