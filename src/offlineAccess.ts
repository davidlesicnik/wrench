import { useEffect, useState } from 'react'

export type Owner = { account: string, scope: string }

export function ownerHeaders({ account, scope }: Owner): Record<string, string> {
  return account ? { 'X-Wrench-Account': account, 'X-Wrench-Garage': scope } : {}
}

export function vehicleRequest(path: string, init: RequestInit = {}) {
  const headers = new Headers(init.headers)
  if (!navigator.onLine && (!init.method || init.method === 'GET') && navigator.serviceWorker?.controller) {
    headers.set('X-Wrench-Offline-Only', '1')
  }
  return fetch(path, { ...init, headers })
}

export function savedAt(response: Response) {
  return Number(response.headers.get('X-Wrench-Saved-At')) || 0
}

const supported = typeof window !== 'undefined' && import.meta.env.PROD
  && 'serviceWorker' in navigator && Boolean(navigator.locks)
let registration: Promise<ServiceWorkerRegistration> | undefined

async function prepareOffline(owner: Owner) {
  let worker = navigator.serviceWorker.controller
  if (!worker) {
    registration ??= navigator.serviceWorker.register('/maintenance-worker.js').catch(error => {
      registration = undefined
      throw error
    })
    await registration
    worker = (await navigator.serviceWorker.ready).active
  }
  if (!worker) throw new Error('Offline access is unavailable in this browser.')
  return new Promise<void>((resolve, reject) => {
    const channel = new MessageChannel()
    const timeout = window.setTimeout(() => {
      channel.port1.close()
      reject(new Error('Offline setup took too long.'))
    }, 120_000)
    channel.port1.onmessage = ({ data }) => {
      clearTimeout(timeout)
      channel.port1.close()
      if (data.ready) resolve()
      else reject(new Error('Offline setup could not finish.'))
    }
    worker.postMessage({ type: 'prepare-offline', account: owner.account, garage: owner.scope }, [channel.port2])
  })
}

export function useOfflineAccess(garage: (Owner & { offline: boolean, offlineReady: boolean }) | null, recheckGarage: () => void) {
  const account = garage?.account
  const scope = garage?.scope
  const readyFromGarage = garage?.offline || garage?.offlineReady
  const [owner, setOwner] = useState<Owner | null>(null)
  const [failedOwner, setFailedOwner] = useState<Owner | null>(null)
  useEffect(() => {
    if (!supported) return
    const changed = (event: MessageEvent) => {
      if (event.data !== 'wrench-offline-access-changed') return
      setOwner(null)
      recheckGarage()
    }
    navigator.serviceWorker.addEventListener('message', changed)
    return () => navigator.serviceWorker.removeEventListener('message', changed)
  }, [recheckGarage])

  useEffect(() => {
    if (!supported || !account || !scope || readyFromGarage) return
    let mounted = true
    let timer: number | undefined
    let attempt = 0
    const prepare = () => {
      clearTimeout(timer)
      if (!navigator.onLine || document.hidden) return
      const started = ++attempt
      void prepareOffline({ account, scope }).then(() => {
        if (mounted && started === attempt) {
          setFailedOwner(null)
          setOwner({ account, scope })
        }
      }).catch(() => {
        if (mounted && started === attempt) {
          setFailedOwner({ account, scope })
          timer = window.setTimeout(prepare, 5000)
        }
      })
    }
    prepare()
    navigator.serviceWorker.addEventListener('controllerchange', prepare)
    window.addEventListener('online', prepare)
    document.addEventListener('visibilitychange', prepare)
    return () => {
      mounted = false
      clearTimeout(timer)
      navigator.serviceWorker.removeEventListener('controllerchange', prepare)
      window.removeEventListener('online', prepare)
      document.removeEventListener('visibilitychange', prepare)
    }
  }, [account, scope, readyFromGarage])

  return { supported, ready: Boolean(readyFromGarage || (owner && owner.account === account && owner.scope === scope)),
    failed: failedOwner?.account === account && failedOwner?.scope === scope }
}
