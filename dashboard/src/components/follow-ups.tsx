"use client";

import { useCallback, useEffect, useState } from "react";
import { listFollowUps, sendErpAlert, setFollowUp, stepFollowUp, taskFollowUp } from "@/app/follow-ups/actions";
import {
  FOLLOW_UP_EVENT,
  FOLLOW_UP_ZONE,
  OPEN_TASK_EVENT,
  followUpMessage,
  followUpToday,
  shiftDay,
  sortFollowUps,
  waLink,
  type FollowUp,
  type FollowUpEvent,
  type Result,
  type TaskFollowUp,
} from "@/lib/follow-ups";
import { onDashboardRefresh } from "@/lib/refresh-event";

// "Aaj ke Follow-ups": whom SS has to ask about a task today. Late ones first,
// in red. RMI ERP people get an alert in the ERP and answer there; for anyone
// else WhatsApp opens with the message written. The same buttons, with the
// history, are in the task's own panel (TaskFollowUpSection).

const SYNC_MS = 60_000;
const btn = "rounded-full border border-line px-2.5 py-1 text-xs hover:bg-surface-2 disabled:opacity-50";
const btnOn = "rounded-full bg-accent px-2.5 py-1 text-xs font-medium text-white hover:opacity-90 disabled:opacity-50";
const field = "w-full rounded-lg border border-line bg-surface px-2.5 py-1.5 text-sm outline-none focus:border-accent";

const dmy = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;
const stamp = new Intl.DateTimeFormat("en-GB", { timeZone: FOLLOW_UP_ZONE, day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });
const when = (iso: string) => stamp.format(new Date(iso)).replace(",", "");
const changed = () => window.dispatchEvent(new Event(FOLLOW_UP_EVENT));

/** Runs `fn` when a follow-up or a task changed, from any panel. */
function onFollowUpChange(fn: () => void) {
  window.addEventListener(FOLLOW_UP_EVENT, fn);
  return () => window.removeEventListener(FOLLOW_UP_EVENT, fn);
}

/** Ask (ERP or WhatsApp), write the answer, move the date, close. */
function Actions({ f }: { f: FollowUp }) {
  const [open, setOpen] = useState<"answer" | "move" | null>(null);
  const [answer, setAnswer] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const today = followUpToday();

  async function act(run: () => Promise<Result>) {
    setBusy(true);
    setError(null);
    const r = await run();
    setBusy(false);
    if (!r.ok) return setError(r.error);
    setOpen(null);
    setAnswer("");
    changed();
  }

  const message = followUpMessage(f.person, f.task);
  return (
    <div className="mt-2 space-y-2">
      <div className="flex flex-wrap gap-1.5">
        {f.erp ? (
          <button type="button" disabled={busy} onClick={() => act(() => sendErpAlert(f.id))} className={btnOn} title={`An alert in the RMI ERP to ${f.person}`}>
            🔔 ERP Alert
          </button>
        ) : (
          // a real link, so the phone opens the WhatsApp app and no popup is blocked
          <a
            href={waLink(f.phone, message)}
            target="_blank"
            rel="noopener noreferrer"
            onClick={() => act(() => stepFollowUp(f.id, { op: "asked", channel: "whatsapp", body: message }))}
            className={btnOn}
            title={f.phone ? "Opens the chat with the message written; you press send" : "No number saved: choose the chat in WhatsApp"}
          >
            💬 WhatsApp
          </a>
        )}
        <button type="button" disabled={busy} aria-expanded={open === "answer"} onClick={() => setOpen(open === "answer" ? null : "answer")} className={btn}>
          ✎ Jawab likhein
        </button>
        <button type="button" disabled={busy} aria-expanded={open === "move"} onClick={() => setOpen(open === "move" ? null : "move")} className={btn}>
          📅 Agli tareekh
        </button>
        <button type="button" disabled={busy} onClick={() => act(() => stepFollowUp(f.id, { op: "close" }))} className={btn} title="Close this follow-up (the task stays open)">
          ✓ Mukammal
        </button>
      </div>
      {open === "answer" && (
        <form
          className="space-y-1.5"
          onSubmit={(e) => {
            e.preventDefault();
            void act(() => stepFollowUp(f.id, { op: "answer", body: answer }));
          }}
        >
          <textarea value={answer} onChange={(e) => setAnswer(e.target.value)} autoFocus rows={2} maxLength={2000} dir="auto" aria-label="Answer" placeholder={`${f.person} ne kya kaha?`} className={`${field} resize-y`} />
          <div className="flex justify-end">
            <button disabled={busy || !answer.trim()} className={btnOn}>
              Save
            </button>
          </div>
        </form>
      )}
      {open === "move" && (
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              ["Kal", 1],
              ["3 din", 3],
              ["1 hafta", 7],
            ] as const
          ).map(([label, days]) => (
            <button key={days} type="button" disabled={busy} onClick={() => act(() => stepFollowUp(f.id, { op: "move", on: shiftDay(today, days) }))} className={btn}>
              {label}
            </button>
          ))}
          <DatePick label="Next date" button="Set" min={today} busy={busy} onPick={(on) => act(() => stepFollowUp(f.id, { op: "move", on }))} />
        </div>
      )}
      {error && <p className="rounded-lg bg-danger-soft px-3 py-2 text-xs text-danger">{error}</p>}
    </div>
  );
}

