// ---------------------------------------------------------------------------
// weekly-offers
//
// Reads this week's Panda, Bindawood, LuLu and Danube flyers from 3orod.net,
// which types out every product with its price, and then tells the family what on its own list
// is on offer. pg_cron calls it on Wednesday morning.
//
// Anyone can call the address, so a call within half an hour of the last one
// does nothing. A flyer is read again after 20 hours, or after 5 while its
// products have not been typed out yet.
// ---------------------------------------------------------------------------
import { createClient } from 'jsr:@supabase/supabase-js@2'
import { corsHeaders, json } from './cors.ts'
import { flyerLinks, isForMadinah, readFlyer, STORE_PAGES, type Store } from './parse.ts'

const HOUR = 3600_000

async function page(url: string): Promise<string> {
  const res = await fetch(url, {
    headers: { 'User-Agent': 'household-offer-reader/1.0' },
    signal: AbortSignal.timeout(20_000),
  })
  if (!res.ok) throw new Error(`${url} answered ${res.status}`)
  return await res.text()
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })

  const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
    auth: { persistSession: false },
  })

  // Taking the turn and checking the time are one statement, so two calls at
  // once cannot both go ahead.
  const { data: turn, error: turnError } = await db
    .from('offer_check')
    .update({ ran_at: new Date().toISOString() })
    .eq('only_row', true)
    .or(`ran_at.is.null,ran_at.lt.${new Date(Date.now() - HOUR / 2).toISOString()}`)
    .select()
  if (turnError) return json({ error: turnError.message }, 500)
  if (!turn.length) return json({ skipped: 'checked less than half an hour ago' })

  const errors: string[] = []
  let read = 0
  let offers = 0

  const { data: known } = await db.from('offer_pages').select('url, items, checked_at')
  const fresh = new Set(
    (known ?? [])
      .filter((p) => Date.now() - Date.parse(p.checked_at) < (p.items > 0 ? 20 : 5) * HOUR)
      .map((p) => p.url),
  )

  for (const store of Object.keys(STORE_PAGES) as Store[]) {
    try {
      const links = flyerLinks(await page(STORE_PAGES[store]), store)
      if (!links.length) throw new Error(`No flyers found for ${store}`)
      const due = links.filter((l) => !fresh.has(l)).slice(0, 30)
      const readOne = async (url: string) => {
        try {
          const flyer = readFlyer(await page(url))
          if (!flyer.validUntil) throw new Error(`No end date on ${url}`)
          const { data, error } = await db.rpc('save_offer_page', {
            p_url: url,
            p_store: store,
            p_title: flyer.title,
            p_valid_until: flyer.validUntil,
            p_items: isForMadinah(flyer.title) ? flyer.offers : [],
          })
          if (error) throw new Error(error.message)
          read += 1
          offers += data ?? 0
        } catch (e) {
          errors.push((e as Error).message)
        }
      }
      // Four at a time: quick enough for one run, and easy on the site.
      for (let i = 0; i < due.length; i += 4) await Promise.all(due.slice(i, i + 4).map(readOne))
    } catch (e) {
      errors.push((e as Error).message)
    }
  }

  const { data: told, error: alertError } = await db.rpc('send_offer_alerts')
  if (alertError) errors.push(alertError.message)

  await db
    .from('offer_check')
    .update({
      error: errors.join('; ').slice(0, 500) || null,
      ...(errors.length ? {} : { ok_at: new Date().toISOString() }),
    })
    .eq('only_row', true)
  return json({ read, offers, told, errors })
})
