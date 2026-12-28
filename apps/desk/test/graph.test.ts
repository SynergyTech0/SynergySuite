import { simpleParser } from "mailparser";
import { afterAll, beforeAll, expect, it, describe, vi } from "vitest";

const url = process.env.TEST_DATABASE_URL;
if (url) {
  process.env.DATABASE_URL = url;
  process.env.DESK_DATABASE_URL = url;
}

const MAILBOX = "support@example.com";
const mime = (from: string, subject: string, body: string, extra = "") =>
  `From: ${from}\r\nTo: ${MAILBOX}\r\nSubject: ${subject}\r\nMessage-ID: <${Math.random()}@x.test>\r\n${extra}\r\n${body}\r\n`;

describe.skipIf(!url)("Microsoft 365 mailbox", async () => {
  const { pollOnce } = await import("../lib/poller");
  const { mailState } = await import("../lib/mailer");
  const tickets = await import("../lib/tickets");
  const { q } = await import("../lib/db");
  const admin = { email: "a@example.com", name: "A", role: "admin" as const, scope: "all" as const };

  const inbox = new Map<string, { raw: string; read: boolean; broken?: boolean }>();
  const out: string[] = [];
  const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { "content-type": "application/json" } });

  beforeAll(async () => {
    await q("TRUNCATE tickets, ticket_messages, ticket_counters RESTART IDENTITY CASCADE");
    Object.assign(process.env, { DESK_GRAPH_TENANT: "t", DESK_GRAPH_CLIENT_ID: "c", DESK_GRAPH_CLIENT_SECRET: "s", DESK_GRAPH_MAILBOX: MAILBOX });
    vi.stubGlobal("fetch", async (u: string, init: RequestInit = {}) => {
      if (u.startsWith("https://login.microsoftonline.com/t/")) return json({ access_token: "tok", expires_in: 3600 });
      expect(u).toContain(`/users/${encodeURIComponent(MAILBOX)}/`);
      expect((init.headers as Record<string, string>).authorization).toBe("Bearer tok");
      if (u.endsWith("/sendMail")) return out.push(Buffer.from(String(init.body), "base64").toString()), new Response(null, { status: 202 });
      if (u.includes("/mailFolders/inbox/")) return json({ value: [...inbox].filter(([, m]) => !m.read).map(([id]) => ({ id, receivedDateTime: id })) });
      const id = /messages\/([^/]+)/.exec(u)![1];
      const m = inbox.get(id)!;
      if (init.method === "PATCH") return (m.read = true), json({});
      return m.broken ? json({ error: { code: "ErrorInternal" } }, 500) : new Response(m.raw);
    });
  });
  afterAll(() => {
    vi.unstubAllGlobals();
    for (const k of Object.keys(process.env)) if (k.startsWith("DESK_GRAPH_")) delete process.env[k];
  });

  it("files unread mail once, skipping robots and its own replies, and keeps what failed unread", async () => {
    expect(mailState()).toEqual({ inbound: true, outbound: true });
    inbox.set("1", { raw: mime("Pat <pat@example.org>", "Printer jam", "It eats paper"), read: false });
    inbox.set("2", { raw: mime("bot@example.org", "Out of office", "Away", "Auto-Submitted: auto-replied\r\n"), read: false });
    inbox.set("3", { raw: mime(MAILBOX, "Re: x", "ours"), read: false });
    inbox.set("4", { raw: "", read: false, broken: true });
    expect(await pollOnce()).toBe(1);
    expect(await pollOnce()).toBe(0);
    expect((await tickets.list(admin)).map((t) => t.subject)).toEqual(["Printer jam"]);
    expect([...inbox.values()].map((m) => m.read)).toEqual([true, true, true, false]);
  });

  it("sends a threaded reply from the mailbox", async () => {
    const [t] = await tickets.list(admin);
    expect((await tickets.reply(t.id, admin.email, { body: "Try tray 2" })).emailed).toBe(true);
    const sent = await simpleParser(out[0]);
    expect(sent.from?.text).toBe(MAILBOX);
    expect(sent.subject).toBe(`Re: Printer jam [${t.number}]`);
    expect(sent.inReplyTo).toMatch(/@x\.test>$/);
    expect(sent.text?.trim()).toBe("Try tray 2");
  });
});
