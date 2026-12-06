/// <reference types="vite/client" />
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { fetchVehicles, GarageAccessError, odometerUnit, type Garage as GarageData, type Vehicle } from './vehicles'
import { BrowserRouter, Link, useLocation, useNavigate } from 'react-router-dom'
import { Expenses } from './Expenses'
import { Maintenance } from './Maintenance'
import { canDeleteLocalService, useMaintenance } from './maintenanceData'
import { SegmentedControl } from './SegmentedControl'
import { Home, HomeVehicleHeader } from './Home'
import { homeOverview } from './homeOverview'
import { LoadingRows } from './LoadingRows'
import { Statistics } from './Statistics'
import { calendarDate, todayDate, types, useExpenseHistory, type LoadedExpense } from './expenseHistory'
import { ExpenseForm } from './ExpenseForm'
import { VehiclePanel } from './VehiclePanel'
import { Icon } from './Icon'
import { playHaptic, playSelectionTick } from './haptics'
import { useOfflineAccess } from './offlineAccess'
import { queuedExpenses, useOfflineEntries, type OfflineEntries } from './offlineEntries'
import { OfflineActivity } from './OfflineActivity'
import { useSheetHistory } from './usePanelSheet'
import { DraftOwner, useDraftKeys } from './editorDraft'
import { ConfirmAction } from './MaintenanceForms'
import './theme.css'
import './style.css'
import './maintenance.css'

const vehicleRoute = /^\/vehicles\/([1-9]\d*)\/(home|expenses|stats|maintenance)$/
const screenTitles = { home: 'Home', expenses: 'Expenses', stats: 'Statistics', maintenance: 'Maintenance' } as const

function Brand() {
  return <div className="masthead"><Link to="/" aria-label="Wrench garage">
    <img src="/icons/wrench-192.png" alt="" width="32" height="32"/>
    Wrench</Link>
  </div>
}

const navigationIcons = {
  Home: 'home',
  Expenses: 'receipt',
  Statistics: 'stats',
  Maintenance: 'tool'
} as const

function NavigationLabel({ label }: { label: keyof typeof navigationIcons }) {
  return <>
    <span className="bottom-nav-icon"><Icon name={navigationIcons[label]}/></span>
    <span>{label}</span>
  </>
}

