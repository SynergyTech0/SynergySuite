import { vroute } from "@/lib/api";
import { fromBooks } from "@/lib/books";

export const GET = vroute(async (v) => (await fromBooks("stubs", v.email)) ?? { stubs: [], w2Years: [] });
