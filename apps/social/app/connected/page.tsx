import { Connected } from "@/components/Connected";

export default async function Page({ searchParams }: { searchParams: Promise<{ problem?: string }> }) {
  return <Connected problem={String((await searchParams).problem ?? "").slice(0, 300)} />;
}
