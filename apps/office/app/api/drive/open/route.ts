import { newDocumentLabel } from "@/lib/policy";
import { identity } from "@/lib/identity";
import * as drive from "@/lib/drive";

export const dynamic = "force-dynamic";
const signedOut = () => Response.json({ error: "unauthenticated" }, { status: 401 });

export async function POST(req: Request) {
  const me = await identity();
  if (!me.email) return signedOut();
  const body = (await req.json().catch(() => ({}))) as { drive?: unknown };
  return drive.answer(() => drive.openFile(me, body.drive, newDocumentLabel));
}
