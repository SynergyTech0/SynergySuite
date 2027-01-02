import type { AiConfig } from "@synergy/ai";
import { isAiAvailable } from "@synergy/ai";
import { q } from "./db";
import { place } from "./platforms/http";
import { open, seal } from "./secret";
import { publicUrl, text, UserError } from "./util";

export const AI = {
  anthropic: { name: "Claude (Anthropic)", protocol: "anthropic", base: "https://api.anthropic.com", models: "https://api.anthropic.com/v1/models?limit=100" },
  openai: { name: "ChatGPT (OpenAI)", protocol: "openai", base: "https://api.openai.com/v1", models: "https://api.openai.com/v1/models" },
  google: { name: "Gemini (Google)", protocol: "openai", base: "https://generativelanguage.googleapis.com/v1beta/openai", models: "https://generativelanguage.googleapis.com/v1beta/openai/models" },
  xai: { name: "Grok (xAI)", protocol: "openai", base: "https://api.x.ai/v1", models: "https://api.x.ai/v1/models" },
  openrouter: { name: "OpenRouter (many models)", protocol: "openai", base: "https://openrouter.ai/api/v1", models: "https://openrouter.ai/api/v1/models" },
} as const;
type AiId = keyof typeof AI;
const known = (v: unknown): v is AiId => typeof v === "string" && Object.hasOwn(AI, v);

type Person = { email: string; slug: string | null; page_title: string; page_intro: string; page_on: boolean; voice: string; ai_provider: string; ai_model: string; ai_key: string | null };

async function person(email: string): Promise<Person> {
  await q("INSERT INTO people (email) VALUES ($1) ON CONFLICT DO NOTHING", [email]);
  return (await q<Person>("SELECT * FROM people WHERE email = $1", [email]))[0];
}

export const pageUrl = (slug: string) => `${publicUrl()}/p/${slug}`;

export async function profile(email: string) {
  const p = await person(email);
  return {
    page: { on: p.page_on, slug: p.slug ?? "", title: p.page_title, intro: p.page_intro, url: p.page_on && p.slug ? pageUrl(p.slug) : "" },
    voice: p.voice,
    ai: { provider: p.ai_provider, model: p.ai_model, ownKey: !!p.ai_key, shared: await isAiAvailable() },
    providers: (Object.keys(AI) as AiId[]).map((id) => ({ id, name: AI[id].name })),
  };
}

export async function savePage(email: string, b: Record<string, unknown>): Promise<void> {
  await person(email);
  const slug = text(b.slug, 40).toLowerCase();
  if (b.on === true && !/^[a-z0-9](?:[a-z0-9-]{1,38}[a-z0-9])$/.test(slug)) throw new UserError("The page address needs 3 to 40 letters, numbers or dashes");
  try {
    await q("UPDATE people SET slug = COALESCE(NULLIF($2, ''), slug), page_title = $3, page_intro = $4, page_on = $5 WHERE email = $1", [email, slug, text(b.title, 80), text(b.intro, 300), b.on === true]);
  } catch (e) {
    if ((e as { code?: string }).code === "23505") throw new UserError("Someone already has that page address", 409);
    throw e;
  }
}

export async function saveVoice(email: string, voice: unknown): Promise<void> {
  await person(email);
  await q("UPDATE people SET voice = $2 WHERE email = $1", [email, text(voice, 1000)]);
}

export async function aiModels(provider: unknown, key: string): Promise<string[]> {
  if (!known(provider)) throw new UserError("Choose an AI");
  const a = AI[provider];
  const headers: Record<string, string> = a.protocol === "anthropic" ? { "x-api-key": key, "anthropic-version": "2023-06-01" } : { authorization: `Bearer ${key}` };
  if (provider === "openrouter") {
    const ok = await fetch(place("https://openrouter.ai/api/v1/key"), { headers, redirect: "manual", signal: AbortSignal.timeout(15_000) }).then((r) => r.ok, () => false);
    if (!ok) throw new UserError("OpenRouter didn't accept that key");
  }
  const res = await fetch(place(a.models), { headers, redirect: "manual", signal: AbortSignal.timeout(15_000) }).catch(() => null);
  if (!res) throw new UserError(`${a.name} didn't answer. Try again.`, 502);
  if (!res.ok) throw new UserError(`${a.name} didn't accept that key`);
  const data = (await res.json().catch(() => ({}))) as { data?: { id?: unknown }[] };
  return (data.data ?? []).map((m) => String(m.id ?? "").replace(/^models\//, "")).filter((m) => m && !/embed|whisper|tts|dall-e|moderation|image|audio|realtime|transcribe|veo|imagen/i.test(m)).slice(0, 500);
}

export async function keyFor(email: string, provider: unknown, typed: unknown): Promise<string> {
  const given = text(typed, 500);
  if (given) return given;
  const p = await person(email);
  if (p.ai_key && p.ai_provider === provider) return open(p.ai_key, `ai:${email}:${p.ai_provider}`);
  throw new UserError("Paste your key first");
}

export async function saveAi(email: string, b: Record<string, unknown>): Promise<void> {
  await person(email);
  if (!b.provider) {
    await q("UPDATE people SET ai_provider = '', ai_model = '', ai_key = NULL WHERE email = $1", [email]);
    return;
  }
  const model = text(b.model, 200);
  const key = await keyFor(email, b.provider, b.key);
  const models = await aiModels(b.provider, key);
  if (!model || !models.includes(model)) throw new UserError("Choose a model from the list");
  await q("UPDATE people SET ai_provider = $2, ai_model = $3, ai_key = $4 WHERE email = $1", [email, b.provider, model, seal(key, `ai:${email}:${b.provider}`)]);
}

export async function aiFor(email: string): Promise<{ config: AiConfig | undefined; voice: string }> {
  const p = await person(email);
  if (!p.ai_key || !known(p.ai_provider)) return { config: undefined, voice: p.voice };
  const a = AI[p.ai_provider];
  return { config: { provider: a.protocol, baseUrl: place(a.base), apiKey: open(p.ai_key, `ai:${email}:${p.ai_provider}`), model: p.ai_model, timeoutMs: 120_000 }, voice: p.voice };
}

export async function bioOf(email: string): Promise<string> {
  const p = await person(email);
  return p.page_on && p.slug ? pageUrl(p.slug) : "";
}

export async function publicPage(slug: string) {
  const [p] = await q<Person>("SELECT * FROM people WHERE slug = $1 AND page_on", [slug.toLowerCase()]);
  if (!p) return null;
  const links = await q<{ name: string; url: string; counted: boolean; page_code: string }>("SELECT name, url, counted, page_code FROM links WHERE owner = $1 AND on_page AND NOT removed ORDER BY created_at DESC LIMIT 100", [p.email]);
  return { title: p.page_title || p.slug!, intro: p.page_intro, links: links.map((l) => ({ name: l.name, url: l.counted ? `/go/${l.page_code}` : l.url })) };
}

