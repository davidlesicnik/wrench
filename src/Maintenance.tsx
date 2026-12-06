import type { Draft } from './offlineEntries'
import { SegmentedControl } from './SegmentedControl'
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { Icon } from './Icon'
import { LoadingRows } from './LoadingRows'
import { todayDate } from './expenseHistory'
import { odometerUnit, type Vehicle } from './vehicles'
import { monthAt, urgencyLabels, type Reminder, type ReminderValues } from './reminders'
import { workStatus, type MaintenanceData, type ServiceMatch, type Work } from './maintenanceData'
import { ConfirmAction, MaintenanceSheet, RecordService, ReminderEditor } from './MaintenanceForms'
import { playHaptic } from './haptics'
import { useSheetSwipe } from './useSheetSwipe'
import { useDraftKeys } from './editorDraft'

const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeZone: 'UTC' })
const monthFormat = new Intl.DateTimeFormat(undefined, { month: 'long', year: 'numeric', timeZone: 'UTC' })
const weekdayFormat = new Intl.DateTimeFormat(undefined, { weekday: 'short', timeZone: 'UTC' })
const labels = ['Agenda', 'Calendar', 'Mileage'] as const
const dayMs = 86400000
type View = typeof labels[number]
type Sheet = { mode: 'add' | 'import' } | { mode: 'detail' | 'edit' | 'schedule' | 'remove' | 'service', reminder: Reminder } |
  { mode: 'review', work: Work }

function dueText(row: Reminder, unit: string, mileage: boolean, today: string) {
  const distance = row.remaining
  const days = row.dueDate ? (Date.parse(row.dueDate) - Date.parse(today)) / dayMs : 0
  const date = row.dueDate && (days === 0 ? 'Today' : days === 1 ? 'Tomorrow' : days === -1 ? 'Yesterday' :
    days > 1 && days <= 30 ? `In ${days} days` : days < -1 && days >= -30 ? `${-days} days ago` : dateFormat.format(new Date(row.dueDate)))
  const target = row.dueOdometer === null ? '' : `At ${row.dueOdometer.toLocaleString()} ${unit}`
  const remaining = distance === null ? target : distance < 0 ? `${(-distance).toLocaleString()} ${unit} overdue` :
    distance === 0 ? `${unit === 'h' ? 'Operating hours' : 'Odometer'} target reached` : `${distance.toLocaleString()} ${unit} remaining`
  return mileage ? [target, row.dueDate && `by ${dateFormat.format(new Date(row.dueDate))}`, distance !== null && remaining].filter(Boolean).join(' · ')
    : [date, remaining].filter(Boolean).join(' · ')
}

function Month({ month, today, selected, rows, setMonth, select }: {
  month: string, today: string, selected: string, rows: Reminder[], setMonth: (month: string) => void, select: (date: string) => void
}) {
  const locale = new Intl.Locale(navigator.language) as Intl.Locale & {
    getWeekInfo?: () => { firstDay: number }, weekInfo?: { firstDay: number }
  }
  const firstDay = (locale.getWeekInfo?.().firstDay ?? locale.weekInfo?.firstDay ?? (/^(US|CA|JP)$/.test(locale.maximize().region ?? '') ? 7 : 1)) % 7
  const first = new Date(month)
  const offset = (first.getUTCDay() - firstDay + 7) % 7
  const days = (Date.parse(monthAt(month, 1)) - first.getTime()) / dayMs
  return <section className="panel-card maintenance-calendar" aria-label="Month calendar">
    <header className="maintenance-line">
      <button className="secondary" aria-label="Previous month" onClick={() => setMonth(monthAt(month, -1))}><Icon name="back"/></button>
      <h2 aria-live="polite">{monthFormat.format(first)}</h2>
      <button className="secondary" aria-label="Next month" onClick={() => setMonth(monthAt(month, 1))}><Icon name="chevron"/></button>
    </header>
    <div className="maintenance-days">
      {Array.from({ length: 7 }, (_, index) => <span className="maintenance-weekday" key={index}>
        {weekdayFormat.format(new Date(Date.UTC(2026, 0, 4 + firstDay + index)))}</span>)}
      {Array.from({ length: Math.ceil((offset + days) / 7) * 7 }, (_, index) => {
        const day = index - offset + 1
        if (day < 1 || day > days) return <span key={index} aria-hidden="true"/>
        const date = month.slice(0, 8) + String(day).padStart(2, '0')
        const events = rows.filter(row => row.dueDate === date)
        return <button className="maintenance-day" key={index} data-today={date === today} aria-pressed={selected === date}
          aria-label={[dateFormat.format(new Date(date)), date === today ? 'Today' : '', events.length ? `${events.length} reminders, ${urgencyLabels[events[0].urgency] ?? 'scheduled'}` : ''].filter(Boolean).join(', ')}
          onClick={() => select(selected === date ? '' : date)}>
          {day}{events.length > 0 && <span className="maintenance-dot" data-overdue={events[0].urgency === 3}/>}
        </button>
      })}
    </div>
    <label className="calendar-date-picker">Choose a date<input type="date" value={selected || month} onChange={event => {
      const value = event.currentTarget.value
      if (!value) return
      setMonth(monthAt(value, 0))
      select(value)
    }}/></label>
    {rows.some(row => row.dueDate?.startsWith(month.slice(0, 7))) && <p className="home-note calendar-key" aria-hidden="true">● Reminder <span>▲ Overdue</span></p>}
  </section>
}

