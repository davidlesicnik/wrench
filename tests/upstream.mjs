import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'

const fixtures = new URL('./fixtures/lubelogger/', import.meta.url)
const records = new Map()
let expenseId = 100
for (const id of [4, 5, 6]) {
  records.set(id + 'gas', [
    { id: id * 10 + 1, date: '10/31/2026', cost: 5, notes: 'October fill' },
    { id: id * 10 + 2, date: '2026-11-01T00:00:00+14:00', cost: '12.34', notes: 'November fill' }
  ])
  records.set(id + 'service', [{ id: id * 10 + 1, date: '11/2/2026', cost: 7.66, description: 'November service' }])
}
records.set('3gas', [
  { id: 31, date: '2024-03-01', cost: 25, notes: 'Previous charge', odometer: 1100, fuelConsumed: 50,
    startingSoc: 0, endingSoc: 50, isFillToFull: true, missedFuelUp: false },
  { id: 32, date: '2024-03-02', cost: 31, notes: 'Second charge', odometer: 1200, fuelConsumed: 60,
    startingSoc: 20, endingSoc: 80, isFillToFull: true, missedFuelUp: false }
])
records.set('7gas', [
  { id: 1, date: '10/27/2026', cost: 10, odometer: '1000', fuelConsumed: '30', isFillToFull: 'True' },
  { id: 2, date: '10/31/2026', cost: 20, odometer: '1100', fuelConsumed: '7', isFillToFull: 'True' },
  { id: 3, date: '11/2/2026', cost: 15, odometer: '1200', fuelConsumed: '8', isFillToFull: 'False', missedFuelUp: 'True' },
  { id: 4, date: '11/8/2026', cost: 20, odometer: '1450', fuelConsumed: '20', isFillToFull: true },
  { id: 5, date: '11/12/2026', cost: 15, odometer: '1550', fuelConsumed: '8', isFillToFull: false },
  { id: 6, date: '11/24/2026', cost: 35, odometer: '1800', fuelConsumed: '20', isFillToFull: true }
])
records.set('7service', [
  { id: 1, date: '11/29/2026', cost: 25, description: 'Tire rotation', notes: 'Front to rear', odometer: '1900' },
  { id: 2, date: '12/1/2026', cost: 100, description: 'Future service', odometer: '2200' }
])
records.set('9gas', ['chromium', 'webkit'].map((browser, index) => ({
  id: 91 + index, date: '2026-11-30', cost: 20, notes: 'Imported reading ' + browser, odometer: -1,
  fuelConsumed: 0, isFillToFull: true, missedFuelUp: false
})))
let reminderId = 2
const reminders = [
  { Id: '1', VehicleId: '7', Description: 'Inspection', UserMetric: 'Date', Urgency: 'NotUrgent', DueDate: '2027-01-20' },
  { id: 2, vehicleId: 7, description: 'Oil change', userMetric: 'Odometer', urgency: 'Urgent', dueOdometer: 2500, dueDistance: 600 }
]
createServer(async (req, res) => {
  if (req.url === '/api/authz/auth-request') {
    if (req.headers.cookie === 'session=unavailable') return res.writeHead(502).end()
    if (req.headers.cookie === 'session=member') {
      return res.writeHead(200, { 'Remote-User': 'fixture', 'Remote-Groups': 'users,admins' }).end()
    }
    if (req.headers.cookie === 'session=other-member') {
      return res.writeHead(200, { 'Remote-User': 'other-fixture', 'Remote-Groups': 'users,admins' }).end()
    }
    if (req.headers.cookie === 'session=outsider') {
      return res.writeHead(200, { 'Remote-User': 'guest', 'Remote-Groups': 'users' }).end()
    }
    return res.writeHead(401).end()
  }
  if (req.url === '/') return res.end('ready')
  if (req.headers['x-api-key'] !== 'test-key') return res.writeHead(401).end()
  const url = new URL(req.url, 'http://localhost')
  if (url.pathname === '/prefix/images/tourer.png') {
    const pixel = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a2WsAAAAASUVORK5CYII='
    return res.writeHead(200, { 'Content-Type': 'image/png' }).end(Buffer.from(pixel, 'base64'))
  }
  const reminder = /^\/prefix\/api\/vehicle\/reminders(?:\/(add|update|delete))?$/.exec(url.pathname)
  if (reminder) {
    if (req.headers['culture-invariant'] !== 'true') return res.writeHead(400).end()
    const vehicleId = url.searchParams.get('vehicleId')
    if (req.method === 'GET') return res.end(JSON.stringify(reminders.filter(row => String(row.vehicleId ?? row.VehicleId) === vehicleId)))
    const chunks = []
    for await (const chunk of req) chunks.push(chunk)
    const form = Object.fromEntries(new URLSearchParams(Buffer.concat(chunks).toString()))
    if (req.method === 'POST' && reminder[1] === 'add' && vehicleId) {
      const row = { ...form, vehicleId, id: ++reminderId, userMetric: form.metric, urgency: 'NotUrgent' }
      reminders.push(row)
      return res.end(JSON.stringify({ success: true, additionalData: { recordId: row.id } }))
    }
    const id = Number(form.id ?? url.searchParams.get('id'))
    const index = reminders.findIndex(row => Number(row.id ?? row.Id) === id)
    if (index < 0) return res.writeHead(404).end()
    if (req.method === 'PUT' && reminder[1] === 'update') {
      reminders[index] = { ...reminders[index], ...form, userMetric: form.metric }
    } else if (req.method === 'DELETE' && reminder[1] === 'delete') reminders.splice(index, 1)
    else return res.writeHead(405).end()
    return res.end(JSON.stringify({ success: true }))
  }
  if (url.pathname === '/prefix/api/vehicle/odometerrecords/latest') return res.end('1900')
  const match = /^\/prefix\/api\/vehicle\/(gas|service|repair|upgrade|tax)records(?:\/(add|update))?$/.exec(url.pathname)
  if (match) {
    if (req.headers['culture-invariant'] !== 'true') return res.writeHead(400).end()
    if (req.method === 'GET' && !match[2]) {
      const id = url.searchParams.get('vehicleId')
      if (id === '6' && match[1] === 'repair') return res.writeHead(502).end()
      const recordId = url.searchParams.get('id')
      let rows = records.get(id + match[1]) ?? []
      if (id === '3' && match[1] === 'gas') {
        // The API reports estimated energy used since the previous charge.
        rows = rows.map((row, index) => index === 0 ? row : { ...row,
          fuelConsumed: (rows[index - 1].endingSoc - row.startingSoc) * row.fuelConsumed / (row.endingSoc - row.startingSoc) })
      }
      return res.end(JSON.stringify(recordId ? rows.filter(row => String(row.id) === recordId) : rows))
    }
    const chunks = []
    for await (const chunk of req) chunks.push(chunk)
    if (req.method === 'PUT' && match[2] === 'update') {
      if (req.headers['content-type'] !== 'application/json') return res.writeHead(415).end()
      const { id, ...fields } = JSON.parse(Buffer.concat(chunks).toString())
      const rows = [...records].find(([key, rows]) => key.endsWith(match[1]) && rows.some(row => String(row.id) === id))?.[1]
      const index = rows?.findIndex(row => String(row.id) === id) ?? -1
      if (index < 0) return res.writeHead(404).end()
      const previous = rows[index]
      for (const field of ['tags', 'files', 'extraFields', 'startingSoc', 'endingSoc']) {
        if (JSON.stringify(fields[field]) !== JSON.stringify(previous[field])) return res.writeHead(422).end()
      }
      rows[index] = { ...previous, ...fields }
      return res.end(JSON.stringify({ success: true }))
    }
    if (req.method !== 'POST' || match[2] !== 'add') return res.writeHead(405).end()
    const form = Object.fromEntries(new URLSearchParams(Buffer.concat(chunks).toString()))
    if (!form.vehicleId || !/^(?:\d{2}\/\d{2}\/\d{4}|\d{4}-\d{2}-\d{2})$/.test(form.date)) return res.writeHead(400).end()
    const key = form.vehicleId + match[1]
    const rows = records.get(key) ?? []
    if (form.notes?.startsWith('Normalize on read: ')) form.notes = form.notes.slice('Normalize on read: '.length)
    const id = ++expenseId
    rows.push({ ...form, id, tags: 'fixture', files: [{ name: 'Receipt', location: '/receipt.png' }],
      extraFields: [{ name: 'Shop', value: 'Fixture shop' }], ...(match[1] === 'gas' ? {
        startingSoc: Number(form.startingSoc ?? 34), endingSoc: Number(form.endingSoc ?? 87)
      } : {}) })
    records.set(key, rows)
    if (match[1] === 'service' && form.description?.startsWith('Maintenance recovery ')) return req.socket.destroy()
    return res.end(match[1] === 'service' ? JSON.stringify({ success: true, additionalData: { recordId: id } }) : 'true')
  }
  if (req.url !== '/prefix/api/vehicles' || req.method !== 'GET') return res.writeHead(404).end()
  res.end(await readFile(new URL('garage.json', fixtures)))
}).listen(Number(process.env.WRENCH_TEST_UPSTREAM_PORT ?? 4192), '127.0.0.1')
