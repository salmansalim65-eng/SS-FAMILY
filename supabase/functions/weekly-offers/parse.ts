// Reading 3orod.net's flyer pages. No network here, so it can be tested on
// saved pages.

export type Store = 'Panda' | 'Bindawood' | 'LuLu' | 'Danube'

export interface Offer {
  name: string
  name_ar: string
  brand: string | null
  price: number
  old_price: number | null
}

export const STORE_PAGES: Record<Store, string> = {
  Panda: 'https://3orod.net/sa/store/panda/',
  Bindawood: 'https://3orod.net/sa/store/bindawood/',
  LuLu: 'https://3orod.net/sa/store/lulu/',
  Danube: 'https://3orod.net/sa/store/danube/',
}

/** Madinah's own flyers, and those for its part of the country. */
const HERE = /western|madina|medina|المدينة|الغربية/
const ELSEWHERE =
  /riyadh|khamis|mushay|abha|jeddah|makkah|mecca|taif|yanbu|dammam|khobar|hasa|jubail|qatif|eastern|central|southern|northern|tabuk|hail|jazan|najran|buraidah|qassim|kharj|unaizah|الرياض|الشرقية|الوسطى|الجنوبية|الشمالية|جدة|مكة|الطائف|ينبع|تبوك|حائل|أبها|خميس مشيط|جازان|نجران|الباحة|الدمام|الخبر|الأحساء|الجبيل|القطيف|بريدة|عنيزة|الخرج|القصيم|عرعر|الجوف/

const MONTHS = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر']

const plain = (html: string) =>
  html
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&quot;/g, '"')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/[\u200e\u200f\u2066-\u2069]/g, '')
    .replace(/\s+/g, ' ')
    .trim()

const number = (text: string) => {
  const n = Number(plain(text).replace(/,/g, '').match(/\d+(\.\d+)?/)?.[0])
  return n > 0 ? n : null
}

/** A flyer that names other places and not ours is for other branches. */
export const isForMadinah = (text: string) => HERE.test(text) || !ELSEWHERE.test(text)

/** The flyers a shop's page lists, leaving out other cities' and the other shops' it advertises. */
export function flyerLinks(html: string, store: Store): string[] {
  const links = [...html.matchAll(/https:(?:\\?\/){2}3orod\.net\\?\/sa\\?\/offers\\?\/([a-z0-9-]+)\\?\//g)].map((m) => m[1])
  return [...new Set(links)]
    .filter((slug) => slug.startsWith(`${store.toLowerCase()}-`) && isForMadinah(slug))
    .map((slug) => `https://3orod.net/sa/offers/${slug}/`)
}

export function readFlyer(html: string): { title: string; validUntil: string | null; offers: Offer[] } {
  // The page's heading names the cities; the browser title often does not.
  const title =
    plain(html.match(/<h1[^>]*>(.*?)<\/h1>/s)?.[1] ?? '') ||
    plain(html.match(/<title>([^<]*)/)?.[1] ?? '').replace(/ - عروض نت$/, '')

  const until = html.match(/ساري حتى\s+(\d{1,2})\s+(\S+)\s+(\d{4})/)
  const month = until ? MONTHS.indexOf(until[2].replace('اكتوبر', 'أكتوبر').replace('ابريل', 'أبريل').replace('اغسطس', 'أغسطس')) + 1 : 0
  const validUntil =
    until && month ? `${until[3]}-${String(month).padStart(2, '0')}-${until[1].padStart(2, '0')}` : null

  const offers: Offer[] = []
  for (const [row] of html.matchAll(/<tr>\s*<td>.*?<\/tr>/gs)) {
    const cells = [...row.matchAll(/<td>(.*?)<\/td>/gs)].map((m) => m[1])
    if (cells.length < 4) continue
    const [, name, brand, cost] = cells
    const price = number(cost.match(/orod-price-new">(.*?)<\/span>/s)?.[1] ?? cost)
    if (!price) continue
    const old = number(cost.match(/orod-price-old">(.*?)<\/span>/s)?.[1] ?? '')
    const alt = name.match(/orod-name-alt">(.*?)<\/span>/s)
    offers.push({
      name: alt ? plain(alt[1]) : '',
      name_ar: plain(alt ? name.slice(0, name.lastIndexOf('<span', alt.index)) : name),
      brand: plain(brand).replace(/^—$/, '') || null,
      price,
      old_price: old && old > price ? old : null,
    })
  }
  return { title, validUntil, offers }
}
