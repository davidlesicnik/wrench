import http from 'node:http'
import https from 'node:https'

const agents = {
  'https:': new https.Agent({ keepAlive: true, maxSockets: 1 }),
  'http:': new http.Agent({ keepAlive: true, maxSockets: 1 })
}

// Slow container-to-LAN connections can exceed fetch's connection deadline.
export function requestUpstream(url, options) {
  const transport = url.protocol === 'https:' ? https : http
  return new Promise((resolve, reject) => {
    const body = options.body?.toString()
    const headers = { ...options.headers }
    if (body !== undefined) headers['content-type'] ??= 'application/x-www-form-urlencoded'
    const request = transport.request(url, { agent: agents[url.protocol], method: options.method || 'GET', headers, signal: AbortSignal.timeout(45000) }, response => {
      const chunks = []
      response.on('error', reject)
      response.on('data', chunk => chunks.push(chunk))
      response.on('end', () => {
        const data = Buffer.concat(chunks)
        resolve(new Response(data.length ? data : null, { status: response.statusCode, headers: { 'content-type': response.headers['content-type'] || '' } }))
      })
    })
    request.on('error', reject)
    request.end(body)
  })
}
