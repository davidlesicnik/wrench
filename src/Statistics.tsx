import { LoadingRows } from './LoadingRows'
import { SegmentedControl } from './SegmentedControl'
import { useId, useMemo, useState, type ReactNode } from 'react'
import { expenseCurrency, formatExpenseAmount as money, todayDate, types, type useExpenseHistory } from './expenseHistory'
import { calculateStatistics, periods, type Period } from './statisticsCalculator'
import { StatisticsChart } from './StatisticsChart'
import { playHaptic } from './haptics'
import { consumptionUnit, odometerUnit, type Vehicle } from './vehicles'
import { useSheetSwipe } from './useSheetSwipe'

const nonFuelTypes = types.filter(type => type !== 'Fuel')
const sections = ['Spending', 'Fuel', 'Mileage'] as const
const decimal = new Intl.NumberFormat(undefined, { minimumFractionDigits: 1, maximumFractionDigits: 1 })
const number = new Intl.NumberFormat()
const percent = new Intl.NumberFormat(undefined, { style: 'percent', maximumFractionDigits: 0 })
const axisMoney = new Intl.NumberFormat(undefined, { style: 'currency', currency: expenseCurrency, maximumFractionDigits: 0 })
const shortDate = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', timeZone: 'UTC' })
const fullDate = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' })
const month = new Intl.DateTimeFormat(undefined, { month: 'short', year: 'numeric', timeZone: 'UTC' })
const unavailable = '—'

type Stats = ReturnType<typeof calculateStatistics>
type Point = { date: string, value: number }

function Insight({ title, value, note, children }: {
  title: string, value: string, note: string, children?: ReactNode
}) {
  return <section className="panel-card stats-insight" aria-label={title}>
    <h2>{title}</h2>
    <strong className="stats-value">{value}</strong>
    <p className="stats-note">{note}</p>
    {children}
  </section>
}

function ChartData({ title, columns, rows, row }: {
  title: string, columns: string[], rows: number, row: (index: number) => string[]
}) {
  const [expanded, setExpanded] = useState(false)
  return <details className="stats-data" onToggle={event => setExpanded(event.currentTarget.open)}>
    <summary>View data</summary>
    {expanded && <table>
      <caption className="visually-hidden">{title}</caption>
      <thead><tr>{columns.map(column => <th key={column} scope="col">{column}</th>)}</tr></thead>
      <tbody>{Array.from({ length: rows }, (_, index) => {
        const [date, ...values] = row(index)
        return <tr key={index}><th scope="row">{date}</th>{values.map((value, cell) => <td key={cell}>{value}</td>)}</tr>
      })}</tbody>
    </table>}
  </details>
}

function MonthlyTrend({ months, missing, fuelLabel }: {
  months: Stats['months'], missing: string[], fuelLabel: string
}) {
  const monthId = useId()
  const [selection, setSelection] = useState<string>()
  const selected = months.findIndex(point => point.date === selection)
  const index = selected < 0 ? months.length - 1 : selected
  const labels = months.map(point => month.format(new Date(point.date)))
  const fuelMissing = missing.includes('Fuel')
  const otherUnavailable = nonFuelTypes.every(type => missing.includes(type))
  const otherPartial = !otherUnavailable && nonFuelTypes.some(type => missing.includes(type))
  const series = [
    { kind: 'fuel', values: months.map(point => fuelMissing ? null : point.fuel) },
    { kind: 'other', values: months.map(point => otherUnavailable ? null : point.other) }
  ] as const
  const fuelAt = (i: number) => fuelMissing ? unavailable : money(months[i].fuel)
  const otherAt = (i: number) => otherUnavailable ? unavailable : money(months[i].other)
  const otherLabel = otherPartial ? 'Other (partial)' : 'Other'

  return <section className="panel-card" aria-label="Cost trends">
    <h2>Cost trends</h2>
    <StatisticsChart title="Monthly spending chart" labels={labels} series={series} selected={index} axis="Monthly cost in euros"
      onSelect={i => setSelection(months[i].date)} formatAxis={value => axisMoney.format(value / 100)} zeroBased
      describe={i => `${labels[i]}, ${fuelLabel} ${fuelAt(i)}, ${otherLabel} ${otherAt(i)}`}/>
    <div className="stats-month">
      <label htmlFor={monthId}>Month</label>
      <select id={monthId} value={months[index].date} onChange={event => {
        playHaptic('selection')
        setSelection(event.target.value)
      }}>
        {months.map((point, i) => <option value={point.date} key={point.date}>{labels[i]}</option>)}
      </select>
    </div>
    <dl className="stats-detail" aria-live="polite">
      <div><dt className="stats-legend stats-fuel">{fuelLabel}</dt><dd>{fuelAt(index)}</dd></div>
      <div><dt className="stats-legend stats-other">{otherLabel}</dt><dd>{otherAt(index)}</dd></div>
    </dl>
    <ChartData title="Monthly spending" columns={['Month', fuelLabel, otherLabel]} rows={months.length}
      row={i => [labels[i], fuelAt(i), otherAt(i)]}/>
  </section>
}

