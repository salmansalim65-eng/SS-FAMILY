import { useEffect, useState } from 'react'
import { supabase, errorMessage } from '../lib/supabase'
import { useToast } from '../context/ToastContext'
import { fmtDate } from '../lib/format'
import { Button, Card } from './ui'

interface InboxItem {
  event_id: string
  kind: 'maybe' | 'removed'
  title: string
  start_date: string
  end_date: string | null
  event_time: string | null
}

/**
 * Google Calendar entries that need a person to decide: something that may not
 * be a visit ("Haniya wedding"), or a guest whose event was deleted in Google.
 * Everything else moves between the two by itself.
 */
export function CalendarInbox({
  canRemove,
  tick,
  onChanged,
}: {
  canRemove: boolean
  tick: number
  onChanged: () => void
}) {
  const toast = useToast()
  const [items, setItems] = useState<InboxItem[]>([])
  const [busy, setBusy] = useState<string | null>(null)

  useEffect(() => {
    let active = true
    void supabase
      .from('calendar_inbox')
      .select('event_id, kind, title, start_date, end_date, event_time')
      .eq('status', 'waiting')
      .order('start_date')
      // Before the database has the calendar update there is nothing to ask.
      .then(({ data }) => active && setItems((data ?? []) as InboxItem[]))
    return () => {
      active = false
    }
  }, [tick])

  const decide = async (item: InboxItem, choice: string) => {
    setBusy(item.event_id)
    const { error } = await supabase.rpc('calendar_inbox_decide', {
      p_event: item.event_id,
      p_choice: choice,
    })
    setBusy(null)
    if (error) {
      toast.error(errorMessage(error))
      return
    }
    setItems((list) => list.filter((i) => i.event_id !== item.event_id))
    onChanged()
  }

  if (items.length === 0) return null

  return (
    <Card className="mb-5 p-4">
      <h2 className="mb-1 text-sm font-bold text-slate-800">📅 From Google Calendar — please check</h2>
      <ul className="divide-y divide-sand-100">
        {items.map((item) => (
          <li key={item.event_id} className="flex flex-wrap items-center gap-2 py-3">
            <div className="min-w-0 flex-1 basis-52">
              <p className="break-words font-semibold text-slate-800" dir="auto">
                {item.title}
              </p>
              <p className="text-xs text-slate-500">
                {fmtDate(item.start_date)}
                {item.end_date ? ` – ${fmtDate(item.end_date)}` : ''}
                {item.event_time ? ` · ${item.event_time.slice(0, 5)}` : ''}
                {item.kind === 'removed' ? ' · deleted in Google Calendar' : ''}
              </p>
            </div>
            {(item.kind === 'maybe'
              ? [
                  ['staying', '🏠 Staying'],
                  ['dinner', '🍽️ Dinner'],
                  ['ignore', 'Not a guest'],
                ]
              : [...(canRemove ? [['remove', 'Remove guest']] : []), ['keep', 'Keep guest']]
            ).map(([choice, label]) => (
              <Button
                key={choice}
                variant="secondary"
                disabled={busy !== null}
                onClick={() => void decide(item, choice)}
              >
                {label}
              </Button>
            ))}
          </li>
        ))}
      </ul>
    </Card>
  )
}