function BottomNavigation({ vehicleId, active, expensesSearch }: { vehicleId: number, active: string, expensesSearch: string }) {
  const vehiclePath = `/vehicles/${vehicleId}`
  const tabs = [
    { route: 'home', label: 'Home', href: vehiclePath + '/home' },
    { route: 'expenses', label: 'Expenses', href: vehiclePath + '/expenses' + expensesSearch },
    { route: 'stats', label: 'Statistics', href: vehiclePath + '/stats' },
    { route: 'maintenance', label: 'Maintenance', href: vehiclePath + '/maintenance' }
  ] as const
  const selected = tabs.findIndex(tab => tab.route === active)
  const navigate = useNavigate()
  const drag = useRef<{ id: number; startX: number; tabWidth: number; detent: number; lastFeedback: number } | null>(null)
  const bar = useRef<HTMLElement>(null)
  const [pressing, setPressing] = useState(false)
  const [dragOffset, setDragOffset] = useState<number | null>(null)
  useLayoutEffect(() => {
    const element = bar.current!
    const root = document.documentElement
    const measure = () => root.style.setProperty('--bottom-nav-space', `${Math.ceil(element.getBoundingClientRect().height + Number.parseFloat(getComputedStyle(element).bottom) + 16)}px`)
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    measure()
    return () => { observer.disconnect(); root.style.removeProperty('--bottom-nav-space') }
  }, [])

  function offsetAt(clientX: number, gesture: NonNullable<typeof drag.current>) {
    const offset = selected * 100 + (clientX - gesture.startX) / gesture.tabWidth * 100
    return Math.min((tabs.length - 1) * 100, Math.max(0, offset))
  }

  function resetPress() {
    drag.current = null
    setDragOffset(null)
    setPressing(false)
  }

  return <nav className="bottom-nav" aria-label="Main navigation" ref={bar}>
    <div className="bottom-nav-items" data-pressing={pressing}
      onPointerDown={event => {
        if (!event.isPrimary || event.button !== 0 || !(event.target instanceof Element)) return
        const tab = event.target.closest('a')
        if (!tab) return
        setPressing(true)
        if (tab.getAttribute('aria-current') === 'page' && getComputedStyle(event.currentTarget).gridTemplateColumns.split(' ').length === tabs.length) {
          drag.current = {
            id: event.pointerId, startX: event.clientX, tabWidth: tab.getBoundingClientRect().width,
            detent: selected, lastFeedback: selected
          }
        }
      }}
      onPointerMove={event => {
        const gesture = drag.current
        if (!gesture || gesture.id !== event.pointerId) return
        if (!event.currentTarget.hasPointerCapture(event.pointerId)) {
          if (Math.abs(event.clientX - gesture.startX) < 6) return
          // Capture the release on the tray so a drag cannot also activate a link.
          event.currentTarget.setPointerCapture(event.pointerId)
        }
        const offset = offsetAt(event.clientX, gesture)
        const detent = Math.round(offset / 100)
        if (gesture.detent !== detent) {
          gesture.detent = detent
          if (playSelectionTick()) gesture.lastFeedback = detent
        }
        setDragOffset(offset)
      }}
      onPointerUp={event => {
        const gesture = drag.current
        if (gesture?.id === event.pointerId && event.currentTarget.hasPointerCapture(event.pointerId)) {
          const destination = Math.round(offsetAt(event.clientX, gesture) / 100)
          if (destination !== selected) {
            if (destination !== gesture.lastFeedback) playHaptic('selection')
            navigate(tabs[destination].href)
          }
        }
        if (event.isPrimary) resetPress()
      }}
      onPointerCancel={event => { if (event.isPrimary) resetPress() }}
      onPointerLeave={event => {
        if (event.isPrimary && !event.currentTarget.hasPointerCapture(event.pointerId)) resetPress()
      }}
      onLostPointerCapture={event => { if (event.target === event.currentTarget) resetPress() }}>
      <span className="bottom-nav-lens" aria-hidden="true" style={{
        transform: `translateX(${dragOffset ?? selected * 100}%)`,
        transition: dragOffset === null ? undefined : 'none'
      }}/>
      {tabs.map(tab => <Link key={tab.route} to={tab.href} draggable={false}
        onClick={event => {
          if (active !== tab.route && event.button === 0 && !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey) {
            playHaptic('selection')
          }
        }}
        aria-current={active === tab.route ? 'page' : undefined}><NavigationLabel label={tab.label}/></Link>)}
    </div>
  </nav>
}

function Card({ vehicle: v }: { vehicle: Vehicle }) {
  const [failed, setFailed] = useState(false)
  return <li className="vehicle"><Link to={`/vehicles/${v.id}/home`}>
    <div className="vehicle-media">{v.photoUrl && !failed
      ? <img className="vehicle-photo" src={v.photoUrl} loading="lazy" alt="" onError={() => setFailed(true)}/>
      : <div className="placeholder"><Icon name={v.isElectric ? 'electricCar' : 'car'}/></div>}</div>
    <div className="vehicle-copy"><strong>{v.make} {v.model}</strong><p>{v.year} {v.licensePlate && <code>{v.licensePlate}</code>} {v.isElectric && 'Electric'}</p></div>
    <span className="chevron"><Icon name="chevron"/></span></Link></li>
}

