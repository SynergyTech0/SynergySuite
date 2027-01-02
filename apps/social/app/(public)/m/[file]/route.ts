import { mediaLinkOk } from "@/lib/secret";
import { videoResponse } from "@/lib/store";
import { isId } from "@/lib/util";

export async function GET(req: Request, { params }: { params: Promise<{ file: string }> }) {
  const id = (await params).file.replace(/\.mp4$/, "");
  const p = new URL(req.url).searchParams;
  if (!isId(id) || !mediaLinkOk(id, p.get("e"), p.get("s"))) return new Response("Not found", { status: 404 });
  return videoResponse(req, id);
}
