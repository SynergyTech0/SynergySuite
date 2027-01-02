"use client";
import { createElement, useEffect } from "react";

export function SuiteBar({ app, user, domain }: { app: string; user: string; domain?: string }) {
  useEffect(() => {
    void import("@synergy/shell");
  }, []);
  return createElement("synergy-app-bar", {
    app,
    user,
    domain: domain || undefined,
    style: { display: "block", minHeight: 48, flex: "0 0 auto", background: "#1f2937" },
  });
}
