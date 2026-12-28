import { assertAgent } from "@/lib/agents";
import { idOf, route, type Params } from "@/lib/api";
import { dismiss, draftOf, request } from "@/lib/assist";
import { get } from "@/lib/tickets";

/** The assistant's suggested reply, for agents who can open the ticket. Sending goes through ../reply. */
export const GET = route(async (me, _req, { params }: Params<"id">) => {
  assertAgent(me);
  const id = idOf((await params).id);
  await get(id, me);
  return { draft: await draftOf(id) };
});

/** Writes a new one now; it shows as "writing" until it's done. */
export const POST = route(async (me, _req, { params }: Params<"id">) => {
  assertAgent(me);
  const id = idOf((await params).id);
  await get(id, me);
  return { draft: (await request(id)).draft };
});

export const DELETE = route(async (me, _req, { params }: Params<"id">) => {
  assertAgent(me);
  const id = idOf((await params).id);
  await get(id, me);
  await dismiss(id);
});
