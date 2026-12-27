import { useCallback, useEffect, useState } from 'react'
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import { supabase } from './supabase'
import type { AppUser } from './types'

/** Everyone in the family, for assignment dropdowns. */
export function useUsers() {
  const [users, setUsers] = useState<AppUser[]>([])
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    let active = true
    supabase
      .from('users')
      .select('*')
      .eq('is_active', true)
      .order('name')
      .then(({ data }) => {
        if (!active) return
        setUsers((data ?? []) as AppUser[])
        setLoading(false)
      })
    return () => {
      active = false
    }
  }, [])

  /** Who can be put down to cook or buy a dish — not the driver. */
  const cooks = users.filter((u) => u.role === 'head' || u.role === 'member')
  return { users, cooks, loading }
}

/** Small helper for the "load, then reload after a mutation" pattern. */
export function useReload(): [number, () => void] {
  const [tick, setTick] = useState(0)
  const reload = useCallback(() => setTick((t) => t + 1), [])
  return [tick, reload]
}

/**
 * A page opened as `?new=2026-12-31` starts with its form open for that day.
 * `leave` goes back to where the link was tapped, once the form closes.
 */
export function useNewOn(open: (day: string) => void): () => void {
  const [params] = useSearchParams()
  const navigate = useNavigate()
  const { key } = useLocation()
  const day = params.get('new')

  useEffect(() => {
    if (day) open(day)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [day])

  return () => {
    if (!day) return
    if (key === 'default') navigate('/week', { replace: true })
    else navigate(-1)
  }
}
