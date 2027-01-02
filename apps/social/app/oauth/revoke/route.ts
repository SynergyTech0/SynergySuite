import { revoke } from "@/lib/ai-apps";
import { form, oauth } from "@/lib/oauth-http";

export const POST = oauth(async (req) => revoke((await form(req)).token));
