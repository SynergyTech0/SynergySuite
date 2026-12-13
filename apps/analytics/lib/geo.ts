import { createWriteStream } from "node:fs";
import { mkdir, rename, stat } from "node:fs/promises";
import { dirname } from "node:path";
import { createGunzip } from "node:zlib";
import { pipeline } from "node:stream/promises";
import https from "node:https";
import maxmind, { type CityResponse, type Reader } from "maxmind";

/**
 * Coarse, offline geolocation from a visitor's address. The address is looked up locally against
 * the DB-IP City Lite database (CC-BY 4.0 — "IP Geolocation by DB-IP", https://db-ip.com); no
 * address is ever sent to a third party. Only country/region/city and the city's approximate
 * coordinates are kept (see db.ts); the address itself is never stored.
 *
 * The ~150MB database is NOT baked into the image (the Next apps share one Dockerfile). Instead it
 * is downloaded once at runtime to GEO_DB_PATH and cached on a mounted volume, refreshed monthly.
 * Until it finishes downloading, geoFor returns blanks and analytics keeps working — geo simply
 * fills in once the database is ready.
 */
const DB_PATH = process.env.GEO_DB_PATH || "/app/data/dbip-city-lite.mmdb";
const PRIVATE_IP = /^(?:10\.|127\.|169\.254\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.|::1$|fc|fd|fe80:)/i;
const g = globalThis as unknown as { __geoDb?: Promise<Reader<CityResponse> | null> };

function monthUrl(d: Date): string {
  const m = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
  return `https://download.db-ip.com/free/dbip-city-lite-${m}.mmdb.gz`;
}

async function fresh(path: string): Promise<boolean> {
  try {
    const s = await stat(path);
    return s.size > 1_000_000 && Date.now() - s.mtimeMs < 40 * 86_400_000;
  } catch {
    return false;
  }
}

function download(url: string, dest: string): Promise<void> {
  return new Promise((res, rej) => {
    https
      .get(url, (r) => {
        if ((r.statusCode === 301 || r.statusCode === 302) && r.headers.location) {
          r.resume();
          download(r.headers.location, dest).then(res, rej);
          return;
        }
        if (r.statusCode !== 200) {
          r.resume();
          rej(new Error(`HTTP ${r.statusCode}`));
          return;
        }
        pipeline(r, createGunzip(), createWriteStream(dest)).then(res, rej);
      })
      .on("error", rej);
  });
}

async function ensure(): Promise<Reader<CityResponse> | null> {
  try {
    if (!(await fresh(DB_PATH))) {
      await mkdir(dirname(DB_PATH), { recursive: true });
      const tmp = `${DB_PATH}.tmp`;
      const now = new Date();
      try {
        await download(monthUrl(now), tmp);
      } catch {
        const prev = new Date(now);
        prev.setUTCMonth(prev.getUTCMonth() - 1); // this month's file may not be published yet
        await download(monthUrl(prev), tmp);
      }
      await rename(tmp, DB_PATH);
    }
    return await maxmind.open<CityResponse>(DB_PATH);
  } catch (e) {
    console.error("[analytics] geo db unavailable:", (e as Error).message);
    g.__geoDb = undefined; // let a later request retry the download instead of failing forever
    return null;
  }
}

function reader(): Promise<Reader<CityResponse> | null> {
  if (!g.__geoDb) g.__geoDb = ensure(); // lazily downloaded on the first real lookup
  return g.__geoDb;
}

export type Geo = { country: string; region: string; city: string; lat: number | null; lon: number | null };
const BLANK: Geo = { country: "", region: "", city: "", lat: null, lon: null };

/** Country/region/city (+ the city's approximate coordinates) for an address; blanks for a private,
 *  local or unknown one, or while the database is still downloading. Never throws. */
export async function geoFor(ip: unknown): Promise<Geo> {
  const raw = String(ip ?? "").trim();
  if (!raw || raw === "local") return BLANK;
  const addr = raw.replace(/^::ffff:/i, ""); // unwrap IPv4-mapped IPv6
  if (PRIVATE_IP.test(addr)) return BLANK;
  try {
    const r = await reader();
    if (!r) return BLANK;
    const m = r.get(addr);
    if (!m) return BLANK;
    return {
      country: m.country?.iso_code || m.registered_country?.iso_code || "",
      region: m.subdivisions?.[0]?.iso_code || "",
      city: m.city?.names?.en || "",
      lat: m.location?.latitude ?? null,
      lon: m.location?.longitude ?? null,
    };
  } catch {
    return BLANK;
  }
}