function Spending({ stats, missing, vehicle }: { stats: Stats, missing: string[], vehicle: Vehicle }) {
  const unit = odometerUnit(vehicle)
  const fuelLabel = vehicle.isElectric ? 'Charging' : 'Fuel'
  const maxCost = stats.breakdown.reduce((max, { cents }) => Math.max(max, Math.abs(cents)), 0)
  return <>
    <Insight title={`Cost per ${unit}`} value={stats.costPerUnit === null ? unavailable : `${money(stats.costPerUnit)}/${unit}`}
      note={missing.length ? 'Based on available expenses and recorded readings' : 'Based on recorded expenses and the odometer range'}/>
    {stats.breakdown.length > 0 && <section className="panel-card" aria-label="Expense breakdown">
      <h2>Expense breakdown</h2>
      <ul className="stats-breakdown">
        {stats.breakdown.map(({ name, cents, share }) => <li key={name} data-category={name}>
          <div><span className="stats-legend">{name === 'Fuel' ? fuelLabel : name}</span>
            <span><small>{percent.format(share)}</small> {money(cents)}</span></div>
          <span className="stats-bar" aria-hidden="true"><span style={{ width: `${Math.abs(cents) / maxCost * 100}%` }}/></span>
        </li>)}
      </ul>
    </section>}
    {stats.months.length > 0 && <MonthlyTrend months={stats.months} missing={missing} fuelLabel={fuelLabel}/>}
    <p className="panel-card stats-footnote">Monthly average{missing.length > 0 && ' (partial)'}
      <strong>{money(stats.monthlyAverage)}</strong></p>
  </>
}

function ReadingTrend({ title, points, unit, format, summary }: {
  title: string, points: Point[], unit: string, format: Intl.NumberFormat, summary?: { label: string, value: number }[]
}) {
  const [selection, setSelection] = useState<number | null>(null)
  const selected = selection === null ? null : Math.min(selection, points.length - 1)
  const current = selected === null ? null : points[selected]
  const exact = (value: number) => `${format.format(value)} ${unit}`
  return <section className="panel-card" aria-label={title}>
    <h2>{title}</h2>
    <StatisticsChart title={`${title} chart`} labels={points.map(point => shortDate.format(new Date(point.date)))}
      series={[{ kind: summary ? 'fuel' : 'other', values: points.map(point => point.value) }]}
      selected={selected} onSelect={setSelection} formatAxis={value => format.format(value)}
      axis={`${title} in ${unit}`} dates={points.map(point => Date.parse(point.date))}
      describe={i => `${fullDate.format(new Date(points[i].date))}, ${exact(points[i].value)}`}/>
    <p className="stats-chart-reading" aria-live="polite">{current
      ? <><time dateTime={current.date}>{fullDate.format(new Date(current.date))}</time> <strong>{exact(current.value)}</strong></>
      : 'Tap or drag the chart, or use the arrow keys.'}</p>
    {summary && <dl className="stats-detail stats-benchmarks">
      {summary.map(({ label, value }) => <div key={label}><dt>{label}</dt>
        <dd>{format.format(value)} <small>{unit}</small></dd></div>)}
    </dl>}
    <ChartData title={title} columns={['Date', `Reading (${unit})`]} rows={points.length}
      row={i => [fullDate.format(new Date(points[i].date)), format.format(points[i].value)]}/>
  </section>
}

