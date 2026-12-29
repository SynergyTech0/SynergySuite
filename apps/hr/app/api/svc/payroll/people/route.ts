import { svcRoute } from "@/lib/api";
import { feedPeople } from "@/lib/payroll-feed";

export const GET = svcRoute(() => feedPeople());
