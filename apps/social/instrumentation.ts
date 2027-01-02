export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs" || process.env.SOCIAL_WORKER === "off") return;
  const { sweep, tick, tickResults } = await import("./lib/worker");
  const clean = () => sweep().catch((e) => console.error("[social] clean up:", (e as Error).message));
  setInterval(tick, 5_000).unref();
  setInterval(tickResults, 10 * 60_000).unref();
  setTimeout(tickResults, 60_000).unref();
  setTimeout(clean, 120_000).unref();
  setInterval(clean, 24 * 3600_000).unref();
}
