import { redirect } from "next/navigation";
import { SocialApp } from "@/components/SocialApp";
import { currentUser } from "@/lib/api";

export const dynamic = "force-dynamic";

export default async function Page() {
  if (!(await currentUser())) redirect("/signed-out");
  return <SocialApp />;
}
