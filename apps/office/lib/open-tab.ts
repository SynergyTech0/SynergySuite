export function openTab(path: string): void {
  if (window.self === window.top) window.open(path, "_blank");
  else window.parent.postMessage({ type: "synergy:open", url: new URL(path, location.href).href }, "*");
}
