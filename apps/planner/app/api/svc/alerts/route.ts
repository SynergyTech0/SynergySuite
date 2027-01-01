import { NextResponse } from "next/server";
import { and, asc, eq, gt, gte, inArray, isNotNull, lt } from "drizzle-orm";
import { cameThroughGateway } from "@synergy/identity";
import { db } from "@/db";
import { boards, cards, notifications, users } from "@/db/schema";
import { canSeeBoard, notFound } from "@/lib/authz";

const DAY = 86400000;
const LIMIT = 500;

function fromSuiteServer(req: Request) {
  const secret = process.env.PROXY_SHARED_SECRET;
  return secret ? cameThroughGateway(req.headers, secret) : process.env.NODE_ENV !== "production";
}

export async function GET(req: Request) {
  if (!fromSuiteServer(req)) return notFound();
  const url = new URL(req.url);
  const since = new Date(url.searchParams.get("since") ?? "");
  if (Number.isNaN(since.getTime())) return NextResponse.json({ error: "since must be a date" }, { status: 400 });

  const card = {
    cardId: cards.id, title: cards.title, issueKey: cards.issueKey, dueDate: cards.dueDate,
    boardId: cards.boardId, board: boards.title, userId: users.id, email: users.email,
  };
  const open = and(eq(cards.isComplete, false), eq(cards.isArchived, false), eq(boards.isClosed, false));

  const told = await db.select({ ...card, id: notifications.id, actorId: notifications.actorId, createdAt: notifications.createdAt })
    .from(notifications)
    .innerJoin(cards, eq(cards.id, notifications.cardId))
    .innerJoin(boards, eq(boards.id, cards.boardId))
    .innerJoin(users, eq(users.id, notifications.userId))
    .where(and(open, eq(notifications.type, "assigned"), gt(notifications.createdAt, since), eq(cards.assigneeId, notifications.userId)))
    .orderBy(asc(notifications.createdAt)).limit(LIMIT);

  const actorIds = [...new Set(told.map((t) => t.actorId).filter((v): v is string => !!v))];
  const names = new Map(!actorIds.length ? [] : (await db.select({ id: users.id, name: users.name }).from(users)
    .where(inArray(users.id, actorIds))).map((u) => [u.id, u.name]));
  const today = new Date(Math.floor(Date.now() / DAY) * DAY);
  const due = url.searchParams.get("due") !== "1" ? [] : await db.select(card)
    .from(cards)
    .innerJoin(boards, eq(boards.id, cards.boardId))
    .innerJoin(users, eq(users.id, cards.assigneeId))
    .where(and(open, isNotNull(cards.dueDate), gte(cards.dueDate, today), lt(cards.dueDate, new Date(today.getTime() + DAY))))
    .orderBy(asc(cards.dueDate)).limit(LIMIT);

  const seen = new Map<string, boolean>();
  const visible = async (r: { userId: string; boardId: string; email: string | null }) => {
    if (!r.email) return false;
    const key = `${r.userId} ${r.boardId}`;
    if (!seen.has(key)) seen.set(key, await canSeeBoard(r.userId, r.boardId));
    return seen.get(key)!;
  };
  const assigned = [];
  for (const { userId, actorId, ...r } of told) {
    if (await visible({ userId, ...r })) assigned.push({ ...r, actor: actorId ? names.get(actorId) ?? null : null });
  }
  const dueToday = [];
  for (const { userId, ...r } of due) if (await visible({ userId, ...r })) dueToday.push(r);
  return NextResponse.json({ assigned, due: dueToday });
}