function Garage({ vehicles, showSold, selectSold, animateEntrance, offlineStatus, textSize, setTextSize }: {
  offlineStatus: ReactNode
  vehicles: Vehicle[], showSold: boolean, selectSold: (value: boolean) => void, animateEntrance: boolean
  textSize: number, setTextSize: (size: number) => void
}) {
  const sold = vehicles.filter(v => v.soldDate?.trim())
  const owned = vehicles.filter(v => !v.soldDate?.trim())
  return <main className="garage" data-entering={animateEntrance}><header><h1 tabIndex={-1}>My vehicles</h1></header>
    {vehicles.length === 0 ? <div className="panel-card"><p>Add a vehicle in LubeLogger to get started.</p>
      <a className="action-link" href="/api/manage-lubelogger" target="_blank" rel="noopener noreferrer">Open LubeLogger</a></div> : <>
      {sold.length > 0 && <SegmentedControl label="Vehicles" options={['Owned', 'Sold'] as const}
        value={showSold ? 'Sold' : 'Owned'} select={option => selectSold(option === 'Sold')}
        renderLabel={option => <>{option} <small>{option === 'Owned' ? owned.length : sold.length}</small></>}/>}
      {!sold.length && <h2 className="section-title">Your garage <small>{owned.length} {owned.length === 1 ? 'vehicle' : 'vehicles'}</small></h2>}
      <ul className="garage-list" key={showSold ? 'sold' : 'owned'}>{(showSold && sold.length ? sold : owned).map(v => <Card key={v.id} vehicle={v}/>)}</ul>
      {!showSold && !owned.length && <div className="panel-card"><p>No owned vehicles.</p>
        <button className="secondary" onClick={() => selectSold(true)}>Show sold vehicles</button></div>}
    </>}
    {offlineStatus}
    <details className="garage-display">
      <summary>Display and Home Screen</summary>
      <label className="action-row">Text size <select value={textSize} onChange={event => setTextSize(Number(event.target.value))}>
        {[100, 125, 150, 175, 200].map(size => <option key={size} value={size}>{size}%</option>)}
      </select></label>
      <p className="home-note">On iPhone, open Wrench in Safari and choose Share, then Add to Home Screen. Turn on Open as Web App when offered.</p>
    </details>
  </main>
}

function usePageScroll(positions: Map<string, number>, route: string | null, ready: boolean) {
  useLayoutEffect(() => {
    if (route === null) return
    window.scrollTo(0, ready ? positions.get(route) ?? 0 : 0)
    // A loading screen cannot reach an offset saved against a longer list.
    if (!ready) return
    const remember = () => positions.set(route, window.scrollY)
    window.addEventListener('scroll', remember, { passive: true })
    return () => window.removeEventListener('scroll', remember)
  }, [positions, route, ready])
}

function OfflineNotice({ garage }: { garage: GarageData }) {
  if (!garage.offline && !garage.stale) return null
  return <p className="home-note offline-notice" role="status">{garage.offline ? 'Offline · Showing saved data' : 'LubeLogger unavailable · Showing saved vehicles'}
    {' '}<time dateTime={new Date(garage.savedAt).toISOString()}>· {new Date(garage.savedAt).toLocaleString()}</time></p>
}

function VehicleData({ garage, vehicle, active, search, scrollPositions, animateEntrance, offlineEnabled, connection }: {
  garage: GarageData, vehicle: Vehicle, active?: string, search: string, scrollPositions: Map<string, number>,
  animateEntrance: boolean, offlineEnabled: boolean, connection: ReactNode
}) {
  const history = useExpenseHistory(vehicle.id, garage)
  const maintenance = useMaintenance(garage, vehicle.id, history.refresh)
  const wasOffline = useRef(garage.offline)
  const refreshHistory = history.refresh
  const refreshReminders = maintenance.refresh
  useEffect(() => {
    if (wasOffline.current && !garage.offline) {
      refreshHistory()
      void refreshReminders()
    }
    wasOffline.current = garage.offline
  }, [garage.offline, refreshHistory, refreshReminders])
  const entries = useOfflineEntries(garage, vehicle.id, !garage.offline, (kind, records) => {
    if (kind === 'expenses' && records) history.acceptSnapshot(records)
    else if (kind === 'expenses') history.refresh()
    else void maintenance.refresh()
  })
  if (!active) return null
  return <DraftOwner.Provider value={garage}><VehicleScreens garage={garage} vehicle={vehicle} active={active} search={search}
    scrollPositions={scrollPositions} animateEntrance={animateEntrance} history={history} maintenance={maintenance}
    entries={entries} offlineEnabled={offlineEnabled} connection={connection}/></DraftOwner.Provider>
}

