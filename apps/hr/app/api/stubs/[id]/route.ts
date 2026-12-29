import { type Params, vroute } from "@/lib/api";
import { fromBooks } from "@/lib/books";
import { UserError } from "@/lib/util";

export const GET = vroute(async (v, _req, { params }: Params<"id">) => {
  const { id } = await params;
  if (!/^[a-z0-9]{1,40}$/i.test(id)) throw new UserError("Not found", 404);
  const stub = await fromBooks(`stubs/${id}`, v.email);
  if (!stub) throw new UserError("Not found", 404);
  return stub;
});
