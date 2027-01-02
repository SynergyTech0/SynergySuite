import { listAccounts, platformApps } from "@/lib/accounts";
import { listAis, mcpUrl } from "@/lib/ai-apps";
import { isAdmin, route } from "@/lib/api";
import { profile } from "@/lib/people";
import { maxUpload } from "@/lib/store";

export const GET = route(async (me) => {
  const admin = isAdmin(me.email);
  const apps = await platformApps();
  return { email: me.email, admin, accounts: await listAccounts(me.email), ...(await profile(me.email)), ais: await listAis(me.email), connector: mcpUrl(), maxBytes: maxUpload(), apps: admin ? apps : apps.map(({ id, name, ready, reviewed }) => ({ id, name, ready, reviewed })) };
});
