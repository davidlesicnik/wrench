import { createHash } from 'node:crypto'
import { requestUpstream } from './upstream.mjs'
const families = { Fuel: 'gas', Service: 'service', Repair: 'repair', Upgrade: 'upgrade', Tax: 'tax' }
const editing = new Set()

function validDate(date) {
  return typeof date === 'string' && /^\d{4}-\d\d-\d\d$/.test(date) && Number.isFinite(Date.parse(date))
    && new Date(date).toISOString().slice(0, 10) === date
}

export function formFor(input, vehicleId) {
  if (!input || !Object.hasOwn(families, input.type)) return
  const { type, date, cost, odometer, description, fuelConsumed, notes } = input
  if (!validDate(date) || !/^\d+(\.\d{1,2})?$/.test(cost)) return
  const [year, month, day] = date.split('-')
  const form = new URLSearchParams({ vehicleId, date: month + '/' + day + '/' + year, cost, notes: String(notes ?? '') })
  if (type !== 'Tax') {
    if (!/^\d+$/.test(odometer)) return
    form.set('odometer', odometer)
  }
  if (type === 'Fuel') {
    if (!/^\d+(\.\d{1,3})?$/.test(fuelConsumed) || Number(fuelConsumed) <= 0) return
    form.set('fuelConsumed', fuelConsumed)
    if (input.startingSoc !== undefined || input.endingSoc !== undefined) {
      const { startingSoc, endingSoc } = input
      if (!/^\d{1,3}$/.test(startingSoc) || !/^\d{1,3}$/.test(endingSoc) || Number(endingSoc) > 100 || Number(startingSoc) >= Number(endingSoc)) return
      form.set('startingSoc', startingSoc)
      form.set('endingSoc', endingSoc)
    }
    for (const flag of ['isFillToFull', 'missedFuelUp']) form.set(flag, String(input[flag] === true))
  } else {
    if (typeof description !== 'string' || !description.trim()) return
    form.set('description', description.trim())
    if (type === 'Tax') form.set('isRecurring', String(input.isRecurring === true))
  }
  return form
}

export async function vehicleRecords(resource, vehicleId, base, options, recordId) {
  const url = new URL('api/vehicle/' + resource, base)
  url.searchParams.set('vehicleId', vehicleId)
  if (recordId) url.searchParams.set('id', recordId)
  const response = await requestUpstream(url, options)
  if (!response.ok) throw new Error('Could not load vehicle records')
  const rows = await response.json()
  if (!Array.isArray(rows)) throw new Error('Expected a list of vehicle records')
  return rows
}

function expenseRecord(row, type) {
  const record = {
    id: row.id, type, date: row.date, cost: row.cost, description: row.description, notes: row.notes,
    odometer: row.odometer, fuelConsumed: row.fuelConsumed, isFillToFull: row.isFillToFull, missedFuelUp: row.missedFuelUp
  }
  return { ...record, version: createHash('sha256').update(JSON.stringify(record)).digest('hex') }
}

const decimal = value => typeof value === 'string' && /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(value)
  && Number.isFinite(Number(value))
const editable = {
  date: validDate,
  cost: decimal,
  notes: value => typeof value === 'string',
  description: value => typeof value === 'string' && Boolean(value.trim()),
  odometer: value => typeof value === 'string' && /^\d+$/.test(value) && Number(value) <= 2147483647,
  fuelConsumed: value => decimal(value) && Number(value) > 0,
  isFillToFull: value => typeof value === 'boolean',
  missedFuelUp: value => typeof value === 'boolean'
}

