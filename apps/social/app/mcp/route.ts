import { serve } from "@/lib/mcp";

export const dynamic = "force-dynamic";
export const POST = async (req: Request) => {
  try {
    return await serve(req);
  } catch (e) {
    console.error("[social] mcp:", e instanceof Error ? e.stack || e.message : e);
    return Response.json({ jsonrpc: "2.0", id: null, error: { code: -32603, message: "Something went wrong" } }, { status: 500 });
  }
};
