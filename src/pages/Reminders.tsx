import { useEffect, useState } from 'react'
import { format } from 'date-fns'
import { supabase, errorMessage } from '../lib/supabase'
import { useAuth } from '../context/AuthContext'
import { useToast } from '../context/ToastContext'
import { useNewOn, useReload, useUsers } from '../lib/hooks'
import { d, fmtDate, titleCase, todayISO } from '../lib/format'
import {
  Badge,
  Button,
  Card,
  ConfirmDialog,
  EmptyState,
  Field,
  Input,
  Modal,
  SectionHeader,
  Select,
  Spinner,
  Textarea,
} from '../components/ui'
import type { Reminder, ReminderRepeat } from '../lib/types'

const REPEATS: [ReminderRepeat, string][] = [
  ['none', 'Does not repeat'],
  ['daily', 'Every day'],
  ['weekly', 'Every week'],
  ['monthly', 'Every month'],
  ['yearly', 'Every year'],
]

const EMPTY = { title: '', note: '', date: '', time: '09:00', repeats: 'none' as ReminderRepeat, also: [] as string[] }

const when = (value: string) => fmtDate(value, "EEE dd MMM yyyy 'at' h:mm a")

/** A reminder goes to whoever makes it, and to anyone else they pick. */
export function RemindersPage() {
  const { profile, isHead } = useAuth()
  const { users } = useUsers()
  const toast = useToast()
  const [tick, reload] = useReload()

  const [items, setItems] = useState<Reminder[]>([])
  const [loading, setLoading] = useState(true)
  const [formOpen, setFormOpen] = useState(false)
  const [editing, setEditing] = useState<Reminder | null>(null)
  const [form, setForm] = useState(EMPTY)
  const [saving, setSaving] = useState(false)
  const [deleting, setDeleting] = useState<Reminder | null>(null)
  const [busyDelete, setBusyDelete] = useState(false)

  useEffect(() => {
    let active = true
    supabase
      .from('reminders')
      .select('*')
      .order('first_at')
      .then(({ data, error }) => {
        if (!active) return
        if (error) toast.error(errorMessage(error))
        setItems((data ?? []) as Reminder[])
        setLoading(false)
      })
    return () => {
      active = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tick])

  const coming = items
    .filter((r) => r.next_at)
    .sort((a, b) => Date.parse(a.next_at!) - Date.parse(b.next_at!))
  const sent = items
    .filter((r) => !r.next_at)
    .sort((a, b) => Date.parse(b.first_at) - Date.parse(a.first_at))

  const openCreate = (day = todayISO()) => {
    setEditing(null)
    setForm({ ...EMPTY, date: day })
    setFormOpen(true)
  }

  const leave = useNewOn(openCreate)
  const closeForm = () => {
    setFormOpen(false)
    leave()
  }

  const openEdit = (item: Reminder) => {
    const at = d(item.first_at) ?? new Date()
    setEditing(item)
    setForm({
      title: item.title,
      note: item.note ?? '',
      date: format(at, 'yyyy-MM-dd'),
      time: format(at, 'HH:mm'),
      repeats: item.repeats,
      also: item.also_notify,
    })
    setFormOpen(true)
  }

  const save = async (e: React.FormEvent) => {
    e.preventDefault()
    const at = new Date(`${form.date}T${form.time}`)
    if (Number.isNaN(at.getTime())) {
      toast.error('Choose a date and a time.')
      return
    }
    const moved =
      !editing || Date.parse(editing.first_at) !== at.getTime() || editing.repeats !== form.repeats
    if (moved && form.repeats === 'none' && at.getTime() < Date.now() - 60_000) {
      toast.error('That time has already passed.')
      return
    }

    setSaving(true)
    const payload = {
      title: form.title.trim(),
      note: form.note.trim() || null,
      first_at: at.toISOString(),
      repeats: form.repeats,
      also_notify: form.also,
    }
    const { error } = editing
      ? await supabase.from('reminders').update(payload).eq('id', editing.id)
      : await supabase.from('reminders').insert(payload)
    setSaving(false)
    if (error) {
      toast.error(errorMessage(error))
      return
    }
    toast.success(editing ? 'Reminder updated.' : 'Reminder set.')
    closeForm()
    reload()
  }

  const confirmDelete = async () => {
    if (!deleting) return
    setBusyDelete(true)
    const { error } = await supabase.from('reminders').delete().eq('id', deleting.id)
    setBusyDelete(false)
    if (error) {
      toast.error(errorMessage(error))
      return
    }
    setDeleting(null)
    toast.success('Reminder deleted.')
    reload()
  }

  const others = users.filter((u) => u.id !== profile?.id)
  const nameOf = (id: string | null) =>
    id === profile?.id ? 'You' : (users.find((u) => u.id === id)?.name ?? 'Someone')
  const isMine = (item: Reminder) =>
    item.created_by === profile?.id || (item.created_by === null && isHead)

  const toggle = (id: string) =>
    setForm((f) => ({
      ...f,
      also: f.also.includes(id) ? f.also.filter((x) => x !== id) : [...f.also, id],
    }))

  const row = (item: Reminder) => (
    <Card
      key={item.id}
      accent={item.next_at ? 'bg-palm-500' : 'bg-slate-300'}
      className="flex flex-wrap items-center gap-3 p-4 pl-5"
    >
      <div className="min-w-0 flex-1 basis-48">
        <p className="break-words font-bold text-slate-800" dir="auto">
          {item.title}
        </p>
        {item.note && (
          <p className="whitespace-pre-line break-words text-sm text-slate-600" dir="auto">
            {item.note}
          </p>
        )}
        <p className="mt-1 flex flex-wrap items-center gap-2 text-xs text-slate-500">
          {when(item.next_at ?? item.first_at)}
          {item.repeats !== 'none' && <Badge tone="blue">🔁 {titleCase(item.repeats)}</Badge>}
        </p>
        <p className="mt-1 text-xs text-slate-500">
          👤 {[...new Set([item.created_by, ...item.also_notify])].map(nameOf).join(', ')}
          {!isMine(item) && ` · from ${nameOf(item.created_by)}`}
        </p>
      </div>
      {isMine(item) && (
        <div className="flex flex-none gap-2">
          <Button size="sm" variant="secondary" onClick={() => openEdit(item)}>
            Edit
          </Button>
          <Button size="sm" variant="ghost" onClick={() => setDeleting(item)}>
            Delete
          </Button>
        </div>
      )}
    </Card>
  )

  return (
    <div className="mx-auto max-w-3xl">
      <header className="mb-5 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-extrabold text-slate-800">Reminders</h1>
          <p className="text-sm text-slate-500">You are notified at the time you set, with anyone else you pick.</p>
        </div>
        <Button onClick={() => openCreate()}>+ Add reminder</Button>
      </header>

      {loading ? (
        <Spinner label="Loading reminders" />
      ) : items.length === 0 ? (
        <EmptyState
          icon="⏰"
          title="No reminders yet"
          description="Medicine, a bill, a phone call: write it once and be told on time."
        />
      ) : (
        <>
          <SectionHeader icon="⏰" title="Coming up" count={coming.length} />
          {coming.length === 0 ? (
            <p className="text-sm text-slate-500">Nothing coming up.</p>
          ) : (
            <div className="space-y-3">{coming.map(row)}</div>
          )}
          {sent.length > 0 && (
            <div className="mt-8">
              <SectionHeader icon="✅" title="Already sent" count={sent.length} />
              <div className="space-y-3">{sent.map(row)}</div>
            </div>
          )}
        </>
      )}

      <Modal
        open={formOpen}
        onClose={closeForm}
        title={editing ? 'Edit reminder' : 'New reminder'}
        footer={
          <>
            <Button variant="secondary" onClick={closeForm} disabled={saving}>
              Cancel
            </Button>
            <Button type="submit" form="reminder-form" loading={saving}>
              Save
            </Button>
          </>
        }
      >
        <form id="reminder-form" onSubmit={(e) => void save(e)} className="space-y-4">
          <Field label="Remind us to" required>
            <Input
              aria-label="Remind us to"
              dir="auto"
              value={form.title}
              onChange={(e) => setForm({ ...form, title: e.target.value })}
              placeholder="Pay the electricity bill"
              maxLength={200}
              pattern=".*\S.*"
              required
              autoFocus
            />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Date" required>
              <Input
                aria-label="Date"
                type="date"
                value={form.date}
                onChange={(e) => setForm({ ...form, date: e.target.value })}
                required
              />
            </Field>
            <Field label="Time" required>
              <Input
                aria-label="Time"
                type="time"
                value={form.time}
                onChange={(e) => setForm({ ...form, time: e.target.value })}
                required
              />
            </Field>
          </div>
          <Field label="Repeat">
            <Select
              aria-label="Repeat"
              value={form.repeats}
              onChange={(e) => setForm({ ...form, repeats: e.target.value as ReminderRepeat })}
            >
              {REPEATS.map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </Select>
          </Field>
          {others.length > 0 && (
            <fieldset>
              <legend className="label">Also remind</legend>
              <div className="flex flex-wrap gap-2">
                {others.map((u) => (
                  <label
                    key={u.id}
                    className={`flex cursor-pointer items-center gap-2 rounded-xl px-3 py-2 text-sm font-semibold ring-1 ring-inset transition ${
                      form.also.includes(u.id)
                        ? 'bg-palm-50 text-palm-800 ring-palm-500'
                        : 'bg-white text-slate-600 ring-sand-200'
                    }`}
                  >
                    <input
                      type="checkbox"
                      className="h-4 w-4 accent-palm-600"
                      checked={form.also.includes(u.id)}
                      onChange={() => toggle(u.id)}
                    />
                    {u.name}
                  </label>
                ))}
              </div>
              <p className="mt-1 text-xs text-slate-500">You always get it yourself.</p>
            </fieldset>
          )}
          <Field label="Note">
            <Textarea
              aria-label="Note"
              dir="auto"
              rows={3}
              maxLength={1000}
              value={form.note}
              onChange={(e) => setForm({ ...form, note: e.target.value })}
            />
          </Field>
        </form>
      </Modal>

      <ConfirmDialog
        open={deleting !== null}
        title="Delete reminder"
        message={`Delete "${deleting?.title ?? ''}"? Nobody will be reminded of it.`}
        confirmLabel="Delete"
        destructive
        busy={busyDelete}
        onConfirm={() => void confirmDelete()}
        onCancel={() => setDeleting(null)}
      />
    </div>
  )
}
