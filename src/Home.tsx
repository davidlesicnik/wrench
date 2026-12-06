import { Link } from 'react-router-dom'
import type { MouseEvent } from 'react'
import { ExpenseActivity, type EditExpense } from './ExpenseActivity'
import { Icon } from './Icon'
import { LoadingRows } from './LoadingRows'
import { formatExpenseAmount as money, useExpenseHistory, type LoadedExpense } from './expenseHistory'
import { fuelConsumption, homeOverview } from './homeOverview'
import type { Reminder } from './reminders'
import { consumptionUnit, odometerUnit, type Vehicle } from './vehicles'
import { workStatus, type MaintenanceData } from './maintenanceData'

const reading = new Intl.NumberFormat()
const consumption = new Intl.NumberFormat(undefined, { minimumFractionDigits: 1, maximumFractionDigits: 1 })
const month = new Intl.DateTimeFormat(undefined, { month: 'long', timeZone: 'UTC' })
const shortDate = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short', timeZone: 'UTC' })
const longDate = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })
const maintenanceDays = 30
const maintenanceKm = 2000
const kmPerMile = 1.609344

type Overview = ReturnType<typeof homeOverview>

export function HomeVehicleHeader({ vehicle, mileage, loading, unavailable }: {
  vehicle: Vehicle, mileage: Overview['mileage'], loading: boolean, unavailable: boolean
}) {
  return <div className="home-vehicle">
    <h1 tabIndex={-1}>{vehicle.make} {vehicle.model}</h1>
    <p className="home-vehicle-meta">
      {mileage
        ? <span className="home-mileage">{reading.format(mileage.value)} {odometerUnit(vehicle)}</span>
        : loading ? <span className="home-reading-placeholder" aria-hidden="true"/> : unavailable ? 'Reading unavailable' : 'No reading yet'}
      {mileage && <span className="home-reading-date"><span className="visually-hidden">Recorded on </span>
        <time dateTime={mileage.date}>{longDate.format(new Date(mileage.date))}</time></span>}
    </p>
  </div>
}

function reminderRemaining(reminder: Reminder, mileage: Overview['mileage']) {
  return reminder.remaining ?? (reminder.dueOdometer !== null && mileage ? reminder.dueOdometer - mileage.value : null)
}

