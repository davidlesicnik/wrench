import { SegmentedControl } from './SegmentedControl'
import { useEffect, useId, useLayoutEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { todayDate } from './expenseHistory'
import { datePreset, whole, type Metric, type Reminder, type ReminderValues } from './reminders'
import { usePanelSheet } from './usePanelSheet'
import { playHaptic } from './haptics'
import { ExpenseForm } from './ExpenseForm'
import type { MaintenanceData, Service } from './maintenanceData'
import { useSessionDraft } from './editorDraft'

type FinishSheet = (afterClose?: () => void) => void

export function MaintenanceSheet({ title, children, close, canDismiss, editor, hideClose = false }: {
  title: string, children: ReactNode | ((finish: FinishSheet) => ReactNode), close: () => void, canDismiss?: () => boolean
  editor?: { save: ReactNode, discard: boolean, busy: boolean }
  hideClose?: boolean
}) {
  const { dialog, swipe, dismiss, isClosing } = usePanelSheet(requestClose, editor ? '.editor-fields' : undefined)
  const finish: FinishSheet = (afterClose = close) => dismiss(afterClose)
  function requestClose() {
    if (!isClosing() && (canDismiss?.() ?? true)) finish()
  }
  useEffect(() => {
    const sheet = dialog.current!
    const trigger = document.activeElement as HTMLElement | null
    sheet.showModal()
    return () => {
      sheet.close()
      if (trigger?.isConnected && !document.querySelector('dialog[open]')) trigger.focus({ preventScroll: true })
    }
  }, [])
  return <dialog ref={dialog} className={`panel-dialog maintenance-sheet${editor ? ' editor-sheet reminder-editor' : ''}`}
    aria-label={editor?.discard ? 'Discard changes?' : title}
    onKeyDownCapture={event => { if (isClosing()) event.preventDefault() }}
    onCancel={event => {
      event.preventDefault()
      requestClose()
    }}>
    {editor ? <header className="editor-bar sheet-swipe-area" hidden={editor.discard} {...swipe}>
      <button type="button" className="secondary" disabled={editor.busy} onClick={requestClose}>Cancel</button>
      <h2>{title}</h2>{editor.save}
    </header> : <header className="maintenance-sheet-header sheet-swipe-area" {...swipe}>
      <h2>{title}</h2>{!hideClose && <button className="secondary" onClick={requestClose}>Close</button>}
    </header>}
    {typeof children === 'function' ? children(finish) : children}
  </dialog>
}

export function ConfirmAction({ title, message, action, close, run, destructive = false }: {
  title: string, message: string, action: string, close: () => void, run: () => Promise<void>, destructive?: boolean
}) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const sending = useRef(false)
  return <MaintenanceSheet title={title} close={close} canDismiss={() => !sending.current} hideClose>
    {finish => <div className="maintenance-sheet-body">
      <p>{message}</p>
      {error && <p role="alert">{error}</p>}
      <div className="discard-actions">
        <button className="secondary" autoFocus disabled={busy} onClick={() => finish()}>Cancel</button>
        <button className={destructive ? 'discard-button' : undefined} disabled={busy} onClick={async () => {
          if (sending.current) return
          sending.current = true
          setBusy(true)
          setError('')
          try { await run(); finish() }
          catch (cause) {
            setError(cause instanceof Error ? cause.message : 'Could not complete the action. Try again.')
            sending.current = false
            setBusy(false)
          }
        }}>{action}</button>
      </div>
    </div>}
  </MaintenanceSheet>
}

const metrics = ['Odometer', 'Date', 'Both'] as const

