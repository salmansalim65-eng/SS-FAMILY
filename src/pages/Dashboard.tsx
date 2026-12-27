import { useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { addDays, format } from 'date-fns'
import { supabase, errorMessage } from '../lib/supabase'
import { useAuth } from '../context/AuthContext'
import { useToast } from '../context/ToastContext'
import { useReload, useUsers } from '../lib/hooks'
import {
  countdown,
  daysFromToday,
  fmtDate,
  menuTone,
  money,
  qty,
  titleCase,
  todayISO,
} from '../lib/format'
import { Badge, Button, Card, EmptyState, SectionHeader, Spinner, StatCard } from '../components/ui'
import type { ConsolidatedItem, DashboardStats, Guest, MenuItem, Reminder, Task } from '../lib/types'

const MENU_SELECT =
  '*, suggester:users!menu_items_suggested_by_fkey(id, name),' +
  ' cook:users!menu_items_cook_person_fkey(id, name)'

const TASKS_PER_DAY = 5

/** A stay is in the house from arrival until departure; a dinner only on its day. */
const lastDay = (g: Guest) =>
  g.guest_type === 'staying' ? (g.departure_date ?? g.arrival_date) : g.arrival_date

const NAMES_PER_CARD = 4

/** Who a guest card is counting, with the day and date of each visit. */
function GuestNames({ guests }: { guests: Guest[] }) {
  if (guests.length === 0) return null
  const day = (value: string) => fmtDate(value, 'EEE dd MMM')
  return (
    <span className="mt-3 block w-full space-y-2 border-t border-sand-100 pt-2">
      {guests.slice(0, NAMES_PER_CARD).map((g) => (
        <span key={g.id} className="block">
          <span className="block break-words text-xs font-bold text-slate-800">
            <bdi>{g.name}</bdi>
          </span>
          <span className="block text-[11px] font-medium text-slate-500">
            {day(g.arrival_date)}
            {lastDay(g) !== g.arrival_date && ` – ${day(lastDay(g))}`}
          </span>
        </span>
      ))}
      {guests.length > NAMES_PER_CARD && (
        <span className="block text-[11px] font-semibold text-palm-700">
          + {guests.length - NAMES_PER_CARD} more
        </span>
      )}
    </span>
  )
}

export function DashboardPage() {
  const { profile, isHead } = useAuth()
  const toast = useToast()
  const navigate = useNavigate()
  const [tick, reload] = useReload()

  const [stats, setStats] = useState<DashboardStats | null>(null)
  const [guests, setGuests] = useState<Guest[]>([])
  const [menu, setMenu] = useState<MenuItem[]>([])
  const [tasks, setTasks] = useState<Task[]>([])
  const [shopping, setShopping] = useState<ConsolidatedItem[]>([])
  const [guestTasks, setGuestTasks] = useState<Pick<Task, 'guest_id' | 'status' | 'assigned_to'>[]>([])
  const [reminders, setReminders] = useState<Reminder[]>([])
  const [mealCost, setMealCost] = useState(0)
  const { users } = useUsers()
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    let active = true

    const load = async () => {
      const today = todayISO()
      const weekEnd = format(addDays(new Date(), 7), 'yyyy-MM-dd')
      const tomorrow = format(addDays(new Date(), 1), 'yyyy-MM-dd')

      const [statRes, guestRes, menuRes, taskRes, shopRes, costRes, reminderRes] = await Promise.all([
        supabase.rpc('dashboard_stats'),
        supabase
          .from('guests')
          .select('*')
          .lte('arrival_date', weekEnd)
          .or(`arrival_date.gte.${today},departure_date.gte.${today}`)
          .order('arrival_date'),
        supabase
          .from('menu_items')
          .select(MENU_SELECT)
          .in('status', ['draft', 'approved', 'in_progress'])
          .order('serve_date', { nullsFirst: false })
          .limit(40),
        supabase
          .from('tasks')
          .select('*, assignee:users!tasks_assigned_to_fkey(id, name), guest:guests(id, name)')
          .neq('status', 'completed')
          .lte('due_date', tomorrow)
          .order('due_date')
          .order('due_time', { nullsFirst: false }),
        supabase
          .from('shopping_consolidated')
          .select('*')
          .eq('status', 'pending')
          .order('category')
          .limit(8),
        supabase.from('menu_items').select('cost').neq('status', 'rejected'),
        supabase.from('reminders').select('*').not('next_at', 'is', null).order('next_at'),
      ])
      const visits = (guestRes.data ?? []) as Guest[]
      const planRes = visits.length
        ? await supabase
            .from('tasks')
            .select('guest_id, status, assigned_to')
            .in('guest_id', visits.map((g) => g.id))
        : { data: [] }
      if (!active) return

      if (statRes.error) toast.error(errorMessage(statRes.error))
      setStats(statRes.data as DashboardStats | null)
      setGuests(visits)
      setGuestTasks((planRes.data ?? []) as Pick<Task, 'guest_id' | 'status' | 'assigned_to'>[])
      // The client cannot infer a select string with this many embeds, so the
      // shape is asserted here instead.
      setMenu((menuRes.data ?? []) as unknown as MenuItem[])
      setTasks((taskRes.data ?? []) as unknown as Task[])
      setShopping((shopRes.data ?? []) as ConsolidatedItem[])
      setMealCost((costRes.data ?? []).reduce((sum, d) => sum + Number(d.cost ?? 0), 0))
      setReminders((reminderRes.data ?? []) as Reminder[])
      setLoading(false)
    }

    void load()
    return () => {
      active = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tick])

  const approve = async (item: MenuItem) => {
    const { error } = await supabase
      .from('menu_items')
      .update({ status: 'approved', approved_by: profile?.id })
      .eq('id', item.id)
    if (error) {
      toast.error(errorMessage(error))
      return
    }
    toast.success(`"${item.dish_name}" approved — task created.`)
    reload()
  }

  const completeTask = async (task: Task) => {
    const { error } = await supabase.from('tasks').update({ status: 'completed' }).eq('id', task.id)
    if (error) {
      toast.error(errorMessage(error))
      return
    }
    toast.success(`"${task.title}" completed.`)
    reload()
  }

  const assign = async (task: Task, userId: string) => {
    const { error } = await supabase.from('tasks').update({ assigned_to: userId }).eq('id', task.id)
    if (error) {
      toast.error(errorMessage(error))
      return
    }
    toast.success(`Given to ${users.find((u) => u.id === userId)?.name ?? 'them'}.`)
    reload()
  }

  if (loading) return <Spinner label="Loading your dashboard" />

  // Counted from the list shown below, so a card and the list always agree.
  const staying = guests.filter((g) => g.guest_type === 'staying')
  const dinners = guests.filter((g) => g.guest_type === 'dinner')
  const people = (list: Guest[]) => {
    const n = list.reduce((sum, g) => sum + g.total_guests, 0)
    return `${n} ${n === 1 ? 'person' : 'people'}`
  }

  const planOf = (guest: Guest) => {
    const plan = guestTasks.filter((t) => t.guest_id === guest.id)
    return {
      total: plan.length,
      done: plan.filter((t) => t.status === 'completed').length,
      unassigned: plan.filter((t) => t.status !== 'completed' && !t.assigned_to).length,
    }
  }

  // Today also carries whatever is already late.
  const dayPlans = [0, 1].map((offset) => {
    const date = format(addDays(new Date(), offset), 'yyyy-MM-dd')
    return {
      label: offset === 0 ? 'Today' : 'Tomorrow',
      date,
      events: [
        ...guests
          .filter((g) => g.arrival_date === date)
          .map((g) =>
            g.guest_type === 'dinner'
              ? `🌙 ${g.name}: dinner${g.event_time ? ` at ${g.event_time.slice(0, 5)}` : ''}`
              : `🧳 ${g.name} arriving`,
          ),
        ...guests
          .filter((g) => g.guest_type === 'staying' && g.departure_date === date && g.arrival_date !== date)
          .map((g) => `👋 ${g.name} leaving`),
        ...menu
          .filter((dish) => dish.serve_date === date)
          .map((dish) => `🍽️ ${dish.dish_name}, ${titleCase(dish.meal_type).toLowerCase()}`),
        ...reminders
          .filter((r) => fmtDate(r.next_at, 'yyyy-MM-dd') === date)
          .map((r) => `⏰ ${r.title}, ${fmtDate(r.next_at, 'h:mm a')}`),
      ],
      tasks: tasks.filter((t) =>
        offset === 0 ? (t.due_date ?? '') <= date : t.due_date === date,
      ),
    }
  })

  const firstName = profile?.name?.split(' ')[0] ?? 'there'
  const hour = new Date().getHours()
  const greeting = hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening'

  return (
    <div className="mx-auto max-w-6xl">
      <header className="mb-6">
        <h1 className="text-2xl font-extrabold text-slate-800 sm:text-3xl">
          {greeting}, {firstName}
        </h1>
        <p className="text-sm text-slate-500">
          {fmtDate(new Date().toISOString(), 'EEEE, dd MMMM yyyy')}
          {isHead && ' · You have approval authority'}
        </p>
      </header>

      {/* ------------------------------------------------------- quick stats */}
      <div className="mb-6 grid grid-cols-2 gap-3 lg:grid-cols-5">
        <StatCard
          icon="🏠"
          label="Staying · 7 days"
          value={staying.length}
          sub={people(staying)}
          tone="blue"
          onClick={() => navigate('/guests')}
        >
          <GuestNames guests={staying} />
        </StatCard>
        <StatCard
          icon="🌙"
          label="Dinner · 7 days"
          value={dinners.length}
          sub={people(dinners)}
          tone="yellow"
          onClick={() => navigate('/guests')}
        >
          <GuestNames guests={dinners} />
        </StatCard>
        <StatCard
          icon="✅"
          label="Tasks pending"
          value={stats?.tasks_open ?? 0}
          sub={
            stats?.tasks_overdue
              ? `${stats.tasks_overdue} overdue`
              : `${tasks.length} by tomorrow`
          }
          tone={stats?.tasks_overdue ? 'red' : 'green'}
          onClick={() => navigate('/tasks')}
        />
        <StatCard
          icon="⏰"
          label="Reminders"
          value={reminders.length}
          sub={reminders[0] ? `Next ${fmtDate(reminders[0].next_at, 'dd MMM')}` : 'None set'}
          tone="gray"
          onClick={() => navigate('/reminders')}
        />
        <StatCard
          icon="🛒"
          label="Items to buy"
          value={stats?.shopping_pending ?? 0}
          sub={`Meals budgeted ${money(mealCost)}`}
          tone="purple"
          onClick={() => navigate('/shopping')}
        />
      </div>

      {/* ------------------------------------------------- today and tomorrow */}
      <div className="mb-6 grid grid-cols-1 gap-3 lg:grid-cols-2">
        {dayPlans.map((day) => (
          <Card key={day.label} accent={day.label === 'Today' ? 'bg-palm-500' : 'bg-sky-400'} className="p-4 pl-5">
            <h2 className="mb-2 flex items-baseline justify-between gap-2 font-bold text-slate-800">
              {day.label}
              <span className="text-xs font-medium text-slate-400">{fmtDate(day.date, 'EEE dd MMM')}</span>
            </h2>
            {day.events.length + day.tasks.length === 0 && (
              <p className="text-sm text-slate-500">Nothing planned.</p>
            )}
            {day.events.map((line, i) => (
              <p key={i} className="break-words py-1 text-sm font-semibold text-slate-700" dir="auto">
                {line}
              </p>
            ))}
            <ul className="divide-y divide-sand-100">
              {day.tasks.slice(0, TASKS_PER_DAY).map((task) => {
                const late = (daysFromToday(task.due_date) ?? 0) < 0
                return (
                  <li key={task.id} className="flex items-center gap-2 py-2">
                    <div className="min-w-0 flex-1">
                      <p className="break-words text-sm text-slate-800">{task.title}</p>
                      {(late || task.assignee) && (
                        <p className={`text-xs ${late ? 'font-semibold text-red-600' : 'text-slate-500'}`}>
                          {[late && countdown(task.due_date), task.assignee?.name].filter(Boolean).join(' · ')}
                        </p>
                      )}
                    </div>
                    {isHead && !task.assigned_to && (
                      <select
                        aria-label={`Give "${task.title}" to`}
                        value=""
                        onChange={(e) => void assign(task, e.target.value)}
                        className="w-24 flex-none rounded-lg border border-amber-300 bg-amber-50 px-2 py-1.5 text-xs font-semibold text-amber-800"
                      >
                        <option value="">Give to…</option>
                        {users.map((u) => (
                          <option key={u.id} value={u.id}>
                            {u.name}
                          </option>
                        ))}
                      </select>
                    )}
                    {(task.assigned_to === profile?.id || isHead) && (
                      <Button
                        size="sm"
                        variant="success"
                        aria-label={`Complete "${task.title}"`}
                        onClick={() => void completeTask(task)}
                        className="flex-none"
                      >
                        ✓
                      </Button>
                    )}
                  </li>
                )
              })}
            </ul>
            {day.tasks.length > TASKS_PER_DAY && (
              <Link to="/tasks" className="text-sm font-semibold text-palm-700 hover:underline">
                + {day.tasks.length - TASKS_PER_DAY} more
              </Link>
            )}
          </Card>
        ))}
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        {/* --------------------------------------------------------- guests */}
        <section>
          <SectionHeader
            icon="🧳"
            title="Guests"
            count={guests.length}
            action={
              <Link to="/guests" className="text-sm font-semibold text-palm-700 hover:underline">
                View all
              </Link>
            }
          />
          {guests.length === 0 ? (
            <EmptyState icon="🧳" title="Nobody here or arriving in the next 7 days" />
          ) : (
            <div className="space-y-3">
              {guests.map((guest) => {
                const days = daysFromToday(guest.arrival_date) ?? 0
                const here = days < 0 || (days === 0 && guest.guest_type === 'staying')
                const plan = planOf(guest)
                return (
                  <Card
                    key={guest.id}
                    accent={here ? 'bg-emerald-500' : days <= 3 ? 'bg-red-500' : 'bg-sky-500'}
                    className="p-4 pl-5"
                  >
                    <div className="flex items-start gap-3">
                      <div className="min-w-0 flex-1">
                        <p className="truncate font-bold text-slate-800">
                          {guest.guest_type === 'dinner' ? '🌙' : '🏠'} {guest.name}
                        </p>
                        <p className="text-xs text-slate-500">
                          {guest.total_guests} {guest.total_guests === 1 ? 'person' : 'people'} ·{' '}
                          {fmtDate(guest.arrival_date, 'dd MMM')}
                          {lastDay(guest) !== guest.arrival_date && ` – ${fmtDate(lastDay(guest), 'dd MMM')}`}
                          {guest.room ? ` · ${guest.room}` : ''}
                        </p>
                      </div>
                      <Badge tone={here ? 'green' : days <= 3 ? 'red' : 'blue'}>
                        {days < 0 ? 'Here now' : countdown(guest.arrival_date)}
                      </Badge>
                    </div>
                    {plan.total > 0 && (
                      <>
                        <div className="mt-3 h-2 overflow-hidden rounded-full bg-sand-100">
                          <div
                            className="h-full rounded-full bg-emerald-500"
                            style={{ width: `${(plan.done / plan.total) * 100}%` }}
                          />
                        </div>
                        <p className="mt-1.5 flex flex-wrap justify-between gap-2 text-xs text-slate-500">
                          <span>
                            {plan.done} of {plan.total} tasks done
                          </span>
                          {plan.unassigned > 0 && (
                            <Link to="/tasks?show=nobody" className="font-semibold text-amber-700 hover:underline">
                              ⚠️ {plan.unassigned} given to nobody
                            </Link>
                          )}
                        </p>
                      </>
                    )}
                  </Card>
                )
              })}
            </div>
          )}
        </section>

        {/* ------------------------------------------------------ reminders */}
        <section>
          <SectionHeader
            icon="⏰"
            title="Reminders"
            count={reminders.length}
            action={
              <Link to="/reminders" className="text-sm font-semibold text-palm-700 hover:underline">
                View all
              </Link>
            }
          />
          {reminders.length === 0 ? (
            <EmptyState icon="⏰" title="No reminders set" />
          ) : (
            <Card className="divide-y divide-sand-100">
              {reminders.slice(0, 5).map((item) => (
                <div key={item.id} className="flex items-center gap-3 px-4 py-3">
                  <span className="min-w-0 flex-1 truncate font-semibold text-slate-800" dir="auto">
                    {item.title}
                  </span>
                  <span className="flex-none text-xs text-slate-500">
                    {fmtDate(item.next_at, 'dd MMM, h:mm a')}
                  </span>
                </div>
              ))}
            </Card>
          )}
        </section>

        {/* ------------------------------------------------------- shopping */}
        <section>
          <SectionHeader
            icon="🛒"
            title="Shopping list"
            count={shopping.length}
            action={
              <Link to="/shopping" className="text-sm font-semibold text-palm-700 hover:underline">
                View all
              </Link>
            }
          />
          {shopping.length === 0 ? (
            <EmptyState icon="🛒" title="Nothing to buy" />
          ) : (
            <Card className="divide-y divide-sand-100">
              {shopping.map((row) => (
                <div
                  key={`${row.normalized_name}-${row.unit}`}
                  className="flex items-center gap-3 px-4 py-3"
                >
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-semibold text-slate-800">
                      {row.item_name}
                    </span>
                    <span className="block text-xs text-slate-400">
                      {row.category}
                      {row.entry_count > 1 && (
                        <span className="text-palm-700"> · merged from {row.entry_count}</span>
                      )}
                    </span>
                  </span>
                  {row.priority === 'high' && <Badge tone="red">Urgent</Badge>}
                  <span className="flex-none rounded-lg bg-sand-100 px-2.5 py-1 text-sm font-bold text-slate-700">
                    {qty(row.total_quantity)} {row.unit}
                  </span>
                </div>
              ))}
            </Card>
          )}
        </section>

        {/* ------------------------------------------------------ menu items */}
        {menu.length > 0 && (
        <section>
          <SectionHeader
            icon="🍽️"
            title="Active menu"
            count={menu.length}
            action={
              <Link to="/menu" className="text-sm font-semibold text-palm-700 hover:underline">
                View all
              </Link>
            }
          />
            <div className="space-y-3">
              {menu.slice(0, 8).map((item) => (
                <Card key={item.id} className="flex items-center gap-3 p-4">
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-bold text-slate-800">{item.dish_name}</p>
                    <p className="truncate text-xs text-slate-500">
                      {titleCase(item.meal_type)}
                      {item.serve_date ? ` · ${fmtDate(item.serve_date, 'dd MMM')}` : ''} ·{' '}
                      {qty(item.quantity)} {item.unit} · {money(item.cost)}
                    </p>
                    <p className="mt-1 truncate text-xs text-slate-400">
                      by {item.suggester?.name ?? 'Unknown'}
                      {item.cook?.name ? ` · cook: ${item.cook.name}` : ''}
                    </p>
                  </div>
                  <div className="flex flex-none flex-col items-end gap-1.5">
                    <Badge tone={menuTone(item.status)}>{titleCase(item.status)}</Badge>
                    {isHead && item.status === 'draft' && (
                      <Button size="sm" variant="success" onClick={() => void approve(item)}>
                        ✓ Approve
                      </Button>
                    )}
                  </div>
                </Card>
              ))}
            </div>
        </section>
        )}
      </div>
    </div>
  )
}
