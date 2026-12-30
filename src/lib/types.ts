export type UserRole = 'head' | 'member' | 'driver'
export type MenuStatus = 'draft' | 'approved' | 'in_progress' | 'completed' | 'rejected'
export type TaskStatus = 'pending' | 'in_progress' | 'completed'
export type Priority = 'high' | 'medium' | 'low'
export type ShopStatus = 'pending' | 'purchased' | 'verified'
export type PrepType = 'homemade' | 'outside'
export type MealType = 'breakfast' | 'lunch' | 'dinner' | 'snacks' | 'dessert'

export interface AppUser {
  id: string
  name: string
  /** Login identity. The email is synthetic and never shown. */
  username: string
  relation: string | null
  email: string
  phone: string | null
  whatsapp_number: string | null
  /** May put a dish straight on the menu, no approval needed. */
  can_approve_menu: boolean
  role: UserRole
  is_active: boolean
  created_at: string
}

/** One guest/family rolled up across all their visits. */
export interface GuestProfile {
  id: string
  normalized_name: string
  display_name: string
  relationship: string | null
  default_room: string | null
  phone: string | null
  origin_city: string | null
  /** Curated by the family, never overwritten by the sync. */
  notes: string | null
  last_special_needs: string | null
  first_visit: string | null
  last_visit: string | null
  visit_count: number
  staying_count: number
  dinner_count: number
  total_nights: number
  total_guests_seen: number
}

export interface GuestVisit {
  id: string
  normalized_name: string
  name: string
  guest_type: GuestType
  arrival_date: string
  departure_date: string | null
  event_time: string | null
  male_count: number
  female_count: number
  total_guests: number
  room: string | null
  special_needs: string | null
  relationship: string | null
  nights: number | null
  created_at: string
}

export type Frequency = 'daily' | 'weekly' | 'monthly'

export interface RecurringTask {
  id: string
  title: string
  description: string | null
  assigned_to: string | null
  priority: Priority
  frequency: Frequency
  day_of_week: number | null
  day_of_month: number | null
  is_active: boolean
  next_due: string
  last_generated_on: string | null
  created_by: string | null
  created_at: string
  assignee?: Pick<AppUser, 'id' | 'name'> | null
}

export interface GroceryItem {
  id: string
  name: string
  category: string
  default_unit: string
  default_qty: number
  default_store: string | null
  sort_order: number
  is_active: boolean
}

/** The shops the family actually uses, offered as suggestions. */
export const STORES = [
  'Bindawood',
  'Panda',
  'Othaim',
  'Danube',
  'Carrefour',
  'Tamimi',
  'LuLu',
  'Local market',
  'Butcher',
  'Bakery',
  'Pharmacy',
] as const

export const WEEKDAYS = [
  'Sunday',
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
] as const

/** Suggestions only — the field accepts any text. */
export const RELATIONS = [
  'Head of Family',
  'Wife',
  'Husband',
  'Son',
  'Daughter',
  'Father',
  'Mother',
  'Brother',
  'Sister',
  'Uncle',
  'Aunt',
  'Cousin',
  'Driver',
  'Cook',
  'Helper',
] as const

/** 'staying' sleeps in the house; 'dinner' is invited for a meal only. */
export type GuestType = 'staying' | 'dinner'

export interface Guest {
  id: string
  name: string
  guest_type: GuestType
  /** For dinner guests: what time they are expected. */
  event_time: string | null
  arrival_date: string
  departure_date: string | null
  male_count: number
  female_count: number
  total_guests: number
  relationship: string | null
  room: string | null
  special_needs: string | null
  phone: string | null
  origin_city: string | null
  google_calendar_event_id: string | null
  google_calendar_html_link: string | null
  created_by: string | null
  created_at: string
  updated_at: string
  creator?: Pick<AppUser, 'id' | 'name'> | null
}

