import { Link, useLocation, useNavigationType } from 'react-router-dom'
import { useLayoutEffect, useState } from 'react'
import { Icon } from './Icon'
import { LoadingRows } from './LoadingRows'
import { ExpenseActivity, type EditExpense } from './ExpenseActivity'
import { playHaptic } from './haptics'
import type { Vehicle } from './vehicles'
import { calendarDate, formatExpenseAmount, types, useExpenseHistory, type LoadedExpense } from './expenseHistory'

const monthName = new Intl.DateTimeFormat(undefined, { month: 'long', year: 'numeric', timeZone: 'UTC' })

export function Expenses({ vehicle, expenses, search, detailRows, editExpense }: {
  vehicle: Vehicle, expenses: ReturnType<typeof useExpenseHistory>, search: string, detailRows: LoadedExpense[]
  editExpense?: EditExpense
}) {
  const { history, error, refresh } = expenses
  const params = new URLSearchParams(search)
  const monthToDate = calendarDate(params.get('through') ?? '')
  const [category, setCategory] = useState('All')
  const { key, state } = useLocation()
  const resetCategory = useNavigationType() === 'PUSH' && state?.resetExpenseCategory === true
  useLayoutEffect(() => {
    if (resetCategory) setCategory('All')
  }, [key, resetCategory])
  const all = category === 'All'
  const unavailable = history?.missing.filter(type => all || type === category) ?? []
  const rows = history?.rows.filter(row => (all || row.type === category)
    && (!monthToDate || (row.calendarDate.startsWith(monthToDate.slice(0, 7)) && row.calendarDate <= monthToDate)))

  function chooseCategory(next: string) {
    if (next !== category) playHaptic('selection')
    setCategory(next)
  }

  return <div className="expenses-content">
      <div className="expense-filters panel-card">
        <label className="expense-category">
          <span>Category</span>
          <span className="expense-category-value" key={category} aria-hidden="true">{category}<Icon name="chevron"/></span>
          <select data-expense-return-focus value={category} onChange={event => chooseCategory(event.target.value)}>
            {['All', ...types].map(type => <option key={type}>{type}</option>)}
          </select>
        </label>
        {monthToDate && <p>This month to date · <Link to={`/vehicles/${vehicle.id}/expenses`}>Show all dates</Link></p>}
      </div>
      {(error || unavailable.length > 0) && <p role="alert">Could not load {error ? 'all' : unavailable.join(', ')} expenses. <button className="secondary" onClick={refresh}>Retry</button></p>}
      {(!error || Boolean(rows?.length)) && (!rows ? <LoadingRows label="Loading expenses…"/> :
        !all && unavailable.length && !rows.length ? null :
        rows.length ? <ExpenseList rows={rows} detailRows={detailRows} partial={unavailable.length > 0}
          vehicle={vehicle} editExpense={editExpense}/> :
        all ? <p>{unavailable.length ? 'No entries in the available categories.' : monthToDate ? 'No expenses so far this month.' : 'No expenses yet.'}</p> :
        <div className="panel-card expense-empty"><p>No {category.toLowerCase()} expenses yet.</p>
          <button onClick={() => chooseCategory('All')}>Show all expenses</button>
        </div>)}
    </div>
}

function ExpenseList({ rows, detailRows, partial, vehicle, editExpense }: {
  rows: LoadedExpense[], detailRows: LoadedExpense[], partial: boolean, vehicle: Vehicle, editExpense?: EditExpense
}) {
  const sections = new Map<string, { entries: LoadedExpense[], cents: number }>()
  for (const row of rows) {
    const month = row.calendarDate.slice(0, 7)
    const section = sections.get(month) ?? { entries: [], cents: 0 }
    section.entries.push(row)
    if (!row.pendingConfirmation && !row.syncStatus) section.cents += row.cents
    sections.set(month, section)
  }
  return <>{Array.from(sections, ([month, { entries, cents }]) => <section className="expense-section" key={month}>
    <h3><span>{month ? monthName.format(new Date(month + '-01')) : 'Unknown date'}</span>{' '}
      <span className="expense-total">{partial || entries.some(row => row.pendingConfirmation || row.syncStatus) ? 'Partial total' : 'Total'} {formatExpenseAmount(cents)}</span>
    </h3>
    <ExpenseActivity rows={entries} detailRows={detailRows} vehicle={vehicle} showNotes editExpense={editExpense}/>
  </section>)}</>
}
