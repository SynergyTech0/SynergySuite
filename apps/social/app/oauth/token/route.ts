import { token } from "@/lib/ai-apps";
import { form, oauth } from "@/lib/oauth-http";

export const POST = oauth(async (req) => token(await form(req)));