export interface MenuItem {
  id: string
  dish_name: string
  meal_type: MealType
  serve_date: string | null
  guest_id: string | null
  suggested_by: string | null
  status: MenuStatus
  approved_by: string | null
  approver_date: string | null
  rejection_reason: string | null
  cook_person: string | null
  homemade_or_outside: PrepType
  /** Which restaurant or shop an outside dish comes from. */
  vendor: string | null
  outside_responsible: string | null
  quantity: number
  unit: string | null
  cost: number
  notes: string | null
  created_at: string
  updated_at: string
  suggester?: Pick<AppUser, 'id' | 'name'> | null
  cook?: Pick<AppUser, 'id' | 'name'> | null
  outsider?: Pick<AppUser, 'id' | 'name'> | null
  approver?: Pick<AppUser, 'id' | 'name'> | null
  guest?: Pick<Guest, 'id' | 'name'> | null
}

/** A few dishes saved under one name, added to the menu together. */
export interface ComboDish {
  name: string
  /** Who usually makes it; null when that is decided each time. */
  cook: string | null
}

export interface MenuCombo {
  id: string
  name: string
  dishes: ComboDish[]
  created_by: string | null
}

export interface Task {
  id: string
  title: string
  description: string | null
  task_type: 'menu' | 'household' | 'shopping' | 'guest'
  assigned_to: string | null
  due_date: string | null
  due_time: string | null
  priority: Priority
  status: TaskStatus
  menu_item_id: string | null
  guest_id: string | null
  /** Set when a stay plan generated this task; names the template it came from. */
  stay_plan_key: string | null
  created_by: string | null
  created_at: string
  updated_at: string
  completed_at: string | null
  assignee?: Pick<AppUser, 'id' | 'name'> | null
  guest?: Pick<Guest, 'id' | 'name'> | null
}

/** One line of the hospitality plan for a guest who stays with us. */
export interface StayPlanTemplate {
  id: string
  key: string
  title: string
  description: string | null
  phase: StayPhase
  /** `before`: days ahead of arrival · `after`: days past departure. */
  offset_days: number
  /** `periodic`: repeat every N days of the stay. */
  every_days: number
  /** Skip the whole item for visits shorter than this. */
  min_nights: number
  priority: Priority
  default_assignee: string | null
  sort_order: number
  is_active: boolean
  assignee?: Pick<AppUser, 'id' | 'name'> | null
}

export type StayPhase = 'before' | 'arrival' | 'daily' | 'periodic' | 'departure' | 'after'

export const STAY_PHASES: { key: StayPhase; label: string; icon: string; blurb: string }[] = [
  { key: 'before', label: 'Before they arrive', icon: '🧹',
    blurb: 'The room, the bathroom, the snack bar — done before anyone walks in.' },
  { key: 'arrival', label: 'The day they arrive', icon: '🤝',
    blurb: 'Welcome them properly.' },
  { key: 'daily', label: 'Every day of the stay', icon: '🍽️',
    blurb: 'Meals, tidying, and keeping the water and snacks topped up.' },
  { key: 'periodic', label: 'Every few days', icon: '🧺',
    blurb: 'Towels, laundry and bed linen, on their own rhythm.' },
  { key: 'departure', label: 'The day they leave', icon: '👋',
    blurb: 'Send them off well.' },
  { key: 'after', label: 'After they go', icon: '🔄',
    blurb: 'Reset the room so the next visit starts from a full cupboard.' },
]

export interface ShoppingItem {
  id: string
  item_name: string
  normalized_name: string
  quantity: number
  unit: string
  category: string
  /** Where to buy it — eggs from Bindawood, chicken from Panda. */
  store: string | null
  added_by: string | null
  status: ShopStatus
  priority: Priority
  notes: string | null
  guest_id: string | null
  /** Null while the item is still in its owner's private basket. */
  submitted_at: string | null
  catalogue_id: string | null
  purchased_by: string | null
  purchased_at: string | null
  created_at: string
  updated_at: string
  adder?: Pick<AppUser, 'id' | 'name'> | null
}

/** One sent item as the driver sees it: what, how much, for whom, from where. */
export interface DriverItem {
  id: string
  item_name: string
  category: string
  quantity: number
  unit: string
  store: string
  status: ShopStatus
  priority: Priority
  notes: string | null
  added_by: string | null
  requested_by: string
  submitted_at: string
  created_at: string
}

