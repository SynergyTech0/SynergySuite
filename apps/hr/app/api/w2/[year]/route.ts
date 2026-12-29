import { type Params, vroute } from "@/lib/api";
import { fromBooks } from "@/lib/books";
import { UserError } from "@/lib/util";

export const GET = vroute(async (v, _req, { params }: Params<"year">) => {
  const { year } = await params;
  const copy = /^\d{4}$/.test(year) ? await fromBooks(`w2/${year}`, v.email) : null;
  if (!copy) throw new UserError("Not found", 404);
  return copy;
});