export function Home({ vehicle, expenses, reminders, overview, today, pending, detailRows, editExpense, addExpense }: {
  vehicle: Vehicle, expenses: ReturnType<typeof useExpenseHistory>, reminders: MaintenanceData,
  overview: Overview | null, today: string, pending: LoadedExpense[], detailRows: LoadedExpense[]
  editExpense?: EditExpense
  addExpense: (event: MouseEvent<HTMLButtonElement>) => void
}) {
  const { history, error, refresh } = expenses
  const expensesPath = `/vehicles/${vehicle.id}/expenses`
  const maintenancePath = `/vehicles/${vehicle.id}/maintenance`
  const unit = odometerUnit(vehicle)
  const fuelUnit = consumptionUnit(vehicle)
  const fuelAvailable = overview && !history?.missing.includes('Fuel')
  const fuel = fuelAvailable ? fuelConsumption(overview.recorded, vehicle.useHours ? 1 : 100) : null
  const dueBy = Date.parse(today) + maintenanceDays * 86_400_000
  const distanceWindow = /^(mi|miles?)$/i.test(unit) ? maintenanceKm / kmPerMile
    : /^(km|kilomet(?:er|re)s?)$/i.test(unit) ? maintenanceKm : 0
  const mileage = overview?.mileage ?? null
  const rows = reminders.snapshot?.rows ?? []
  const reminder = rows.find(row => {
    const remaining = reminderRemaining(row, mileage)
    return row.urgency === 3 || (row.dueDate !== null && Date.parse(row.dueDate) <= dueBy)
      || (remaining !== null && remaining <= distanceWindow)
  })
  const remaining = reminder ? reminderRemaining(reminder, mileage) : null
  const overdue = rows.filter(row => row.urgency === 3).length
  const work = [...new Set(reminders.work.filter(item => item.phase !== 'done').map(item => workStatus(item).label))]
  const partial = Boolean(history?.missing.length)
  const difference = overview ? overview.fuelCents + overview.otherCents - overview.previousCents : 0
  const recent = [...pending, ...(overview?.recent ?? [])].slice(0, 3)

  return <div className="home-content">
    {reminder && <section className="home-maintenance" aria-labelledby="home-maintenance-title" data-overdue={overdue > 0}>
      <Link to={`${maintenancePath}?reminder=${reminder.id}`} className="home-maintenance-link">
        <div>
          <h2 id="home-maintenance-title">Next maintenance</h2>
          <p className="home-reminder">{reminder.description}</p>
          <p className="home-note">{[
            reminder.dueDate && `Due ${longDate.format(new Date(reminder.dueDate))}`,
            remaining !== null
              ? (remaining < 0 ? `${reading.format(-remaining)} ${unit} overdue` : remaining === 0 ? 'Due now' : `${reading.format(remaining)} ${unit} remaining`)
              : reminder.dueOdometer !== null && `At ${reading.format(reminder.dueOdometer)} ${unit}`
          ].filter(Boolean).join(' · ')}</p>
          {overdue > 0 && <p className="home-overdue">{overdue} overdue</p>}
        </div>
        <Icon name="chevron"/>
      </Link>
    </section>}
    {(reminders.error || work.length > 0) && <div className="home-maintenance-status">
      {reminders.error && (reminders.snapshot ? <p>Showing saved reminders</p> : <p>
        Could not load reminders. <button className="secondary" onClick={reminders.refresh}>Retry reminders</button>
      </p>)}
      {work.length > 0 && <Link to={maintenancePath}>{work.join(' · ')}</Link>}
    </div>}

    {(error || partial) && <p className="home-error" role="alert">
      {error ? 'Could not load expenses.' : `Could not load ${history?.missing.join(', ')} expenses. Home shows available records.`}
      {' '}<button className="secondary" onClick={refresh}>Retry</button>
    </p>}

    <section className="home-activity" aria-labelledby="home-activity-title">
      <header><h2 id="home-activity-title">Recent activity</h2><Link to={expensesPath} data-expense-return-focus
        state={{ resetExpenseCategory: true }}>View all</Link></header>
      {recent.length > 0 ? <ExpenseActivity rows={recent} detailRows={detailRows} vehicle={vehicle} editExpense={editExpense}/> : overview ?
        <div className="panel-card"><p className="home-note">{partial ? 'No activity in the available categories.' : 'No activity yet.'}</p>
          {!partial && <button className="secondary" onClick={addExpense}>Log an expense</button>}</div>
        : !error && <LoadingRows label="Loading vehicle activity…"/>}
    </section>

    <div className="home-metrics">
      <section className="panel-card home-fuel" aria-labelledby="home-fuel-title">
        <h2 id="home-fuel-title">{vehicle.isElectric ? 'Energy consumption' : 'Fuel consumption'}</h2>
        <dl className="home-fuel-values">
          {([['Average', fuel?.average], ['Latest', fuel?.latest]] as const).map(([label, value]) => <div key={label}>
            <dt>{label}</dt><dd><strong>{value == null ? '—' : consumption.format(value)}</strong> <span>{fuelUnit}</span></dd>
          </div>)}
        </dl>
        {fuel && fuel.latest === null && <p className="home-note">Requires consecutive full {vehicle.isElectric ? 'charges' : 'fill-ups'}.</p>}
      </section>

      <section className="panel-card home-spending" aria-labelledby="home-spending-title">
        <h2 id="home-spending-title"><Link to={`${expensesPath}?through=${today}`} state={{ resetExpenseCategory: true }}>
          Spending · {month.format(new Date(today))}<Icon name="chevron"/>
        </Link></h2>
        {overview && <>
          <strong className="home-spending-total">{money(overview.fuelCents + overview.otherCents)}</strong>
          <p className="home-note">{partial ? 'Partial total this month' : 'So far this month'}</p>
          <dl className="home-breakdown">
            <div><dt>{vehicle.isElectric ? 'Charging' : 'Fuel'}</dt><dd>{money(overview.fuelCents)}</dd></div>
            <div><dt>Other</dt><dd>{money(overview.otherCents)}</dd></div>
          </dl>
          <div className="home-comparison">
            <p className="home-note">Through {shortDate.format(new Date(overview.through))} · {money(overview.previousCents)}</p>
            {!partial && <p>{difference === 0 ? 'Same total so far' : `${money(Math.abs(difference))} ${difference < 0 ? 'less' : 'more'} so far`}</p>}
          </div>
        </>}
      </section>
    </div>
  </div>
}
