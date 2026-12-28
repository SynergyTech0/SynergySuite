import { assertAgent } from "@/lib/agents";
import { body, route } from "@/lib/api";
import { handoffConfig } from "@/lib/handoff";
import { available, saveSettings, settings } from "@/lib/assist";

/** The support assistant's settings, for agents to see; admins change them with POST. */
export const GET = route(async (me) => {
  assertAgent(me);
  return { available: await available(), handoffReady: handoffConfig() !== null, settings: await settings() };
});

export const POST = route(async (me, req) => saveSettings(me, await body(req)));
