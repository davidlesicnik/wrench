/// <reference types="vite/client" />
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { fetchVehicles, odometerUnit, type Garage as GarageData, type Vehicle } from './vehicles'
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
import './theme.css'
import './style.css'
import './maintenance.css'

const vehicleRoute = /^\/vehicles\/([1-9]\d*)\/(home|expenses|stats|maintenance)$/

function Brand() {
  return <div className="masthead"><Link to="/" aria-label="Wrench garage">
    <img src="/icons/wrench-192.png" alt="" width="32" height="32"/>
    Wrench</Link>
  </div>
}

const navigationIcons = {
  Home: 'home',
  Expenses: 'receipt',
  Stats: 'stats',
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
    { route: 'stats', label: 'Stats', href: vehiclePath + '/stats' },
    { route: 'maintenance', label: 'Maintenance', href: vehiclePath + '/maintenance' }
  ] as const
  const selected = tabs.findIndex(tab => tab.route === active)
  const navigate = useNavigate()
  const drag = useRef<{ id: number; startX: number; tabWidth: number; detent: number; lastFeedback: number } | null>(null)
  const [pressing, setPressing] = useState(false)
  const [dragOffset, setDragOffset] = useState<number | null>(null)

  function offsetAt(clientX: number, gesture: NonNullable<typeof drag.current>) {
    const offset = selected * 100 + (clientX - gesture.startX) / gesture.tabWidth * 100
    return Math.min((tabs.length - 1) * 100, Math.max(0, offset))
  }

  function resetPress() {
    drag.current = null
    setDragOffset(null)
    setPressing(false)
  }

  return <nav className="bottom-nav" aria-label="Main navigation">
    <div className="bottom-nav-items" data-pressing={pressing}
      onPointerDown={event => {
        if (!event.isPrimary || event.button !== 0 || !(event.target instanceof Element)) return
        const tab = event.target.closest('a')
        if (!tab) return
        setPressing(true)
        if (tab.getAttribute('aria-current') === 'page') {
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

function Garage({ vehicles, showSold, selectSold, animateEntrance, offlineStatus }: {
  offlineStatus: ReactNode
  vehicles: Vehicle[], showSold: boolean, selectSold: (value: boolean) => void, animateEntrance: boolean
}) {
  const sold = vehicles.filter(v => v.soldDate?.trim())
  const owned = vehicles.filter(v => !v.soldDate?.trim())
  return <main className="garage" data-entering={animateEntrance}><header><h1>My vehicles</h1></header>
    {vehicles.length === 0 ? <p>Add a vehicle in LubeLogger to get started</p> : <>
      {sold.length > 0 && <SegmentedControl label="Vehicles" options={['Owned', 'Sold'] as const}
        value={showSold ? 'Sold' : 'Owned'} select={option => selectSold(option === 'Sold')}
        renderLabel={option => <>{option} <small>{option === 'Owned' ? owned.length : sold.length}</small></>}/>}
      {!sold.length && <h2 className="section-title">Your garage <small>{owned.length} {owned.length === 1 ? 'vehicle' : 'vehicles'}</small></h2>}
      <ul className="garage-list" key={showSold ? 'sold' : 'owned'}>{(showSold && sold.length ? sold : owned).map(v => <Card key={v.id} vehicle={v}/>)}</ul>
      {!showSold && !owned.length && <p>No owned vehicles.</p>}
    </>}
    {offlineStatus}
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
  if (!garage.offline) return null
  return <p className="home-note offline-notice" role="status">Offline · Showing saved data
    {' '}<time dateTime={new Date(garage.savedAt).toISOString()}>· {new Date(garage.savedAt).toLocaleString()}</time></p>
}

function VehicleData({ garage, vehicle, active, search, scrollPositions, animateEntrance, offlineEnabled }: {
  garage: GarageData, vehicle: Vehicle, active?: string, search: string, scrollPositions: Map<string, number>,
  animateEntrance: boolean, offlineEnabled: boolean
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
  return <VehicleScreens garage={garage} vehicle={vehicle} active={active} search={search}
    scrollPositions={scrollPositions} animateEntrance={animateEntrance} history={history} maintenance={maintenance}
    entries={entries} offlineEnabled={offlineEnabled}/>
}

function VehicleScreens({ garage, vehicle, active, search, scrollPositions, animateEntrance, history, maintenance, entries, offlineEnabled }: {
  garage: GarageData, vehicle: Vehicle, active: string, search: string, scrollPositions: Map<string, number>,
  animateEntrance: boolean, history: ReturnType<typeof useExpenseHistory>, maintenance: ReturnType<typeof useMaintenance>,
  entries: OfflineEntries, offlineEnabled: boolean
}) {
  const { pathname, key } = useLocation()
  const [expenseEdit, setExpenseEdit] = useState<{
    row: LoadedExpense, trigger: HTMLButtonElement, fallback: HTMLElement | null, dateChanged?: boolean
  } | null>(null)
  const activeExpenseEdit = useRef(expenseEdit)
  const expenseFocusFrame = useRef(0)
  const [expenseUpdated, setExpenseUpdated] = useState(false)
  useLayoutEffect(() => {
    setExpenseEdit(null)
    setExpenseUpdated(false)
    return () => {
      activeExpenseEdit.current = null
      cancelAnimationFrame(expenseFocusFrame.current)
    }
  }, [key])

  function startExpenseEdit(row: LoadedExpense, trigger: HTMLButtonElement) {
    const fallback = trigger.closest('.vehicle-tab')?.querySelector<HTMLElement>('[data-expense-return-focus]') ?? null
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
    <VehiclePanel title={active === 'maintenance' ? 'Maintenance' : active === 'stats' ? 'Statistics' :
      active === 'home' ? vehicle.make + ' ' + vehicle.model : 'Expenses'} vehicle={vehicle}
      animateEntrance={animateEntrance}
      headerContent={active === 'home' ? <HomeVehicleHeader vehicle={vehicle} mileage={overview?.mileage ?? null} loading={!history.history && history.loading}/> : undefined}
      addReminder={active === 'maintenance' ? () => setAddingReminder(key) : undefined}
      refreshExpenses={history.refresh}
      enqueueExpense={offlineEnabled ? body => entries.enqueue({ kind: 'expenses', body }) : undefined}>
      <OfflineNotice garage={garage}/>
      {expenseUpdated && <p className="panel-save-status" role="status">Expense updated.</p>}
      {showHome && <div className="vehicle-tab" hidden={active !== 'home'}>
        <Home vehicle={vehicle} expenses={history} reminders={maintenance} overview={overview} today={today}
          pending={pending} detailRows={detailRows} editExpense={editExpense}/>
      </div>}
      {(visitedExpenses || active === 'expenses') && <div className="vehicle-tab" hidden={active !== 'expenses'}>
        {localServices.some(canDeleteLocalService) && <div className="panel-card maintenance-actions">
          {localServices.filter(canDeleteLocalService).map(item =>
            <button key={item.id} className="secondary" onClick={() => {
              if (window.confirm('Delete this unsent service and its pending reminder change?')) {
                void maintenance.cancel(item, true).catch(() => window.alert('Could not delete the local service.'))
              }
            }}>Delete unsent service · {item.service!.description}</button>)}
        </div>}
        {entries.entries.some(entry => entry.kind === 'expenses' && ['review', 'rejected'].includes(entry.phase))
          ? <OfflineActivity data={entries} kind="expenses"/>
          : pending.length > 0 && <details className="panel-card expense-sync">
            <summary>Expense sync</summary><OfflineActivity data={entries} kind="expenses"/>
          </details>}
        <Expenses vehicle={vehicle} expenses={shownHistory} detailRows={detailRows} editExpense={editExpense}
          search={active === 'expenses' ? search : expensesSearch}/>
      </div>}
      {(visitedMaintenance || active === 'maintenance') && <div className="vehicle-tab" hidden={active !== 'maintenance'}>
        <Maintenance vehicle={vehicle} data={maintenance} active={active === 'maintenance'} add={addingReminder === key}
          closeAdd={() => setAddingReminder(null)} enqueue={offlineEnabled ? entries.enqueue : undefined}
          offlineActivity={<OfflineActivity data={entries} kind="reminders"/>}/>
      </div>}
      {(visitedStats || active === 'stats') && <div className="vehicle-tab" hidden={active !== 'stats'}>
        <Statistics vehicle={vehicle} expenses={history}/>
      </div>}
      {expenseEdit && <ExpenseForm unit={odometerUnit(vehicle)}
        edit={{ row: expenseEdit.row, submit: async changes => {
          await history.update(expenseEdit.row, changes)
          expenseEdit.dateChanged = Object.hasOwn(changes, 'date')
          if (Object.hasOwn(changes, 'odometer')) void maintenance.refresh()
        } }}
        close={() => finishExpenseEdit(expenseEdit, false)} saved={() => finishExpenseEdit(expenseEdit, true)}/>}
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
  const [error, setError] = useState('')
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
      setGarage(rows)
      if (rows.offline && !document.hidden) reconnect = window.setTimeout(retry, 3000)
    }).catch(cause => {
      if (!controller.signal.aborted) {
        setGarage(null)
        setError(cause instanceof Error ? cause.message : 'Could not load the garage.')
      }
    })
    window.addEventListener('online', retry)
    const disconnected = () => { if (canLoadOffline.current) retry() }
    window.addEventListener('offline', disconnected)
    const onVisible = () => { if (!document.hidden && (navigator.onLine || canLoadOffline.current)) retry() }
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      controller.abort()
      clearTimeout(reconnect)
      window.removeEventListener('online', retry)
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

  if (garage) {
    const managedVehicles = offlineEnabled ? garage.vehicles : vehicle ? [vehicle] : []
    return <>
      {!match && <><Brand/><Garage vehicles={garage.vehicles} showSold={showSold} selectSold={selectSold}
        animateEntrance={animateEntrance} offlineStatus={offline.supported && garage.account &&
          (garage.offline ? <OfflineNotice garage={garage}/> :
            <p className="home-note" role="status">{offlineEnabled ? 'Ready for offline use' : 'Saving vehicle data for offline use…'}</p>)}/></>}
      {match && !vehicle && <main><h1>Vehicle unavailable</h1><Link to="/">Back to garage</Link></main>}
      {managedVehicles.map(row => <VehicleData key={garage.account + ':' + garage.scope + ':' + row.id} garage={garage}
        vehicle={row} offlineEnabled={offlineEnabled} active={row.id === vehicle?.id ? match?.[2] : undefined}
        search={location.search} scrollPositions={scrollPositions.current} animateEntrance={animateEntrance}/>)}
    </>
  }
  return <><Brand/><main className="garage"><h1>My vehicles</h1>{error ? <>
    <p role="alert">{error}</p>
    <button onClick={() => { setError(''); setAttempt(attempt + 1) }}>Retry</button>
  </> : <LoadingRows label="Loading vehicles…"/>}</main></>
}

createRoot(document.getElementById('root')!).render(<BrowserRouter><App/></BrowserRouter>)
