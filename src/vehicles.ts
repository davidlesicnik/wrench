import { vehicleRequest, savedAt, type Owner } from './offlineAccess'
import { save, stored } from './maintenanceStorage'
export interface Vehicle {
  photoUrl?: string | null
  id: number
  make: string
  model: string
  year: number
  licensePlate?: string | null
  soldDate?: string | null
  isElectric?: boolean
  useHours?: boolean
  odometerUnit?: string | null
}

export function odometerUnit(vehicle: Vehicle) {
  return vehicle.useHours ? 'h' : vehicle.odometerUnit?.trim() || 'km'
}

export function consumptionUnit(vehicle: Vehicle) {
  return `${vehicle.isElectric ? 'kWh' : 'L'}/${vehicle.useHours ? 'h' : '100 ' + odometerUnit(vehicle)}`
}

function isVehicle(value: unknown): value is Vehicle {
  if (!value || typeof value !== 'object') return false
  const v = value as Partial<Vehicle>
  return Number.isInteger(v.id) && typeof v.make === 'string' && typeof v.model === 'string'
    && Number.isInteger(v.year) && (v.licensePlate == null || typeof v.licensePlate === 'string')
    && (v.soldDate == null || typeof v.soldDate === 'string')
    && (v.useHours == null || typeof v.useHours === 'boolean')
    && (v.odometerUnit == null || typeof v.odometerUnit === 'string')
    && (v.isElectric == null || typeof v.isElectric === 'boolean')
}

export type Garage = Owner & { vehicles: Vehicle[], offline: boolean, offlineReady: boolean, savedAt: number, stale?: boolean }

export class GarageAccessError extends Error {
  constructor(readonly access: 'signIn' | 'denied') {
    super(access === 'signIn' ? 'Your session expired. Sign in again to continue.' : 'Your account does not have access to this garage.')
  }
}

export async function fetchVehicles(signal: AbortSignal): Promise<Garage> {
  const response = await vehicleRequest('/api/vehicles', { signal }).catch(() => null)
  if (!response) throw new Error('Could not reach Wrench. Check your connection and retry.')
  if (response.headers.has('X-Wrench-Auth')) {
    if (response.status === 401) throw new GarageAccessError('signIn')
    if (response.status === 403) throw new GarageAccessError('denied')
    throw new Error('The sign-in service is temporarily unavailable.')
  }
  const scope = response.headers.get('X-Wrench-Garage') ?? ''
  const account = response.headers.get('X-Wrench-Account') ?? ''
  const key = 'garage:' + account
  if (response.status >= 500 && scope) {
    const garage = await stored<Garage>(key).catch(() => undefined)
    if (garage?.scope === scope) return { ...garage, offline: false, offlineReady: false, stale: true }
  }
  if ([401, 403].includes(response.status)) throw new Error('Access denied. Check the LubeLogger API key configured in Compose.')
  if (!response.ok) throw new Error('Could not load vehicles from LubeLogger. Try again in a moment.')
  const vehicles: unknown = await response.json().catch(() => null)
  if (!Array.isArray(vehicles) || !vehicles.every(isVehicle)) throw new Error('Unexpected vehicle list. Check the LubeLogger URL in Compose.')
  const offline = response.headers.has('X-Wrench-Offline')
  const offlineReady = response.headers.has('X-Wrench-Offline-Ready')
  const garage = { vehicles, scope, account, offline, offlineReady, savedAt: savedAt(response) || Date.now() }
  if (scope && !offline && !signal.aborted) await save(key, garage).catch(() => {})
  return garage
}
