import { useEffect, useRef, useState } from 'react'
import { useLocation } from 'react-router-dom'
import { expenseKey, formatExpenseAmount, numberValue, upstreamExpensePath, type LoadedExpense } from './expenseHistory'
import { Icon } from './Icon'
import { playHaptic } from './haptics'
import { usePanelSheet } from './usePanelSheet'
import { odometerUnit, type Vehicle } from './vehicles'

const expenseIcons = { Fuel: 'fuel', Service: 'tool', Repair: 'repair', Upgrade: 'upgrade', Tax: 'receipt' } as const

const reading = new Intl.NumberFormat()
const shortDate = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short', timeZone: 'UTC' })
const longDate = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })

function expenseDate(row: LoadedExpense, formatter: Intl.DateTimeFormat) {
  return row.calendarDate ? formatter.format(new Date(row.calendarDate)) : row.date || 'Unknown date'
}

function activityKey(row: LoadedExpense) {
  return row.activityId ?? expenseKey(row)
}

export type EditExpense = (row: LoadedExpense, trigger: HTMLButtonElement) => void

function ExpenseDetail({ row, vehicle, unit, close, edit, editInLubeLogger }: {
  row: LoadedExpense, vehicle: Vehicle, unit: string, close: () => void, edit?: () => void, editInLubeLogger: boolean
}) {
  const { dialog, swipe, dismiss } = usePanelSheet(() => {
    playHaptic('impact')
    dismiss(close)
  })
  const odometer = numberValue(row.odometer)
  const category = vehicle.isElectric && row.type === 'Fuel' ? 'Charging' : row.type
  useEffect(() => {
    const sheet = dialog.current!
    sheet.showModal()
    return () => sheet.close()
  }, [])
  return <dialog className="panel-dialog expense-detail" ref={dialog} aria-labelledby="expense-detail-title" onCancel={event => {
    event.preventDefault()
    dismiss(close)
  }}>
    <header className="sheet-swipe-area" {...swipe}><h2 id="expense-detail-title">{row.description && row.description !== row.type ? row.description : category}</h2>
      <button type="button" className="secondary" onClick={() => dismiss(close)}>Close</button>
    </header>
    <p>{category} · {expenseDate(row, longDate)}</p>
    {row.syncStatus && <p className="home-note" role="status">{row.syncStatus}</p>}
    <p><strong>{formatExpenseAmount(row.cents)}</strong>{odometer !== null && <> · {reading.format(odometer)} {unit}</>}</p>
    {row.notes && <p className="expense-notes">{row.notes}</p>}
    {edit && <button type="button" onClick={edit}>Edit expense</button>}
    {editInLubeLogger && <>
      <p className="home-note">LubeLogger has the original energy and charge levels for this entry. Find it by date and cost in the vehicle’s fuel records.</p>
      <a href={upstreamExpensePath(vehicle.id, row.type)} target="_blank" rel="noopener noreferrer">Edit in LubeLogger</a>
    </>}
  </dialog>
}

export function ExpenseActivity({ rows, detailRows, vehicle, showNotes = false, editExpense }: {
  rows: LoadedExpense[]
  detailRows: LoadedExpense[]
  vehicle: Vehicle
  showNotes?: boolean
  editExpense?: EditExpense
}) {
  const { key } = useLocation()
  const unit = odometerUnit(vehicle)
  const list = useRef<HTMLUListElement>(null)
  const [selected, setSelected] = useState<{ row: LoadedExpense, trigger: HTMLButtonElement } | null>(null)
  const selectedRow = selected && (rows.find(row => activityKey(row) === activityKey(selected.row))
    ?? detailRows.find(row => activityKey(row) === activityKey(selected.row))
    ?? (selected.row.syncStatus ? null : selected.row))
  const canEdit = editExpense && selectedRow?.version && /^[1-9]\d*$/.test(String(selectedRow.id)) &&
    !selectedRow.syncStatus && !selectedRow.pendingConfirmation
  const editInLubeLogger = Boolean(canEdit && selectedRow.type === 'Fuel' && vehicle.isElectric !== false)
  useEffect(() => setSelected(null), [key])
  useEffect(() => {
    if (selected && !selectedRow) {
      setSelected(null)
      list.current?.focus({ preventScroll: true })
    }
  }, [selected, selectedRow])

  function closeDetail() {
    if (!selected) return
    const { trigger } = selected
    setSelected(null)
    requestAnimationFrame(() => (trigger.isConnected ? trigger : list.current)?.focus({ preventScroll: true }))
  }
  return <>
    <ul className="expense-activity" ref={list} tabIndex={-1}>{rows.map(row => {
      const odometer = numberValue(row.odometer)
      const icon = expenseIcons[row.type as keyof typeof expenseIcons] ?? 'receipt'
      const charging = vehicle.isElectric && row.type === 'Fuel'
      return <li key={activityKey(row)}><button type="button" onClick={event => setSelected({ row, trigger: event.currentTarget })}>
        <span className={`expense-icon expense-icon-${row.type.toLowerCase()}`}><Icon name={icon}/></span>
        <span className="expense-copy">
          <strong>{charging && (!row.description || row.description === 'Fuel') ? 'Charging' : row.description || row.type}</strong>
          <small>{(row.syncStatus || row.pendingConfirmation) && <><span>{row.syncStatus ?? 'Upload unconfirmed'}</span> · </>}
          {expenseDate(row, showNotes ? longDate : shortDate)}{odometer !== null && ` · ${reading.format(odometer)} ${unit}`}</small>
          {showNotes && row.notes && <span className="expense-notes">{row.notes}</span>}
        </span>
        <strong className="expense-cost">{formatExpenseAmount(row.cents)}</strong><Icon name="chevron"/>
      </button></li>
    })}</ul>
    {selectedRow && <ExpenseDetail row={selectedRow} vehicle={vehicle} unit={unit} close={closeDetail} editInLubeLogger={editInLubeLogger}
      edit={canEdit && !editInLubeLogger ? () => {
          setSelected(null)
          editExpense(selectedRow, selected.trigger)
        } : undefined}/>}
  </>
}
