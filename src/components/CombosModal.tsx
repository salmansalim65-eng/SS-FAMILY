import { useState } from 'react'
import { supabase, errorMessage } from '../lib/supabase'
import { useAuth } from '../context/AuthContext'
import { useToast } from '../context/ToastContext'
import { Button, ConfirmDialog, EmptyState, Field, Input, Modal, Select } from './ui'
import type { AppUser, ComboDish, MenuCombo } from '../lib/types'

const NO_DISH: ComboDish = { name: '', cook: null }
const BLANK = { id: null as string | null, name: '', dishes: [NO_DISH, NO_DISH] }

/** Make, change and delete combos: a few dishes saved under one name. */
export function CombosModal({
  open,
  onClose,
  combos,
  knownDishes,
  cooks,
  onChanged,
}: {
  open: boolean
  onClose: () => void
  combos: MenuCombo[]
  knownDishes: string[]
  cooks: AppUser[]
  onChanged: () => void
}) {
  const { profile, isHead } = useAuth()
  const toast = useToast()
  /** The combo being written; null shows the list. */
  const [draft, setDraft] = useState<typeof BLANK | null>(null)
  /** Dishes ticked to be given to one person together. */
  const [ticked, setTicked] = useState<number[]>([])
  const [deleting, setDeleting] = useState<MenuCombo | null>(null)
  const [busy, setBusy] = useState(false)

  const write = (next: typeof BLANK | null) => {
    setTicked([])
    setDraft(next)
  }

  const close = () => {
    write(null)
    onClose()
  }

  const giveTicked = (cook: string) => {
    setDraft(
      (f) => f && { ...f, dishes: f.dishes.map((x, i) => (ticked.includes(i) ? { ...x, cook } : x)) },
    )
    setTicked([])
  }

  const setDish = (index: number, change: Partial<ComboDish>) =>
    setDraft(
      (f) => f && { ...f, dishes: f.dishes.map((x, i) => (i === index ? { ...x, ...change } : x)) },
    )

  const cookName = (id: string | null) => cooks.find((u) => u.id === id)?.name

  const save = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!draft) return
    const dishes = draft.dishes
      .map((x) => ({ ...x, name: x.name.trim() }))
      .filter((x) => x.name)
    if (dishes.length < 2) {
      toast.error('A combo needs at least two dishes.')
      return
    }
    if (new Set(dishes.map((x) => x.name.toLowerCase())).size < dishes.length) {
      toast.error('The same dish is in this combo twice.')
      return
    }
    setBusy(true)
    const row = { name: draft.name.trim(), dishes }
    const { error } = draft.id
      ? await supabase.from('menu_combos').update(row).eq('id', draft.id)
      : await supabase.from('menu_combos').insert(row)
    setBusy(false)
    if (error) {
      toast.error(error.code === '23505' ? 'There is already a combo with that name.' : errorMessage(error))
      return
    }
    toast.success('Combo saved.')
    write(null)
    onChanged()
  }

  const remove = async () => {
    if (!deleting) return
    setBusy(true)
    const { error } = await supabase.from('menu_combos').delete().eq('id', deleting.id)
    setBusy(false)
    if (error) {
      toast.error(errorMessage(error))
      return
    }
    setDeleting(null)
    toast.success('Combo deleted.')
    onChanged()
  }

  return (
    <>
      <Modal
        open={open && !deleting}
        onClose={close}
        title={draft ? (draft.id ? 'Edit combo' : 'New combo') : 'Combos'}
        footer={
          draft ? (
            <>
              <Button variant="secondary" onClick={() => write(null)} disabled={busy}>
                Cancel
              </Button>
              <Button type="submit" form="combo-form" loading={busy}>
                Save combo
              </Button>
            </>
          ) : (
            <Button onClick={() => write(BLANK)}>+ New combo</Button>
          )
        }
      >
        {draft ? (
          <form id="combo-form" onSubmit={save} className="space-y-4">
            <Field label="Combo name" required>
              <Input
                value={draft.name}
                onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                required
                dir="auto"
                placeholder="Friday lunch"
              />
            </Field>
            <fieldset>
              <legend className="label">Dishes</legend>
              <div className="mb-3 rounded-xl bg-sand-100 p-3">
                <p className="mb-2 text-xs text-slate-600">
                  One person making several? Tick those dishes, then choose the name once.
                </p>
                <Select
                  value=""
                  disabled={ticked.length === 0}
                  onChange={(e) => giveTicked(e.target.value)}
                  aria-label="Who makes the ticked dishes"
                >
                  <option value="">
                    {ticked.length === 0
                      ? 'No dishes ticked'
                      : `Who makes ${ticked.length === 1 ? 'this dish' : `these ${ticked.length} dishes`}?`}
                  </option>
                  {cooks.map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.name}
                    </option>
                  ))}
                </Select>
              </div>
              <div className="space-y-3">
                {draft.dishes.map((dish, i) => (
                  <div key={i} className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      className="h-5 w-5 flex-none accent-palm-600"
                      aria-label={`Tick dish ${i + 1}`}
                      checked={ticked.includes(i)}
                      onChange={() =>
                        setTicked((all) => (all.includes(i) ? all.filter((x) => x !== i) : [...all, i]))
                      }
                    />
                    <div className="grid min-w-0 flex-1 gap-2 sm:grid-cols-2">
                    <Input
                      value={dish.name}
                      onChange={(e) => setDish(i, { name: e.target.value })}
                      aria-label={`Dish ${i + 1}`}
                      list="known-dishes"
                      dir="auto"
                      placeholder={['Biryani', 'Raita', 'Salad'][i] ?? 'Another dish'}
                    />
                    <Select
                      value={dish.cook ?? ''}
                      onChange={(e) => setDish(i, { cook: e.target.value || null })}
                      aria-label={`Who makes dish ${i + 1}`}
                    >
                      <option value="">Who makes it?</option>
                      {cooks.map((u) => (
                        <option key={u.id} value={u.id}>
                          {u.name}
                        </option>
                      ))}
                    </Select>
                    </div>
                    {draft.dishes.length > 2 && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        aria-label={`Remove dish ${i + 1}`}
                        onClick={() =>
                          write({ ...draft, dishes: draft.dishes.filter((_, x) => x !== i) })
                        }
                      >
                        ✕
                      </Button>
                    )}
                  </div>
                ))}
              </div>
              <datalist id="known-dishes">
                {knownDishes.map((name) => (
                  <option key={name} value={name} />
                ))}
              </datalist>
              {draft.dishes.length < 12 && (
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  className="mt-2"
                  onClick={() => setDraft({ ...draft, dishes: [...draft.dishes, NO_DISH] })}
                >
                  + Another dish
                </Button>
              )}
            </fieldset>
          </form>
        ) : combos.length === 0 ? (
          <EmptyState
            icon="🍱"
            title="No combos yet"
            description="Save dishes you serve together, then add them all to a day at once."
          />
        ) : (
          <ul className="divide-y divide-sand-100">
            {combos.map((combo) => (
              <li key={combo.id} className="flex items-center gap-3 py-3">
                <div className="min-w-0 flex-1">
                  <p className="break-words font-bold text-slate-800">
                    <bdi>{combo.name}</bdi>
                  </p>
                  <p className="break-words text-sm text-slate-500">
                    {combo.dishes.map((dish, i) => (
                      <span key={dish.name}>
                        {i > 0 && ' + '}
                        <bdi>{dish.name}</bdi>
                        {cookName(dish.cook) && <span className="text-slate-400"> ({cookName(dish.cook)})</span>}
                      </span>
                    ))}
                  </p>
                </div>
                {(isHead || combo.created_by === profile?.id) && (
                  <div className="flex flex-none gap-1">
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => write({ id: combo.id, name: combo.name, dishes: combo.dishes })}
                    >
                      Edit
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => setDeleting(combo)}>
                      Delete
                    </Button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </Modal>
      <ConfirmDialog
        open={deleting !== null}
        title="Delete combo"
        message={`Delete "${deleting?.name ?? ''}"? Dishes already on the menu stay.`}
        confirmLabel="Delete"
        destructive
        busy={busy}
        onConfirm={() => void remove()}
        onCancel={() => setDeleting(null)}
      />
    </>
  )
}
