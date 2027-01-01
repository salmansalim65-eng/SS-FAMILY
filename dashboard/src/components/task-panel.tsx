"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { applyTask, openAttachment, taskDetail } from "@/app/sstasks/actions";
import type { SsTaskDetail, SsTaskOp } from "@/lib/sstasks";
import { TaskFollowUpSection } from "./follow-ups";
import { AssignByEmail } from "./invite";

type Project = { id: string; name: string; workspace: string };
type Person = { id: string; name: string };

// one tap: the colour shows it (as on the board's chips)
const PRIORITIES = [
  { key: "urgent", label: "Urgent", on: "bg-red-600 text-white border-red-600" },
  { key: "important", label: "Important", on: "bg-orange-500 text-white border-orange-500" },
  { key: "medium", label: "Medium", on: "bg-sky-600 text-white border-sky-600" },
  { key: "low", label: "Low", on: "bg-slate-500 text-white border-slate-500" },
];

const field = "w-full rounded-lg border border-line bg-surface px-2.5 py-1.5 text-sm outline-none focus:border-accent";
const label = "mb-1 block text-xs text-muted";
// A task's final decision is a comment with this prefix (the same in the ERPs and Task Hub).
const DECISION_PREFIX = "✅ Final decision: ";

const when = (iso: string) => {
  const d = new Date(iso);
  const dd = String(d.getDate()).padStart(2, "0");
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  return `${dd}/${mm}/${d.getFullYear()} ${d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}`;
};

/**
 * The task panel inside the dashboard, like Planner's task card / the Task Hub
 * app's drawer: title, project, column, priority, dates, people, notes,
 * checklist, comments and attachments. Moving, assigning and deleting reuse
 * the panel's existing actions so the list updates the same way.
 */
