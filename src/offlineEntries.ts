import { useCallback, useEffect, useRef, useState } from 'react'
import { save, stored } from './maintenanceStorage'
import { vehicleRequest, ownerHeaders, type Owner } from './offlineAccess'
import type { ReminderValues } from './reminders'
import { calendarDate, expenseKey, numberValue, type ExpenseHistoryPayload, type LoadedExpense } from './expenseHistory'

export type ExpenseInput = Record<string, FormDataEntryValue | boolean>

export type Draft = { kind: 'expenses', body: ExpenseInput } |
  { kind: 'reminders', body: { target: ReminderValues } }

export type Entry = Draft & {
  id: string
  phase: 'queued' | 'sending' | 'review' | 'rejected' | 'saved'
  recordId?: number
  rejection?: number
}

export const entryStatus = {
  queued: 'Pending sync', sending: 'Syncing', saved: 'Synced · Refresh pending',
  review: 'Upload unconfirmed', rejected: 'Rejected by LubeLogger'
} satisfies Record<Entry['phase'], string>

export function entryName(entry: Entry) {
  if (entry.kind === 'reminders') return entry.body.target.description
  const { description, notes, type } = entry.body
  return String(description || notes || type)
}

export function queuedExpenses(entries: Entry[], includeFailures = false): LoadedExpense[] {
  return entries.flatMap(entry => {
    if (entry.kind !== 'expenses' || (!includeFailures && ['review', 'rejected'].includes(entry.phase))) return []
    const body = entry.body
    const date = String(body.date)
    return [{
      id: entry.id, activityId: entry.id, type: String(body.type), date, calendarDate: calendarDate(date),
      cents: Math.round(Number(body.cost) * 100), cost: String(body.cost),
      description: String(body.description || body.type), notes: String(body.notes || ''),
      odometer: numberValue(body.odometer),
      syncStatus: entryStatus[entry.phase]
    }]
  }).reverse()
}

function normalizedText(value: unknown) {
  return String(value ?? '').replace(/\s+/g, ' ').trim()
}