function Review({ work, data, close }: { work: Work, data: MaintenanceData, close: () => void }) {
  const [results, setResults] = useState<ServiceMatch[] | null>(null)
  const [error, setError] = useState('')
  const [confirm, setConfirm] = useState(false)
  const [busy, setBusy] = useState(false)
  const matches = data.matches
  useEffect(() => {
    let active = true
    void matches(work).then(rows => { if (active) setResults(rows) })
      .catch(cause => { if (active) setError(cause.message) })
    return () => { active = false }
  }, [work]) // Read once for this review.
  async function resolve(finish: () => void, id?: number) {
    if (busy) return
    setBusy(true)
    try { await data.resolve(work, id); finish() }
    catch (cause) { setError(String(cause)); setBusy(false) }
  }
  return <MaintenanceSheet title={confirm ? 'Retry service creation?' : 'Review service upload'} close={close}>
    {finish => <div className="maintenance-sheet-body">
      {error && <p role="alert">{error}</p>}
      {confirm ? <>
        <p>Retry only after checking LubeLogger. A retry can create a duplicate if the original upload succeeded.</p>
        <button disabled={busy} onClick={() => void resolve(finish)}>Retry service upload</button>
        <button className="secondary" onClick={() => setConfirm(false)}>Back</button>
      </> : <>
        <p>Select the matching record if the service already exists.</p>
        {results ? results.length ? results.map(row => <button key={row.id} disabled={busy} onClick={() => void resolve(finish, Number(row.id))}>
          Use #{row.id} · {row.date} · {row.odometer} · {row.cost}</button>) : <p>No matching server records found.</p> : !error && <p role="status">Checking LubeLogger…</p>}
        <a href="/api/manage-lubelogger" target="_blank" rel="noopener noreferrer">Manage in LubeLogger</a>
        <button className="secondary" onClick={() => setConfirm(true)}>Retry after review…</button>
      </>}
    </div>}
  </MaintenanceSheet>
}

export function Maintenance({ vehicle, data, add, closeAdd, active, enqueue, offlineActivity }: {
  enqueue?: (draft: Draft) => Promise<void>, offlineActivity?: ReactNode
  vehicle: Vehicle, data: MaintenanceData, add: boolean, closeAdd: () => void, active: boolean
}) {
  const today = todayDate()
  const unit = odometerUnit(vehicle)
  const [view, setView] = useState<View>('Agenda')
  const [month, setMonth] = useState(monthAt(today, 0))
  const [selected, setSelected] = useState('')
  const [overdueOnly, setOverdue] = useState(false)
  const [sheet, setSheet] = useState<Sheet | null>(null)
  const [message, setMessage] = useState('')
  const [actionError, setActionError] = useState('')
  const [working, setWorking] = useState(false)
  const { key, pathname, search } = useLocation()
  const navigate = useNavigate()
  const activeKey = useRef<string | null>(null)
  useLayoutEffect(() => {
    activeKey.current = active ? key : null
    return () => { activeKey.current = null }
  }, [active, key])
  useEffect(() => { setSheet(null); setActionError('') }, [key])
  const content = useRef<HTMLHeadingElement>(null)
  const pull = useSheetSwipe(() => { if (window.scrollY <= 0 && !data.loading) void data.refresh() }, () => window.scrollY <= 0)
  const rows = data.snapshot?.rows ?? []
  const drafts = useDraftKeys()
  const params = new URLSearchParams(search)
  const reminderId = params.get('reminder')
  const linkedReminder = active && rows.find(row => String(row.id) === reminderId)
  const activeSheet: Sheet | null = add ? { mode: 'add' } : sheet ??
    (linkedReminder ? { mode: 'detail', reminder: linkedReminder } : null)
  const overdue = rows.filter(row => row.urgency === 3)
  const scheduled = rows.filter(row => row.dueDate).sort((a, b) => a.dueDate!.localeCompare(b.dueDate!))
  const visible = overdueOnly ? overdue : view === 'Calendar' ? scheduled.filter(row =>
    selected ? row.dueDate === selected : row.dueDate!.startsWith(month.slice(0, 7))) :
    view === 'Mileage' ? rows.filter(row => row.dueOdometer !== null) : rows
  const groups = view === 'Agenda' && !overdueOnly
    ? [['Overdue', visible.filter(row => row.urgency === 3)], ['Due soon', visible.filter(row => row.urgency === 1 || row.urgency === 2)],
      ['Upcoming', visible.filter(row => row.urgency < 1)]] as const : [['', visible]] as const
  const next = scheduled.find(row => row.dueDate! >= monthAt(month, 1))
  const heading = overdueOnly ? 'Overdue reminders' : view === 'Agenda' ? 'Your maintenance plan' : view === 'Mileage' ? (unit === 'h' ? 'Operating hours reminders' : 'Mileage reminders') :
    selected ? dateFormat.format(new Date(selected)) : monthFormat.format(new Date(month))
  function close() {
    if (activeKey.current !== key) return
    setSheet(null)
    if (add) closeAdd()
    setActionError('')
    if (reminderId) {
      params.delete('reminder')
      navigate({ pathname, search: params.toString() }, { replace: true, preventScrollReset: true })
      requestAnimationFrame(() => content.current?.focus({ preventScroll: true }))
    }
  }
  function changeView(next: View) {
    setView(next); setSelected(''); setOverdue(false)
  }
  async function action(run: () => Promise<void>, after?: () => void) {
    if (working) return
    setWorking(true)
    setActionError('')
    try { await run(); after?.() }
    catch (cause) { setActionError(cause instanceof Error ? cause.message : 'Could not save on this device.') }
    finally { setWorking(false) }
  }
  function addFocus(target: ReminderValues) {
    setOverdue(false)
    setView(target.dueDate ? 'Calendar' : 'Mileage')
    if (target.dueDate) { setMonth(monthAt(target.dueDate, 0)); setSelected(target.dueDate) }
    setMessage(enqueue ? 'Reminder saved on this device' : 'Reminder added')
    close()
    requestAnimationFrame(() => content.current?.focus())
  }
  const addDate = view === 'Calendar' ? selected || (month === monthAt(today, 0) ? today : month) : today

  return <div className="maintenance-content" {...pull}>
    <SegmentedControl label="Maintenance view" options={labels} value={view} select={changeView}
      renderLabel={label => unit === 'h' && label === 'Mileage' ? 'Hours' : label}/>
    <div className="maintenance-line maintenance-tools">
      <p className="maintenance-refresh-status home-note" role="status">{data.snapshot && (data.loading ? 'Refreshing reminders…' :
        `Updated ${new Date(data.snapshot.fetchedAt).toLocaleString(undefined,
          { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}`)}</p>
      <div className="maintenance-actions">
        {view === 'Calendar' && <button className="secondary" onClick={() => {
          setMonth(monthAt(today, 0)); setSelected(today); setOverdue(false)
        }}>Today</button>}
        <button className="secondary" disabled={data.loading} onClick={() => void data.refresh()}>Refresh reminders</button>
      </div>
    </div>
    {message && <p role="status">{message}</p>}
    {actionError && <p role="alert">{actionError}</p>}
    {active && !activeSheet && drafts.includes('reminder') && <div className="panel-card"><button className="secondary" onClick={event => {
      event.currentTarget.focus({ preventScroll: true })
      setSheet({ mode: 'add' })
    }}>Resume reminder draft</button></div>}
    {active && !activeSheet && rows.flatMap(row => (['edit', 'schedule', 'service'] as const)
      .filter(mode => drafts.includes(`${mode === 'service' ? 'service' : `reminder-${mode}`}-${row.id}`))
      .map(mode => <button key={`${mode}-${row.id}`} className="secondary" onClick={event => {
        event.currentTarget.focus({ preventScroll: true })
        setSheet({ mode, reminder: row })
      }}>Resume {mode === 'service' ? 'service' : mode === 'schedule' ? 'reschedule' : 'reminder edit'} · {row.description}</button>))}
    {offlineActivity}
    {data.legacyCount > 0 && <section className="panel-card maintenance-work">
      <p>There are older maintenance changes saved on this browser without an account.</p>
      <button className="secondary" disabled={working} onClick={event => {
        event.currentTarget.focus({ preventScroll: true })
        setSheet({ mode: 'import' })
      }}>Import older changes</button>
    </section>}
    {data.work.length > 0 && <section className="panel-card maintenance-work" aria-label="Maintenance activity">
      {data.work.map(item => {
        const status = workStatus(item)
        return <article key={item.id}>
          <div className="maintenance-work-heading">
            <strong>{item.reminder.description}</strong>
            <span className="maintenance-work-status" data-status={status.kind} role="status">{status.label}</span>
          </div>
          {status.detail && <p className="home-note">{status.detail}</p>}
          {item.error && item.phase !== 'conflict' && <p>{item.error}</p>}
          {item.phase === 'conflict' && <p>{item.removed ? 'This reminder was removed in LubeLogger.' : 'The same reminder fields changed in LubeLogger.'}</p>}
          <div className="maintenance-actions">
            {['review', 'service-paused'].includes(item.phase) && <button className="secondary" onClick={event => {
              event.currentTarget.focus({ preventScroll: true })
              setSheet({ mode: 'review', work: item })
            }}>Review service upload</button>}
            {item.change && ['queued', 'conflict', 'paused'].includes(item.phase) && <button className="secondary"
              onClick={() => void action(() => data.cancel(item))}>{item.phase === 'conflict' ? 'Use server version' : 'Cancel reminder change'}</button>}
            {((item.phase === 'conflict' && !item.removed) || item.phase === 'paused') && <button className="secondary"
              onClick={() => void action(() => data.resolve(item))}>{item.phase === 'conflict' ? 'Apply my change' : 'Retry'}</button>}
          </div>
        </article>
      })}
    </section>}
    {data.loading && !data.snapshot && <LoadingRows label="Loading maintenance…" count={2}/>}
    {data.error && <div className="panel-card" role="alert"><strong>{data.snapshot ? 'Showing saved reminders' : 'Could not load maintenance'}</strong>
      <p>{data.error}</p><button className="secondary" disabled={data.loading} onClick={() => void data.refresh()}>Try again</button></div>}
    {!overdueOnly && overdue.length > 0 && <button className="maintenance-overdue secondary"
      onClick={() => setOverdue(true)}>{overdue.length} overdue · Review</button>}
    {view === 'Calendar' && !overdueOnly && <Month month={month} today={today} rows={scheduled} selected={selected}
      select={setSelected} setMonth={next => { setMonth(next); setSelected('') }}/>}
    <div className="maintenance-line">
      <h2 ref={content} tabIndex={-1} aria-live={view === 'Calendar' ? 'polite' : undefined}>{heading}</h2>
      {overdueOnly ? <button className="secondary" onClick={() => setOverdue(false)}>Show all</button>
        : view === 'Calendar' && selected && <button className="secondary" onClick={() => setSelected('')}>Show month</button>}
    </div>
    {data.snapshot && <p className="home-note">{view === 'Mileage' && !overdueOnly ? (unit === 'h' ? 'Based on recorded operating hours' : 'Based on your recorded odometer') :
      `${visible.length} ${visible.length === 1 ? 'reminder' : 'reminders'}`}</p>}
    {data.snapshot && visible.length === 0 && <section className="panel-card maintenance-empty">
      <h3>{overdueOnly ? 'You’re all caught up' : 'Nothing scheduled'}</h3>
      {!overdueOnly && <button className="secondary" onClick={event => {
        event.currentTarget.focus({ preventScroll: true })
        setSheet({ mode: 'add' })
      }}>Plan maintenance</button>}
      {!overdueOnly && view === 'Calendar' && !selected && next &&
        <button className="secondary" onClick={() => setMonth(monthAt(next.dueDate!, 0))}>Next reminder · {dateFormat.format(new Date(next.dueDate!))}</button>}
    </section>}
    {groups.map(([label, list]) => list.length > 0 && <section className="maintenance-group" key={label}>
      {label && <h3>{label}</h3>}
      <ul className="panel-card maintenance-rows">{list.map(row => <li key={row.id}>
        <button onClick={event => {
          event.currentTarget.focus({ preventScroll: true })
          setSheet({ mode: 'detail', reminder: row })
        }}>
          <div><strong>{row.description}</strong><small>{dueText(row, unit, view === 'Mileage' || !row.dueDate, today)}</small></div>
          <span className="maintenance-urgency" data-urgency={row.urgency}>{urgencyLabels[row.urgency] ?? 'Reminder'}</span><Icon name="chevron"/>
        </button>
      </li>)}</ul>
    </section>)}
    {active && activeSheet?.mode === 'add' && <ReminderEditor unit={unit} data={data} close={close} mode="add" local={Boolean(enqueue)}
      initial={{ description: '', metric: view === 'Calendar' ? 'Date' : 'Odometer', dueDate: addDate, dueOdometer: null, notes: '', tags: '' }}
      saved={enqueue ? target => enqueue({ kind: 'reminders', body: { target } }) :
        async target => { await data.request('reminders', 'POST', { target }); void data.refresh() }}
      onSaved={addFocus}/>}
    {active && activeSheet?.mode === 'detail' && (() => {
      const row = activeSheet.reminder
      return <MaintenanceSheet title={row.description} close={close}>
        <div className="maintenance-sheet-body">
          <span className="maintenance-urgency" data-urgency={row.urgency}>{urgencyLabels[row.urgency] ?? 'Reminder'}</span>
          <dl className="panel-card maintenance-values">
            {row.dueDate && <><dt>Due date</dt><dd>{dateFormat.format(new Date(row.dueDate))}</dd></>}
            {row.dueOdometer !== null && <><dt>{unit === 'h' ? 'Operating hours target' : 'Odometer target'}</dt><dd>{dueText({ ...row, dueDate: null }, unit, true, today)}</dd></>}
          </dl>
          {row.metric === 'Both' && <p className="home-note">Whichever comes first</p>}
          {row.notes && <div><h3>Notes</h3><p className="expense-notes">{row.notes}</p></div>}
          {row.tags && <ul className="maintenance-tags" aria-label="Tags">{row.tags.trim().split(/\s+/).filter(Boolean).map((tag, index) => <li key={index}>{tag}</li>)}</ul>}
          <button onClick={() => setSheet({ mode: 'service', reminder: row })}>Record service</button>
          <button className="secondary" onClick={() => setSheet({ mode: 'schedule', reminder: row })}>
            {row.metric === 'Date' ? 'Change due date' : row.metric === 'Both' ? `Change due date or ${unit === 'h' ? 'hours' : 'mileage'}` : `Change due ${unit === 'h' ? 'hours' : 'mileage'}`}
          </button>
          <button className="secondary" onClick={() => setSheet({ mode: 'edit', reminder: row })}>Edit reminder</button>
          <button className="secondary maintenance-destructive" onClick={() => setSheet({ mode: 'remove', reminder: row })}>Remove reminder</button>
          <a href={`/api/manage-lubelogger/vehicles/${vehicle.id}/reminder`} target="_blank" rel="noopener noreferrer">Manage in LubeLogger</a>
        </div>
      </MaintenanceSheet>
    })()}
    {active && (activeSheet?.mode === 'edit' || activeSheet?.mode === 'schedule') &&
      <ReminderEditor key={activeSheet.mode} unit={unit} data={data} mode={activeSheet.mode} close={close}
        draftId={`reminder-${activeSheet.mode}-${activeSheet.reminder.id}`}
        initial={data.work.find(item => item.reminder.id === activeSheet.reminder.id && item.phase === 'queued')?.change?.target ?? activeSheet.reminder}
        saved={target => data.enqueue(activeSheet.reminder, target)}/>}
    {active && activeSheet?.mode === 'service' && <RecordService reminder={activeSheet.reminder} data={data} unit={unit} close={close}
      saved={outcome => { setMessage(`Service saved on this device. ${outcome}`); playHaptic('success'); close() }}/>}
    {active && activeSheet?.mode === 'remove' && <ConfirmAction title="Permanently remove reminder?" close={close}
      action="Remove permanently" destructive run={() => data.enqueue(activeSheet.reminder, null)}
      message={`${activeSheet.reminder.description} and its recurring schedule will be removed from LubeLogger. Service records are kept.`}/>}
    {active && activeSheet?.mode === 'import' && <ConfirmAction title="Import older changes?" close={close}
      action="Import for review" run={data.importLegacy}
      message="Import only changes that belong to you. You can review each change before sending it to LubeLogger."/>}
    {active && activeSheet?.mode === 'review' && <Review work={activeSheet.work} data={data} close={close}/>}
  </div>
}
