import { Unsure } from "./http";
import type { Options } from "../rules";

export type Job = {
  token: string;
  externalId: string;
  handle: string;
  title: string;
  caption: string;
  ad: boolean;
  options: Options;
  media: { file: string; bytes: number; seconds: number; url: string };
};

export type Seen = { state: "wait" | "live" | "inbox"; id?: string; url?: string; note?: string };
export type Counts = { views?: number | null; likes?: number | null; comments?: number | null; shares?: number | null };

export type Adapter = {
  prepare?(job: Job): Promise<string>;
  prepared?(job: Job, ref: string): Promise<boolean>;
  publish(job: Job, ref: string): Promise<string>;
  recover?(job: Job, ref: string): Promise<{ posted: string } | "again" | "unsure">;
  check(job: Job, id: string): Promise<Seen>;
  counts(job: Job, id: string): Promise<Counts>;
};

export const num = (v: unknown): number | null => {
  const n = typeof v === "string" && v ? Number(v) : v;
  return typeof n === "number" && Number.isFinite(n) && n >= 0 ? Math.floor(n) : null;
};

export function made(who: string, id: unknown): string {
  if ((typeof id !== "string" && typeof id !== "number") || !/^[\w-]+$/.test(String(id))) throw new Unsure(`${who} did not say where the post is`);
  return String(id);
}
