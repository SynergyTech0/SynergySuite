import { OauthError, register } from "@/lib/ai-apps";
import { oauth } from "@/lib/oauth-http";

export const POST = oauth(async (req) => {
  const b = await req.json().catch(() => null);
  if (!b || typeof b !== "object") throw new OauthError("invalid_client_metadata", "Send the app's details as JSON");
  return register(b);
}, 201);
