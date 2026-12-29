import { W2Form } from "@/components/W2Form";

export const dynamic = "force-dynamic";

export default async function Page({ params }: { params: Promise<{ year: string }> }) {
  return <W2Form year={(await params).year} />;
}
