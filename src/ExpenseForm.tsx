import { useEffect, useLayoutEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { todayDate, types, type LoadedExpense } from './expenseHistory'
import { playHaptic } from './haptics'
import { Switch } from './Switch'
import type { ExpenseInput } from './offlineEntries'
import { usePanelSheet } from './usePanelSheet'

function formValues(data: FormData) {
  return JSON.stringify(Array.from(data))
}

export function ExpenseForm({ url, close, saved, linked, enqueue, unit, edit }: {
  unit: string
  enqueue?: (body: ExpenseInput) => Promise<void>
  url?: string, close: () => void, saved: () => void,
  linked?: { description: string, fields: ReactNode, submit: (form: FormData) => Promise<void> }
  edit?: { row: LoadedExpense, submit: (changes: ExpenseInput) => Promise<void> }
}) {
  const row = edit?.row
  const [type, setType] = useState(row?.type ?? (linked ? 'Service' : 'Fuel'))
  const [removal, setRemoval] = useState<FormData | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [confirmDiscard, setConfirmDiscard] = useState(false)
  const [uncertain, setUncertain] = useState(false)
  const sending = useRef(false)
  const form = useRef<HTMLFormElement>(null)
  const initialValues = useRef<FormData | null>(null)
  const previousFocus = useRef<HTMLElement | null>(null)
  const keepEditing = useRef<HTMLButtonElement>(null)
  const { dialog, swipe, dismiss, isClosing } = usePanelSheet(() => requestDismiss(true), '.editor-fields')

  useEffect(() => {
    const sheet = dialog.current!
    initialValues.current = new FormData(form.current!)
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

  function requestDismiss(fromSwipe = false) {
    if (sending.current || confirmDiscard || isClosing()) return
    if (removal) { setRemoval(null); return }
    const fields = form.current!
    if (uncertain || (formValues(new FormData(fields)) === formValues(initialValues.current!)
      && !Array.from(fields.querySelectorAll('input')).some(input => input.validity.badInput))) {
      if (fromSwipe) playHaptic('impact')
      dismiss(close)
      return
    }

    previousFocus.current = fields.contains(document.activeElement)
      ? document.activeElement as HTMLElement
      : fields.querySelector('button')
    playHaptic('warning')
    setConfirmDiscard(true)
  }

  const today = todayDate()
  function reportSaveProblem(message: string, kind: 'error' | 'warning' = 'error') {
    if (dialog.current?.open) playHaptic(kind)
    setError(message)
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (sending.current || uncertain || isClosing()) return
    const data = new FormData(event.currentTarget)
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
        if (!Object.keys(changes).length) { dismiss(close); return }
        if (changes.odometer !== undefined && (!/^\d+$/.test(String(changes.odometer)) || Number(changes.odometer) > 2147483647)) {
          reportSaveProblem(unit === 'h' ? 'Enter a valid, nonnegative number of operating hours.' : 'Enter a valid, nonnegative odometer reading.')
          return
        }
        if (changes.fuelConsumed !== undefined && Number(changes.fuelConsumed) <= 0) {
          reportSaveProblem('Enter a fuel amount greater than zero.')
          return
        }
        await edit.submit(changes)
        dismiss(saved, true)
        return
      }
      if (linked) { await linked.submit(data); dismiss(saved, true); return }
      if (enqueue) { await enqueue(body); dismiss(saved, true); return }
      const response = await fetch(url!, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      if (response.ok) { dismiss(saved, true); return }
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
      if (edit || linked || enqueue) { reportSaveProblem(cause instanceof Error ? cause.message : 'Could not save on this device.'); return }
      setUncertain(true)
      reportSaveProblem('Save could not be confirmed. Check the expense list before entering it again.', 'warning')
    } finally {
      sending.current = false
      setBusy(false)
    }
  }
  return <dialog ref={dialog} className="panel-dialog editor-sheet expense-editor"
    aria-labelledby={confirmDiscard || removal ? 'discard-title' : 'expense-title'} onCancel={event => {
      event.preventDefault()
      if (isClosing()) return
      if (removal) setRemoval(null)
      else if (confirmDiscard) setConfirmDiscard(false)
      else requestDismiss()
    }}>
  <form ref={form} hidden={confirmDiscard || removal !== null} onSubmit={submit}>
    <header className="editor-bar sheet-swipe-area" {...swipe}>
      <button className="secondary" type="button" autoFocus disabled={busy} onClick={() => requestDismiss()}>{uncertain ? 'Close' : 'Cancel'}</button>
      <h2 id="expense-title">{edit ? 'Edit expense' : linked ? 'Record service' : 'Add expense'}</h2>
      <button aria-label={edit ? 'Save changes' : linked || enqueue ? 'Save on this device' : 'Save expense'} disabled={busy || uncertain}>{busy ? 'Saving…' : 'Save'}</button>
    </header>
    {error && <p className="editor-error" role="alert">{error}</p>}
    <div className="editor-fields">
      <fieldset disabled={busy || uncertain} aria-label="Expense details">
        {!linked && !edit && <label>Expense type<select name="type" value={type} onChange={event => {
          playHaptic('selection')
          setType(event.target.value)
        }}>{types.map(t => <option key={t}>{t}</option>)}</select></label>}
        <label>Date<input type="date" name="date" defaultValue={row?.calendarDate ?? today} required/></label>
        <label>Total cost<input type="number" inputMode="decimal" min={edit ? undefined : '0'} step={edit ? 'any' : '.01'}
          name="cost" defaultValue={row?.cost} placeholder="0.00" required/></label>
        {type !== 'Tax' && <label>{unit === 'h' ? 'Operating hours (h)' : `Odometer (${unit})`}
          <input type="number" inputMode="numeric" min={edit ? undefined : '0'} step="1" name="odometer"
            defaultValue={row?.odometer ?? undefined} placeholder="0" required/></label>}
        {type === 'Fuel'
          ? <label>Fuel consumed<input type="number" inputMode="decimal" min={edit ? undefined : '.001'} step={edit ? 'any' : '.001'}
            name="fuelConsumed" defaultValue={row?.fuelConsumed ?? undefined} required/></label>
          : <label>Description<input name="description" defaultValue={row?.description ?? linked?.description} required/></label>}
      </fieldset>
      {(type === 'Fuel' || (type === 'Tax' && !edit)) && <fieldset className="editor-options" disabled={busy || uncertain} aria-label="Options">
        {type === 'Fuel' ? <><Switch label="Filled to full" name="isFillToFull" defaultChecked={String(row?.isFillToFull).toLowerCase() !== 'false'}/>
          <Switch label="Missed fuel-up" name="missedFuelUp" defaultChecked={String(row?.missedFuelUp).toLowerCase() === 'true'}/>
        </> : <Switch label="Recurring tax" name="isRecurring"/>}
      </fieldset>}
      <fieldset disabled={busy || uncertain}>
        <label>Notes<textarea name="notes" rows={2} defaultValue={row?.notes}/></label>
      </fieldset>
      {linked && <fieldset disabled={busy}>{linked.fields}</fieldset>}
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
      <button className="discard-button" type="button" onClick={() => dismiss(close)}>Discard</button>
    </div>
  </section>}
  </dialog>
}
