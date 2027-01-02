import { identity } from "@/lib/identity";
import * as drive from "@/lib/drive";

export const dynamic = "force-dynamic";
const signedOut = () => Response.json({ error: "unauthenticated" }, { status: 401 });
type Ctx = { params: Promise<{ id: string }> };

export async function GET(_req: Request, { params }: Ctx) {
  const me = await identity();
  if (!me.email) return signedOut();
  const { id } = await params;
  return drive.answer(() => drive.readFile(me, id));
}

export async function PUT(req: Request, { params }: Ctx) {
  const me = await identity();
  if (!me.email) return signedOut();
  const { id } = await params;
  return drive.answer(async () => {
    if (Number(req.headers.get("content-length") ?? 0) > drive.MAX_BYTES) throw new drive.DriveError("That file is too big to save", 413);
    return drive.saveFile(me, id, new Uint8Array(await req.arrayBuffer()), new URL(req.url).searchParams.get("overwrite") === "1");
  });
}
