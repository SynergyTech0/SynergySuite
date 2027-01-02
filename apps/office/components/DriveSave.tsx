"use client";

import { useCallback, useEffect, useState } from "react";
import { isDriveLoading, onDriveLoaded } from "@/lib/drive-client";

type Status = { linked: false } | { linked: true; driveId: string; name: string; ready: boolean; canSave: boolean; changed: boolean };
export type DriveBytes = () => Promise<Uint8Array | ArrayBuffer | null>;

export default function DriveSave({ docId, bytes }: { docId: string; bytes: DriveBytes }) {
  const [file, setFile] = useState<Status>({ linked: false });
  const [state, setState] = useState<"" | "saving" | "saved">("");
  const load = useCallback(() => {
    fetch(`/api/drive/${docId}`).then((r) => (r.ok ? r.json() : null)).then((s) => s && setFile(s)).catch(() => {});
  }, [docId]);
  useEffect(() => {
    load();
    return onDriveLoaded(docId, load);
  }, [docId, load]);
  useEffect(() => {
    if (state !== "saved") return;
    const t = setTimeout(() => setState(""), 4000);
    return () => clearTimeout(t);
  }, [state]);

  if (!file.linked) return null;
  if (!file.ready) {
    if (isDriveLoading(docId)) return null;
    return <a href={`/open?drive=${file.driveId}`} className="text-[13px] text-red-600 underline">Not loaded from Drive. Try again</a>;
  }
  if (!file.canSave) return <span className="text-slate-500" title={`You can only view ${file.name} in Drive. Changes stay in your Office copy.`}>View only in Drive</span>;

  const save = async () => {
    setState("saving");
    try {
      const data = await bytes();
      if (!data) throw new Error("The file isn't ready yet");
      const put = (overwrite: boolean) => fetch(`/api/drive/${docId}/file${overwrite ? "?overwrite=1" : ""}`, { method: "PUT", body: new Blob([data as BlobPart]) });
      let res = await put(false);
      let out = await res.json().catch(() => ({}));
      if (res.status === 409 && typeof out.version === "number") {
        if (!confirm(`${file.name} was changed in Drive since you opened it. Save your version over it? The other version stays in Drive's version history.`)) return setState("");
        res = await put(true);
        out = await res.json().catch(() => ({}));
      }
      if (!res.ok) throw new Error(out.error || "Something went wrong");
      setState("saved");
    } catch (e) {
      setState("");
      alert(`Could not save to Drive: ${(e as Error).message}`);
    }
  };
  return (
    <button onClick={save} disabled={state === "saving"} data-testid="btn-drive-save" title={`Save to ${file.name} in Drive`} className="text-[13px] whitespace-nowrap rounded-lg px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 disabled:opacity-50">
      {state === "saving" ? "Saving…" : state === "saved" ? "Saved to Drive" : "Save to Drive"}
    </button>
  );
}
