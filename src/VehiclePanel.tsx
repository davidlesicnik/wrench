import { useLayoutEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { ExpenseForm } from './ExpenseForm'
import { Icon } from './Icon'
import { playHaptic } from './haptics'
import { expenseUrl } from './expenseHistory'
import type { ExpenseInput } from './offlineEntries'
import { odometerUnit, type Vehicle } from './vehicles'
import { useDraftKeys } from './editorDraft'
import type { Owner } from './offlineAccess'

export function VehiclePanel({ title, vehicle, owner, refreshExpenses, addReminder, headerContent, enqueueExpense, animateEntrance, children }: {
  title: string
  vehicle: Vehicle
  owner: Owner
  refreshExpenses: () => void
  addReminder?: () => void
  enqueueExpense?: (body: ExpenseInput) => Promise<void>
  headerContent?: ReactNode
  animateEntrance: boolean
  children: (openExpense: (event?: MouseEvent<HTMLButtonElement>) => void) => ReactNode
}) {
  const { key } = useLocation()
  const [editor, setEditor] = useState<symbol | null>(null)
  const activeEditor = useRef<symbol | null>(null)
  const focusFrame = useRef(0)
  const [saved, setSaved] = useState(false)
  const [compact, setCompact] = useState(false)
  const addButton = useRef<HTMLButtonElement>(null)
  const editorTrigger = useRef<HTMLButtonElement | null>(null)
  const toolbar = useRef<HTMLElement>(null)
  const heading = useRef<HTMLDivElement>(null)
  const draftKeys = useDraftKeys()
  const resumeExpense = !addReminder && draftKeys.includes('expense')

  const customHeader = headerContent !== undefined
  useLayoutEffect(() => {
    const root = document.documentElement
    const element = toolbar.current!
    const measure = () => root.style.setProperty('--sticky-header-space', `${Math.ceil(element.getBoundingClientRect().height + 8)}px`)
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    measure()
    return () => { observer.disconnect(); root.style.removeProperty('--sticky-header-space') }
  }, [])
  useLayoutEffect(() => {
    if (customHeader) return
    const titleElement = heading.current!.querySelector('h1')!
    const updateTitle = () => setCompact(
      titleElement.getBoundingClientRect().bottom <= toolbar.current!.getBoundingClientRect().bottom
    )
    updateTitle()
    window.addEventListener('scroll', updateTitle, { passive: true })
    window.addEventListener('resize', updateTitle)
    return () => {
      window.removeEventListener('scroll', updateTitle)
      window.removeEventListener('resize', updateTitle)
    }
  }, [title, customHeader])

  useLayoutEffect(() => {
    setEditor(null)
    setSaved(false)
    return () => {
      activeEditor.current = null
      cancelAnimationFrame(focusFrame.current)
    }
  }, [key])

  function openEditor(event?: MouseEvent<HTMLButtonElement>) {
    const instance = Symbol()
    editorTrigger.current = event?.currentTarget ?? addButton.current
    activeEditor.current = instance
    setEditor(instance)
    setSaved(false)
  }

  function finishEditing(instance: symbol, didSave: boolean) {
    if (didSave ? !enqueueExpense : activeEditor.current === instance) refreshExpenses()
    if (activeEditor.current !== instance) return
    if (didSave) playHaptic('success')
    activeEditor.current = null
    setEditor(null)
    setSaved(didSave)
    focusFrame.current = requestAnimationFrame(() => {
      if (!activeEditor.current) {
        const trigger = editorTrigger.current
        const target = trigger?.isConnected ? trigger : addButton.current
        target?.focus({ preventScroll: true })
      }
    })
  }

  return <main className="vehicle-panel" data-entering={animateEntrance}>
    <header className={customHeader ? 'panel-toolbar panel-toolbar-home' : 'panel-toolbar'} ref={toolbar} data-compact={customHeader || compact}>
      <Link to="/" className="toolbar-button" aria-label="My vehicles"><Icon name="back"/></Link>
      {headerContent ?? <span className="toolbar-title" aria-hidden="true">{title}</span>}
      <button className="toolbar-button toolbar-add" aria-label={addReminder ? "Add reminder" : "Add expense"} ref={addButton}
        onClick={event => {
          if (addReminder) {
            event.currentTarget.focus({ preventScroll: true })
            addReminder()
          } else openEditor(event)
        }}>
        <Icon name="plus"/>{addReminder && <span className="toolbar-action-label">Add reminder</span>}
      </button>
    </header>
    {!customHeader && <div className="panel-heading" ref={heading}>
      <h1 tabIndex={-1}>{title}</h1><p>{vehicle.year} {vehicle.make} {vehicle.model}</p>
    </div>}
    {saved && <p className="panel-save-status" role="status">{enqueueExpense ? "Expense saved on this device." : "Expense saved."}</p>}
    {resumeExpense && !editor && <div className="panel-card recovery-banner">
      <div><button className="secondary" onClick={openEditor}>Resume expense draft</button></div>
    </div>}
    {children(openEditor)}
    {editor && <ExpenseForm url={expenseUrl(vehicle.id)} enqueue={enqueueExpense} unit={odometerUnit(vehicle)} electric={vehicle.isElectric} owner={owner}
      close={() => finishEditing(editor, false)} saved={() => finishEditing(editor, true)}/>}
  </main>
}
