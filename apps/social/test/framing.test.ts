import { NextRequest } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { proxy } from "../proxy";

const policy = (path: string) => proxy(new NextRequest(`https://social.example.com${path}`)).headers.get("content-security-policy");

describe("framing", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("lets only the suite's own apps show Social in a frame", () => {
    vi.stubEnv("SUITE_DOMAIN", "example.com");
    expect(policy("/")).toBe("frame-ancestors 'self' https://*.example.com");
  });

  it("never shows the page that connects an AI in a frame", () => {
    vi.stubEnv("SUITE_DOMAIN", "example.com");
    expect(policy("/oauth/authorize?client_id=muse")).toBe("frame-ancestors 'none'");
  });
});
