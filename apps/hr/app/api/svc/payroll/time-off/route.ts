import { svcRoute } from "@/lib/api";
import { feedTimeOff } from "@/lib/payroll-feed";

export const GET = svcRoute((req) => {
  const q = new URL(req.url).searchParams;
  return feedTimeOff(q.get("from"), q.get("to"));
});
