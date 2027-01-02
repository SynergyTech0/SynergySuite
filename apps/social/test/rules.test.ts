import { describe, expect, it } from "vitest";
import { chunks } from "../lib/platforms/tiktok";
import { captionLength, compose, countsClicks, problems, saysAd } from "../lib/rules";

const MB = 1024 ** 2;
const link = { name: "Glow serum", url: "https://social.example.com/go/abcdefghj" };
const media = { seconds: 30, bytes: 10 * MB };

describe("captions", () => {
  it("counts X the way X does", () => {
    expect(captionLength("x", `hi https://example.com/${"a".repeat(200)}`)).toBe(26);
    expect(captionLength("x", "日本🧴")).toBe(6);
  });
  it("marks ads at the start and adds the link where links work", () => {
    expect(compose("facebook", "Try this", link, true, "")).toBe(`#ad Try this\n\n${link.url}`);
    expect(compose("instagram", "Try this", link, true, "https://social.example.com/p/me")).toBe("#ad Try this\n\n🔗 Glow serum: link in bio");
    expect(compose("instagram", "Try this", link, true, "")).toBe("#ad Try this");
    expect(compose("facebook", "#ad Try this", link, true, "")).toBe(`#ad Try this\n\n${link.url}`);
  });
  it("shortens to fit without losing the ad label or link", () => {
    const out = compose("x", "word ".repeat(200), link, true, "");
    expect(captionLength("x", out)).toBeLessThanOrEqual(280);
    expect(out.startsWith("#ad ")).toBe(true);
    expect(out.endsWith(link.url)).toBe(true);
  });
  it("only accepts a clear ad label near the start", () => {
    expect(saysAd("#ad hi")).toBe(true);
    expect(saysAd("#adorable hi")).toBe(false);
    expect(saysAd(`${"x".repeat(150)} #ad`)).toBe(false);
  });
});

describe("checks before approval", () => {
  const t = { platform: "x" as const, handle: "me", connected: true, caption: "#ad hi", title: "", options: {} };
  it("passes a good post and names each problem in a bad one", () => {
    expect(problems(t, media, true)).toEqual([]);
    expect(problems({ ...t, caption: "hi" }, media, true)[0]).toMatch(/say it is an ad/);
    expect(problems({ ...t, caption: "a".repeat(281) }, media, false)[0]).toMatch(/1 characters too long/);
    expect(problems(t, { seconds: 141, bytes: 1 }, true)[0]).toMatch(/over 2 minutes 20 seconds/);
  });
  it("makes the person choose TikTok's audience and YouTube's audience", () => {
    expect(problems({ ...t, platform: "tiktok" }, media, true)[0]).toMatch(/choose who can see it/);
    expect(problems({ ...t, platform: "tiktok", options: { privacy: "SELF_ONLY" } }, media, true)[0]).toMatch(/can't be private/);
    expect(problems({ ...t, platform: "youtube", title: "T" }, media, true)[0]).toMatch(/made for children/);
  });
});

it("splits TikTok uploads the way TikTok asks", () => {
  expect(chunks(64 * MB).ranges).toEqual([[0, 64 * MB - 1]]);
  const big = chunks(95 * MB);
  expect(big.ranges).toHaveLength(9);
  expect(big.ranges[8]).toEqual([80 * MB, 95 * MB - 1]);
});

it("leaves Amazon links as they are", () => {
  expect(countsClicks("https://www.amazon.co.uk/dp/1?tag=me")).toBe(false);
  expect(countsClicks("https://amzn.to/abc")).toBe(false);
  expect(countsClicks("https://notamazon.com/x")).toBe(true);
});
