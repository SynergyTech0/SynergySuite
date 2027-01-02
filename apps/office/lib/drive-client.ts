const loading = new Set<string>();
const DONE = "synergy:drive-loaded";

export const setDriveLoading = (docId: string) => void loading.add(docId);
export const isDriveLoading = (docId: string) => loading.has(docId);

export async function driveLoaded(docId: string, ok: boolean): Promise<void> {
  if (!loading.delete(docId)) return;
  if (ok) await fetch(`/api/drive/${docId}`, { method: "PATCH" }).catch(() => {});
  window.dispatchEvent(new CustomEvent(DONE, { detail: docId }));
}

export function onDriveLoaded(docId: string, run: () => void): () => void {
  const on = (e: Event) => (e as CustomEvent).detail === docId && run();
  window.addEventListener(DONE, on);
  return () => window.removeEventListener(DONE, on);
}
