import { useState } from 'react'
import { supabase, errorMessage } from '../lib/supabase'
import { useAuth } from '../context/AuthContext'
import { useToast } from '../context/ToastContext'
import { Button, ConfirmDialog, EmptyState, Field, Input, Modal } from './ui'
import type { MenuCombo } from '../lib/types'

const BLANK = { id: null as string | null, name: '', dishes: ['', ''] }

/** Make, change and delete combos: a few dishes saved under one name. */
export function CombosModal({
  open,
  onClose,
  combos,
  knownDishes,
  onChanged,
}: {
  open: boolean
  onClose: () => void
  combos: MenuCombo[]
  knownDishes: string[]
  onChanged: () => void
}) {
  const { profile, isHead } = useAuth()
  const toast = useToast()
  /** The combo being written; null shows the list. */
  const [draft, setDraft] = useState<typeof BLANK | null>(null)
  const [deleting, setDeleting] = useState<MenuCombo | null>(null)
  const [busy, setBusy] = useState(false)

  const close = () => {
    setDraft(null)
    onClose()
  }

  const setDish = (index: number, value: string) =>
    setDraft((f) => f && { ...f, dishes: f.dishes.map((x, i) => (i === index ? value : x)) })

  const save = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!draft) return
    const dishes = [...new Set(draft.dishes.map((x) => x.trim()).filter(Boolean))]
    if (dishes.length < 2) {
      toast.error('A combo needs at least two different dishes.')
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
    setDraft(null)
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
              <Button variant="secondary" onClick={() => setDraft(null)} disabled={busy}>
                Cancel
              </Button>
              <Button type="submit" form="combo-form" loading={busy}>
                Save combo
              </Button>
            </>
          ) : (
            <Button onClick={() => setDraft(BLANK)}>+ New combo</Button>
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
              <div className="space-y-2">
                {draft.dishes.map((dish, i) => (
                  <div key={i} className="flex gap-2">
                    <Input
                      value={dish}
                      onChange={(e) => setDish(i, e.target.value)}
                      aria-label={`Dish ${i + 1}`}
                      list="known-dishes"
                      dir="auto"
                      placeholder={['Biryani', 'Raita', 'Salad'][i] ?? 'Another dish'}
                    />
                    {draft.dishes.length > 2 && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        aria-label={`Remove dish ${i + 1}`}
                        onClick={() =>
                          setDraft({ ...draft, dishes: draft.dishes.filter((_, x) => x !== i) })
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
                  onClick={() => setDraft({ ...draft, dishes: [...draft.dishes, ''] })}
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
                      <span key={dish}>
                        {i > 0 && ' + '}
                        <bdi>{dish}</bdi>
                      </span>
                    ))}
                  </p>
                </div>
                {(isHead || combo.created_by === profile?.id) && (
                  <div className="flex flex-none gap-1">
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => setDraft({ id: combo.id, name: combo.name, dishes: combo.dishes })}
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
