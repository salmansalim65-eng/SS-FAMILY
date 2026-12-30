import { useEffect, useState } from 'react'
import { supabase, errorMessage } from '../lib/supabase'
import { useAuth } from '../context/AuthContext'
import { useToast } from '../context/ToastContext'
import { useReload } from '../lib/hooks'
import { fmtDate } from '../lib/format'
import { COMMON_NAMES, noonSearch, orderLink, otherNames, percentOff, splitWords } from '../lib/offers'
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
  Spinner,
} from '../components/ui'
import { OFFER_STORES } from '../lib/types'
import type { OfferHit, OfferStore, OfferWatch } from '../lib/types'

const SHORT_LIST = 4
const STORE_TONE = { Panda: 'blue', Bindawood: 'yellow', LuLu: 'red', Danube: 'purple' } as const satisfies Record<OfferStore, string>
const EMPTY = { name: '', also: '', not: '' }

/** Supabase answers with at most 1,000 rows, which a long list goes past. */
async function allHits() {
  const data: OfferHit[] = []
  for (;;) {
    const page = await supabase
      .from('offer_hits')
      .select('*')
      .order('watch_id')
      .order('offer_id')
      .range(data.length, data.length + 999)
    if (page.error) return { data, error: page.error }
    data.push(...(page.data as OfferHit[]))
    if (page.data.length < 1000) return { data, error: null }
  }
}

