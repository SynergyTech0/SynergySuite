import { NextRequest } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { proxy } from "../proxy";

const csp = () => proxy(new NextRequest("http://app.test/")).headers.get("content-security-policy");

describe("who may show this app in a frame", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("is only the suite's own apps", () => {
    vi.stubEnv("SUITE_DOMAIN", "example.com");
    expect(csp()).toBe("frame-ancestors 'self' https://*.example.com");
  });

  it("is only this computer in development", () => {
    vi.stubEnv("SUITE_DOMAIN", "");
    expect(csp()).toBe("frame-ancestors 'self' http://localhost:*");
  });
});
