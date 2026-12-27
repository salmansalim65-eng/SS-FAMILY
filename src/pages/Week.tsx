import { useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { addDays, addMonths, addYears, differenceInCalendarDays, format, parseISO } from 'date-fns'
import { supabase, errorMessage } from '../lib/supabase'
import { useAuth } from '../context/AuthContext'
import { useToast } from '../context/ToastContext'
import { useReload } from '../lib/hooks'
import { fmtDate, titleCase, todayISO } from '../lib/format'
import { Badge, Button, Card, Spinner } from '../components/ui'
import type { Guest, MealType, MenuItem, Reminder, Task } from '../lib/types'

const iso = (date: Date) => format(date, 'yyyy-MM-dd')

const MEALS: MealType[] = ['breakfast', 'lunch', 'snacks', 'dinner', 'dessert']

/** Whether a reminder falls on a day, counting its repeats. */
function fallsOn(reminder: Reminder, day: string): boolean {
  const first = parseISO(reminder.first_at)
  const date = parseISO(day)
  const apart = differenceInCalendarDays(date, first)
  if (apart < 0) return false
  const months = (date.getFullYear() - first.getFullYear()) * 12 + date.getMonth() - first.getMonth()
  switch (reminder.repeats) {
    case 'daily':
      return true
    case 'weekly':
      return apart % 7 === 0
    case 'monthly':
      return iso(addMonths(first, months)) === day
    case 'yearly':
      return iso(addYears(first, date.getFullYear() - first.getFullYear())) === day
    default:
      return apart === 0
  }
}

/** What a guest is doing on a day, or null when they are not here. */
function guestLine(guest: Guest, day: string): string | null {
  if (guest.guest_type === 'dinner') {
    if (guest.arrival_date !== day) return null
    return `🌙 ${guest.name}: dinner${guest.event_time ? ` at ${guest.event_time.slice(0, 5)}` : ''}`
  }
  const leaves = guest.departure_date ?? guest.arrival_date
  if (day < guest.arrival_date || day > leaves) return null
  if (day === guest.arrival_date) return `🧳 ${guest.name} arriving`
  return day === leaves ? `👋 ${guest.name} leaving` : `🏠 ${guest.name} staying`
}

/** Seven days at a glance: guests, food, tasks and reminders under each day. */
export function WeekPage() {
  const { profile, isHead, canApproveMenu } = useAuth()
  const toast = useToast()
  const [tick, reload] = useReload()
  const [params, setParams] = useSearchParams()

  const today = todayISO()
  const asked = params.get('from')
  const from = asked && /^\d{4}-\d{2}-\d{2}$/.test(asked) && !Number.isNaN(Date.parse(asked)) ? asked : today
  const days = Array.from({ length: 7 }, (_, i) => iso(addDays(parseISO(from), i)))
  const until = days[6]

  const [guests, setGuests] = useState<Guest[]>([])
  const [dishes, setDishes] = useState<MenuItem[]>([])
  const [tasks, setTasks] = useState<Task[]>([])
  const [reminders, setReminders] = useState<Reminder[]>([])
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    let active = true
    Promise.all([
      supabase
        .from('guests')
        .select('*')
        .lte('arrival_date', until)
        .or(`arrival_date.gte.${from},departure_date.gte.${from}`)
        .order('arrival_date'),
      supabase
        .from('menu_items')
        .select('*, cook:users!menu_items_cook_person_fkey(id, name)')
        .neq('status', 'rejected')
        .gte('serve_date', from)
        .lte('serve_date', until),
      supabase
        .from('tasks')
        .select('*, assignee:users!tasks_assigned_to_fkey(id, name)')
        .gte('due_date', from)
        .lte('due_date', until)
        .order('due_time', { nullsFirst: false }),
      supabase.from('reminders').select('*').order('first_at'),
    ]).then((results) => {
      if (!active) return
      const failed = results.find((r) => r.error)
      if (failed?.error) toast.error(errorMessage(failed.error))
      const [guestRes, dishRes, taskRes, reminderRes] = results
      setGuests((guestRes.data ?? []) as Guest[])
      setDishes((dishRes.data ?? []) as unknown as MenuItem[])
      setTasks((taskRes.data ?? []) as unknown as Task[])
      setReminders((reminderRes.data ?? []) as Reminder[])
      setLoading(false)
    })
    return () => {
      active = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tick, from])

  const show = (start: string) =>
    setParams(start === today ? {} : { from: start }, { replace: true })

  const approve = async (dish: MenuItem) => {
    const { error } = await supabase
      .from('menu_items')
      .update({ status: 'approved', approved_by: profile?.id })
      .eq('id', dish.id)
    if (error) {
      toast.error(errorMessage(error))
      return
    }
    toast.success(`"${dish.dish_name}" approved.`)
    reload()
  }

  return (
    <div className="mx-auto max-w-5xl">
      <header className="mb-5 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-extrabold text-slate-800">
            {from === today ? 'This week' : 'Week plan'}
          </h1>
          <p className="text-sm text-slate-500">
            {fmtDate(from, 'EEE dd MMM')} – {fmtDate(until, 'EEE dd MMM yyyy')}
          </p>
        </div>
        <div className="flex gap-2">
          <Button variant="secondary" size="sm" onClick={() => show(iso(addDays(parseISO(from), -7)))}>
            ← Earlier
          </Button>
          {from !== today && (
            <Button variant="secondary" size="sm" onClick={() => show(today)}>
              Today
            </Button>
          )}
          <Button variant="secondary" size="sm" onClick={() => show(iso(addDays(parseISO(from), 7)))}>
            Later →
          </Button>
        </div>
      </header>

      {loading ? (
        <Spinner label="Loading the week" />
      ) : (
        <div className="grid grid-cols-1 items-start gap-4 md:grid-cols-2">
          {days.map((day) => {
            const visits = guests.map((g) => ({ id: g.id, line: guestLine(g, day) })).filter((v) => v.line)
            const food = dishes
              .filter((dish) => dish.serve_date === day)
              .sort((a, b) => MEALS.indexOf(a.meal_type) - MEALS.indexOf(b.meal_type))
            const alarms = reminders
              .filter((r) => fallsOn(r, day))
              .sort((a, b) => fmtDate(a.first_at, 'HH:mm').localeCompare(fmtDate(b.first_at, 'HH:mm')))
            const jobs = tasks.filter((t) => t.due_date === day)
            const done = jobs.filter((t) => t.status === 'completed').length
            const nobody = jobs.filter((t) => t.status !== 'completed' && !t.assigned_to).length
            const empty = visits.length + food.length + alarms.length + jobs.length === 0

            return (
              <Card key={day} accent={day === today ? 'bg-palm-500' : 'bg-sand-300'} className="p-4 pl-5">
                <h2 className="mb-2 flex items-baseline justify-between gap-2 font-bold text-slate-800">
                  {day === today ? 'Today' : fmtDate(day, 'EEEE')}
                  <span className="text-xs font-medium text-slate-400">{fmtDate(day, 'dd MMM')}</span>
                </h2>

                {empty && <p className="text-sm text-slate-500">Nothing planned.</p>}

                {visits.map((visit) => (
                  <Link
                    key={visit.id}
                    to="/guests"
                    className="block break-words py-1 text-sm font-semibold text-slate-700 hover:underline"
                  >
                    {visit.line}
                  </Link>
                ))}

                {food.map((dish) => (
                  <div key={dish.id} className="flex items-center gap-2 py-1 text-sm">
                    <Link to="/menu" className="min-w-0 flex-1 break-words text-slate-700 hover:underline">
                      🍽️ <span className="font-semibold">{dish.dish_name}</span>
                      <span className="text-slate-500">
                        {' '}
                        · {titleCase(dish.meal_type)}
                        {dish.cook?.name ? ` · ${dish.cook.name}` : ''}
                      </span>
                    </Link>
                    {dish.status === 'draft' &&
                      (canApproveMenu ? (
                        <Button size="sm" variant="success" className="flex-none" onClick={() => void approve(dish)}>
                          Approve
                        </Button>
                      ) : (
                        <Badge tone="yellow">Not approved yet</Badge>
                      ))}
                  </div>
                ))}

                {alarms.map((r) => (
                  <Link
                    key={r.id}
                    to="/reminders"
                    className="flex gap-2 py-1 text-sm text-slate-700 hover:underline"
                  >
                    <span className="flex-none">⏰ {fmtDate(r.first_at, 'h:mm a')}</span>
                    <bdi className="min-w-0 break-words font-semibold">{r.title}</bdi>
                  </Link>
                ))}

                {jobs.length > 0 && (
                  <details className="py-1 text-sm">
                    <summary className="cursor-pointer font-semibold text-slate-700">
                      ✅ {jobs.length} {jobs.length === 1 ? 'task' : 'tasks'}
                      {done > 0 && <span className="font-normal text-slate-500"> · {done} done</span>}
                      {nobody > 0 && <span className="text-amber-700"> · {nobody} given to nobody</span>}
                    </summary>
                    <ul className="mt-1 space-y-1 pl-5">
                      {jobs.map((t) => (
                        <li
                          key={t.id}
                          className={`break-words ${t.status === 'completed' ? 'text-slate-400 line-through' : 'text-slate-600'}`}
                        >
                          {t.title}
                          {t.assignee?.name && <span className="text-slate-400"> · {t.assignee.name}</span>}
                        </li>
                      ))}
                    </ul>
                    <Link to="/tasks" className="mt-1 inline-block pl-5 font-semibold text-palm-700 hover:underline">
                      Open Tasks
                    </Link>
                  </details>
                )}

                {day >= today && (
                  <div className="mt-3 flex flex-wrap gap-1.5 border-t border-sand-100 pt-3">
                    {[
                      ['Dish', `/menu?new=${day}`],
                      ['Guest', `/guests?new=${day}`],
                      ['Dinner', `/guests?new=${day}&type=dinner`],
                      ...(isHead ? [['Task', `/tasks?new=${day}`]] : []),
                      ['Reminder', `/reminders?new=${day}`],
                    ].map(([label, to]) => (
                      <Link
                        key={label}
                        to={to}
                        aria-label={`Add ${label.toLowerCase()} on ${fmtDate(day, 'dd MMM')}`}
                        className="rounded-lg bg-sand-100 px-2.5 py-1.5 text-xs font-bold text-slate-700 transition hover:bg-sand-200"
                      >
                        + {label}
                      </Link>
                    ))}
                  </div>
                )}
              </Card>
            )
          })}
        </div>
      )}
    </div>
  )
}