/** The family's standing list, and what on it the supermarkets have on offer. */
export function OffersPage() {
  const { profile, isHead } = useAuth()
  const toast = useToast()
  const [tick, reload] = useReload()

  const [list, setList] = useState<OfferWatch[]>([])
  const [hits, setHits] = useState<OfferHit[]>([])
  const [checked, setChecked] = useState<{ ok_at: string | null; error: string | null } | null>(null)
  const [loading, setLoading] = useState(true)
  const [open, setOpen] = useState<string[]>([])

  const [formOpen, setFormOpen] = useState(false)
  const [editing, setEditing] = useState<OfferWatch | null>(null)
  const [form, setForm] = useState(EMPTY)
  const [saving, setSaving] = useState(false)
  const [deleting, setDeleting] = useState<OfferWatch | null>(null)
  const [busyDelete, setBusyDelete] = useState(false)

  useEffect(() => {
    let active = true
    void Promise.all([
      supabase.from('offer_watch').select('*').order('name'),
      allHits(),
      supabase.from('offer_check').select('ok_at, error').maybeSingle(),
    ]).then(([listRes, hitRes, checkRes]) => {
      if (!active) return
      const error = listRes.error ?? hitRes.error ?? checkRes.error
      if (error) toast.error(errorMessage(error))
      setList((listRes.data ?? []) as OfferWatch[])
      setHits(hitRes.data)
      setChecked(checkRes.data)
      setLoading(false)
    })
    return () => {
      active = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tick])

  const hitsOf = (id: string) =>
    hits.filter((h) => h.watch_id === id).sort((a, b) => percentOff(b) - percentOff(a) || a.price - b.price)
  const onOffer = list.filter((w) => hits.some((h) => h.watch_id === w.id))
  const waiting = list.filter((w) => !hits.some((h) => h.watch_id === w.id))
  const isMine = (item: OfferWatch) => isHead || item.created_by === profile?.id

  const openForm = (item: OfferWatch | null) => {
    setEditing(item)
    setForm(item ? { name: item.name, also: item.also.join(', '), not: item.not_words.join(', ') } : EMPTY)
    setFormOpen(true)
  }

  const save = async (e: React.FormEvent) => {
    e.preventDefault()
    setSaving(true)
    const name = form.name.trim()
    const payload = {
      name,
      also: (form.also.trim() ? splitWords(form.also) : editing ? [] : otherNames(name)).slice(0, 10),
      not_words: splitWords(form.not).slice(0, 20),
    }
    const { error } = editing
      ? await supabase.from('offer_watch').update(payload).eq('id', editing.id)
      : await supabase.from('offer_watch').insert(payload)
    setSaving(false)
    if (error) {
      toast.error(error.code === '23505' ? `"${name}" is already on the list.` : errorMessage(error))
      return
    }
    toast.success(editing ? 'Saved.' : `${name} is on the list.`)
    setFormOpen(false)
    reload()
  }

  const confirmDelete = async () => {
    if (!deleting) return
    setBusyDelete(true)
    const { error } = await supabase.from('offer_watch').delete().eq('id', deleting.id)
    setBusyDelete(false)
    if (error) {
      toast.error(errorMessage(error))
      return
    }
    setDeleting(null)
    reload()
  }

  /** The shops cannot be sent to one product, so its name is copied to search for. */
  const copyName = (hit: OfferHit) => {
    navigator.clipboard
      ?.writeText(hit.name_ar || hit.name)
      .then(() => toast.success('Name copied. Paste it in the shop’s search.'))
      .catch(() => undefined)
  }

  const buttons = (item: OfferWatch) => (
    <span className="flex flex-none items-center gap-1">
      <a
        href={noonSearch(item)}
        target="_blank"
        rel="noreferrer"
        aria-label={`Look for ${item.name} on Noon`}
        className="px-1 text-xs font-semibold text-palm-700 underline"
      >
        Noon ↗
      </a>
      {isMine(item) && (
        <>
        <Button size="sm" variant="ghost" onClick={() => openForm(item)} aria-label={`Edit ${item.name}`}>
          Edit
        </Button>
        <Button size="sm" variant="ghost" onClick={() => setDeleting(item)} aria-label={`Remove ${item.name}`}>
          Remove
        </Button>
        </>
      )}
    </span>
  )

  const offerRow = (hit: OfferHit) => (
    <li key={hit.offer_id} className="flex flex-wrap items-center gap-x-3 gap-y-2 py-3">
      <div className="min-w-0 flex-1 basis-52">
        <p className="break-words text-sm font-semibold text-slate-800" dir="auto">
          {hit.name || hit.name_ar}
        </p>
        {hit.name && hit.name_ar && (
          <p className="break-words text-xs text-slate-500" dir="rtl">
            {hit.name_ar}
          </p>
        )}
        <p className="mt-1 flex flex-wrap items-center gap-2 text-xs text-slate-500">
          <span className="text-base font-extrabold text-palm-700">SAR {hit.price}</span>
          {hit.old_price && <s>{hit.old_price}</s>}
          {percentOff(hit) > 0 && <Badge tone="green">−{percentOff(hit)}%</Badge>}
          <Badge tone={STORE_TONE[hit.store]}>{hit.store}</Badge>
          until {fmtDate(hit.valid_until, 'EEE dd MMM')}
        </p>
      </div>
      <div className="flex flex-none items-center gap-3">
        <a href={hit.page_url} target="_blank" rel="noreferrer" className="text-xs font-semibold text-slate-500 underline">
          Flyer
        </a>
        <a
          href={orderLink(hit.store)}
          target="_blank"
          rel="noreferrer"
          onClick={() => copyName(hit)}
          className="rounded-xl bg-palm-600 px-3 py-2 text-sm font-semibold text-white transition hover:bg-palm-700"
        >
          🛒 Order at {hit.store}
        </a>
      </div>
    </li>
  )

  return (
    <div className="mx-auto max-w-3xl">
      <header className="mb-5 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-extrabold text-slate-800">Offers</h1>
          <p className="text-sm text-slate-500">
            Write what you buy once. You are told when Panda, Bindawood, LuLu or Danube has it on offer.
          </p>
        </div>
        <Button onClick={() => openForm(null)}>+ Add to the list</Button>
      </header>

      {loading ? (
        <Spinner label="Loading offers" />
      ) : (
        <>
          {list.length === 0 ? (
            <EmptyState
              icon="🏷️"
              title="Nothing on the list yet"
              description="Rice, oil, chicken, tissues: add the things you always buy."
            />
          ) : (
            <>
              <SectionHeader icon="🏷️" title="On offer now" count={onOffer.length} />
              {onOffer.length === 0 && (
                <p className="text-sm text-slate-500">Nothing on your list is on offer right now.</p>
              )}
              <div className="space-y-3">
                {onOffer.map((item) => {
                  const all = hitsOf(item.id)
                  const shown = open.includes(item.id) ? all : all.slice(0, SHORT_LIST)
                  return (
                    <Card key={item.id} accent="bg-palm-500" className="p-4 pl-5">
                      <div className="flex items-center justify-between gap-2">
                        <h2 className="min-w-0 break-words font-bold text-slate-800">
                          <bdi>{item.name}</bdi>
                        </h2>
                        {buttons(item)}
                      </div>
                      <p className="text-xs font-medium text-slate-500">
                          {OFFER_STORES
                            .map((store) => [all.filter((h) => h.store === store).length, store] as const)
                            .filter(([n]) => n > 0)
                            .map(([n, store]) => `${n} at ${store}`)
                            .join(' · ')}
                        </p>
                      <ul className="divide-y divide-sand-100">{shown.map(offerRow)}</ul>
                      {all.length > SHORT_LIST && (
                        <button
                          className="text-sm font-semibold text-palm-700"
                          onClick={() =>
                            setOpen((ids) =>
                              ids.includes(item.id) ? ids.filter((x) => x !== item.id) : [...ids, item.id],
                            )
                          }
                        >
                          {open.includes(item.id) ? 'Show fewer' : `+ ${all.length - SHORT_LIST} more`}
                        </button>
                      )}
                    </Card>
                  )
                })}
              </div>
              {waiting.length > 0 && (
                <div className="mt-8">
                  <SectionHeader icon="⏳" title="Waiting for an offer" count={waiting.length} />
                  <Card className="divide-y divide-sand-100 px-4">
                    {waiting.map((item) => (
                      <div key={item.id} className="flex items-center justify-between gap-2 py-2.5">
                        <span className="min-w-0 break-words text-sm font-semibold text-slate-700">
                          <bdi>{item.name}</bdi>
                        </span>
                        {buttons(item)}
                      </div>
                    ))}
                  </Card>
                </div>
              )}
            </>
          )}
          <p className="mt-6 text-xs text-slate-500">
            {checked?.ok_at
              ? `Offers last read ${fmtDate(checked.ok_at, "EEE dd MMM 'at' h:mm a")}`
              : 'Offers have not been read yet'}
            {checked?.error && ' · ⚠️ the last try could not read everything'}
            {' · '}
            Prices are from{' '}
            <a href="https://3orod.net/sa/" target="_blank" rel="noreferrer" className="underline">
              3orod.net
            </a>
            ; check them in the shop before you pay.
          </p>
        </>
      )}

      <Modal
        open={formOpen}
        onClose={() => setFormOpen(false)}
        title={editing ? 'Edit' : 'Add to the list'}
        footer={
          <>
            <Button variant="secondary" onClick={() => setFormOpen(false)} disabled={saving}>
              Cancel
            </Button>
            <Button type="submit" form="offer-form" loading={saving}>
              Save
            </Button>
          </>
        }
      >
        <form id="offer-form" onSubmit={(e) => void save(e)} className="space-y-4">
          <Field label="What do you buy?" required>
            <Input
              aria-label="What do you buy?"
              dir="auto"
              list="common-things"
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              onBlur={() => !form.also && setForm((f) => ({ ...f, also: otherNames(f.name).join(', ') }))}
              placeholder="Rice"
              maxLength={80}
              pattern=".*\S.*"
              required
              autoFocus
            />
            <datalist id="common-things">
              {COMMON_NAMES.map((name) => (
                <option key={name} value={name} />
              ))}
            </datalist>
          </Field>
          <Field label="Other names for it">
            <Input
              aria-label="Other names for it"
              dir="auto"
              value={form.also}
              onChange={(e) => setForm({ ...form, also: e.target.value })}
              placeholder="أرز, Basmati"
            />
            <p className="mt-1 text-xs text-slate-500">
              The flyers are in English and Arabic. Common things are filled in for you.
            </p>
          </Field>
          <Field label="Leave out offers that say">
            <Input
              aria-label="Leave out offers that say"
              dir="auto"
              value={form.not}
              onChange={(e) => setForm({ ...form, not: e.target.value })}
              placeholder="noodles, burger"
            />
            <p className="mt-1 text-xs text-slate-500">
              For chicken you might leave out nuggets and burgers. Put a comma between words.
            </p>
          </Field>
        </form>
      </Modal>

      <ConfirmDialog
        open={deleting !== null}
        title="Remove from the list"
        message={`Remove "${deleting?.name ?? ''}"? You will not be told about its offers.`}
        confirmLabel="Remove"
        destructive
        busy={busyDelete}
        onConfirm={() => void confirmDelete()}
        onCancel={() => setDeleting(null)}
      />
    </div>
  )
}