/** A date with its own button: a date typed by hand passes through other dates on the way. */
function DatePick({ label, button, min, busy, onPick }: { label: string; button: string; min: string; busy: boolean; onPick: (on: string) => void }) {
  const [on, setOn] = useState("");
  return (
    <span className="flex items-center gap-1.5">
      <input type="date" aria-label={label} min={min} value={on} onChange={(e) => setOn(e.target.value)} className="rounded-full border border-line bg-surface px-2 py-0.5 text-xs" />
      {on && (
        <button type="button" disabled={busy || on < min} onClick={() => onPick(on)} className={btnOn}>
          {button}
        </button>
      )}
    </span>
  );
}

function DateChip({ f, today }: { f: FollowUp; today: string }) {
  if (f.status === "answered") return <span className="shrink-0 rounded-full bg-emerald-600 px-2 text-xs font-medium text-white">Jawab mil gaya</span>;
  const late = f.on < today;
  return (
    <span className={`shrink-0 rounded-full px-2 text-xs ${late ? "bg-danger font-semibold text-white" : f.on === today ? "bg-amber-200 text-amber-900 dark:bg-amber-900/60 dark:text-amber-100" : "bg-surface-2 text-muted"}`}>
      {late ? `Late · ${dmy(f.on)}` : f.on === today ? "Aaj" : dmy(f.on)}
    </span>
  );
}

function Row({ f, today }: { f: FollowUp; today: string }) {
  const late = f.status === "pending" && f.on < today;
  return (
    <li className={`rounded-xl border px-3 py-2 ${late ? "border-danger/50 bg-danger-soft" : "border-line bg-surface"}`}>
      <div className="flex items-start gap-2">
        <button
          type="button"
          onClick={() => window.dispatchEvent(new CustomEvent(OPEN_TASK_EVENT, { detail: f.task_id }))}
          dir="auto"
          className={`min-w-0 flex-1 text-left text-sm font-medium break-words hover:underline ${late ? "text-danger" : ""}`}
          title="Open the task and its follow-up history"
        >
          {f.task}
        </button>
        <DateChip f={f} today={today} />
      </div>
      <p className="mt-0.5 text-xs text-muted">
        Poochna hai: <b className="font-medium text-fg">{f.person}</b>
        {f.asked_at && <> · poocha {when(f.asked_at)}</>}
      </p>
      {f.status === "answered" && f.answer && (
        <p className="mt-1.5 rounded-lg bg-surface-2 px-2.5 py-1.5 text-sm whitespace-pre-wrap" dir="auto">
          {f.answer.body}
        </p>
      )}
      <Actions f={f} />
    </li>
  );
}

