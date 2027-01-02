import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { publicPage } from "@/lib/people";

export const dynamic = "force-dynamic";
type Props = { params: Promise<{ slug: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const page = await publicPage((await params).slug);
  return { title: page?.title ?? "Not found", description: page?.intro || undefined };
}

export default async function Page({ params }: Props) {
  const page = await publicPage((await params).slug);
  if (!page) notFound();
  return (
    <main className="links-page">
      <h1>{page.title}</h1>
      {page.intro && <p className="muted">{page.intro}</p>}
      <p className="small muted">Ad: I may earn a commission if you buy through these links.</p>
      {page.links.map((l) => <a key={l.url} href={l.url} rel="sponsored nofollow noopener">{l.name}</a>)}
      {!page.links.length && <p className="muted">Nothing here yet.</p>}
    </main>
  );
}
