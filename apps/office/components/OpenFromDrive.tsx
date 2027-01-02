"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { setPendingImport } from "@/lib/slides/pending-import";
import { setDriveLoading } from "@/lib/drive-client";

const PATH = { doc: "doc", sheet: "sheet", slide: "slides" } as const;

async function json<T>(res: Response): Promise<T> {
  const out = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(out.error || "Something went wrong");
  return out as T;
}

export default function OpenFromDrive({ driveId }: { driveId: string }) {
  const router = useRouter();
  const [problem, setProblem] = useState("");
  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void (async () => {
      try {
        const file = await json<{ id: string; kind: keyof typeof PATH; name: string; load: boolean }>(
          await fetch("/api/drive/open", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ drive: driveId }) }),
        );
        if (file.load) {
          const res = await fetch(`/api/drive/${file.id}/file`);
          if (!res.ok) await json(res);
          setPendingImport(file.id, new File([await res.blob()], file.name));
          setDriveLoading(file.id);
        }
        router.replace(`/${PATH[file.kind]}/${file.id}`);
      } catch (e) {
        setProblem((e as Error).message);
      }
    })();
  }, [driveId, router]);
  return (
    <main className="h-full grid place-items-center p-6 text-center text-slate-600" role={problem ? "alert" : "status"}>
      {problem ? (
        <div>
          <h1 className="text-lg font-semibold text-slate-800">Can&apos;t open that file</h1>
          <p className="mt-1">{problem}</p>
          <a href="/" className="inline-block mt-4 text-indigo-600 hover:underline">Go to your documents</a>
        </div>
      ) : (
        <p>Opening from Drive…</p>
      )}
    </main>
  );
}
