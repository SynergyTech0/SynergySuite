import { NextRequest } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { middleware } from "../middleware";

const policy = () => middleware(new NextRequest("https://meet.example.com/")).headers.get("content-security-policy");

describe("framing", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("lets only the suite's own apps show Meet in a frame", () => {
    vi.stubEnv("SUITE_DOMAIN", "example.com");
    expect(policy()).toBe("frame-ancestors 'self' https://*.example.com");
  });

  it("allows local apps when no suite address is set", () => {
    vi.stubEnv("SUITE_DOMAIN", "");
    expect(policy()).toBe("frame-ancestors 'self' http://localhost:*");
  });
});
