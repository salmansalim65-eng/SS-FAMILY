import type { OfferHit, OfferWatch } from './types'

/**
 * Things a family usually buys: English, then what the flyers call it in
 * Arabic, then Urdu. Typing any one of them fills in the others.
 */
const COMMON: string[][] = [
  ['Rice', 'أرز', 'چاول'],
  ['Flour', 'دقيق', 'آٹا'],
  ['Sugar', 'سكر', 'چینی'],
  ['Salt', 'ملح', 'نمک'],
  ['Cooking oil', 'زيت دوار الشمس', 'زيت نباتي', 'Sunflower oil', 'Corn oil', 'Vegetable oil', 'تیل'],
  ['Olive oil', 'زيت زيتون', 'زیتون کا تیل'],
  ['Ghee', 'سمن', 'گھی'],
  ['Butter', 'زبدة', 'مکھن'],
  ['Milk', 'حليب', 'دودھ'],
  ['Milk powder', 'حليب مجفف', 'خشک دودھ'],
  ['Yoghurt', 'زبادي', 'Yogurt', 'دہی'],
  ['Laban', 'لبن', 'لسی'],
  ['Cheese', 'جبن', 'جبنة', 'پنیر'],
  ['Cream', 'قشطة', 'کریم'],
  ['Eggs', 'بيض', 'انڈے'],
  ['Bread', 'خبز', 'ڈبل روٹی'],
  ['Chicken', 'دجاج', 'چکن', 'مرغی'],
  ['Beef', 'لحم بقري', 'بیف'],
  ['Mutton', 'لحم غنم', 'خروف', 'Lamb', 'مٹن'],
  ['Mince', 'لحم مفروم', 'قیمہ'],
  ['Fish', 'سمك', 'مچھلی'],
  ['Tuna', 'تونة', 'تونا', 'ٹونا'],
  ['Lentils', 'عدس', 'دال'],
  ['Chickpeas', 'حمص', 'چنے'],
  ['Pasta', 'مكرونة', 'معكرونة', 'Macaroni', 'پاستا'],
  ['Noodles', 'شعيرية', 'نوڈلز'],
  ['Tea', 'شاي', 'چائے'],
  ['Coffee', 'قهوة', 'کافی'],
  ['Water', 'مياه', 'پانی'],
  ['Juice', 'عصير', 'جوس'],
  ['Dates', 'تمر', 'کھجور'],
  ['Honey', 'عسل', 'شہد'],
  ['Onions', 'بصل', 'پیاز'],
  ['Potatoes', 'بطاطس', 'آلو'],
  ['Tomatoes', 'طماطم', 'ٹماٹر'],
  ['Tomato paste', 'معجون طماطم', 'ٹماٹر پیسٹ'],
  ['Garlic', 'ثوم', 'لہسن'],
  ['Bananas', 'موز', 'کیلے'],
  ['Apples', 'تفاح', 'سیب'],
  ['Oranges', 'برتقال', 'مالٹے'],
  ['Tissues', 'مناديل', 'ٹشو'],
  ['Detergent', 'مسحوق غسيل', 'منظف ملابس', 'سرف'],
  ['Dishwashing liquid', 'سائل غسيل الصحون', 'برتن دھونے کا لیکوئیڈ'],
  ['Shampoo', 'شامبو', 'شیمپو'],
  ['Soap', 'صابون', 'صابن'],
  ['Diapers', 'حفاضات', 'ڈائپر'],
]

export const COMMON_NAMES = COMMON.map((row) => row[0])

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase()

/** The other names of a common thing, or none when it is not one. */
export function otherNames(name: string): string[] {
  const row = COMMON.find((names) => names.some((n) => same(n, name) || same(n, `${name}s`)))
  return row ? row.filter((n) => !same(n, name)) : []
}

/** "a, b،c" as a clean list. */
export const splitWords = (text: string) => [
  ...new Set(
    text
      .split(/[,،\n]/)
      .map((w) => w.trim())
      .filter(Boolean),
  ),
]

export const percentOff = (hit: OfferHit) =>
  hit.old_price ? Math.round((1 - hit.price / hit.old_price) * 100) : 0

/** Noon prints no flyer to read, so its search is one tap away instead. */
export const noonSearch = (item: OfferWatch) => {
  const latin = [item.name, ...item.also].find((n) => /^[\x20-\x7e]+$/.test(n))
  return `https://www.noon.com/saudi-en/search/?q=${encodeURIComponent(latin ?? item.name)}`
}

/** Where each shop takes orders: its site, or its app's page in the phone's store. */
export function orderLink(store: OfferHit['store']): string {
  if (store === 'Panda') return 'https://panda.com.sa/'
  if (store === 'Danube') return 'https://danube.sa/'
  if (store === 'LuLu') return 'https://gcc.luluhypermarket.com/en-sa/'
  return /iPhone|iPad|Macintosh/.test(navigator.userAgent)
    ? 'https://apps.apple.com/sa/app/id1459017089'
    : 'https://play.google.com/store/apps/details?id=com.app.bindawood'
}
