import { GuestBoard } from "@/components/GuestBoard";
import { collabUrl } from "@/lib/collab";

export const dynamic = "force-dynamic";

export default async function GuestBoardPage({ params }: { params: Promise<{ id: string }> }) {
  return <GuestBoard id={(await params).id} collabUrl={collabUrl()} />;
}
