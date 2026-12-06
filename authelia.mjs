import { createHash } from 'node:crypto'

function configuredOrigin(name) {
  const url = new URL(process.env[name])
  const local = url.hostname === '127.0.0.1' || url.hostname === 'localhost'
  if (url.href !== url.origin + '/' || !(url.protocol === 'https:' || (local && url.protocol === 'http:'))) {
    throw new Error(name + ' must be an HTTPS origin (HTTP is allowed on localhost).')
  }
  return url.origin
}

const publicOrigin = configuredOrigin('WRENCH_PUBLIC_URL')
const portal = configuredOrigin('AUTHELIA_URL')
const group = process.env.AUTHELIA_GROUP?.trim()
if (!group) throw new Error('Set AUTHELIA_GROUP to the group allowed to use the garage.')

export async function authorize(req, res) {
  const read = req.method === 'GET' || req.method === 'HEAD'
  if (!read && req.headers.origin !== publicOrigin) {
    res.writeHead(403).end()
    return false
  }
  if (!req.url.startsWith('/')) {
    res.writeHead(400).end()
    return false
  }

  const target = new URL(publicOrigin + req.url)
  const isDocument = read && req.headers.accept?.includes('text/html') && !target.pathname.startsWith('/api/')
  const login = new URL(portal)
  login.searchParams.set('rd', target.href)
  if (read && target.pathname === '/auth/sign-in') {
    let destination = new URL('/', publicOrigin)
    try {
      const requested = new URL(target.searchParams.get('returnTo') ?? '/', publicOrigin)
      if (requested.origin === publicOrigin && /^\/(?:garage|vehicles\/[1-9]\d*\/(?:home|expenses|stats|maintenance))?$/.test(requested.pathname)) {
        destination = requested
      }
    } catch { /* Start at the garage when the return path is invalid. */ }
    login.searchParams.set('rd', destination.href)
    res.writeHead(302, { Location: login.href }).end()
    return false
  }
  try {
    const response = await fetch(portal + '/api/authz/auth-request', {
      headers: {
        Cookie: req.headers.cookie ?? '',
        'X-Original-URL': target.href,
        'X-Original-Method': req.method
      },
      redirect: 'manual',
      signal: AbortSignal.timeout(5000)
    })
    await response.body?.cancel()
    const cookies = response.headers.getSetCookie()
    if (cookies.length) res.setHeader('Set-Cookie', cookies)
    if (response.status === 200) {
      const groups = response.headers.get('Remote-Groups')?.split(',').map(value => value.trim())
      const user = response.headers.get('Remote-User')
      if (user && groups?.includes(group)) {
        const account = createHash('sha256').update(JSON.stringify([portal, user])).digest('hex')
        res.setHeader('X-Wrench-Account', account)
        return true
      }
      if (isDocument) {
        const href = login.href.replaceAll('&', '&amp;').replaceAll('"', '&quot;')
        res.writeHead(403, { 'Content-Type': 'text/html; charset=utf-8', 'X-Wrench-Auth': 'required' })
          .end(`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="color-scheme" content="light dark"><title>Access denied · Wrench</title><style>body{font:1rem system-ui;max-width:36rem;margin:3rem auto;padding:0 1rem}a{display:inline-flex;align-items:center;min-height:44px}</style><main><h1>Access denied</h1><p>Your account does not have access to this garage. Ask the garage administrator for access or switch accounts.</p><a href="${href}">Open sign-in portal</a></main></html>`)
      } else res.writeHead(403, { 'X-Wrench-Auth': 'required' }).end()
    } else if (response.status === 401 && isDocument) {
      res.writeHead(302, { Location: login.href }).end()
    } else {
      const status = [401, 403].includes(response.status) ? response.status : 503
      res.writeHead(status, { 'X-Wrench-Auth': 'required' }).end()
    }
  } catch {
    res.writeHead(503, { 'X-Wrench-Auth': 'unavailable' }).end()
  }
  return false
}