export function TaskPanel({
  taskId,
  projects,
  openHref,
  onClose,
  onChanged,
  onMove,
  onAssign,
  onDelete,
}: {
  taskId: string;
  projects: Project[];
  openHref: string;
  onClose: () => void;
  onChanged: () => void;
  onMove: (projectId: string) => Promise<void> | void;
  onAssign: (person: Person, on: boolean) => Promise<void> | void;
  onDelete: () => void;
}) {
  const [d, setD] = useState<SsTaskDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [check, setCheck] = useState("");
  const [comment, setComment] = useState("");
  const [decision, setDecision] = useState("");
  const [changingDecision, setChangingDecision] = useState(false);
  const [busy, setBusy] = useState(false);

  const reload = useCallback(async () => {
    const res = await taskDetail(taskId);
    if (res.ok) setD(res.detail);
    else setError(res.error);
  }, [taskId]);

  useEffect(() => {
    setD(null);
    setError(null);
    reload();
  }, [reload]);

  // (SS, 01/01/2027) The phone's back button closes the task and returns to the task list, instead of
  // leaving the app: the open task gets its own history entry, and closing it in any way goes back over it.
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  useEffect(() => {
    if (!(history.state as { taskPanel?: boolean } | null)?.taskPanel) history.pushState({ ...(history.state ?? {}), taskPanel: true }, "");
    const onPop = () => onCloseRef.current();
    window.addEventListener("popstate", onPop);
    return () => {
      window.removeEventListener("popstate", onPop);
      // closed some other way (deleted, or another screen took over): drop the task's history entry too
      if ((history.state as { taskPanel?: boolean } | null)?.taskPanel) history.back();
    };
  }, []);
  const close = useCallback(() => {
    if ((history.state as { taskPanel?: boolean } | null)?.taskPanel) history.back(); // popstate then closes it
    else onCloseRef.current();
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && close();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [close]);

  async function apply(op: SsTaskOp, optimistic?: (x: SsTaskDetail) => SsTaskDetail) {
    if (d && optimistic) setD(optimistic(d));
    setBusy(true);
    setError(null);
    const res = await applyTask(taskId, op);
    setBusy(false);
    if (!res.ok) setError(res.error);
    await reload();
    onChanged();
  }

  const workspaces = [...new Set(projects.map((p) => p.workspace))];

  // Rendered at the end of <body>, so no card, board or full-screen wrapper can clip or cover it.
  if (typeof document === "undefined") return null;
  return createPortal(
    <div className="fixed inset-0 z-[80] flex justify-end bg-black/30" onClick={close}>
      <aside
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-label="Task details"
        className="flex h-full w-full max-w-md flex-col gap-4 overflow-y-auto bg-surface p-4 shadow-2xl"
      >
        {!d ? (
          <div className="flex items-center gap-2">
            <BackButton onClick={close} />
            <p className="flex-1 text-sm text-muted">{error ?? "Loading task…"}</p>
            <button type="button" onClick={close} aria-label="Close" className="px-2 text-muted hover:text-fg">
              ✕
            </button>
          </div>
        ) : (
          <>
            <div className="flex items-center gap-3 border-b border-line pb-3">
              <BackButton onClick={close} />
              <label className="flex flex-1 cursor-pointer items-center gap-2 text-sm">
                <input type="checkbox" checked={d.done} onChange={() => apply({ op: "set", done: !d.done }, (x) => ({ ...x, done: !x.done }))} className="size-4 accent-[var(--accent)]" />
                Mark complete
              </label>
              {d.can_delete && (
                <button type="button" onClick={onDelete} className="text-sm text-danger hover:underline">
                  Delete
                </button>
              )}
              <button type="button" onClick={close} aria-label="Close" className="px-1 text-lg leading-none text-muted hover:text-fg">
                ✕
              </button>
            </div>

            {error && <p className="rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">{error}</p>}

            <input
              key={`t-${d.title}`}
              defaultValue={d.title}
              maxLength={300}
              dir="auto"
              onBlur={(e) => e.target.value.trim() && e.target.value.trim() !== d.title && apply({ op: "set", title: e.target.value })}
              onKeyDown={(e) => e.key === "Enter" && (e.currentTarget as HTMLInputElement).blur()}
              className={`${field} text-base font-semibold`}
              aria-label="Title"
            />
            {(d.created_by || d.created_at) && (
              <p className="-mt-2 text-xs text-muted">
                Created by <b className="font-medium text-fg">{d.created_by?.name ?? "Someone"}</b>
                {d.created_at && <> · {when(d.created_at)}</>}
              </p>
            )}

            <div>
              <span className={label}>Project (move)</span>
              <select
                value={d.project_id}
                onChange={async (e) => {
                  setBusy(true);
                  await onMove(e.target.value);
                  setBusy(false);
                  await reload();
                }}
                className={field}
              >
                {!projects.some((p) => p.id === d.project_id) && <option value={d.project_id}>This project</option>}
                {workspaces.map((w) => (
                  <optgroup key={w} label={w}>
                    {projects
                      .filter((p) => p.workspace === w)
                      .map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name}
                        </option>
                      ))}
                  </optgroup>
                ))}
              </select>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <span className={label}>Bucket</span>
                <select value={d.bucket_id ?? ""} onChange={(e) => e.target.value && apply({ op: "set", bucket: e.target.value }, (x) => ({ ...x, bucket_id: e.target.value }))} className={field}>
                  {!d.bucket_id && <option value="">—</option>}
                  {d.buckets.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="col-span-2">
                <span className={label}>Priority</span>
                <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="Priority">
                  {[{ key: "", label: "None", on: "bg-surface-2 text-fg border-fg/40" }, ...PRIORITIES].map((p) => {
                    const active = (d.priority ?? "") === p.key;
                    return (
                      <button
                        key={p.key || "none"}
                        type="button"
                        role="radio"
                        aria-checked={active}
                        onClick={() => !active && apply({ op: "set", priority: p.key }, (x) => ({ ...x, priority: (p.key || null) as typeof x.priority }))}
                        className={`rounded-full border px-3 py-1 text-sm font-medium transition ${active ? p.on : "border-line text-muted hover:bg-surface-2"}`}
                      >
                        {p.label}
                      </button>
                    );
                  })}
                </div>
              </div>
              <div>
                <span className={label}>Start</span>
                <input type="date" value={d.start ?? ""} onChange={(e) => apply({ op: "set", start: e.target.value }, (x) => ({ ...x, start: e.target.value || null }))} className={field} />
              </div>
              <div>
                <span className={label}>Due</span>
                <input type="date" value={d.due ?? ""} onChange={(e) => apply({ op: "set", due: e.target.value }, (x) => ({ ...x, due: e.target.value || null }))} className={field} />
              </div>
              <div className="col-span-2 flex items-end gap-2">
                <div className="flex-1">
                  <span className={label}>Time (optional — shows in the week view's hours)</span>
                  <input
                    type="time"
                    step={900}
                    value={d.time ?? ""}
                    disabled={!d.due}
                    onChange={(e) => apply({ op: "set", time: e.target.value }, (x) => ({ ...x, time: e.target.value || null }))}
                    className={`${field} disabled:opacity-50`}
                  />
                </div>
                {d.time && (
                  <button type="button" onClick={() => apply({ op: "set", time: "" }, (x) => ({ ...x, time: null }))} className="rounded-lg border border-line px-2.5 py-1.5 text-xs hover:bg-surface-2">
                    All day
                  </button>
                )}
              </div>
            </div>

            <div>
              <span className={label}>Assigned to</span>
              <div className="flex flex-wrap gap-1.5">
                {d.people.map((p) => {
                  const on = d.assignee_ids.includes(p.id);
                  return (
                    <button
                      key={p.id}
                      type="button"
                      disabled={busy}
                      onClick={async () => {
                        setD({ ...d, assignee_ids: on ? d.assignee_ids.filter((x) => x !== p.id) : [...d.assignee_ids, p.id] });
                        await onAssign({ id: p.id, name: p.name }, !on);
                        await reload();
                      }}
                      className={`rounded-full border px-2.5 py-0.5 text-xs ${on ? "border-accent bg-accent/10 font-medium text-accent" : "border-line hover:bg-surface-2"}`}
                      title={p.email}
                    >
                      {p.name}
                      {on ? " ✓" : ""}
                    </button>
                  );
                })}
                {d.people.length === 0 && <span className="text-xs text-muted">Nobody else is in this project yet.</span>}
              </div>
              {/* Someone outside the project: by email. A Task Hub user joins the project and gets the task;
                  anyone else gets a join link, and the task waits for them. */}
              <div className="mt-2">
                <p className="mb-1 text-[11px] text-muted">Someone outside this project (joins as a guest and sees only their own tasks):</p>
                <AssignByEmail
                  taskId={d.id}
                  appUrl={(() => {
                    try {
                      return new URL(openHref).origin;
                    } catch {
                      return "";
                    }
                  })()}
                  onAssigned={async () => {
                    await reload();
                    onChanged();
                  }}
                />
              </div>
            </div>

            <TaskFollowUpSection taskId={d.id} done={d.done} />

            <div>
              <span className={label}>Notes</span>
              <textarea
                key={`n-${d.id}`}
                defaultValue={d.notes}
                rows={4}
                dir="auto"
                placeholder="Details, links, anything useful"
                onBlur={(e) => e.target.value !== d.notes && apply({ op: "set", notes: e.target.value })}
                className={`${field} resize-y`}
              />
            </div>

            <section className="space-y-2 rounded-xl border border-line p-3">
              <p className="text-sm font-medium">
                ☑ Checklist {d.checklist.length > 0 && <span className="text-xs text-muted">({d.checklist.filter((c) => c.done).length}/{d.checklist.length})</span>}
              </p>
              <ul className="space-y-1">
                {d.checklist.map((c) => (
                  <li key={c.id} className="group flex items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      checked={c.done}
                      onChange={() => apply({ op: "check_toggle", id: c.id }, (x) => ({ ...x, checklist: x.checklist.map((i) => (i.id === c.id ? { ...i, done: !i.done } : i)) }))}
                      className="size-4 accent-[var(--accent)]"
                    />
                    <span className={`min-w-0 flex-1 ${c.done ? "text-muted line-through" : ""}`} dir="auto">
                      {c.title}
                    </span>
                    <button
                      type="button"
                      onClick={() => apply({ op: "check_delete", id: c.id }, (x) => ({ ...x, checklist: x.checklist.filter((i) => i.id !== c.id) }))}
                      aria-label="Remove item"
                      className="text-xs text-muted opacity-0 hover:text-danger group-hover:opacity-100"
                    >
                      ✕
                    </button>
                  </li>
                ))}
              </ul>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!check.trim()) return;
                  const title = check;
                  setCheck("");
                  apply({ op: "check_add", title });
                }}
                className="flex gap-2"
              >
                <input value={check} onChange={(e) => setCheck(e.target.value)} placeholder="+ Add an item" maxLength={300} dir="auto" className={field} />
                <button disabled={!check.trim()} className="rounded-lg bg-accent px-3 text-sm font-medium text-white disabled:opacity-50">
                  Add
                </button>
              </form>
            </section>

            {d.attachments && (
              <section className="space-y-2 rounded-xl border border-line p-3">
                <p className="text-sm font-medium">📎 Attachments ({d.attachments.length})</p>
                {d.attachments.length > 0 && (
                  <ul className="space-y-1 text-sm">
                    {d.attachments.map((a) => (
                      <li key={a.id} className="truncate">
                        <button
                          type="button"
                          onClick={async () => {
                            // Open the tab now (a popup after an await is blocked), then point it at the file.
                            const tab = window.open("about:blank", "_blank");
                            const res = await openAttachment(a.id);
                            if (res.ok) {
                              if (tab) tab.location.href = res.url;
                              else window.location.href = res.url;
                            } else {
                              tab?.close();
                              alert(res.error);
                            }
                          }}
                          className="max-w-full truncate text-left text-accent hover:underline"
                          title={`Open ${a.name}`}
                        >
                          📄 {a.name}
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
                <a href={openHref} target="_blank" rel="noopener noreferrer" className="text-xs text-accent hover:underline">
                  Open in Task Hub to add files ↗
                </a>
              </section>
            )}

            {(() => {
              // The final decision, as in the ERPs and Task Hub: a comment starting with DECISION_PREFIX; saving one closes the task.
              const current = [...d.comments].filter((c) => c.body.startsWith(DECISION_PREFIX)).sort((a, b) => a.created_at.localeCompare(b.created_at)).pop();
              const open = !current || changingDecision;
              return (
                <section className="space-y-2 rounded-xl border border-line p-3">
                  <p className="text-sm font-medium">⚖ Final decision</p>
                  {current && (
                    <div className="rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-2 dark:border-emerald-800 dark:bg-emerald-950/40">
                      <p className="whitespace-pre-wrap text-sm font-medium" dir="auto">
                        {current.body.slice(DECISION_PREFIX.length).trim()}
                      </p>
                      <p className="mt-1 text-xs text-muted">
                        {current.mine ? "Me" : current.name} · {when(current.created_at)}
                      </p>
                    </div>
                  )}
                  {open ? (
                    <form
                      onSubmit={async (e) => {
                        e.preventDefault();
                        const text = decision.trim();
                        if (!text) return;
                        setDecision("");
                        setChangingDecision(false);
                        await apply({ op: "comment", body: DECISION_PREFIX + text });
                        if (!d.done) await apply({ op: "set", done: true });
                      }}
                      className="space-y-1.5"
                    >
                      <textarea
                        aria-label="Final decision"
                        value={decision}
                        onChange={(e) => setDecision(e.target.value)}
                        placeholder="Write the final decision taken on this task…"
                        maxLength={3900}
                        rows={3}
                        dir="auto"
                        className={field}
                      />
                      <div className="flex justify-end gap-2">
                        {current && (
                          <button type="button" onClick={() => setChangingDecision(false)} className="rounded-lg px-3 py-1 text-sm text-muted hover:text-fg">
                            Cancel
                          </button>
                        )}
                        <button disabled={busy || !decision.trim()} className="rounded-lg bg-accent px-3 py-1 text-sm font-medium text-white disabled:opacity-50">
                          ⚖ {d.done ? "Save decision" : "Save decision & close task"}
                        </button>
                      </div>
                    </form>
                  ) : (
                    <button type="button" onClick={() => setChangingDecision(true)} className="rounded-lg border border-line px-3 py-1 text-sm hover:bg-surface-2">
                      ⚖ Change decision
                    </button>
                  )}
                </section>
              );
            })()}

            <section className="space-y-2">
              <p className="text-sm font-medium">💬 Comments</p>
              <ul className="space-y-2">
                {d.comments.map((c) => (
                  <li
                    key={c.id}
                    className={`rounded-lg px-3 py-2 text-sm ${c.body.startsWith(DECISION_PREFIX) ? "border border-emerald-300 bg-emerald-50 dark:border-emerald-800 dark:bg-emerald-950/40" : c.mine ? "bg-accent/10" : "bg-surface-2"}`}
                  >
                    <p className="text-xs text-muted">
                      <b className="text-fg">{c.name}</b> · {when(c.created_at)}
                    </p>
                    <p className="whitespace-pre-wrap" dir="auto">
                      {c.body}
                    </p>
                  </li>
                ))}
              </ul>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!comment.trim()) return;
                  const body = comment;
                  setComment("");
                  apply({ op: "comment", body });
                }}
                className="space-y-1.5"
              >
                <textarea
                  value={comment}
                  onChange={(e) => setComment(e.target.value)}
                  onKeyDown={(e) => {
                    // Enter is a new line; Ctrl/⌘ + Enter sends.
                    if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
                      e.preventDefault();
                      e.currentTarget.form?.requestSubmit();
                    }
                  }}
                  placeholder="Write a comment… (Ctrl + Enter to send)"
                  maxLength={4000}
                  rows={3}
                  dir="auto"
                  className={`${field} resize-y`}
                />
                <div className="flex justify-end">
                  <button disabled={!comment.trim()} className="rounded-lg bg-accent px-4 py-1 text-sm font-medium text-white disabled:opacity-50">
                    Send
                  </button>
                </div>
              </form>
            </section>

            <a href={openHref} target="_blank" rel="noopener noreferrer" className="mt-auto text-xs text-accent hover:underline">
              Open in Task Hub ↗
            </a>
          </>
        )}
      </aside>
    </div>,
    document.body,
  );
}

/** "← Back" at the top of the task: back to the task list. */
function BackButton({ onClick }: { onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label="Back to tasks"
      className="flex shrink-0 items-center gap-1 rounded-full border border-line px-2.5 py-1 text-sm font-medium hover:bg-surface-2"
    >
      <span aria-hidden>←</span> Back
    </button>
  );
}
