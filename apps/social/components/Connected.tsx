"use client";
import { useEffect } from "react";

export function Connected({ problem }: { problem: string }) {
  useEffect(() => {
    const c = new BroadcastChannel("synergy-social");
    c.postMessage("connected");
    c.close();
    if (!problem) window.close();
  }, [problem]);
  return (
    <div className="links-page">
      <h1>{problem ? "That didn't connect" : "Connected"}</h1>
      <p>{problem || "You can close this window."}</p>
      <a href="/">Back to Social</a>
    </div>
  );
}
