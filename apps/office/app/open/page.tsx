import OpenFromDrive from "@/components/OpenFromDrive";

export const dynamic = "force-dynamic";

export default async function Page({ searchParams }: { searchParams: Promise<{ drive?: string }> }) {
  return <OpenFromDrive driveId={(await searchParams).drive ?? ""} />;
}
