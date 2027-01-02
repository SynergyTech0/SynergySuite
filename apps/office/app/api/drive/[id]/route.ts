import { identity } from "@/lib/identity";
import * as drive from "@/lib/drive";

export const dynamic = "force-dynamic";
const signedOut = () => Response.json({ error: "unauthenticated" }, { status: 401 });
type Ctx = { params: Promise<{ id: string }> };

export async function GET(_req: Request, { params }: Ctx) {
  const me = await identity();
  if (!me.email) return signedOut();
  const { id } = await params;
  return drive.answer(() => drive.status(me, id));
}

export async function PATCH(_req: Request, { params }: Ctx) {
  const me = await identity();
  if (!me.email) return signedOut();
  const { id } = await params;
  return drive.answer(() => drive.loaded(me, id));
}