export function useOfflineEntries({ account, scope }: Owner, vehicle: number, authenticated: boolean,
  refresh: (kind: Draft['kind'], records?: ExpenseHistoryPayload) => void) {
  const key = `entries:${account}:${scope}:${vehicle}`
  const base = `/api/vehicles/${vehicle}/`
  const [entries, setEntries] = useState<Entry[]>([])
  const channel = useRef<BroadcastChannel>(null)
  const onRefresh = useRef(refresh)
  onRefresh.current = refresh

  const update = useCallback(async (edit: (entries: Entry[]) => Entry[], afterUpdate?: () => void) => {
    await navigator.locks.request(key, async () => {
      const current = await stored<Entry[]>(key) ?? []
      const next = edit(current)
      await save(key, next)
      setEntries(next)
      if (afterUpdate) afterUpdate()
      else channel.current?.postMessage('entries')
    })
  }, [key])

  const sync = useCallback(async () => {
    if (!authenticated || !account || !navigator.onLine || !navigator.locks) return
    try {
      await navigator.locks.request(key + ':sync', async () => {
        const entries = await stored<Entry[]>(key)
        if (!entries?.length) return
        const headers = ownerHeaders({ account, scope })
        const session = await fetch('/api/session', { headers })
        if (!session.ok) return
        const transition = (id: string, from: Entry['phase'], to: Entry['phase'], recordId?: number, rejection?: number) => {
          let changed = false
          return update(rows => rows.map(row => {
            if (row.id !== id || row.phase !== from) return row
            changed = true
            return { ...row, phase: to, recordId, rejection }
          })).then(() => changed)
        }

        for (const entry of entries) {
          let recordId = entry.recordId
          if (entry.phase === 'sending') {
            await transition(entry.id, 'sending', 'review')
            continue
          }
          if (entry.phase === 'queued') {
            if (!navigator.onLine || !await transition(entry.id, 'queued', 'sending')) continue
            const response = await fetch(base + entry.kind, {
              method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify(entry.body)
            }).catch(() => null)
            const refusedAccess = response?.headers.has('X-Wrench-Auth') || response?.status === 412
            const phase = refusedAccess ? 'queued' : response?.ok ? 'saved'
              : response && [400, 401, 403, 404, 405, 413, 415, 422].includes(response.status) ? 'rejected' : 'review'
            if (entry.kind === 'expenses' && phase === 'saved') {
              const receipt = await response?.json().catch(() => undefined)
              if (Number.isSafeInteger(receipt?.id) && receipt.id > 0) recordId = receipt.id
            }
            await transition(entry.id, 'sending', phase, recordId, phase === 'rejected' ? response?.status : undefined)
            if (refusedAccess || !response) break
            if (phase !== 'saved') continue
          } else if (entry.phase !== 'saved') continue

          // Keep the local copy until a live read can refresh the offline cache.
          const records = await vehicleRequest(base + entry.kind, { headers }).catch(() => null)
          if (!records?.ok || records.headers.has('X-Wrench-Offline')) continue
          const expenses: ExpenseHistoryPayload | undefined = entry.kind === 'expenses' ? await records.json() : undefined
          if (entry.kind === 'expenses' && expenses) {
            const body = entry.body
            if (expenses.missing.includes(String(body.type))) continue
            // The POST already succeeded. Matching only preserves the displayed row's identity.
            const matches = expenses.rows.filter(row => row.type === body.type && (recordId !== undefined
              ? numberValue(row.id) === recordId
              : calendarDate(row.date) === body.date && numberValue(row.cost) === numberValue(body.cost) &&
                normalizedText(row.notes) === normalizedText(body.notes) &&
                (row.type === 'Fuel' || normalizedText(row.description) === normalizedText(body.description)) &&
                (row.type === 'Tax' || numberValue(row.odometer) === numberValue(body.odometer)) &&
                (row.type !== 'Fuel' || numberValue(row.fuelConsumed) === numberValue(body.fuelConsumed))))
            if (matches.length === 1) expenses.confirmed = { recordKey: expenseKey(matches[0]), activityId: entry.id }
          }
          await update(rows => rows.filter(row => row.id !== entry.id), () => {
            onRefresh.current(entry.kind, expenses)
            channel.current?.postMessage(expenses ? { kind: entry.kind, expenses } : entry.kind)
          })
        }
      })
    } catch {
      // The persisted entries will be read again on the next reconnect or manual sync.
    }
  }, [account, authenticated, base, key, scope, update])

  useEffect(() => {
    if (!account || !navigator.locks) return
    let mounted = true
    const load = (afterLoad?: () => void) => { void stored<Entry[]>(key).then(rows => {
      if (mounted) { setEntries(rows ?? []); afterLoad?.() }
    }).catch(() => {}) }
    const updates = new BroadcastChannel(key)
    channel.current = updates
    updates.onmessage = event => {
      const { kind, expenses } = typeof event.data === 'string' ? { kind: event.data, expenses: undefined } : event.data
      load(kind === 'expenses' || kind === 'reminders' ? () => onRefresh.current(kind, expenses) : undefined)
    }
    load()
    void sync()
    const resume = () => { if (!document.hidden) void sync() }
    window.addEventListener('online', resume)
    document.addEventListener('visibilitychange', resume)
    return () => {
      mounted = false
      updates.close()
      channel.current = null
      window.removeEventListener('online', resume)
      document.removeEventListener('visibilitychange', resume)
    }
  }, [account, key, sync])

  const pending = entries.some(entry => ['queued', 'sending', 'saved'].includes(entry.phase))
  useEffect(() => {
    if (!pending || !authenticated) return
    const retry = window.setInterval(() => { if (!document.hidden) void sync() }, 5000)
    return () => clearInterval(retry)
  }, [authenticated, pending, sync])

  async function enqueue(draft: Draft) {
    await update(rows => [...rows, { ...draft, id: crypto.randomUUID(), phase: 'queued' }])
    void sync()
  }

  async function resolve(entry: Entry, retry: boolean) {
    await update(rows => rows.flatMap(row => {
      if (row.id !== entry.id || row.phase !== entry.phase || row.phase === 'sending' || JSON.stringify(row.body) !== JSON.stringify(entry.body) ||
          (row.phase === 'saved' && (retry || row.kind !== 'expenses'))) return [row]
      return retry ? [{ ...row, phase: 'queued', rejection: undefined }] : []
    }))
    if (retry) void sync()
    else if (entry.phase === 'saved') onRefresh.current(entry.kind)
  }

  async function replaceRejected(entry: Entry, draft: Draft) {
    await update(rows => {
      const current = rows.find(row => row.id === entry.id)
      if (current?.phase !== 'rejected' || current.kind !== draft.kind || JSON.stringify(current.body) !== JSON.stringify(entry.body)) {
        throw new Error('This queue entry has changed. Close the editor and review the current entry.')
      }
      return rows.map(row => row.id === current.id ? { ...draft, id: row.id, phase: 'queued' } : row)
    })
    void sync()
  }

  return { entries, enqueue, sync, resolve, replaceRejected }
}

export type OfflineEntries = ReturnType<typeof useOfflineEntries>
