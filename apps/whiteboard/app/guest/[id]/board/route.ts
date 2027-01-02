import { type Params, publicRoute } from "@/lib/api";
import { guestBoard } from "@/lib/boards";
import { guestFor } from "@/lib/guest.mjs";
import { UserError } from "@/lib/util";

export const GET = publicRoute(async (req, { params }: Params<"id">) => {
  let guest;
  try {
    guest = await guestFor(req.headers.get("x-guest-ticket"));
  } catch {
    throw new UserError("Couldn't check your access. Try again in a moment.", 503);
  }
  if (!guest) throw new UserError("Your guest access to this whiteboard has ended.", 403);
  return { board: await guestBoard(guest.source, (await params).id), me: { email: guest.email, name: guest.name } };
});
