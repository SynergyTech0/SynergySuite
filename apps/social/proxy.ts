import { NextResponse, type NextRequest } from "next/server";

export function proxy(request: NextRequest) {
  const res = NextResponse.next();
  const domain = process.env.SUITE_DOMAIN;
  const asking = request.nextUrl.pathname.startsWith("/oauth/authorize");
  res.headers.set("Content-Security-Policy", `frame-ancestors ${asking ? "'none'" : `'self' ${domain ? `https://*.${domain}` : "http://localhost:*"}`}`);
  if (asking) res.headers.set("Referrer-Policy", "no-referrer");
  return res;
}

export const config = {
  matcher: ["/((?!api/|mcp|oauth/token|oauth/register|oauth/revoke|m/|_next/static|_next/image|favicon.ico|icon.svg|app-icon.svg).*)"],
};
