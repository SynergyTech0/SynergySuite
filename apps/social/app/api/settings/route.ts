import { body, route } from "@/lib/api";
import { aiModels, keyFor, saveAi, savePage, saveVoice } from "@/lib/people";
import { testAi } from "@/lib/posts";
import { UserError } from "@/lib/util";

export const POST = route(async (me, req) => {
  const b = await body(req);
  if (b.what === "page") return savePage(me.email, b);
  if (b.what === "voice") return saveVoice(me.email, b.voice);
  if (b.what === "models") return { models: await aiModels(b.provider, await keyFor(me.email, b.provider, b.key)) };
  if (b.what === "ai") return saveAi(me.email, b);
  if (b.what === "ai-test") {
    try {
      if (!(await testAi(me.email)).trim()) throw new Error("empty");
      return { ok: true };
    } catch (e) {
      throw new UserError((e as { status?: number }).status === 429 ? "The key works, but the account is out of credit or busy" : "That model didn't answer. Choose another one.", 409);
    }
  }
  throw new UserError("Bad request body");
});
