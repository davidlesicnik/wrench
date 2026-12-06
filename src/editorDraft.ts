import { createContext, useContext, useRef, useState } from 'react'
import { useLocation } from 'react-router-dom'
import type { Owner } from './offlineAccess'

export const DraftOwner = createContext<Owner | null>(null)

function useDraftPrefix() {
  const owner = useContext(DraftOwner)
  const { pathname } = useLocation()
  return owner?.account && owner.scope ? `wrench:draft:${owner.account}:${owner.scope}:${pathname}:` : ''
}

function read(key: string) {
  try { return key ? sessionStorage.getItem(key) : null }
  catch { return null }
}

export function useDraftKeys() {
  const prefix = useDraftPrefix()
  if (!prefix) return []
  try {
    return Object.keys(sessionStorage).filter(key => key.startsWith(prefix)).map(key => key.slice(prefix.length))
  } catch { return [] }
}

export function useSessionDraft<T>(id: string) {
  const prefix = useDraftPrefix()
  const key = prefix && prefix + id
  const [original] = useState(() => read(key))
  const [initial] = useState<T | undefined>(() => {
    try { return original ? JSON.parse(original).value : undefined }
    catch { return undefined }
  })
  const last = useRef(original)
  const token = useRef('')

  function write(value: T) {
    if (!key || read(key) !== last.current) return
    try {
      token.current ||= crypto.randomUUID()
      const next = JSON.stringify({ token: token.current, value })
      sessionStorage.setItem(key, next)
      last.current = next
    } catch { /* The active editor still works if browser storage is unavailable. */ }
  }

  function clear() {
    if (!key || !last.current || read(key) !== last.current) return
    try {
      sessionStorage.removeItem(key)
      last.current = null
    } catch { /* The active editor still works if browser storage is unavailable. */ }
  }

  return { initial, write, clear }
}
