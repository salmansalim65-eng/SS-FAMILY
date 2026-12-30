import { useEffect, useState } from 'react'
import { supabase, errorMessage } from '../lib/supabase'
import { useToast } from '../context/ToastContext'
import { useReload } from '../lib/hooks'
import { fmtDate } from '../lib/format'
import { COMMON_NAMES, noonSearch, knownThing, orderLink, percentOff, perUnit, splitWords, UNIT_NAMES } from '../lib/offers'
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
import { NOTED_STORES, OFFER_STORES } from '../lib/types'
import type {
  NotedStore,
  OfferBest,
  OfferHit,
  OfferPrice,
  OfferStore,
  OfferUnit,
  OfferWatch,
} from '../lib/types'

type List = 'needed' | 'monthly'

/** How many offers a thing shows before "more". The monthly list is long, so it shows fewer. */
const SHORT_LIST: Record<List, number> = { needed: 4, monthly: 1 }
const STORE_TONE = { Panda: 'blue', Bindawood: 'yellow', LuLu: 'red', Danube: 'purple' } as const satisfies Record<OfferStore, string>
const EMPTY = { name: '', also: '', not: '', unit: '' as OfferUnit | '', needed: true, monthly: false }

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

/** What I need now and buy every month, and what of it is on offer. Everyone has their own lists. */
export function OffersPage() {
  const toast = useToast()
  const [tick, reload] = useReload()

  const [list, setList] = useState<OfferWatch[]>([])
  const [hits, setHits] = useState<OfferHit[]>([])
  const [checked, setChecked] = useState<{ ok_at: string | null; error: string | null } | null>(null)
  const [best, setBest] = useState<OfferBest[]>([])
  const [noted, setNoted] = useState<OfferPrice[]>([])
  const [loading, setLoading] = useState(true)
  const [open, setOpen] = useState<string[]>([])
  const [view, setView] = useState<List>('needed')
  const [many, setMany] = useState<{ ticked: string[]; typed: string } | null>(null)

  const [formOpen, setFormOpen] = useState(false)
  const [editing, setEditing] = useState<OfferWatch | null>(null)
  const [form, setForm] = useState(EMPTY)
  const [saving, setSaving] = useState(false)
  const [pricing, setPricing] = useState<OfferWatch | null>(null)
  const [price, setPrice] = useState({ store: 'Noon' as NotedStore, price: '', size: '', unit: 'kg' as OfferUnit })
  const [deleting, setDeleting] = useState<OfferWatch | null>(null)
  const [busyDelete, setBusyDelete] = useState(false)

  useEffect(() => {
    let active = true
    void Promise.all([
      supabase.from('offer_watch').select('*').order('name'),
      allHits(),
      supabase.from('offer_check').select('ok_at, error').maybeSingle(),
      supabase.from('offer_best').select('*').order('unit_price'),
      supabase.from('offer_prices').select('*'),
    ]).then(([listRes, hitRes, checkRes, bestRes, notedRes]) => {
      if (!active) return
      const error = listRes.error ?? hitRes.error ?? checkRes.error ?? bestRes.error ?? notedRes.error
      if (error) toast.error(errorMessage(error))
      setList((listRes.data ?? []) as OfferWatch[])
      setHits(hitRes.data)
      setBest((bestRes.data ?? []) as OfferBest[])
      setNoted((notedRes.data ?? []) as OfferPrice[])
      setChecked(checkRes.data)
      setLoading(false)
    })
    return () => {
      active = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tick])

  const bestOf = (id: string) => best.filter((b) => b.watch_id === id)
  /** Cheapest first by the measure the shops are compared with, then the rest. */
  const hitsOf = (id: string) => {
    const unit = bestOf(id)[0]?.unit
    const cost = (h: OfferHit) => (h.unit_price && h.unit === unit ? h.unit_price : Infinity)
    return hits
      .filter((h) => h.watch_id === id)
      .sort((a, b) => (cost(a) === cost(b) ? a.price - b.price : cost(a) - cost(b)))
  }
  const shownList = list.filter((w) => w[view])
  const onOffer = shownList.filter((w) => hits.some((h) => h.watch_id === w.id))
  const waiting = shownList.filter((w) => !hits.some((h) => h.watch_id === w.id))

  const openForm = (item: OfferWatch | null) => {
    setEditing(item)
    setForm(item ? { name: item.name, also: item.also.join(', '), not: item.not_words.join(', '), unit: item.unit ?? '', needed: item.needed, monthly: item.monthly } : { ...EMPTY, needed: view === 'needed', monthly: view === 'monthly' })
    setFormOpen(true)
  }

  const save = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!form.needed && !form.monthly) {
      toast.error('Tick at least one of the two lists.')
      return
    }
    setSaving(true)
    const name = form.name.trim()
    const payload = {
      name,
      also: splitWords(form.also).slice(0, 10),
      not_words: splitWords(form.not).slice(0, 20),
      unit: form.unit || null,
      needed: form.needed,
      monthly: form.monthly,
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

  /** Leaving the name of a common thing fills in the rest, unless something is there already. */
  const fillIn = () => {
    const known = knownThing(form.name)
    if (!known || form.also || form.not || form.unit) return
    setForm((f) => ({ ...f, also: known.also.join(', '), not: known.not.join(', '), unit: known.unit }))
  }

  /** Bought: a monthly thing waits for next time, anything else is done with. */
  const setNeeded = async (item: OfferWatch, needed: boolean) => {
    const table = supabase.from('offer_watch')
    const { error } =
      needed || item.monthly
        ? await table.update({ needed }).eq('id', item.id)
        : await table.delete().eq('id', item.id)
    if (error) {
      toast.error(errorMessage(error))
      return
    }
    toast.success(needed ? `${item.name} is on "Need now".` : `${item.name} is bought.`)
    reload()
  }

  const isListed = (name: string) => list.some((w) => w.name.trim().toLowerCase() === name.trim().toLowerCase())

  const saveMany = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!many) return
    const seen = new Set<string>()
    const names = [...many.ticked, ...splitWords(many.typed)].filter((name) => {
      const key = name.toLowerCase()
      if (seen.has(key) || name.length > 80) return false
      seen.add(key)
      return true
    })
    const added = names.filter((name) => !isListed(name))
    const existing = list.filter((w) => !w.monthly && names.some((n) => n.toLowerCase() === w.name.trim().toLowerCase()))
    if (added.length + existing.length === 0) {
      toast.error(names.length ? 'All of these are on the monthly list already.' : 'Tick or write at least one thing.')
      return
    }
    setSaving(true)
    const results = await Promise.all([
      added.length > 0 &&
        supabase.from('offer_watch').insert(
          added.map((name) => {
            const known = knownThing(name)
            return {
              name,
              also: (known?.also ?? []).slice(0, 10),
              not_words: known?.not ?? [],
              unit: known?.unit ?? null,
              needed: false,
              monthly: true,
            }
          }),
        ),
      existing.length > 0 &&
        supabase.from('offer_watch').update({ monthly: true }).in('id', existing.map((w) => w.id)),
    ])
    setSaving(false)
    const failed = results.find((r) => r && r.error)
    if (failed && failed.error) {
      toast.error(errorMessage(failed.error))
      return
    }
    const n = added.length + existing.length
    toast.success(`${n} ${n === 1 ? 'thing' : 'things'} added to the monthly list.`)
    setMany(null)
    reload()
  }

  const openPrice = (item: OfferWatch, store: NotedStore) => {
    const old = noted.find((n) => n.watch_id === item.id && n.store === store)
    setPricing(item)
    setPrice({
      store,
      price: old ? String(old.price) : '',
      size: old ? String(old.size) : '',
      unit: old?.unit ?? item.unit ?? bestOf(item.id)[0]?.unit ?? 'kg',
    })
  }

  const savePrice = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!pricing) return
    setSaving(true)
    const { error } = await supabase.from('offer_prices').upsert(
      {
        watch_id: pricing.id,
        store: price.store,
        price: Number(price.price),
        size: Number(price.size),
        unit: price.unit,
        noted_at: new Date().toISOString(),
      },
      { onConflict: 'watch_id,store' },
    )
    setSaving(false)
    if (error) {
      toast.error(errorMessage(error))
      return
    }
    toast.success(`${price.store} price saved.`)
    setPricing(null)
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
        <Button size="sm" variant="ghost" onClick={() => openForm(item)} aria-label={`Edit ${item.name}`}>
          Edit
        </Button>
        <Button size="sm" variant="ghost" onClick={() => setDeleting(item)} aria-label={`Remove ${item.name}`}>
          Remove
        </Button>
      </span>
    )

  const compare = (item: OfferWatch) => {
    const shops = bestOf(item.id)
    return (
      <div className="mt-2">
        {shops.length > 0 && (
          <ol className="flex flex-wrap gap-2" aria-label={`Cheapest ${item.name} by shop`}>
            {shops.map((b, i) => (
              <li
                key={b.store}
                className={`rounded-xl px-3 py-1.5 text-xs font-semibold ring-1 ring-inset ${
                  i === 0 ? 'bg-palm-600 text-white ring-palm-600' : 'bg-white text-slate-600 ring-sand-200'
                }`}
              >
                {i === 0 && '🏆 '}
                {b.store} · {perUnit(b.unit_price, b.unit)}
              </li>
            ))}
          </ol>
        )}
        <p className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-2 text-xs">
          {item.needed ? (
            <Button size="sm" variant="secondary" onClick={() => void setNeeded(item, false)}>
              ✓ Bought
            </Button>
          ) : (
            <Button size="sm" variant="secondary" onClick={() => void setNeeded(item, true)}>
              🛒 Need it now
            </Button>
          )}
          <a href={noonSearch(item)} target="_blank" rel="noreferrer" className="font-semibold text-palm-700 underline">
            Look on Noon ↗
          </a>
          {NOTED_STORES.map((store) => {
            const old = noted.find((n) => n.watch_id === item.id && n.store === store)
            return (
              <button key={store} className="font-semibold text-palm-700 underline" onClick={() => openPrice(item, store)}>
                {old ? `${store} price of ${fmtDate(old.noted_at, 'dd MMM')}` : `+ ${store} price`}
              </button>
            )
          })}
        </p>
      </div>
    )
  }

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
          {hit.unit && hit.unit_price && (
            <span className="font-semibold text-slate-600">{perUnit(hit.unit_price, hit.unit)}</span>
          )}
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
            This list is yours alone. Every Wednesday morning you are told which shop is cheapest.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {view === 'monthly' && (
            <Button variant="secondary" onClick={() => setMany({ ticked: [], typed: '' })}>
              + Add many
            </Button>
          )}
          <Button onClick={() => openForm(null)}>+ Add</Button>
        </div>
      </header>

      <div className="mb-5 grid grid-cols-2 gap-1 rounded-xl bg-sand-100 p-1" role="tablist">
        {(
          [
            ['needed', '🛒 Need now'],
            ['monthly', '📋 Monthly list'],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            role="tab"
            aria-selected={view === key}
            onClick={() => setView(key)}
            className={`rounded-lg px-3 py-2 text-sm font-semibold transition ${
              view === key ? 'bg-white text-slate-800 shadow-sm' : 'text-slate-500'
            }`}
          >
            {label} ({list.filter((w) => w[key]).length})
          </button>
        ))}
      </div>

      {loading ? (
        <Spinner label="Loading offers" />
      ) : (
        <>
          {shownList.length === 0 ? (
            view === 'needed' ? (
              <EmptyState
                icon="🛒"
                title="Nothing needed right now"
                description="Add what you want to buy, or pick it from the monthly list."
              />
            ) : (
              <EmptyState
                icon="📋"
                title="The monthly list is empty"
                description="Add everything you buy in a month at once. You are told whenever any of it is on offer."
              />
            )
          ) : (
            <>
              <SectionHeader icon="🏷️" title="On offer now" count={onOffer.length} />
              {onOffer.length === 0 && (
                <p className="text-sm text-slate-500">Nothing on this list is on offer right now.</p>
              )}
              <div className="space-y-3">
                {onOffer.map((item) => {
                  const all = hitsOf(item.id)
                  const shown = open.includes(item.id) ? all : all.slice(0, SHORT_LIST[view])
                  return (
                    <Card key={item.id} accent="bg-palm-500" className="p-4 pl-5">
                      <div className="flex items-center justify-between gap-2">
                        <h2 className="min-w-0 break-words font-bold text-slate-800">
                          <bdi>{item.name}</bdi>
                        </h2>
                        {buttons(item)}
                      </div>
                      <p className="text-xs font-medium text-slate-500">
                        {OFFER_STORES.map((store) => [all.filter((h) => h.store === store).length, store] as const)
                          .filter(([n]) => n > 0)
                          .map(([n, store]) => `${n} at ${store}`)
                          .join(' · ')}
                      </p>
                      {compare(item)}
                      <ul className="divide-y divide-sand-100">{shown.map(offerRow)}</ul>
                      {all.length > SHORT_LIST[view] && (
                        <button
                          className="text-sm font-semibold text-palm-700"
                          onClick={() =>
                            setOpen((ids) =>
                              ids.includes(item.id) ? ids.filter((x) => x !== item.id) : [...ids, item.id],
                            )
                          }
                        >
                          {open.includes(item.id) ? 'Show fewer' : `+ ${all.length - SHORT_LIST[view]} more`}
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
                      <div key={item.id} className="py-3">
                        <div className="flex items-center justify-between gap-2">
                          <span className="min-w-0 break-words text-sm font-semibold text-slate-700">
                            <bdi>{item.name}</bdi>
                          </span>
                          {buttons(item)}
                        </div>
                        {compare(item)}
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
        title={editing ? 'Edit' : 'Add a thing'}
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
              onBlur={fillIn}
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
          <fieldset className="flex flex-wrap gap-x-5 gap-y-2">
            <legend className="label">Which list?</legend>
            {(
              [
                ['needed', '🛒 Need now'],
                ['monthly', '📋 Monthly list'],
              ] as const
            ).map(([key, label]) => (
              <label key={key} className="flex items-center gap-2 text-sm font-semibold text-slate-700">
                <input
                  type="checkbox"
                  className="h-4 w-4 accent-palm-600"
                  checked={form[key]}
                  onChange={(e) => setForm({ ...form, [key]: e.target.checked })}
                />
                {label}
              </label>
            ))}
          </fieldset>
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
          <Field label="Compare the shops by">
            <Select
              aria-label="Compare the shops by"
              value={form.unit}
              onChange={(e) => setForm({ ...form, unit: e.target.value as OfferUnit | '' })}
            >
              <option value="">However most are sold</option>
              {Object.entries(UNIT_NAMES).map(([unit, label]) => (
                <option key={unit} value={unit}>
                  {label}
                </option>
              ))}
            </Select>
          </Field>
        </form>
      </Modal>

      <Modal
        open={many !== null}
        onClose={() => setMany(null)}
        title="Add to the monthly list"
        footer={
          <>
            <Button variant="secondary" onClick={() => setMany(null)} disabled={saving}>
              Cancel
            </Button>
            <Button type="submit" form="many-form" loading={saving}>
              Add
            </Button>
          </>
        }
      >
        {many && (
          <form id="many-form" onSubmit={(e) => void saveMany(e)} className="space-y-4">
            <fieldset>
              <legend className="label">Tick what you buy</legend>
              <div className="flex flex-wrap gap-2">
                {COMMON_NAMES.filter((name) => !list.some((w) => w.monthly && w.name === name)).map((name) => {
                  const on = many.ticked.includes(name)
                  return (
                    <button
                      key={name}
                      type="button"
                      aria-pressed={on}
                      onClick={() =>
                        setMany({ ...many, ticked: on ? many.ticked.filter((x) => x !== name) : [...many.ticked, name] })
                      }
                      className={`rounded-xl px-3 py-2 text-sm font-semibold ring-1 ring-inset transition ${
                        on ? 'bg-palm-50 text-palm-800 ring-palm-500' : 'bg-white text-slate-600 ring-sand-200'
                      }`}
                    >
                      {on && '✓ '}
                      {name}
                    </button>
                  )
                })}
              </div>
            </fieldset>
            <Field label="Anything else, one on each line">
              <Textarea
                aria-label="Anything else"
                dir="auto"
                rows={4}
                value={many.typed}
                onChange={(e) => setMany({ ...many, typed: e.target.value })}
                placeholder={'Ketchup\nToothpaste'}
              />
            </Field>
          </form>
        )}
      </Modal>

      <Modal
        open={pricing !== null}
        onClose={() => setPricing(null)}
        title={`${pricing?.name ?? ''} at ${price.store}`}
        footer={
          <>
            <Button variant="secondary" onClick={() => setPricing(null)} disabled={saving}>
              Cancel
            </Button>
            <Button type="submit" form="price-form" loading={saving}>
              Save
            </Button>
          </>
        }
      >
        <form id="price-form" onSubmit={(e) => void savePrice(e)} className="space-y-4">
          <p className="text-sm text-slate-600">
            {price.store} has no flyer to read, so write the price you see there. It is compared for two weeks.
          </p>
          <Field label="Price (SAR)" required>
            <Input
              aria-label="Price"
              type="number"
              inputMode="decimal"
              min="0.01"
              step="0.01"
              value={price.price}
              onChange={(e) => setPrice({ ...price, price: e.target.value })}
              placeholder="24.99"
              required
              autoFocus
            />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="For how much" required>
              <Input
                aria-label="For how much"
                type="number"
                inputMode="decimal"
                min="0.001"
                step="0.001"
                value={price.size}
                onChange={(e) => setPrice({ ...price, size: e.target.value })}
                placeholder="5"
                required
              />
            </Field>
            <Field label="Measure">
              <Select
                aria-label="Measure"
                value={price.unit}
                onChange={(e) => setPrice({ ...price, unit: e.target.value as OfferUnit })}
              >
                {Object.entries(UNIT_NAMES).map(([unit, label]) => (
                  <option key={unit} value={unit}>
                    {label}
                  </option>
                ))}
              </Select>
            </Field>
          </div>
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
