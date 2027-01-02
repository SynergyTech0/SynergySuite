import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { NextRequest } from "next/server";
import { middleware } from "../middleware.ts";

const before = process.env.SUITE_DOMAIN;
const policy = () => middleware(new NextRequest("https://office.example.com/")).headers.get("content-security-policy");

afterEach(() => {
  if (before === undefined) delete process.env.SUITE_DOMAIN;
  else process.env.SUITE_DOMAIN = before;
});

test("only the suite's own apps may show Office in a frame", () => {
  process.env.SUITE_DOMAIN = "example.com";
  assert.equal(policy(), "frame-ancestors 'self' https://*.example.com");
  delete process.env.SUITE_DOMAIN;
  assert.equal(policy(), "frame-ancestors 'self' http://localhost:*");
});