/** One line of the driver's list: every matching entry rolled into a total. */
export interface ConsolidatedItem {
  normalized_name: string
  item_name: string
  category: string
  unit: string
  store: string
  total_quantity: number
  entry_count: number
  status: ShopStatus
  priority: Priority
  contributors: string[] | null
  source_ids: string[]
  first_added_at: string
  notes: string | null
}

export type NotificationType =
  | 'guest_added'
  | 'menu_suggested'
  | 'menu_approved'
  | 'menu_changed'
  | 'task_assigned'
  | 'task_due'
  | 'task_completed'
  | 'shopping_updated'
  | 'shopping_purchased'
  | 'guest_arriving'
  | 'reminder'
  | 'offer'
  | 'system'

export type ReminderRepeat = 'none' | 'daily' | 'weekly' | 'monthly' | 'yearly'

export interface Reminder {
  id: string
  title: string
  note: string | null
  /** The date and time that was chosen; repeats are counted from it. */
  first_at: string
  repeats: ReminderRepeat
  /** Null once a single reminder has been sent. */
  next_at: string | null
  last_sent_at: string | null
  created_by: string | null
  /** Who is told besides the person who made it. */
  also_notify: string[]
}

export type OfferUnit = 'kg' | 'L' | 'pc'

/** A thing the family always buys, looked for in the weekly offers. */
export interface OfferWatch {
  id: string
  name: string
  also: string[]
  /** An offer with one of these words is not what was meant. */
  not_words: string[]
  /** To buy now. */
  needed: boolean
  /** Bought every month, so it stays listed after it is bought. */
  monthly: boolean
  /** How shops are compared for it; null = as most of its offers are sold. */
  unit: OfferUnit | null
  created_by: string | null
}

export const OFFER_STORES = ['Panda', 'Bindawood', 'LuLu', 'Danube'] as const
export type OfferStore = (typeof OFFER_STORES)[number]

/** One product on offer that matches something on the list. */
export interface OfferHit {
  watch_id: string
  offer_id: string
  store: OfferStore
  name: string
  name_ar: string
  price: number
  old_price: number | null
  valid_until: string
  page_url: string
  unit: OfferUnit | null
  /** What one kilo, litre or piece comes to. */
  unit_price: number | null
}

/** Shops without flyers: the family writes down the price it sees. */
export const NOTED_STORES = ['Noon', 'Keemart'] as const
export type NotedStore = (typeof NOTED_STORES)[number]

export interface OfferPrice {
  watch_id: string
  store: NotedStore
  price: number
  size: number
  unit: OfferUnit
  noted_at: string
}

/** The cheapest each shop has for one thing on the list. */
export interface OfferBest {
  watch_id: string
  store: OfferStore | NotedStore
  name: string
  name_ar: string
  price: number
  unit: OfferUnit
  unit_price: number
}

export interface AppNotification {
  id: string
  user_id: string
  type: NotificationType
  title: string
  message: string
  entity_type: string | null
  entity_id: string | null
  link: string | null
  sent_via: string[]
  push_status: 'queued' | 'sent' | 'no_device' | 'failed'
  push_error: string | null
  sent_at: string
  read_at: string | null
  created_at: string
}

export interface ActivityEntry {
  id: string
  actor_id: string | null
  actor_name: string | null
  action: string
  entity_type: string
  entity_id: string | null
  entity_label: string | null
  details: { from?: string | null; to?: string | null }
  created_at: string
}

/** What dashboard_stats() returns (20260824130000_approvals_stores_baskets.sql). */
export interface DashboardStats {
  guests_upcoming: number
  guests_staying: number
  guests_dinner: number
  guests_total: number
  menu_pending: number
  tasks_open: number
  tasks_overdue: number
  shopping_pending: number
  unread_notifications: number
}

export const SHOPPING_CATEGORIES = [
  'Vegetables',
  'Fruits',
  'Meat',
  'Chicken',
  'Fish',
  'Dairy',
  'Grains',
  'Spices',
  'Bakery',
  'Beverages',
  'Frozen',
  'Household',
  'Other',
] as const

export const UNITS = ['kg', 'g', 'litre', 'ml', 'pcs', 'pack', 'bunch', 'dozen', 'carton', 'box'] as const

export const MEAL_TYPES: MealType[] = ['breakfast', 'lunch', 'dinner', 'snacks', 'dessert']