function VehicleScreens({ garage, vehicle, active, search, scrollPositions, animateEntrance, history, maintenance, entries, offlineEnabled, connection }: {
  garage: GarageData, vehicle: Vehicle, active: string, search: string, scrollPositions: Map<string, number>,
  animateEntrance: boolean, history: ReturnType<typeof useExpenseHistory>, maintenance: ReturnType<typeof useMaintenance>,
  entries: OfflineEntries, offlineEnabled: boolean, connection: ReactNode
}) {
  const { pathname, key } = useLocation()
  const [expenseEdit, setExpenseEdit] = useState<{
    row: LoadedExpense, trigger: HTMLButtonElement, fallback: HTMLElement | null, dateChanged?: boolean
  } | null>(null)
  const activeExpenseEdit = useRef(expenseEdit)
  const expenseFocusFrame = useRef(0)
  const [expenseUpdated, setExpenseUpdated] = useState(false)
  const [deletingService, setDeletingService] = useState<ReturnType<typeof useMaintenance>['work'][number] | null>(null)
  useLayoutEffect(() => {
    setExpenseEdit(null)
    setExpenseUpdated(false)
    setDeletingService(null)
    return () => {
      activeExpenseEdit.current = null
      cancelAnimationFrame(expenseFocusFrame.current)
    }
  }, [key])

  function startExpenseEdit(row: LoadedExpense, trigger: HTMLButtonElement) {
    const fallback = trigger.closest('.vehicle-tab')?.querySelector<HTMLElement>('[data-expense-return-focus]') ?? document.querySelector<HTMLElement>('main h1')
    const draft = { row, trigger, fallback }
    activeExpenseEdit.current = draft
    setExpenseEdit(draft)
    setExpenseUpdated(false)
  }

  function finishExpenseEdit(draft: NonNullable<typeof expenseEdit>, saved: boolean) {
    if (saved) history.refresh()
    if (activeExpenseEdit.current !== draft) return
    activeExpenseEdit.current = null
    setExpenseEdit(null)
    setExpenseUpdated(saved)
    if (saved) playHaptic('success')
    expenseFocusFrame.current = requestAnimationFrame(() => {
      if (activeExpenseEdit.current) return
      if ((saved && draft.dateChanged) || !draft.trigger.isConnected) draft.fallback?.focus()
      else draft.trigger.focus({ preventScroll: true })
    })
  }

  const editExpense = garage.offline ? undefined : startExpenseEdit
  const [addingReminder, setAddingReminder] = useState<string | null>(null)
  const hasCurrentServices = !history.loading && !history.error && history.history && !history.history.missing.includes('Service')
  const localServices = maintenance.work.filter(item => item.service && (item.phase !== 'done' || !hasCurrentServices))
  const pending = queuedExpenses(entries.entries)
  const detailRows = [...(history.history?.rows ?? []), ...queuedExpenses(entries.entries, true)]
  const draftKeys = useDraftKeys()
  const expenseDrafts = garage.offline ? [] : detailRows.filter(row => row.version && !(row.type === 'Fuel' && vehicle.isElectric !== false) && draftKeys.includes(`expense-${row.type}-${row.id}`))
  const needsExpenseReview = entries.entries.some(entry => entry.kind === 'expenses' && ['rejected', 'review'].includes(entry.phase))
  const needsReminderReview = entries.entries.some(entry => entry.kind === 'reminders' && ['rejected', 'review'].includes(entry.phase))
  const shownHistory = !localServices.length && !pending.length ? history : { ...history, history: {
    missing: history.error ? types : history.history?.missing ?? [],
    rows: [...pending, ...localServices.filter(item => !history.history?.rows.some(row => row.type === 'Service' && Number(row.id) === item.serviceId))
      .map(item => ({ ...item.service!, id: 'local-' + item.id, type: 'Service', calendarDate: calendarDate(item.service!.date),
        cents: Math.round(Number(item.service!.cost) * 100),
        pendingConfirmation: !item.serviceId && ['uploading', 'review'].includes(item.phase) })), ...(history.history?.rows ?? [])]
      .sort((a, b) => b.calendarDate.localeCompare(a.calendarDate))
  } }
  const [visitedMaintenance, setVisitedMaintenance] = useState(active === 'maintenance')
  const [visitedHome, setVisitedHome] = useState(active === 'home')
  const [visitedStats, setVisitedStats] = useState(active === 'stats')
  const statsScroll = useRef(new Map<string, number>())
  const [visitedExpenses, setVisitedExpenses] = useState(active === 'expenses')
  const [expensesSearch, setExpensesSearch] = useState(active === 'expenses' ? search : '')
  useLayoutEffect(() => {
    if (active === 'maintenance') setVisitedMaintenance(true)
    if (active === 'home') setVisitedHome(true)
    if (active === 'stats') setVisitedStats(true)
    if (active === 'expenses') {
      setVisitedExpenses(true)
      setExpensesSearch(search)
    }
  }, [active, search])

  const showHome = visitedHome || active === 'home'
  const today = todayDate()
  const overview = useMemo(() => showHome && history.history && !history.error ? homeOverview(history.history.rows, today) : null,
    [showHome, history.history, history.error, today])
  usePageScroll(active === 'stats' ? statsScroll.current : scrollPositions, active === 'maintenance' ? pathname : pathname + search,
    active === 'maintenance' ? Boolean(maintenance.snapshot || maintenance.error) : history.history !== null || history.error)

  return <>
    <VehiclePanel title={active === 'home' ? vehicle.make + ' ' + vehicle.model : screenTitles[active as keyof typeof screenTitles]} vehicle={vehicle} owner={garage}
      animateEntrance={animateEntrance}
      headerContent={active === 'home' ? <HomeVehicleHeader vehicle={vehicle} mileage={overview?.mileage ?? null} loading={!history.history && history.loading} unavailable={history.error || Boolean(history.history?.missing.length)}/> : undefined}
      addReminder={active === 'maintenance' ? () => setAddingReminder(key) : undefined}
      refreshExpenses={history.refresh}
      enqueueExpense={offlineEnabled ? body => entries.enqueue({ kind: 'expenses', body }) : undefined}>
      {openExpense => <>
        {connection}
        <OfflineNotice garage={garage}/>
        {(needsExpenseReview && active !== 'expenses' || needsReminderReview && active !== 'maintenance') && <div className="panel-card recovery-banner">
          <p role="status">Some saved entries need review.</p>
          {needsExpenseReview && active !== 'expenses' && <Link className="action-link" to={`/vehicles/${vehicle.id}/expenses`}>Review expense uploads</Link>}
          {needsReminderReview && active !== 'maintenance' && <Link className="action-link" to={`/vehicles/${vehicle.id}/maintenance`}>Review reminder uploads</Link>}
        </div>}
        {!expenseEdit && expenseDrafts.length > 0 && <div className="panel-card recovery-banner">
          {expenseDrafts.map(row => <button key={`${row.type}-${row.id}`} className="secondary" onClick={event => startExpenseEdit(row, event.currentTarget)}>
            Resume edit · {row.description || row.notes || row.type}</button>)}
        </div>}
        {expenseUpdated && <p className="panel-save-status" role="status">Expense updated.</p>}
        {showHome && <div className="vehicle-tab" hidden={active !== 'home'}>
          <Home vehicle={vehicle} expenses={history} reminders={maintenance} overview={overview} today={today}
            pending={pending} detailRows={detailRows} editExpense={editExpense} addExpense={openExpense}/>
        </div>}
        {(visitedExpenses || active === 'expenses') && <div className="vehicle-tab" hidden={active !== 'expenses'}>
          {localServices.some(canDeleteLocalService) && <div className="panel-card maintenance-actions">
            {localServices.filter(canDeleteLocalService).map(item =>
              <button key={item.id} className="secondary" onClick={event => {
                event.currentTarget.focus({ preventScroll: true })
                setDeletingService(item)
              }}>Delete unsent service · {item.service!.description}</button>)}
          </div>}
          <OfflineActivity data={entries} kind="expenses" vehicle={vehicle} maintenance={maintenance}/>
          <Expenses vehicle={vehicle} expenses={shownHistory} detailRows={detailRows} editExpense={editExpense}
            search={active === 'expenses' ? search : expensesSearch} addExpense={openExpense}/>
        </div>}
        {(visitedMaintenance || active === 'maintenance') && <div className="vehicle-tab" hidden={active !== 'maintenance'}>
          <Maintenance vehicle={vehicle} data={maintenance} active={active === 'maintenance'} add={addingReminder === key}
            closeAdd={() => setAddingReminder(null)} enqueue={offlineEnabled ? entries.enqueue : undefined}
            offlineActivity={<OfflineActivity data={entries} kind="reminders" vehicle={vehicle} maintenance={maintenance}/>}/>
        </div>}
        {(visitedStats || active === 'stats') && <div className="vehicle-tab" hidden={active !== 'stats'}>
          <Statistics vehicle={vehicle} expenses={history}/>
        </div>}
        {deletingService && <ConfirmAction title="Delete unsent service?" action="Delete unsent service" destructive
          message="The service and its pending reminder change will be removed from this device."
          close={() => setDeletingService(null)} run={() => maintenance.cancel(deletingService, true)}/>}
        {expenseEdit && <ExpenseForm unit={odometerUnit(vehicle)} electric={vehicle.isElectric}
          edit={{ row: expenseEdit.row, latest: history.loading || history.error ? undefined : history.history?.rows.find(row => row.type === expenseEdit.row.type && row.id === expenseEdit.row.id), refresh: history.refresh, submit: async (changes, reviewed) => {
            await history.update(reviewed ?? expenseEdit.row, changes)
            expenseEdit.dateChanged = Object.hasOwn(changes, 'date')
            if (Object.hasOwn(changes, 'odometer')) void maintenance.refresh()
          } }}
          close={() => finishExpenseEdit(expenseEdit, false)} saved={() => finishExpenseEdit(expenseEdit, true)}/>}
      </>}
    </VehiclePanel>
    <BottomNavigation vehicleId={vehicle.id} active={active} expensesSearch={expensesSearch}/>
  </>
}