async function updateExpense(res, vehicleId, recordId, base, options, input) {
  if (!input || !Object.hasOwn(families, input.type) || typeof input.version !== 'string' ||
      !input.changes || typeof input.changes !== 'object' || Array.isArray(input.changes)) return res.writeHead(400).end()
  const { type, version, changes } = input
  const fields = ['date', 'cost', 'notes', ...(type === 'Fuel' ? ['fuelConsumed', 'isFillToFull', 'missedFuelUp'] : ['description'])]
  if (type !== 'Tax') fields.push('odometer')
  const entries = Object.entries(changes)
  if (!entries.length || entries.some(([field, value]) => !fields.includes(field) || !editable[field](value))) {
    return res.writeHead(400).end()
  }
  const resource = families[type] + 'records'
  const key = `${resource}/${recordId}`
  if (editing.has(key)) return res.writeHead(409).end()
  editing.add(key)
  try {
    const records = await vehicleRecords(resource, vehicleId, base, options, recordId)
    const row = records.find(record => String(record.id) === recordId && String(record.vehicleId ?? vehicleId) === vehicleId)
    if (!row) return res.writeHead(404).end()
    if (expenseRecord(row, type).version !== version) return res.writeHead(409).end()
    if (type === 'Fuel') {
      const response = await requestUpstream(new URL('api/vehicles', base), options)
      if (!response.ok) return res.writeHead(502).end()
      const vehicles = await response.json()
      if (!Array.isArray(vehicles)) return res.writeHead(502).end()
      const vehicle = vehicles.find(vehicle => String(vehicle.id) === vehicleId)
      if (!vehicle) return res.writeHead(404).end()
      // The records API can return calculated EV consumption where the update requires energy charged.
      if (vehicle.isElectric !== false) {
        return res.writeHead(422, { 'Content-Type': 'application/json' })
          .end(JSON.stringify({ message: 'Edit this fuel or charging record in LubeLogger.' }))
      }
    }

    // LubeLogger replaces these fields on update. Use the current record for fields outside the editor.
    const payload = { id: recordId, tags: row.tags, files: row.files, extraFields: row.extraFields }
    if (type === 'Fuel') Object.assign(payload, { startingSoc: row.startingSoc, endingSoc: row.endingSoc })
    for (const field of fields) payload[field] = row[field]
    for (const [field, value] of entries) {
      payload[field] = ['cost', 'fuelConsumed', 'odometer'].includes(field) ? Number(value) : value
    }
    const url = new URL('api/vehicle/' + resource + '/update', base)
    const response = await requestUpstream(url, { method: 'PUT',
      headers: { ...options.headers, 'content-type': 'application/json' }, body: JSON.stringify(payload) })
    if (!response.ok) return res.writeHead([400, 401, 403, 404, 422].includes(response.status) ? response.status : 502).end()
    const receipt = await response.json()
    const success = receipt === true ? true : receipt?.success ?? receipt?.Success
    return res.writeHead(success === true ? 204 : success === false || receipt === false ? 422 : 502).end()
  } finally {
    editing.delete(key)
  }
}

export async function expenses(req, res, vehicleId, base, apiKey, recordId) {
  const options = { headers: { 'x-api-key': apiKey, 'culture-invariant': 'true' } }
  try {
    if (req.method === 'GET' && !recordId) {
      const lists = await Promise.allSettled(Object.entries(families).map(async ([type, family]) => {
        const rows = await vehicleRecords(family + 'records', vehicleId, base, options)
        return rows.map(row => expenseRecord(row, type))
      }))
      const rows = lists.flatMap(list => list.status === 'fulfilled' ? list.value : [])
      const missing = Object.keys(families).filter((_, index) => lists[index].status === 'rejected')
      if (missing.length === lists.length) return res.writeHead(502).end()
      res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ rows, missing }))
      return
    }
    if (req.method !== (recordId ? 'PUT' : 'POST')) return res.writeHead(405).end()
    if (req.headers['content-type'] !== 'application/json' || req.headers['sec-fetch-site'] === 'cross-site') return res.writeHead(415).end()
    let size = 0
    const chunks = []
    for await (const chunk of req) {
      size += chunk.length
      if (size > 32768) return res.writeHead(413).end()
      chunks.push(chunk)
    }
    let input
    try { input = JSON.parse(Buffer.concat(chunks).toString()) } catch { return res.writeHead(400).end() }
    if (recordId) return await updateExpense(res, vehicleId, recordId, base, options, input)
    const body = formFor(input, vehicleId)
    if (!body) return res.writeHead(400).end()
    const url = new URL('api/vehicle/' + families[input.type] + 'records/add', base)
    const response = await requestUpstream(url, { ...options, method: 'POST', body })
    if (!response.ok) return res.writeHead([400, 401, 403, 422].includes(response.status) ? response.status : 502).end()
    const receipt = await response.text()
    if (receipt.trim().startsWith('<') || /^false$/i.test(receipt.trim())) return res.writeHead(502).end()
    if (receipt.trim().startsWith('{')) {
      const result = JSON.parse(receipt)
      if (result.success === false || result.Success === false) return res.writeHead(422).end()
      const additional = result.additionalData ?? result.AdditionalData
      const recordId = additional?.recordId ?? additional?.RecordId
      const id = typeof recordId === 'number' || typeof recordId === 'string' ? Number(recordId) : 0
      if (Number.isSafeInteger(id) && id > 0) {
        return res.writeHead(201, { 'Content-Type': 'application/json' }).end(JSON.stringify({ id }))
      }
    }
    res.writeHead(201).end()
  } catch {
    res.writeHead(502).end()
  }
}
