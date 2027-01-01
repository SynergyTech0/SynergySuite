import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { boards, cards, notifications, users, workspaceMembers } from "@/db/schema";
import { closeDb, resetDb } from "../helpers/db";
import { seedTenant, type Tenant } from "../helpers/seed";
import { GET } from "@/app/api/svc/alerts/route";

const DAY = 86400000;
const today = () => new Date(Math.floor(Date.now() / DAY) * DAY);
const ask = (query: string, secret = "s3cret") =>
  GET(new Request(`http://planner:3600/api/svc/alerts?${query}`, { headers: { "x-proxy-auth-secret": secret } }));
const since = `since=${encodeURIComponent(new Date(Date.now() - 60000).toISOString())}`;
const before = process.env.PROXY_SHARED_SECRET;

let alice: Tenant;
let carol: string;

beforeEach(async () => {
  process.env.PROXY_SHARED_SECRET = "s3cret";
  await resetDb();
  alice = await seedTenant("alice");
  const [u] = await db.insert(users).values({ authSub: "sub-carol", email: "carol@example.com", name: "Carol" }).returning();
  carol = u.id;
  await db.insert(workspaceMembers).values({ workspaceId: alice.workspaceId, userId: carol, role: "member" });
  await db.update(cards).set({ assigneeId: carol, dueDate: today() }).where(eq(cards.id, alice.cardId));
  await db.insert(notifications).values({ userId: carol, actorId: alice.userId, type: "assigned", boardId: alice.boardId, cardId: alice.cardId });
});
afterEach(() => {
  if (before === undefined) delete process.env.PROXY_SHARED_SECRET; else process.env.PROXY_SHARED_SECRET = before;
});
afterAll(closeDb);

describe("alerts for Chat", () => {
  it("is only for suite servers", async () => {
    expect((await ask(since, "wrong")).status).toBe(404);
    expect((await ask("since=soon")).status).toBe(400);
  });

  it("lists new assignments, and cards due today only when asked", async () => {
    const first = await (await ask(since)).json();
    expect(first.assigned).toHaveLength(1);
    expect(first.assigned[0]).toMatchObject({ email: "carol@example.com", cardId: alice.cardId, boardId: alice.boardId });
    expect(first.assigned[0].actor).toBeTruthy();
    expect(first.due).toEqual([]);
    const second = await (await ask(`${since}&due=1`)).json();
    expect(second.due).toMatchObject([{ email: "carol@example.com", cardId: alice.cardId }]);
    expect((await (await ask(`since=${encodeURIComponent(new Date(Date.now() + 60000).toISOString())}`)).json()).assigned).toEqual([]);
  });

  it("leaves out finished cards, closed boards and people who lost access", async () => {
    await db.update(cards).set({ isComplete: true }).where(eq(cards.id, alice.cardId));
    expect(await (await ask(`${since}&due=1`)).json()).toEqual({ assigned: [], due: [] });
    await db.update(cards).set({ isComplete: false }).where(eq(cards.id, alice.cardId));
    await db.update(boards).set({ isClosed: true }).where(eq(boards.id, alice.boardId));
    expect(await (await ask(`${since}&due=1`)).json()).toEqual({ assigned: [], due: [] });
    await db.update(boards).set({ isClosed: false }).where(eq(boards.id, alice.boardId));
    await db.delete(workspaceMembers).where(eq(workspaceMembers.userId, carol));
    expect(await (await ask(`${since}&due=1`)).json()).toEqual({ assigned: [], due: [] });
  });
});
