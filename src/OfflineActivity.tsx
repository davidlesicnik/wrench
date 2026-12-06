import { useLayoutEffect, useState } from 'react'
import { useLocation } from 'react-router-dom'
import { formatExpenseAmount, upstreamExpensePath } from './expenseHistory'
import { entryName, entryStatus, type Draft, type Entry, type OfflineEntries } from './offlineEntries'
import { ExpenseForm } from './ExpenseForm'
import { ConfirmAction, ReminderEditor } from './MaintenanceForms'
import type { MaintenanceData } from './maintenanceData'
import { odometerUnit, type Vehicle } from './vehicles'

type Action = { entry: Entry, mode: 'edit' | 'remove' | 'retry' }
const date = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeZone: 'UTC' })

function displayDate(value: string) {
  const parsed = new Date(value)
  return Number.isNaN(parsed.getTime()) ? value : date.format(parsed)
}

function rejectionText(status?: number) {
  if (status === 401 || status === 403) return 'Ask the garage administrator to check LubeLogger write access before retrying.'
  if (status === 413) return 'This entry is too large to upload. Shorten the notes and try again.'
  return 'Check the entry for invalid values before retrying.'
}

export function OfflineActivity({ data, kind, vehicle, maintenance }: {
  data: OfflineEntries, kind: Draft['kind'], vehicle: Vehicle, maintenance: MaintenanceData
}) {
  const [action, setAction] = useState<Action | null>(null)
  const [error, setError] = useState('')
  const { key } = useLocation()
  useLayoutEffect(() => { setAction(null); setError('') }, [key])
  const entries = data.entries.filter(entry => entry.kind === kind)
  if (!entries.length && !action) return null
  const close = () => setAction(null)
  const unit = odometerUnit(vehicle)

  function choose(entry: Entry, mode: Action['mode'], trigger: HTMLButtonElement) {
    trigger.focus({ preventScroll: true })
    setError('')
    setAction({ entry, mode })
  }

  const needsReview = entries.some(entry => entry.phase === 'review' || entry.phase === 'rejected')
  const items = entries.map(entry => <article key={entry.id}>
      <div className="maintenance-work-heading">
        <strong>{entryName(entry)}</strong>
        <span className="maintenance-work-status" role="status"
          data-status={entry.phase === 'review' || entry.phase === 'rejected' ? 'review'
            : entry.phase === 'saved' ? 'synced' : entry.phase === 'sending' ? 'syncing' : 'saved'}>{entryStatus[entry.phase]}</span>
      </div>
      <p className="home-note">{entry.kind === 'expenses' ?
        `${vehicle.isElectric && entry.body.type === 'Fuel' ? 'Charging' : entry.body.type} · ${formatExpenseAmount(Math.round(Number(entry.body.cost) * 100))} · ${displayDate(String(entry.body.date))}` :
        [entry.body.target.dueDate && displayDate(entry.body.target.dueDate), entry.body.target.dueOdometer === null ? null :
          `Target ${entry.body.target.dueOdometer.toLocaleString()} ${unit}`].filter(Boolean).join(' · ')}</p>
      {entry.phase === 'review' && <p>Check for this entry in LubeLogger before retrying. The previous upload may have succeeded.</p>}
      {entry.phase === 'rejected' && <p>{rejectionText(entry.rejection)}</p>}
      <div className="maintenance-actions">
        {entry.phase === 'queued' && <button className="secondary" disabled={!navigator.onLine} onClick={() => void data.sync()}>Sync now</button>}
        {entry.phase === 'rejected' && <button className="secondary" onClick={event => choose(entry, 'edit', event.currentTarget)}>Edit and retry</button>}
        {entry.phase === 'review' && <>
          <a className="action-link" href={entry.kind === 'expenses' ? upstreamExpensePath(vehicle.id, String(entry.body.type))
            : `/api/manage-lubelogger/vehicles/${vehicle.id}/reminder`} target="_blank" rel="noopener noreferrer">Open LubeLogger</a>
          <button className="secondary" onClick={event => choose(entry, 'retry', event.currentTarget)}>Retry upload</button>
        </>}
        {['queued', 'review', 'rejected'].includes(entry.phase) &&
          <button className="secondary maintenance-destructive" onClick={event => choose(entry, 'remove', event.currentTarget)}>Remove from queue</button>}
        {entry.kind === 'expenses' && entry.phase === 'saved' &&
          <button className="secondary" onClick={() => void data.resolve(entry, false).catch(() => setError('Could not update the device queue. Try again.'))}>Dismiss synced entry</button>}
      </div>
    </article>)
  return <>
    {entries.length > 0 && <section className="panel-card maintenance-work" aria-label="Offline activity">
      {error && <p role="alert">{error}</p>}
      {kind === 'expenses' && !needsReview ? <details className="expense-sync">
        <summary>Expense sync</summary>{items}
      </details> : items}
    </section>}
    {action?.mode === 'edit' && (action.entry.kind === 'expenses'
      ? <ExpenseForm unit={unit} electric={vehicle.isElectric} queued={action.entry} close={close} saved={close}
        enqueue={body => data.replaceRejected(action.entry, { kind: 'expenses', body })}/>
      : <ReminderEditor unit={unit} data={maintenance} close={close} mode="edit" local draftId={`queue-${action.entry.id}`}
        initial={action.entry.body.target} saved={target => data.replaceRejected(action.entry, { kind: 'reminders', body: { target } })}/>)}
    {action?.mode === 'remove' && <ConfirmAction title="Remove queued entry?" action="Remove from queue" close={close} destructive
      message={action.entry.phase === 'review' ? 'This removes the copy on this device. Check LubeLogger for any copy that may have uploaded.' : 'This removes the only saved copy of this entry from this device.'}
      run={() => data.resolve(action.entry, false)}/>}
    {action?.mode === 'retry' && <ConfirmAction title="Retry upload?" action="Retry upload" close={close}
      message="Retry only if you checked LubeLogger and the entry is missing. Otherwise you could create a duplicate."
      run={() => data.resolve(action.entry, true)}/>}
  </>
}
