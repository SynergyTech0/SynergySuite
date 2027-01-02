import { NextResponse, type NextRequest } from "next/server";

export function middleware(_request: NextRequest) {
  const res = NextResponse.next();
  const domain = process.env.SUITE_DOMAIN;
  res.headers.set("Content-Security-Policy", `frame-ancestors 'self' ${domain ? `https://*.${domain}` : "http://localhost:*"}`);
  return res;
}

export const config = {
  matcher: ["/((?!api/|_next/static|_next/image|favicon.ico|icon.png|apple-icon.png).*)"],
};
