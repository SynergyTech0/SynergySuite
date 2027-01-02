import { redirect } from "next/navigation";
import { ApproveAi } from "@/components/ApproveAi";
import { readAsk } from "@/lib/ai-apps";
import { currentUser } from "@/lib/api";
import { publicUrl, UserError } from "@/lib/util";

export const dynamic = "force-dynamic";

export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const given = Object.fromEntries(Object.entries(await searchParams).filter((e): e is [string, string] => typeof e[1] === "string"));
  const me = await currentUser();
  if (!me) {
    const here = `${publicUrl()}/oauth/authorize?${new URLSearchParams(given)}`;
    redirect(process.env.SUITE_DOMAIN ? `https://sso.${process.env.SUITE_DOMAIN}/oauth2/start?rd=${encodeURIComponent(here)}` : "/signed-out");
  }
  try {
    const ask = await readAsk(given);
    return <ApproveAi given={given} name={ask.name} host={ask.host} familiar={ask.familiar} email={me.email} />;
  } catch (e) {
    if (!(e instanceof UserError)) throw e;
    return <main className="links-page"><h1>That didn&apos;t connect</h1><p>{e.message}</p><a href="/">Open Social</a></main>;
  }
}
