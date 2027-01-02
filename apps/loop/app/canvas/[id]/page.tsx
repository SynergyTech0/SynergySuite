import { CanvasView } from "@/components/CanvasView";
import { currentUser } from "@/lib/api";
import { collabUrl } from "@/lib/collab-url";
import { appUrl } from "@synergy/config";

export const dynamic = "force-dynamic";

export default async function Page({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ comment?: string }> }) {
  const me = await currentUser();
  const { id } = await params;
  const { comment } = await searchParams;
  if (!me) return <p className="embedmsg">Sign in to Synergy to see this canvas.</p>;
  return <CanvasView id={id} me={me} collabUrl={collabUrl()} chatUrl={appUrl("chat")} comment={comment ?? null} />;
}
