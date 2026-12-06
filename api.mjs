import { requestUpstream } from './upstream.mjs'
import { createHash } from 'node:crypto'
import { maintenance } from './maintenance.mjs'
import { expenses } from './expenses.mjs'

const apiKey = process.env.LUBELOGGER_API_KEY?.trim()
const base = new URL(process.env.LUBELOGGER_URL)
if (!apiKey || !['http:', 'https:'].includes(base.protocol) || base.username || base.password || base.search || base.hash) {
  throw new Error('Set LUBELOGGER_URL and LUBELOGGER_API_KEY in Compose.')
}
base.pathname = base.pathname.replace(/\/*$/, '/')
const scope = createHash('sha256').update(base.href + '\n' + apiKey).digest('hex')
const endpoint = new URL('api/vehicles', base)

let photoUrls = new Map()

function resolvePhoto(location) {
  if (typeof location !== 'string' || !location.trim()) return null
  try {
    const url = new URL(location.trim().replace(/^\/(?!\/)/, ''), base)
    if (url.origin !== base.origin || url.username || url.password || /\/defaults\/noimage\.png$/i.test(url.pathname)) return null
    return url
  } catch { return null }
}

export async function serveApi(req, res) {
  res.setHeader('X-Wrench-Garage', scope)
  const account = res.getHeader('X-Wrench-Account')
  const expectedAccount = req.headers['x-wrench-account']
  const expectedGarage = req.headers['x-wrench-garage']
  if ((expectedAccount !== undefined && expectedAccount !== account) ||
      (expectedGarage !== undefined && expectedGarage !== scope)) {
    return res.writeHead(412).end()
  }
  if (req.url === '/api/session' && req.method === 'GET') return res.writeHead(204).end()
  const match = /^\/api\/vehicles\/([1-9]\d*)\/expenses(?:\/([1-9]\d*))?$/.exec(req.url)
  if (match) return expenses(req, res, match[1], base, apiKey, match[2])
  const maintenanceRoute = /^\/api\/vehicles\/([1-9]\d*)\/(reminders|odometer|maintenance-service)(?:\/([1-9]\d*))?$/.exec(req.url)
  if (maintenanceRoute && (!maintenanceRoute[3] || maintenanceRoute[2] === 'reminders')) {
    return maintenance(req, res, maintenanceRoute[1], maintenanceRoute[2], maintenanceRoute[3], base, apiKey, scope)
  }
  if (req.method !== 'GET') return res.writeHead(405, { Allow: 'GET' }).end()
  if (req.url === '/api/manage-lubelogger') return res.writeHead(302, { Location: base.href }).end()
  const manage = /^\/api\/manage-lubelogger\/vehicles\/([1-9]\d*)\/(gas|servicerecord|accident|upgrade|tax|reminder)$/.exec(req.url)
  if (manage) {
    const url = new URL('Vehicle/Index', base)
    url.searchParams.set('vehicleId', manage[1])
    url.searchParams.set('tab', manage[2])
    return res.writeHead(302, { Location: url.href }).end()
  }
  const photo = /^\/api\/vehicles\/([1-9]\d*)\/photo$/.exec(req.url)
  if (photo) {
    const url = photoUrls.get(photo[1])
    if (!url) return res.writeHead(404).end()
    try {
      const response = await requestUpstream(url, { headers: { 'x-api-key': apiKey } })
      const type = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase()
      if (!response.ok || !['image/jpeg', 'image/png', 'image/gif', 'image/webp', 'image/avif', 'image/bmp'].includes(type)) return res.writeHead(404).end()
      res.writeHead(200, { 'Content-Type': type }).end(Buffer.from(await response.arrayBuffer()))
    } catch { res.writeHead(502).end() }
    return
  }
  if (req.url === '/api/vehicles') {
    try {
      const upstream = await requestUpstream(endpoint, {
        headers: { 'x-api-key': apiKey }
      })
      if (!upstream.ok) return res.writeHead([401, 403].includes(upstream.status) ? upstream.status : 502).end()
      const vehicles = await upstream.json()
      if (!Array.isArray(vehicles)) return res.writeHead(502).end()
      const nextPhotos = new Map()
      const garage = vehicles.map(({ imageLocation, ...vehicle }) => {
        const url = resolvePhoto(imageLocation)
        if (url) nextPhotos.set(String(vehicle.id), url)
        return { ...vehicle, photoUrl: url ? '/api/vehicles/' + vehicle.id + '/photo' : null }
      })
      photoUrls = nextPhotos
      res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(garage))
    } catch {
      res.writeHead(502).end()
    }
    return
  }
  res.writeHead(404).end()
}