export function ReminderEditor({ initial: base, mode, unit, data, close, saved, onSaved, local = false, draftId }: {
  local?: boolean
  initial: ReminderValues, mode: 'add' | 'edit' | 'schedule', unit: string, data: MaintenanceData,
  close: () => void, saved: (target: ReminderValues) => Promise<void>, onSaved?: (target: ReminderValues) => void
  draftId?: string
}) {
  const [initial] = useState(base)
  const draft = useSessionDraft<{ metric: Metric, description: string, dueDate: string, odometer: string,
    notes: string, tags: string, exact: boolean, start: string, distance: string, startEdited: boolean }>(draftId ?? 'reminder')
  const restore = draft.initial
  const initialDate = mode === 'schedule' ? '' : initial.dueDate ?? todayDate()
  const initialReading = mode === 'schedule' ? '' : initial.dueOdometer?.toString() ?? ''
  const [metric, setMetric] = useState(restore?.metric ?? initial.metric)
  const [description, setDescription] = useState(restore?.description ?? initial.description)
  const [dueDate, setDate] = useState(restore?.dueDate ?? initialDate)
  const [odometer, setOdometer] = useState(restore?.odometer ?? initialReading)
  const [notes, setNotes] = useState(restore?.notes ?? initial.notes)
  const [tags, setTags] = useState(restore?.tags ?? initial.tags)
  const [exact, setExact] = useState(restore?.exact ?? (mode !== 'add'))
  const [start, setStart] = useState(restore?.start ?? '')
  const [distance, setDistance] = useState(restore?.distance ?? '')
  const [lookup, setLookup] = useState<'idle' | 'loading' | 'done' | 'unavailable'>('idle')
  const startEdited = useRef(restore?.startEdited ?? false)
  const [discard, setDiscard] = useState(false)
  const [error, setError] = useState('')
  const [uncertain, setUncertain] = useState(false)
  const [busy, setBusy] = useState(false)
  const saving = useRef(false)
  const formId = useId()
  const keepEditing = useRef<HTMLButtonElement>(null)
  const editFocus = useRef<HTMLElement | null>(null)
  const request = data.request

  useLayoutEffect(() => {
    if (discard) keepEditing.current?.focus()
    else if (editFocus.current) {
      editFocus.current.focus({ preventScroll: true })
      editFocus.current = null
    }
  }, [discard])
  useEffect(() => {
    if (mode !== 'add' || metric === 'Date' || lookup !== 'idle') return
    setLookup('loading')
    void request('odometer').then(value => {
      if (whole(String(value)) === null) throw new Error()
      if (!startEdited.current) setStart(String(value))
      setLookup('done')
    }).catch(() => setLookup('unavailable'))
  }, [lookup, metric, mode, request])

  const origin = whole(start)
  const interval = whole(distance)
  const targetReading = exact ? whole(odometer) : origin !== null && interval !== null && interval > 0
    ? whole(String(origin + interval)) : null
  const valid = description.trim() && (metric === 'Odometer' || dueDate >= '0002-01-01') &&
    (metric === 'Date' || targetReading !== null) && (exact || metric === 'Date' || lookup !== 'loading')
  const edited = exact !== (mode !== 'add') || description !== initial.description || metric !== initial.metric || notes !== initial.notes || tags !== initial.tags ||
    dueDate !== initialDate || odometer !== initialReading || !!distance || startEdited.current
  useLayoutEffect(() => {
    if (saving.current) return
    if (edited) draft.write({ metric, description, dueDate, odometer, notes, tags, exact, start, distance, startEdited: startEdited.current })
    else draft.clear()
  }, [edited, metric, description, dueDate, odometer, notes, tags, exact, start, distance])
  function canDismiss() {
    if (saving.current) return false
    if (discard) setDiscard(false)
    else if (edited && !uncertain) {
      const form = document.getElementById(formId)
      const focused = document.activeElement
      editFocus.current = focused instanceof HTMLElement && focused.closest('dialog') === form?.closest('dialog')
        ? focused : form?.querySelector('input') ?? null
      setDiscard(true)
    }
    else return true
    return false
  }

  async function submit(event: FormEvent, finish: FinishSheet) {
    event.preventDefault()
    if (saving.current || !valid || uncertain) return
    if (mode === 'add' && !local && !navigator.onLine) {
      setError('Connect to LubeLogger before creating a reminder.')
      return
    }
    saving.current = true
    setBusy(true)
    setError('')
    const target = { description: description.trim(), metric, dueDate: metric === 'Odometer' ? null : dueDate,
      dueOdometer: metric === 'Date' ? null : targetReading, notes: mode === 'add' ? notes.trim() : notes, tags: mode === 'add' ? tags.trim() : tags }
    try {
      await saved(target)
      draft.clear()
      playHaptic('success')
      finish(onSaved ? () => onSaved(target) : undefined)
    } catch (cause) {
      const status = (cause as { status?: number }).status
      if (mode === 'add' && !local && (!status || status >= 500)) {
        setUncertain(true)
        draft.clear()
        setError('Could not confirm the save. Check the calendar before adding it again.')
      } else setError(cause instanceof Error ? cause.message : 'Could not save the reminder.')
      saving.current = false
      setBusy(false)
    }
  }

  const retrying = draftId?.startsWith('queue-')
  const title = mode === 'add' ? 'New reminder' : retrying ? 'Edit queued reminder' : mode === 'edit' ? 'Edit reminder' : 'Reschedule reminder'
  const saveLabel = retrying ? 'Save and retry' : mode === 'add' && !local ? 'Save reminder' : 'Save on this device'
  return <MaintenanceSheet title={title} close={close} canDismiss={canDismiss} editor={{ discard, busy,
    save: <button form={formId} aria-label={saveLabel} disabled={!valid || busy || uncertain}>{busy ? 'Saving…' : retrying ? 'Save and retry' : 'Save'}</button>
  }}>
    {finish => <>{discard && <div className="discard-prompt">
      <h3>Discard changes?</h3>
      <p>Your changes will be lost.</p>
      <div className="discard-actions">
        <button className="secondary" ref={keepEditing} onClick={() => setDiscard(false)}>Keep editing</button>
        <button className="discard-button" onClick={() => { draft.clear(); finish() }}>Discard</button>
      </div>
    </div>}
    <form id={formId} hidden={discard} className="editor-fields" onSubmit={event => void submit(event, finish)}>
      {error && <p role="alert">{error}</p>}
      <fieldset disabled={busy || uncertain}>
        {mode !== 'schedule' && <div className="editor-field-group">
          <label>Reminder<input required value={description} onChange={event => setDescription(event.target.value)} placeholder="Oil change"/></label>
        </div>}
        <SegmentedControl label="Schedule" options={metrics} value={metric}
          select={setMetric} haptics={false} renderLabel={value => value === 'Odometer' ? (unit === 'h' ? 'Hours' : 'Mileage') : value}/>
        {metric !== 'Odometer' && <div className="editor-field-group">
          <label>Due date<input type="date" required value={dueDate} onChange={event => setDate(event.target.value)}/></label>
          {mode === 'add' && <div className="maintenance-actions">{[1, 12].map(months => <button type="button" className="secondary" key={months}
            onClick={() => setDate(datePreset(todayDate(), months))}>In 1 {months === 1 ? 'month' : 'year'}</button>)}</div>}
        </div>}
        {metric !== 'Date' && <div className="editor-field-group">
          <label>{exact ? `${unit === 'h' ? 'Operating hours' : 'Odometer'} target (${unit})` : `Remind me in (${unit})`}
            <input inputMode="numeric" required value={exact ? odometer : distance}
              onChange={event => (exact ? setOdometer : setDistance)(event.target.value)}/></label>
          {mode === 'add' && !exact && <>
            <div className="maintenance-actions">
              {(/^(h|hrs?|hours?)$/i.test(unit) ? [50, 100, 250] : [5000, 10000, 15000]).map(value =>
                <button key={value} type="button" className="secondary" aria-pressed={interval === value}
                  onClick={() => setDistance(String(value))}>{value.toLocaleString()} {unit}</button>)}
            </div>
            <label>Starting reading ({unit})<input inputMode="numeric" value={start}
              onChange={event => { startEdited.current = true; setStart(event.target.value) }}/></label>
            <p className="home-note">{lookup === 'loading' ? 'Getting the recorded odometer…' :
              lookup === 'unavailable' && !startEdited.current ? 'Recorded reading unavailable. Enter a starting reading.' :
              targetReading !== null ? `Reminder at ${targetReading.toLocaleString()} ${unit}` : `Enter a positive ${unit === 'h' ? 'number of hours' : 'distance'} to calculate the target.`}</p>
          </>}
          {mode === 'add' && <label className="maintenance-check"><input type="checkbox" checked={exact}
            onChange={event => setExact(event.target.checked)}/>{unit === 'h' ? 'At a specific number of hours' : 'At a specific odometer reading'}</label>}
        </div>}
        {metric === 'Both' && <p className="home-note">Whichever comes first</p>}
        {mode !== 'schedule' && <details className="editor-field-group" open={mode === 'edit' ? true : undefined}>
          <summary>Notes and tags</summary>
          <label>Notes<textarea value={notes} onChange={event => setNotes(event.target.value)}/></label>
          <label>Tags (space separated)<input value={tags} onChange={event => setTags(event.target.value)}/></label>
        </details>}
      </fieldset>
      {uncertain && <button type="button" onClick={() => { void data.refresh(); finish() }}>Check calendar</button>}
    </form></>}
  </MaintenanceSheet>
}

