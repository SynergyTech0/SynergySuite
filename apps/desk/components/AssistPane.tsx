"use client";
import { PenLine } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import type { AssistSettings } from "@/lib/types";
import { api } from "./client";

type Agent = { email: string; name: string; role: "admin" | "agent"; scope: "all" | "assigned" };

// Admins turn the assistant on and pick who is told when a customer is left waiting.
export function AssistPane({ outbound, say }: { outbound: boolean; say: (t: string) => void }) {
  const [state, setState] = useState<{ available: boolean; handoffReady: boolean; settings: AssistSettings } | null>(null);
  const [agents, setAgents] = useState<Agent[]>([]);
  const load = useCallback(async () => {
    setState(await api("/api/assist"));
    setAgents(await api<Agent[]>("/api/agents"));
  }, []);
  useEffect(() => void load().catch((e) => say(e.message)), [load, say]);

  const save = async (patch: Partial<AssistSettings>) => {
    try {
      const settings = await api<AssistSettings>("/api/assist", { method: "POST", json: patch });
      setState((s) => s && { ...s, settings });
      say("Saved");
    } catch (e) {
      say((e as Error).message);
      void load().catch(() => {});
    }
  };
  const s = state?.settings;

  return (
    <>
      <section className="listpane">
        <div className="listhead">
          <div className="titlerow"><h1 className="grow">Assistant</h1></div>
          <p className="muted small hint">Writes a suggested reply to each new customer message. An agent checks it and sends it; the assistant never sends anything to a customer.</p>
        </div>
        <div className="listbody">
          {!s ? <p className="muted pad">Loading…</p> : (
            <div className="assistform">
              {!state.available && <p className="draftwarn small">No AI model is set up yet. Pick one in the admin console, or set DESK_AI_MODEL on the server.</p>}
              <label className="check">
                <input type="checkbox" checked={s.on} disabled={!s.on && !state.available} onChange={(e) => void save({ on: e.target.checked })} />
                <span>Suggest replies to new messages</span>
              </label>
              <fieldset>
                <legend>Email these agents about urgent and waiting tickets</legend>
                {agents.filter((a) => a.role === "admin" || a.scope === "all").map((a) => (
                  <label className="check" key={a.email}>
                    <input
                      type="checkbox"
                      checked={s.alertTo.includes(a.email)}
                      onChange={(e) => void save({ alertTo: e.target.checked ? [...s.alertTo, a.email] : s.alertTo.filter((x) => x !== a.email) })}
                    />
                    <span>{a.name || a.email}{a.name && <span className="muted small"> {a.email}</span>}</span>
                  </label>
                ))}
                {!outbound && <p className="muted small">Email sending isn&apos;t set up on this desk, so no alerts go out yet.</p>}
                {!s.on && <p className="muted small">Alerts start when suggestions are on.</p>}
              </fieldset>
              {state.handoffReady && (
                <label className="check">
                  <input type="checkbox" checked={s.handoff} onChange={(e) => void save({ handoff: e.target.checked })} />
                  <span>Hand urgent tickets on to be fixed <span className="muted small">Once per ticket, at most 5 a day. An internal note says where to follow it.</span></span>
                </label>
              )}
              <NumberField label="Alert when nobody has answered for (hours)" value={s.waitHours} onSave={(waitHours) => save({ waitHours })} />
              <NumberField label="Most suggestions to write in a day" value={s.dailyLimit} onSave={(dailyLimit) => save({ dailyLimit })} />
            </div>
          )}
        </div>
      </section>
      <section className="detail">
        <div className="empty">
          <PenLine size={40} strokeWidth={1.2} />
          <p>Suggestions come from your published articles and canned replies, so they get better as you add more. Tickets with one ready are under Drafts to review.</p>
        </div>
      </section>
    </>
  );
}

function NumberField({ label, value, onSave }: { label: string; value: number; onSave: (n: number) => Promise<void> }) {
  const [v, setV] = useState(String(value));
  useEffect(() => setV(String(value)), [value]);
  return (
    <label>
      <span className="small">{label}</span>
      <input type="number" min={1} value={v} onChange={(e) => setV(e.target.value)} onBlur={() => Number(v) !== value && void onSave(Number(v))} />
    </label>
  );
}