function Fuel({ stats, vehicle, missing }: { stats: Stats, vehicle: Vehicle, missing: boolean }) {
  const unit = consumptionUnit(vehicle)
  const fills = vehicle.isElectric ? 'charges' : 'fill-ups'
  const title = vehicle.isElectric ? 'Energy consumption' : 'Fuel consumption'
  const points = missing ? [] : stats.consumption
  const values = points.map(point => point.value)
  const avg = values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null
  const latest = points.at(-1)
  const previous = points.at(-2)
  const change = latest && previous ? latest.value - previous.value : null
  const exact = (value: number) => `${decimal.format(value)} ${unit}`

  return <>
    <Insight title={title} value={avg === null ? unavailable : exact(avg)}
      note={missing ? 'Consumption data unavailable' : `Average across recorded ${fills}`}>
      {latest && <p>Latest {exact(latest.value)}{change !== null && (decimal.format(Math.abs(change)) === decimal.format(0)
        ? ` · Same as previous ${vehicle.isElectric ? 'charge' : 'fill-up'}`
        : ` · ${exact(Math.abs(change))} ${change < 0 ? 'lower' : 'higher'} than previous ${vehicle.isElectric ? 'charge' : 'fill-up'}`)}</p>}
      {!latest && !missing && <p className="stats-note">Consumption needs consecutive full {fills}.</p>}
    </Insight>
    {points.length >= 2 && avg !== null && <ReadingTrend title={vehicle.isElectric ? 'Energy consumption trend' : 'Fuel economy'}
      points={points} unit={unit} format={decimal}
      summary={[
        { label: 'Best', value: values.reduce((best, value) => Math.min(best, value)) },
        { label: 'Average', value: avg },
        { label: 'Worst', value: values.reduce((worst, value) => Math.max(worst, value)) }
      ]}/>}
    <p className="panel-card stats-footnote">{vehicle.isElectric ? 'Charging spending' : 'Fuel spending'}
      <strong>{missing ? unavailable : money(stats.fuel)}</strong></p>
  </>
}

function Mileage({ stats, vehicle, partial }: { stats: Stats, vehicle: Vehicle, partial: boolean }) {
  const unit = odometerUnit(vehicle)
  return <>
    <Insight title={vehicle.useHours ? 'Hours recorded' : 'Distance driven'}
      value={stats.distance === null ? unavailable : `${number.format(stats.distance)} ${unit}`}
      note={vehicle.useHours ? 'Range between recorded hour readings' : 'Distance between recorded odometer readings in this period'}/>
    {stats.odometer.length >= 2 && <ReadingTrend title={vehicle.useHours ? 'Hours trend' : 'Odometer'}
      points={stats.odometer} unit={unit} format={number}/>}
    <p className="panel-card stats-footnote">Recorded expenses{partial && ' (partial)'} <strong>{number.format(stats.count)}</strong></p>
  </>
}

export function Statistics({ vehicle, expenses }: { vehicle: Vehicle, expenses: ReturnType<typeof useExpenseHistory> }) {
  const [period, setPeriod] = useState<Period>('12mo')
  const [section, setSection] = useState<typeof sections[number]>('Spending')
  const { history, error, refresh, loading } = expenses
  const today = todayDate()
  const stats = useMemo(() => history && calculateStatistics(history.rows, period, today, vehicle.useHours ? 1 : 100),
    [history, period, today, vehicle.useHours])
  const missing = history?.missing ?? []
  const swipe = useSheetSwipe(() => {
    playHaptic('impact')
    refresh()
  }, () => window.scrollY <= 0 && !loading)
  const difference = stats?.comparison ? stats.total - stats.comparison.previous : 0

  return <div className="stats-content" {...swipe}>
    <SegmentedControl label="Time period" options={periods} value={period} select={setPeriod}/>
    {loading && (history ? <p role="status" className="visually-hidden">Refreshing statistics…</p>
      : <LoadingRows label="Loading statistics…" count={2}/>)}
    {error && <p role="alert" className="panel-card">Could not load statistics. <button className="secondary" onClick={refresh}>Retry</button></p>}
    {stats && !error && <>
      <Insight title="Total spending" value={money(stats.total)}
        note={missing.length ? 'Partial total' : period === 'All' ? 'Lifetime spending' : 'Total spent in this period'}>
        {missing.length > 0 && <p role="alert">Missing categories: {missing.join(', ')}. <button className="secondary"
          disabled={loading} onClick={refresh}>Retry</button></p>}
        {stats.comparison && missing.length === 0 && <>
          <p>{difference === 0 ? 'Same spending as the previous period'
            : `${money(Math.abs(difference))} ${difference < 0 ? 'less' : 'more'} than the previous period`}</p>
          <p className="stats-note">Compared with {fullDate.formatRange(new Date(stats.comparison.previousStart), new Date(stats.comparison.previousEnd))}</p>
        </>}
      </Insight>
      <SegmentedControl label="Statistics section" options={sections} value={section} select={setSection} renderLabel={option =>
        option === 'Fuel' && vehicle.isElectric ? 'Charging' : option === 'Mileage' && vehicle.useHours ? 'Hours' : option}/>
      {stats.count === 0 && <p className="stats-note">{missing.length ? 'No expenses in the available categories.' : 'No expenses in this period.'}</p>}
      {section === 'Spending' && <Spending key={period} stats={stats} vehicle={vehicle} missing={missing}/>}
      {section === 'Fuel' && <Fuel key={period} stats={stats} vehicle={vehicle} missing={missing.includes('Fuel')}/>}
      {section === 'Mileage' && <Mileage key={period} stats={stats} vehicle={vehicle} partial={missing.length > 0}/>}
    </>}
  </div>
}
