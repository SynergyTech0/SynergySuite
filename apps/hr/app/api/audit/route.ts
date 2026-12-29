import { vroute } from "@/lib/api";
import { q } from "@/lib/db";
import { UserError } from "@/lib/util";

/** The latest changes to records and time off decisions, for HR admins. */
export const GET = vroute(async (v) => {
  if (!v.roles.hrAdmin) throw new UserError("Only HR admins can see the change log", 403);
  return q("SELECT id::text, at, actor, action, subject, detail FROM audit ORDER BY at DESC LIMIT 300");
});
