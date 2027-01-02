import { NextResponse } from "next/server";
import { appUrl } from "@synergy/config";
import { dropCanvas, linkedCanvas } from "@/lib/canvas";
import { fromSuiteServer } from "@/lib/svc";
import { UserError } from "@/lib/util";

async function answer(work: () => Promise<Record<string, unknown>>): Promise<Response> {
  if (!(await fromSuiteServer())) return NextResponse.json({ error: "Not found" }, { status: 404 });
  try {
    return NextResponse.json(await work());
  } catch (err) {
    if (err instanceof UserError) return NextResponse.json({ error: err.message }, { status: err.status });
    console.error("[loop] svc", err);
    return NextResponse.json({ error: "Something went wrong" }, { status: 500 });
  }
}

export const PUT = (req: Request) =>
  answer(async () => {
    const out = await linkedCanvas((await req.json().catch(() => null)) ?? {});
    return { ...out, url: `${appUrl("loop")}/canvas/${out.id}` };
  });

export const DELETE = (req: Request) => answer(() => dropCanvas(new URL(req.url).searchParams.get("source")));