function App() {
  useSheetHistory()
  const location = useLocation()
  const match = vehicleRoute.exec(location.pathname)
  const screen = match ? 'vehicle' : 'garage'
  const [initialScreen] = useState(screen)
  const [animateEntrance, setAnimateEntrance] = useState(false)
  if (!animateEntrance && screen !== initialScreen) setAnimateEntrance(true)
  const [garage, setGarage] = useState<Awaited<ReturnType<typeof fetchVehicles>> | null>(null)
  const vehicles = garage?.vehicles
  const [showSold, selectSold] = useState(false)
  const scrollPositions = useRef(new Map<string, number>())
  const [error, setError] = useState<Error | null>(null)
  const [textSize, setTextSize] = useState(() => {
    try {
      const size = Number(localStorage.getItem('wrench-text-size'))
      return [100, 125, 150, 175, 200].includes(size) ? size : 100
    } catch { return 100 }
  })
  useLayoutEffect(() => {
    document.documentElement.style.fontSize = textSize === 100 ? '' : `${textSize}%`
    try { localStorage.setItem('wrench-text-size', String(textSize)) }
    catch { /* The preference still applies for this visit. */ }
  }, [textSize])
  const [attempt, setAttempt] = useState(0)
  const retry = useCallback(() => setAttempt(value => value + 1), [])
  const offline = useOfflineAccess(garage, retry)
  const offlineEnabled = offline.ready
  const canLoadOffline = useRef(offlineEnabled)
  canLoadOffline.current = offlineEnabled
  useEffect(() => {
    const controller = new AbortController()
    let reconnect: number | undefined
    fetchVehicles(controller.signal).then(rows => {
      if (controller.signal.aborted) return
      setError(null)
      setGarage(rows)
      if (rows.offline && !document.hidden) reconnect = window.setTimeout(retry, 3000)
    }).catch(cause => {
      if (!controller.signal.aborted) {
        if (cause instanceof GarageAccessError) setGarage(null)
        setError(cause instanceof Error ? cause : new Error('Could not load the garage.'))
      }
    })
    window.addEventListener('online', retry)
    window.addEventListener('wrench-check-access', retry)
    const disconnected = () => { if (canLoadOffline.current) retry() }
    window.addEventListener('offline', disconnected)
    const onVisible = () => { if (!document.hidden && (navigator.onLine || canLoadOffline.current)) retry() }
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      controller.abort()
      clearTimeout(reconnect)
      window.removeEventListener('online', retry)
      window.removeEventListener('wrench-check-access', retry)
      window.removeEventListener('offline', disconnected)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [attempt, retry])
  useLayoutEffect(() => {
    const previous = history.scrollRestoration
    history.scrollRestoration = 'manual'
    return () => { history.scrollRestoration = previous }
  }, [])
  const vehicle = vehicles && match ? vehicles.find(v => v.id === Number(match[1])) : null
  usePageScroll(scrollPositions.current, vehicle ? null : match ? location.pathname : '/', Boolean(vehicles))
  const lastPath = useRef(location.pathname)
  useLayoutEffect(() => {
    const name = vehicle && `${vehicle.make} ${vehicle.model}`
    document.title = name ? `${screenTitles[match![2] as keyof typeof screenTitles]} · ${name} · Wrench`
      : `${error instanceof GarageAccessError ? error.access === 'signIn' ? 'Sign in again' : 'Access denied' : match && garage ? 'Vehicle unavailable' : 'My vehicles'} · Wrench`
    const moved = lastPath.current !== location.pathname
    lastPath.current = location.pathname
    if (!moved && !(error instanceof GarageAccessError)) return
    const frame = requestAnimationFrame(() => {
      if (!document.querySelector('dialog[open]')) document.querySelector<HTMLElement>('main h1')?.focus({ preventScroll: true })
    })
    return () => cancelAnimationFrame(frame)
  }, [error, garage, location.pathname, vehicle])
  const access = error instanceof GarageAccessError ? error.access : null
  const retryGarage = () => { setError(null); retry() }
  const connection = error && <div className="panel-card recovery-banner">
    <p role="status">{error.message} Showing the last loaded garage.</p>
    <div><button className="secondary" onClick={retryGarage}>Retry connection</button></div>
  </div>

  if (garage) {
    const managedVehicles = offlineEnabled ? garage.vehicles : vehicle ? [vehicle] : []
    return <>
      {!match && <><Brand/><Garage vehicles={garage.vehicles} showSold={showSold} selectSold={selectSold}
        animateEntrance={animateEntrance} textSize={textSize} setTextSize={setTextSize} offlineStatus={<>{connection}{offline.supported && garage.account &&
          (garage.offline || garage.stale ? <OfflineNotice garage={garage}/> :
            <p className="home-note" role="status">{offlineEnabled ? 'Ready for offline use' : offline.failed ? 'Could not finish saving for offline use. Wrench will retry while online.' : 'Saving vehicle data for offline use…'}</p>)}</>}/></>}
      {match && !vehicle && <main><h1 tabIndex={-1}>Vehicle unavailable</h1><Link className="action-link" to="/">Back to garage</Link></main>}
      {managedVehicles.map(row => <VehicleData key={garage.account + ':' + garage.scope + ':' + row.id} garage={garage}
        vehicle={row} offlineEnabled={offlineEnabled} active={row.id === vehicle?.id ? match?.[2] : undefined}
        search={location.search} scrollPositions={scrollPositions.current} animateEntrance={animateEntrance} connection={connection}/>)}
    </>
  }
  const signIn = `/auth/sign-in?${new URLSearchParams({ returnTo: location.pathname + location.search })}`
  return <><Brand/><main className="garage"><h1 tabIndex={-1}>{access === 'signIn' ? 'Sign in again' : access === 'denied' ? 'Access denied' : 'My vehicles'}</h1>{error ? <>
    <p role="alert">{error.message}</p>
    {access ? <a className="action-link" href={signIn}>{access === 'signIn' ? 'Continue to sign-in' : 'Switch accounts'}</a>
      : <button onClick={retryGarage}>Retry</button>}
  </> : <LoadingRows label="Loading vehicles…"/>}</main></>
}

createRoot(document.getElementById('root')!).render(<BrowserRouter><App/></BrowserRouter>)
