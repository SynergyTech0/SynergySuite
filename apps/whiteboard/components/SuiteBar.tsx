"use client";
import { usePathname } from "next/navigation";
import { createElement, useEffect } from "react";

// The suite header with the app launcher, shared by every Synergy app (see @synergy/shell).
// The element upgrades once the shell bundle loads; until then it holds its height so nothing jumps.
export function SuiteBar({ app, user, domain }: { app: string; user: string; domain?: string }) {
  const guest = usePathname()?.startsWith("/guest/");
  useEffect(() => {
    if (!guest) void import("@synergy/shell");
  }, [guest]);
  if (guest) return null;
  return createElement("synergy-app-bar", {
    app,
    user,
    domain: domain || undefined,
    style: { display: "block", minHeight: 48, flex: "0 0 auto", background: "#1f2937" },
  });
}