export function RecordService({ reminder, data, unit, close, saved }: {
  reminder: Reminder, data: MaintenanceData, unit: string, close: () => void, saved: (outcome: string) => void
}) {
  const restore = useSessionDraft<Record<string, string>>(`service-${reminder.id}`).initial
  const [action, setAction] = useState(restore?.reminderAction ?? 'unchanged')
  const [relative, setRelative] = useState(restore?.relative === 'on')
  const outcome = action === 'remove' ? 'The reminder will be removed after the service syncs.' :
    action === 'schedule' ? 'The new reminder schedule will sync after the service.' : 'The existing reminder stays as scheduled.'
  const nextTarget = reminder.metric === 'Date' ? 'Set next due date' : reminder.metric === 'Both' ? `Set next due date and ${unit === 'h' ? 'hours' : 'mileage'}` : `Set next ${unit === 'h' ? 'hours' : 'mileage'} target`
  return <ExpenseForm close={close} saved={() => saved(outcome)} unit={unit} linked={{
    id: reminder.id,
    description: reminder.description,
    outcome,
    fields: <>
      <fieldset className="maintenance-service-actions">
        <legend>After recording</legend>
        {[['unchanged', 'Keep current reminder'], ['schedule', nextTarget], ['remove', 'Remove reminder permanently']]
          .map(([value, label]) => <label key={value} className="maintenance-check"><input type="radio" name="reminderAction" value={value}
            checked={action === value} onChange={() => setAction(value)}/>{label}</label>)}
      </fieldset>
      {action === 'schedule' && <>
        {reminder.metric !== 'Odometer' && <label>Next due date<input type="date" name="nextDate" required/></label>}
        {reminder.metric !== 'Date' && <>
          <label className="maintenance-check"><input type="checkbox" checked={relative} name="relative"
            onChange={event => setRelative(event.target.checked)}/>{unit === 'h' ? 'Add hours to this service reading' : 'Add distance to service odometer'}</label>
          <label>{relative ? `${unit === 'h' ? 'Hours' : 'Distance'} after this service (${unit})` : `Next ${unit === 'h' ? 'operating hours' : 'odometer'} target (${unit})`}
            <input name="nextReading" inputMode="numeric" required/></label>
        </>}
      </>}
    </>,
    async submit(form) {
      const get = (name: string) => String(form.get(name) ?? '').trim()
      const service: Service = { date: get('date'), odometer: get('odometer'), cost: get('cost'),
        description: get('description'), notes: get('notes') }
      if (!service.description || whole(service.odometer) === null || !/^\d+(\.\d{1,2})?$/.test(service.cost)) {
        throw new Error('Enter a description, a whole-number odometer reading, and a valid cost.')
      }
      let target: ReminderValues | null | undefined
      if (action === 'remove') target = null
      if (action === 'schedule') {
        const next = whole(get('nextReading'))
        const dueOdometer = next !== null && relative ? whole(String(Number(service.odometer) + next)) : next
        const dueDate = get('nextDate') || null
        if ((reminder.metric !== 'Odometer' && (!dueDate || dueDate < '0002-01-01')) ||
            (reminder.metric !== 'Date' && (dueOdometer === null || (relative && next === 0)))) {
          throw new Error('Enter valid targets for the next reminder.')
        }
        target = { ...reminder, dueDate, dueOdometer }
      }
      await data.enqueue(reminder, target, service)
    }
  }}/>
}
