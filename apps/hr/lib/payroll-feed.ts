import { isDay } from "./days";
import { q } from "./db";
import { holidayDays } from "./hr";
import { UserError } from "./util";

export interface FeedPerson {
  id: string;
  email: string;
  name: string;
  title: string;
  department: string;
  startDate: string | null;
  endDate: string | null;
  active: boolean;
  employmentType: string;
}

export async function feedPeople(): Promise<FeedPerson[]> {
  return q<FeedPerson>(
    `SELECT id::text AS id, email, name, title, department, to_char(start_date, 'YYYY-MM-DD') AS "startDate", to_char(end_date, 'YYYY-MM-DD') AS "endDate",
       active, employment_type AS "employmentType"
     FROM employees ORDER BY lower(name), id`,
  );
}

export async function feedTimeOff(from: unknown, to: unknown): Promise<{ holidays: string[]; timeOff: { email: string; kind: string; startDate: string; endDate: string }[] }> {
  if (!isDay(from) || !isDay(to) || from > to) throw new UserError("from and to must be days");
  const [holidays, timeOff] = await Promise.all([
    holidayDays(from, to),
    q<{ email: string; kind: string; startDate: string; endDate: string }>(
      `SELECT employee_email AS email, kind, to_char(start_date, 'YYYY-MM-DD') AS "startDate", to_char(end_date, 'YYYY-MM-DD') AS "endDate"
       FROM pto_requests WHERE status = 'approved' AND start_date <= $2 AND end_date >= $1 ORDER BY start_date, id`,
      [from, to],
    ),
  ]);
  return { holidays, timeOff };
}
