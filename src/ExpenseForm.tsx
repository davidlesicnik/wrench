import { useEffect, useLayoutEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { ExpenseChangedError, expenseCurrency, formatExpenseAmount, todayDate, types, type LoadedExpense } from './expenseHistory'
import { playHaptic } from './haptics'
import { Switch } from './Switch'
import type { ExpenseInput } from './offlineEntries'
import { usePanelSheet } from './usePanelSheet'
import { useSessionDraft } from './editorDraft'
import type { Owner } from './offlineAccess'
import { ownerHeaders } from './offlineAccess'

function formValues(data: FormData) {
  return JSON.stringify(Array.from(data))
}

export function ExpenseForm({ url, close, saved, linked, enqueue, unit, electric, edit, queued, owner }: {
  unit: string
  electric?: boolean
  owner?: Owner
  enqueue?: (body: ExpenseInput) => Promise<void>
  url?: string, close: () => void, saved: () => void,
  linked?: { id: number, description: string, outcome: string, fields: ReactNode, submit: (form: FormData) => Promise<void> }
  edit?: { row: LoadedExpense, latest?: LoadedExpense, refresh: () => void, submit: (changes: ExpenseInput, reviewed?: LoadedExpense) => Promise<void> }
  queued?: { id: string, body: ExpenseInput }
}) {
  const row = edit?.row
  const [type, setType] = useState(row?.type ?? (linked ? 'Service' : String(queued?.body.type ?? 'Fuel')))
  const id = row ? `expense-${row.type}-${row.id}` : linked ? `service-${linked.id}` : queued ? `queue-${queued.id}` : 'expense'
  const draft = useSessionDraft<Record<string, string | null>>(id)
  const restore = useRef(Boolean(draft.initial))
  const [removal, setRemoval] = useState<FormData | null>(null)
  const [error, setError] = useState('')
  const [fieldError, setFieldError] = useState<{ name: string, message: string }>()
  const [conflict, setConflict] = useState(false)
  const [reviewed, setReviewed] = useState<LoadedExpense>()
  const [busy, setBusy] = useState(false)
  const [confirmDiscard, setConfirmDiscard] = useState(false)
  const [uncertain, setUncertain] = useState(false)
  const sending = useRef(false)
  const form = useRef<HTMLFormElement>(null)
  const initialValues = useRef<FormData | null>(null)
  const previousFocus = useRef<HTMLElement | null>(null)
  const keepEditing = useRef<HTMLButtonElement>(null)
  const { dialog, swipe, dismiss, isClosing } = usePanelSheet(() => requestDismiss(true), '.editor-fields')

  useLayoutEffect(() => {
    const fields = form.current!
    initialValues.current ??= new FormData(fields)
    const values = draft.initial
    if (!restore.current || !values) return
    if (!row && !linked && values.type && values.type !== type && types.includes(values.type)) {
      setType(values.type)
      return
    }
    for (const input of fields.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('input[name], textarea[name]')) {
      if (!Object.hasOwn(values, input.name)) continue
      if (input instanceof HTMLInputElement && input.type === 'checkbox') input.checked = values[input.name] !== null
      else if (!(input instanceof HTMLInputElement && input.type === 'radio')) input.value = values[input.name] ?? ''
    }
    restore.current = false
  }, [type, draft.initial, linked, row])

  useEffect(() => {
    const sheet = dialog.current!
    sheet.showModal()
    return () => sheet.close()
  }, [])
  useLayoutEffect(() => {
    if (confirmDiscard) {
      keepEditing.current?.focus()
    } else if (previousFocus.current) {
      previousFocus.current.focus({ preventScroll: true })
      previousFocus.current = null
    }
  }, [confirmDiscard])
  useLayoutEffect(() => {
    if (fieldError) form.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus()
  }, [fieldError])

  function finish(callback: () => void, completeAfterRemoval = false) {
    draft.clear()
    dismiss(callback, completeAfterRemoval)
  }

  function requestDismiss(fromSwipe = false) {
    if (sending.current || confirmDiscard || isClosing()) return
    if (removal) { setRemoval(null); return }
    const fields = form.current!
    if (uncertain || (formValues(new FormData(fields)) === formValues(initialValues.current!)
      && !Array.from(fields.querySelectorAll('input')).some(input => input.validity.badInput))) {
      if (fromSwipe) playHaptic('impact')
      finish(close)
      return
    }

    previousFocus.current = fields.contains(document.activeElement)
      ? document.activeElement as HTMLElement
      : fields.querySelector('button')
    playHaptic('warning')
    setConfirmDiscard(true)
  }

  const today = todayDate()
  const costLabel = `Total cost (${expenseCurrency})`
  const fuelLabel = electric ? 'Energy added (kWh)' : 'Fuel consumed (L)'
  const descriptionLabel = unit === 'h' ? 'Operating hours (h)' : `Odometer (${unit})`
  const title = edit ? 'Edit expense' : linked ? 'Record service' : queued ? 'Edit queued expense' : 'Add expense'
  function reportSaveProblem(message: string, kind: 'error' | 'warning' = 'error') {
    if (dialog.current?.open) playHaptic(kind)
    setError(message)
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (sending.current || uncertain || conflict || isClosing()) return
    const data = new FormData(event.currentTarget)
    setFieldError(undefined)
    setError('')
    for (const input of event.currentTarget.querySelectorAll<HTMLInputElement>('input[name]')) {
      if (edit && data.get(input.name) === initialValues.current?.get(input.name) && !input.validity.badInput) continue
      const { name, value } = input
      const message = (name === 'odometer' && !input.validity.valueMissing && (!/^\d+$/.test(value) || Number(value) > 2147483647))
        ? (unit === 'h' ? 'Enter a valid, nonnegative number of operating hours.' : 'Enter a valid, nonnegative odometer reading.')
        : name === 'fuelConsumed' && !input.validity.valueMissing && Number(value) <= 0
          ? (electric ? 'Enter an energy amount greater than zero.' : 'Enter a fuel amount greater than zero.')
          : name === 'description' && !value.trim() ? 'Enter a description.'
          : name === 'endingSoc' && !input.validity.valueMissing && Number(value) <= Number(data.get('startingSoc'))
            ? 'Enter a charge level higher than the starting level.' : !input.validity.valid ? input.validationMessage : ''
      if (!message) continue
      if (['date', 'cost', 'odometer', 'description', 'fuelConsumed', 'startingSoc', 'endingSoc'].includes(name)) {
        setFieldError({ name, message })
      } else {
        reportSaveProblem(message)
        input.focus()
      }
      playHaptic('error')
      return
    }
    if (linked && data.get('reminderAction') === 'remove') { setRemoval(data); return }
    await send(data)
  }

  async function send(data: FormData) {
    if (sending.current || isClosing()) return
    const body = { ...Object.fromEntries(data), isFillToFull: data.has('isFillToFull'), missedFuelUp: data.has('missedFuelUp'), isRecurring: data.has('isRecurring') }
    sending.current = true
    setBusy(true)
    setError('')
    try {
      if (edit) {
        const initial = initialValues.current!
        const changes: ExpenseInput = Object.fromEntries([...data].filter(([field, value]) => value !== initial.get(field)))
        for (const flag of ['isFillToFull', 'missedFuelUp']) {
          if (data.has(flag) !== initial.has(flag)) changes[flag] = data.has(flag)
          else delete changes[flag]
        }
        if (!Object.keys(changes).length) { finish(close); return }
        await edit.submit(changes, reviewed)
        finish(saved, true)
        return
      }
      if (linked) { await linked.submit(data); finish(saved, true); return }
      if (enqueue) { await enqueue(body); finish(saved, true); return }
      const response = await fetch(url!, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(owner ? ownerHeaders(owner) : {}) }, body: JSON.stringify(body) })
      if (response.ok) { finish(saved, true); return }
      if (response.headers.has('X-Wrench-Auth') || response.status === 412) {
        reportSaveProblem('Your sign-in could not be verified. Your draft is still here. Try again after signing in.')
        window.dispatchEvent(new Event('wrench-check-access'))
        return
      }
      if ([401, 403].includes(response.status)) {
        reportSaveProblem('The configured key needs permission to add expenses.')
        return
      }
      if ([400, 413, 422].includes(response.status)) {
        reportSaveProblem('The expense was rejected. Check the fields and try again.')
        return
      }
      throw new Error()
    } catch (cause) {
      if (cause instanceof ExpenseChangedError) setConflict(true)
      if (edit || linked || enqueue) { reportSaveProblem(cause instanceof Error ? cause.message : 'Could not save on this device.'); return }
      setUncertain(true)
      draft.clear()
      reportSaveProblem('Save could not be confirmed. Check the expense list before entering it again.', 'warning')
    } finally {
      sending.current = false
      setBusy(false)
    }
  }
  function fieldState(name: string) {
    return fieldError?.name === name ? { 'aria-invalid': true, 'aria-describedby': 'expense-field-error' } : {}
  }
  function fieldMessage(name: string) {
    return fieldError?.name === name && <p className="field-error" id="expense-field-error" role="alert">{fieldError.message}</p>
  }
  const queuedValue = (name: string) => queued ? String(queued.body[name] ?? '') : undefined
  return <dialog ref={dialog} className="panel-dialog editor-sheet expense-editor"
    aria-labelledby={confirmDiscard || removal ? 'discard-title' : 'expense-title'} onCancel={event => {
      event.preventDefault()
      if (isClosing()) return
      if (removal) setRemoval(null)
      else if (confirmDiscard) setConfirmDiscard(false)
      else requestDismiss()
    }}>
  <form ref={form} hidden={confirmDiscard || removal !== null} noValidate onSubmit={submit} onChange={event => {
    if (event.target instanceof HTMLInputElement || event.target instanceof HTMLSelectElement || event.target instanceof HTMLTextAreaElement) {
      if (event.target.name === fieldError?.name) setFieldError(undefined)
    }
    const fields = event.currentTarget
    queueMicrotask(() => {
      if (!fields.isConnected || sending.current) return
      const data = new FormData(fields)
      if (formValues(data) === formValues(initialValues.current!)) draft.clear()
      else {
        const values: Record<string, string | null> = Object.fromEntries(Array.from(data, ([key, value]) => [key, String(value)]))
        for (const check of fields.querySelectorAll<HTMLInputElement>('input[type="checkbox"][name]')) {
          if (!check.checked) values[check.name] = null
        }
        if (row) {
          for (const name of Object.keys(values)) {
            if (values[name] === initialValues.current!.get(name)) delete values[name]
          }
        }
        draft.write(values)
      }
    })
  }}>
    <header className="editor-bar sheet-swipe-area" {...swipe}>
      <button className="secondary" type="button" autoFocus disabled={busy} onClick={() => requestDismiss()}>{uncertain ? 'Close' : 'Cancel'}</button>
      <h2 id="expense-title">{title}</h2>
      <button aria-label={edit ? 'Save changes' : queued ? 'Save and retry' : linked || enqueue ? 'Save on this device' : 'Save expense'} disabled={busy || uncertain || conflict}>{busy ? 'Saving…' : queued ? 'Save and retry' : 'Save'}</button>
    </header>
    {error && <p className="editor-error" role="alert">{error}</p>}
    <div className="editor-fields">
      {conflict && edit?.latest && <section className="panel-card recovery-banner" aria-label="Latest saved expense">
        <h3>Latest saved values</h3>
        <p>{edit.latest.calendarDate} · {formatExpenseAmount(edit.latest.cents)}</p>
        {edit.latest.odometer != null && <p>{edit.latest.odometer} {unit}</p>}
        {edit.latest.fuelConsumed != null && <p>{edit.latest.fuelConsumed} L</p>}
        {edit.latest.type === 'Fuel' && <p>Filled to full: {String(edit.latest.isFillToFull).toLowerCase() === 'false' ? 'No' : 'Yes'} · Missed fuel-up: {String(edit.latest.missedFuelUp).toLowerCase() === 'true' ? 'Yes' : 'No'}</p>}
        {edit.latest.description && <p>{edit.latest.description}</p>}
        <p className="expense-notes">{edit.latest.notes || 'No notes'}</p>
        <button type="button" className="secondary" onClick={() => {
          setReviewed(edit.latest)
          setConflict(false)
          setError('')
        }}>Keep my edits</button>
      </section>}
      {conflict && edit && !edit.latest && <div><button type="button" className="secondary" onClick={edit.refresh}>Reload latest expense</button></div>}
      {reviewed && !conflict && <p className="home-note" role="status">Save will apply only the fields you change to the latest record.</p>}
      {linked && <p className="home-note service-outcome" role="status">{linked.outcome}</p>}
      <fieldset className="editor-field-group" disabled={busy || uncertain} aria-label="Expense details">
        {!linked && !edit && <label>Expense type<select name="type" value={type} onChange={event => {
          playHaptic('selection')
          setType(event.target.value)
        }}>{types.map(t => <option key={t} value={t}>{electric && t === 'Fuel' ? 'Charging' : t}</option>)}</select></label>}
        <label>Date<input type="date" name="date" defaultValue={row?.calendarDate ?? queuedValue('date') ?? today} required {...fieldState('date')}/></label>
        {fieldMessage('date')}
        <label>{costLabel}<input type="number" inputMode="decimal" min={edit ? undefined : '0'} step={edit ? 'any' : '.01'}
          name="cost" defaultValue={row?.cost ?? queuedValue('cost')} placeholder="0.00" required {...fieldState('cost')}/></label>
        {fieldMessage('cost')}
        {type !== 'Tax' && <><label>{descriptionLabel}
          <input type="number" inputMode="numeric" min={edit ? undefined : '0'} step="1" name="odometer"
            defaultValue={row?.odometer ?? queuedValue('odometer')} placeholder="0" required {...fieldState('odometer')}/></label>
          {fieldMessage('odometer')}</>}
        {type === 'Fuel'
          ? <><label>{fuelLabel}<input type="number" inputMode="decimal" min={edit ? undefined : '.001'} step={edit ? 'any' : '.001'}
            name="fuelConsumed" defaultValue={row?.fuelConsumed ?? queuedValue('fuelConsumed')} required {...fieldState('fuelConsumed')}/></label>
            {fieldMessage('fuelConsumed')}</>
          : <><label>Description<input name="description" defaultValue={row?.description ?? linked?.description ?? queuedValue('description')} required {...fieldState('description')}/></label>
            {fieldMessage('description')}</>}
        {electric && type === 'Fuel' && <>
          <p className="home-note">Enter the energy delivered during this charge and the battery levels shown by the vehicle.</p>
          <label>Starting charge (%)<input type="number" name="startingSoc" inputMode="numeric" min="0" max="100" required
            defaultValue={queuedValue('startingSoc')} {...fieldState('startingSoc')}/></label>
          {fieldMessage('startingSoc')}
          <label>Ending charge (%)<input type="number" name="endingSoc" inputMode="numeric" min="0" max="100" required
            defaultValue={queuedValue('endingSoc')} {...fieldState('endingSoc')}/></label>
          {fieldMessage('endingSoc')}
        </>}
      </fieldset>
      {(type === 'Fuel' || (type === 'Tax' && !edit)) && <fieldset className="editor-field-group editor-options" disabled={busy || uncertain} aria-label="Options">
        {type === 'Fuel' ? <><Switch label={electric ? 'Charged to full' : 'Filled to full'} name="isFillToFull" defaultChecked={String(row?.isFillToFull ?? queued?.body.isFillToFull).toLowerCase() !== 'false'}/>
          <Switch label={electric ? 'Missed charge' : 'Missed fuel-up'} name="missedFuelUp" defaultChecked={String(row?.missedFuelUp ?? queued?.body.missedFuelUp).toLowerCase() === 'true'}/>
        </> : <Switch label="Recurring tax" name="isRecurring" defaultChecked={queued?.body.isRecurring === true}/>}
      </fieldset>}
      <fieldset className="editor-field-group" disabled={busy || uncertain}>
        <label>Notes<textarea name="notes" rows={2} defaultValue={row?.notes ?? queuedValue('notes')}/></label>
      </fieldset>
      {linked && <fieldset className="editor-field-group" disabled={busy}>{linked.fields}</fieldset>}
    </div>
  </form>
  {removal && <section className="discard-prompt">
    <h2 id="discard-title">Permanently remove reminder?</h2>
    <p>{linked?.description} and its recurring schedule will be removed after the service syncs.</p>
    <div className="discard-actions">
      <button className="secondary" type="button" autoFocus onClick={() => setRemoval(null)}>Keep editing</button>
      <button className="discard-button" type="button" onClick={() => { setRemoval(null); void send(removal) }}>Remove permanently</button>
    </div>
  </section>}
  {confirmDiscard && <section className="discard-prompt">
    <h2 id="discard-title">Discard expense?</h2>
    <p>Your changes will be lost.</p>
    <div className="discard-actions">
      <button className="secondary" type="button" ref={keepEditing} onClick={() => setConfirmDiscard(false)}>Keep editing</button>
      <button className="discard-button" type="button" onClick={() => finish(close)}>Discard</button>
    </div>
  </section>}
  </dialog>
}
