import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb } from "@synergy/db";

// Runs against a real Postgres when TEST_DATABASE_URL is set, in a database of its own ("<name>_hr").
const base = process.env.TEST_DATABASE_URL;
const ann = "ann@example.com"; // HR admin
const mo = "mo@example.com"; // manages Eve
const eve = "eve@example.com"; // manages Zed
const zed = "zed@example.com";
process.env.HR_ADMIN_EMAILS = ann;
process.env.BOOKS_SVC_TOKEN = "books-token";
process.env.COMPLIANCE_TOKEN = "test-token";

async function ownDatabase(url: string, suffix: string): Promise<string> {
  const u = new URL(url);
  const name = `${u.pathname.slice(1)}_${suffix}`;
  const admin = createDb({ connectionString: url, max: 1 });
  await admin.q(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
  await admin.q(`CREATE DATABASE "${name}"`);
  await admin.close();
  u.pathname = `/${name}`;
  return u.toString();
}

describe.skipIf(!base)("hr against Postgres", async () => {
  if (base) process.env.DATABASE_URL = await ownDatabase(base, "hr");
  const hr = await import("../lib/hr");
  const { searchFor } = await import("../lib/search");
  const { db, q } = await import("../lib/db");
  const searchRoute = await import("../app/api/compliance/search/route");
  const exportRoute = await import("../app/api/compliance/export/route");

  const as = (email: string) => hr.viewer({ email, name: email.split("@")[0] });
  const ids: Record<string, string> = {};

  beforeAll(async () => {
    const a = await as(ann);
    for (const [email, name, manager, extra] of [
      [ann, "Ann Admin", "", {}],
      [mo, "Mo Manager", ann, { department: "Sales" }],
      [eve, "Eve Lead", mo, { department: "Sales", title: "Team lead", startDate: "2025-01-06" }],
      [zed, "Zed New", eve, { department: "Sales", startDate: "2026-10-26" }],
    ] as const) {
      ids[email] = (await hr.createEmployee(a, { email, name, managerEmail: manager, ...extra })).id;
    }
  });
  afterAll(async () => {
    await db().close();
  });

  it("refuses duplicates and non-admin writes", async () => {
    await expect(hr.createEmployee(await as(ann), { email: eve, name: "Again" })).rejects.toThrow(/already/);
    await expect(hr.createEmployee(await as(mo), { email: "x@example.com", name: "X" })).rejects.toThrow(/Only HR admins/);
    await expect(hr.updateEmployee(await as(zed), ids[eve], { phone: "1" })).rejects.toThrow(/Only HR admins/);
  });

  it("shows each viewer only what they may see", async () => {
    const zedView = await hr.getEmployee(await as(zed), ids[eve]);
    expect(zedView.tier).toBe("directory");
    expect(zedView).not.toHaveProperty("start_date");
    const moView = await hr.getEmployee(await as(mo), ids[zed]); // an indirect report
    expect(moView.tier).toBe("team");
    expect(moView.start_date).toBe("2026-10-26");
    expect(moView).not.toHaveProperty("home_address");
    expect((await hr.getEmployee(await as(eve), ids[eve])).tier).toBe("self");
    expect((await hr.getEmployee(await as(ann), ids[eve])).tier).toBe("hr");
  });

  it("lets people keep their own contact details, but not their job", async () => {
    const e = await hr.updateEmployee(await as(eve), ids[eve], { title: "CEO", emergencyContact: "Sam, 555-0100", homeAddress: "1 Main St" });
    expect(e.title).toBe("Team lead");
    expect(e.emergency_contact).toBe("Sam, 555-0100");
  });

  it("refuses a reporting loop", async () => {
    await expect(hr.updateEmployee(await as(ann), ids[mo], { managerEmail: zed })).rejects.toThrow(/loop/);
  });

  it("runs time off: request, overlap, who may decide, balances and privacy", async () => {
    await hr.setHoliday(await as(ann), { day: "2026-10-21", name: "Founders day" });
    const r = await hr.requestTimeOff(await as(eve), { kind: "vacation", startDate: "2026-10-19", endDate: "2026-10-23", note: "Trip" });
    expect(r.days).toBe(4);
    await expect(hr.requestTimeOff(await as(eve), { kind: "sick", startDate: "2026-10-23", endDate: "2026-10-23" })).rejects.toThrow(/already have time off/);
    await expect(hr.decideTimeOff(await as(eve), r.id, { status: "approved" })).rejects.toThrow(/Someone else/);
    await expect(hr.decideTimeOff(await as(zed), r.id, { status: "approved" })).rejects.toThrow(/manager or HR/);
    expect((await hr.listTimeOff(await as(mo), "approvals")).map((x) => x.id)).toEqual([r.id]);
    expect(await hr.listTimeOff(await as(zed), "approvals")).toEqual([]);
    await hr.decideTimeOff(await as(mo), r.id, { status: "approved", note: "Enjoy" });
    await expect(hr.decideTimeOff(await as(ann), r.id, { status: "denied" })).rejects.toThrow(/already decided/);
    const bal = await hr.balances(eve, 2026);
    expect(bal?.find((b) => b.kind === "vacation")).toMatchObject({ allowance: 15, used: 4, remaining: 11 });
    const seenByZed = (await hr.listTimeOff(await as(zed), "calendar", "2026-10-01", "2026-10-31")).find((x) => x.id === r.id)!;
    expect(seenByZed.kind).toBeNull();
    expect(seenByZed.note).toBe("");
    const seenByMo = (await hr.listTimeOff(await as(mo), "calendar", "2026-10-01", "2026-10-31")).find((x) => x.id === r.id)!;
    expect(seenByMo.kind).toBe("vacation");
  });

  it("starts an onboarding checklist and gives each task to the right person", async () => {
    const a = await as(ann);
    const [tpl] = (await hr.listTemplates()).filter((t) => t.kind === "onboarding");
    await hr.startChecklist(a, { employeeId: ids[zed], templateId: tpl.id });
    const zedTasks = await hr.myTasks(await as(zed));
    const eveTasks = await hr.myTasks(await as(eve));
    const annTasks = await hr.myTasks(a);
    expect(zedTasks.every((t) => t.owner === "employee")).toBe(true);
    expect(eveTasks.every((t) => t.owner === "manager")).toBe(true);
    expect(annTasks.every((t) => t.owner === "hr")).toBe(true);
    expect(zedTasks.length + eveTasks.length + annTasks.length).toBe(tpl.tasks.length);
    expect(eveTasks.find((t) => t.title.startsWith("Order a laptop"))!.due).toBe("2026-10-19"); // a week before the start date
    await expect(hr.setTaskDone(await as(mo), zedTasks[0].id, true)).rejects.toThrow(/someone else/);
    await hr.setTaskDone(await as(zed), zedTasks[0].id, true);
    expect((await hr.myTasks(await as(zed))).length).toBe(zedTasks.length - 1);
    expect((await hr.listChecklists(await as(mo))).length).toBe(1); // Zed is on Mo's team
    expect(await hr.listChecklists(await as("nobody@example.com"))).toEqual([]);
  });

  it("gives Books the people, approved time off and holidays, with the shared token only", async () => {
    const people = await import("../app/api/svc/payroll/people/route");
    const timeOff = await import("../app/api/svc/payroll/time-off/route");
    const ask = (route: { GET: (r: Request) => Promise<Response> }, query = "", token = "books-token") =>
      route.GET(new Request(`http://hr/api/svc/payroll${query}`, { headers: { authorization: `Bearer ${token}` } }));
    expect((await ask(people, "", "wrong")).status).toBe(401);
    const staff = (await (await ask(people)).json()) as Record<string, unknown>[];
    expect(staff.find((p) => p.email === eve)).toEqual({
      id: ids[eve], email: eve, name: "Eve Lead", title: "Team lead", department: "Sales", startDate: "2025-01-06", endDate: null, active: true, employmentType: "full_time",
    });
    const away = (await (await ask(timeOff, "?from=2026-10-19&to=2026-11-01")).json()) as { holidays: string[]; timeOff: { email: string; kind: string }[] };
    expect(away.holidays).toHaveLength(1);
    expect(away.timeOff).toEqual([expect.objectContaining({ email: eve, kind: "vacation" })]);
    expect((await ask(timeOff, "?from=x&to=2026-11-01")).status).toBe(400);
  });

  it("asks Books for the signed-in person's own pay stubs", async () => {
    const { fromBooks } = await import("../lib/books");
    const asked: string[] = [];
    const answer = (status: number) => (async (url: string) => (asked.push(url), new Response('{"stubs":[],"w2Years":[]}', { status }))) as unknown as typeof fetch;
    const env = { BOOKS_SVC_TOKEN: "t", BOOKS_INTERNAL_URL: "http://books:1/" } as unknown as NodeJS.ProcessEnv;
    expect(await fromBooks("stubs", "a+b@example.com", { fetch: answer(200), env })).toEqual({ stubs: [], w2Years: [] });
    expect(asked[0]).toBe("http://books:1/api/svc/payroll/stubs?email=a%2Bb%40example.com");
    await expect(fromBooks("stubs/x", eve, { fetch: answer(404), env })).rejects.toThrow("Not found");
    await expect(fromBooks("stubs", eve, { fetch: answer(500), env })).rejects.toThrow("isn't answering");
    expect(await fromBooks("stubs", eve, { env: {} as unknown as NodeJS.ProcessEnv })).toBeNull();
  });

  it("finds people and time off in suite search, each person seeing only theirs", async () => {
    const people = await searchFor(await as(zed), { query: "eve" });
    expect(people.results.map((r) => r.kind)).toEqual(["person"]);
    expect((await searchFor(await as(zed), { query: "trip", kinds: ["timeoff"] })).results).toEqual([]);
    expect((await searchFor(await as(mo), { query: "trip", kinds: ["timeoff"] })).results).toHaveLength(1);
  });

  it("answers the Admin center: a person's HR file by custodian, with full export", async () => {
    const call = (route: { POST: (r: Request) => Promise<Response> }, body: unknown, token = "test-token") =>
      route.POST(new Request("http://hr/api/compliance", { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify(body) }));
    expect((await call(searchRoute, {}, "wrong")).status).toBe(401);
    const [run] = await q<{ id: string }>("INSERT INTO pay_runs (period_start, period_end, pay_date, frequency, status, created_by) VALUES ('2026-10-19', '2026-11-01', '2026-11-06', 'biweekly', 'paid', $1) RETURNING id", [ann]);
    await q("INSERT INTO paychecks (run_id, employee_id, employee_email, employee_name, hours, profile, result, gross_cents, net_cents) VALUES ($1, $2, $3, 'Eve Lead', '{}', '{}', '{\"grossCents\": 200000, \"earnings\": [], \"deductions\": [], \"taxes\": []}', 200000, 150000)", [run.id, ids[eve], eve]);
    const res = (await (await call(searchRoute, { custodians: [eve] })).json()) as { hits: { id: string; kind: string; owner: string }[]; total: number };
    const kinds = res.hits.filter((h) => h.owner === eve).map((h) => h.kind).sort();
    expect(kinds).toEqual(["employee", "paycheck", "timeoff"]);
    // Eve also shows up as the manager on Zed's record and as Zed's checklist manager.
    expect(res.hits.some((h) => h.owner === zed && h.kind === "employee")).toBe(true);
    const onlyPay = (await (await call(searchRoute, { custodians: [eve], kinds: ["paycheck"] })).json()) as { hits: { id: string }[] };
    const exp = (await (await call(exportRoute, { ids: onlyPay.hits.map((h) => h.id) })).json()) as { items: { metadata: { paycheck: { result: { grossCents: number } } } }[] };
    expect(exp.items.map((i) => i.metadata.paycheck.result.grossCents)).toEqual([200_000]);
    const word = (await (await call(searchRoute, { query: "Founders" })).json()) as { total: number };
    expect(word.total).toBe(0); // holidays aren't anyone's content
  });

  it("writes an audit trail", async () => {
    const rows = await q<{ action: string }>("SELECT action FROM audit");
    expect(rows.map((r) => r.action)).toEqual(expect.arrayContaining(["employee.create", "timeoff.approved"]));
  });
});