export function FollowUps() {
  const [items, setItems] = useState<FollowUp[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [showLater, setShowLater] = useState(false);

  const load = useCallback(async () => {
    const r = await listFollowUps();
    if (r.ok) {
      setItems(r.data);
      setError(null);
    } else setError(r.error);
  }, []);

  useEffect(() => {
    void load();
    const t = setInterval(() => document.visibilityState === "visible" && void load(), SYNC_MS);
    const offs = [onDashboardRefresh(load), onFollowUpChange(load)];
    return () => {
      clearInterval(t);
      offs.forEach((off) => off());
    };
  }, [load]);

  const today = followUpToday();
  const { due, answered, later } = sortFollowUps(items ?? [], today);
  const late = due.filter((f) => f.on < today).length;

  return (
    <section id="follow-ups" aria-label="Aaj ke Follow-ups" className="mb-4 rounded-2xl border border-line bg-surface p-4 shadow-sm">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="font-semibold">📞 Aaj ke Follow-ups</h2>
        {due.length > 0 && <span className="rounded-full bg-surface-2 px-2 text-xs font-medium">{due.length}</span>}
        {late > 0 && <span className="rounded-full bg-danger px-2 text-xs font-semibold text-white">{late} late</span>}
      </div>
      {error && <p className="mt-2 rounded-lg bg-danger-soft px-3 py-2 text-xs text-danger">{error}</p>}
      {items === null && !error && <p className="mt-2 text-sm text-muted">Loading…</p>}
      {items !== null && !due.length && !answered.length && (
        <p className="mt-2 text-sm text-muted">Aaj kisi se kuch poochna nahin. To add one: open a task → Follow-up.</p>
      )}
      {due.length > 0 && (
        <ul className="mt-3 space-y-2">
          {due.map((f) => (
            <Row key={f.id} f={f} today={today} />
          ))}
        </ul>
      )}
      {answered.length > 0 && (
        <>
          <h3 className="mt-3 text-xs font-medium text-muted">Jawab mil gaya ({answered.length})</h3>
          <ul className="mt-1.5 space-y-2">
            {answered.map((f) => (
              <Row key={f.id} f={f} today={today} />
            ))}
          </ul>
        </>
      )}
      {later.length > 0 && (
        <>
          <button type="button" onClick={() => setShowLater((v) => !v)} aria-expanded={showLater} className="mt-3 text-xs text-muted hover:text-fg">
            {showLater ? "▾" : "▸"} Aane wale ({later.length})
          </button>
          {showLater && (
            <ul className="mt-1.5 space-y-2">
              {later.map((f) => (
                <Row key={f.id} f={f} today={today} />
              ))}
            </ul>
          )}
        </>
      )}
    </section>
  );
}

const OTHER = "other";

function eventText(e: FollowUpEvent) {
  switch (e.kind) {
    case "asked":
      // WhatsApp only opens with the message; SS sends it there
      return e.channel === "erp" ? `🔔 ${e.person} se ERP alert par poocha` : `💬 ${e.person} ke liye WhatsApp khola`;
    case "answer":
      return `✎ ${e.person} ka jawab${e.channel === "erp" ? " (ERP se)" : ""}`;
    case "moved":
      return `📅 ${e.person} · agli tareekh ${e.on ? dmy(e.on) : ""}`;
    case "closed":
      return e.body ? "✓ Task mukammal, follow-up band" : "✓ Follow-up mukammal";
    default:
      return `↺ Dobara shuru${e.on ? ` · ${dmy(e.on)}` : ""}`;
  }
}

/** In the task's panel: whom to ask and when, the buttons, and the history. */
export function TaskFollowUpSection({ taskId, done }: { taskId: string; done: boolean }) {
  const [data, setData] = useState<TaskFollowUp | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [form, setForm] = useState<{ who: string; name: string; phone: string; on: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const r = await taskFollowUp(taskId);
    if (r.ok) {
      setData(r.data);
      setError(null);
    } else setError(r.error);
  }, [taskId]);

  // `done`: ticking the task closes its follow-up
  useEffect(() => {
    void load();
    return onFollowUpChange(load);
  }, [load, done]);

  const f = data?.follow_up ?? null;
  const active = f && f.status !== "done" ? f : null;
  const today = followUpToday();

  function edit() {
    if (!data) return;
    // the one already asked, else the task's person
    const assigned = data.people.find((p) => p.assigned);
    setForm(
      f
        ? { who: f.person_id ?? OTHER, name: f.person_id ? "" : f.person, phone: f.phone, on: f.status === "done" ? today : f.on }
        : { who: assigned?.id ?? "", name: "", phone: assigned?.phone ?? "", on: today },
    );
  }

  async function save() {
    if (!form) return;
    setBusy(true);
    setError(null);
    const r = await setFollowUp(taskId, { person: form.who === OTHER ? null : form.who, name: form.name, phone: form.phone, on: form.on });
    setBusy(false);
    if (!r.ok) return setError(r.error);
    setForm(null);
    changed();
  }

  const chosen = data?.people.find((p) => p.id === form?.who);
  return (
    <section className="space-y-2 rounded-xl border border-line p-3">
      <div className="flex items-center gap-2">
        <p className="mr-auto text-sm font-medium">📞 Follow-up</p>
        {active && <DateChip f={active} today={today} />}
      </div>
      {!data && !error && <p className="text-xs text-muted">Loading…</p>}
      {error && <p className="rounded-lg bg-danger-soft px-3 py-2 text-xs text-danger">{error}</p>}

      {active && !form && (
        <>
          <p className="text-sm">
            Poochna hai: <b className="font-medium">{active.person}</b>
            <span className="text-xs text-muted">
              {" "}
              · {active.erp ? "RMI ERP" : active.phone ? `WhatsApp +${active.phone.replace(/^\+/, "")}` : "WhatsApp (no number)"} · {dmy(active.on)}
            </span>
            <button type="button" onClick={edit} className="ml-2 text-xs text-accent hover:underline">
              Change
            </button>
          </p>
          <Actions f={active} />
        </>
      )}
      {data && !active && !form && !done && (
        <button type="button" onClick={edit} className={btn}>
          + Follow-up lagayein
        </button>
      )}

      {form && data && (
        <form
          className="space-y-2"
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          <label className="block text-xs text-muted">
            Kis se poochna hai
            <select
              value={form.who}
              onChange={(e) => {
                const p = data.people.find((x) => x.id === e.target.value);
                setForm({ ...form, who: e.target.value, phone: p?.phone ?? "" });
              }}
              className={`${field} mt-1 text-fg`}
            >
              <option value="" disabled>
                Choose…
              </option>
              {data.people.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                  {p.assigned ? " (assigned)" : ""}
                  {p.erp ? " · RMI ERP" : ""}
                </option>
              ))}
              <option value={OTHER}>Koi aur (WhatsApp)…</option>
            </select>
          </label>
          {form.who === OTHER && (
            <label className="block text-xs text-muted">
              Naam
              <input
                list="follow-up-others"
                value={form.name}
                maxLength={120}
                onChange={(e) => {
                  const known = data.others.find((o) => o.name === e.target.value);
                  setForm({ ...form, name: e.target.value, phone: known?.phone || form.phone });
                }}
                className={`${field} mt-1 text-fg`}
              />
              <datalist id="follow-up-others">
                {data.others.map((o) => (
                  <option key={o.name} value={o.name} />
                ))}
              </datalist>
            </label>
          )}
          {form.who && !chosen?.erp && (
            <label className="block text-xs text-muted">
              WhatsApp number (optional)
              <input type="tel" inputMode="tel" value={form.phone} maxLength={24} placeholder="+966 5… or 03…" onChange={(e) => setForm({ ...form, phone: e.target.value })} className={`${field} mt-1 text-fg`} />
            </label>
          )}
          <label className="block text-xs text-muted">
            Kab poochna hai
            <input type="date" required value={form.on} onChange={(e) => setForm({ ...form, on: e.target.value })} className={`${field} mt-1 text-fg`} />
          </label>
          {form.who && (
            <p className="text-xs text-muted">
              {!chosen?.erp
                ? "Us din WhatsApp ka message tayyar milega, bhejna aap ko hai."
                : form.on > today
                  ? "Us din subah 8 baje ke qareeb ERP Alert khud chala jayega."
                  : "Abhi poochna ho to save kar ke ERP Alert dabayein, warna kal subah khud chala jayega."}
            </p>
          )}
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setForm(null)} className="px-2 text-xs text-muted hover:text-fg">
              Cancel
            </button>
            <button disabled={busy || !form.who || !form.on || (form.who === OTHER && !form.name.trim())} className={btnOn}>
              {busy ? "Saving…" : "Save"}
            </button>
          </div>
        </form>
      )}

      {data && data.events.length > 0 && (
        <details open className="text-sm">
          <summary className="cursor-pointer text-xs text-muted">History ({data.events.length})</summary>
          <ul className="mt-1.5 max-h-72 space-y-1.5 overflow-y-auto">
            {data.events.map((e) => (
              <li key={e.id} className={`rounded-lg px-2.5 py-1.5 ${e.kind === "answer" ? "bg-emerald-50 dark:bg-emerald-950/40" : "bg-surface-2"}`}>
                <p className="text-xs">
                  {eventText(e)} <span className="text-muted">· {when(e.at)}</span>
                </p>
                {e.kind === "answer" && (
                  <p className="mt-0.5 whitespace-pre-wrap" dir="auto">
                    {e.body}
                  </p>
                )}
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}
