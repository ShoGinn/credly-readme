'use strict'

const start = '<!--START_SECTION:badges-->'
const end = '<!--END_SECTION:badges-->'

const { setTimeout: sleep } = require('node:timers/promises')

async function request(url, options = {}, deadline = AbortSignal.timeout(60000)) {
  for (let attempt = 0; ; attempt++) {
    deadline.throwIfAborted()
    const retry = !options.method && attempt < 2
    let delay = 500 * 2 ** attempt
    try {
      const signal = AbortSignal.any([deadline, AbortSignal.timeout(15000)])
      const response = await fetch(url, { ...options, redirect: 'error', signal })
      if (response.ok) return await response.json()
      await response.body?.cancel()
      const { status } = response
      const after = response.headers.get('retry-after')
      const throttled = status === 429 || (status === 403 && after && (/^\d+$/.test(after) || Number.isFinite(Date.parse(after))))
      if (!retry || (!throttled && status < 500))
        throw new Error(`HTTP ${status} from ${new URL(url).hostname}`)
      if (after) {
        const ms = /^\d+$/.test(after) ? Number(after) * 1000 : Date.parse(after) - Date.now()
        if (ms > 60000) throw new Error(`HTTP ${status}: Retry-After exceeds action deadline`)
        if (ms >= 0) delay = ms
      }
    } catch (error) {
      if (!retry || !(error instanceof TypeError || error.name === 'TimeoutError')) throw error
    }
    await sleep(delay, undefined, { signal: deadline })
  }
}

async function badges(username, get = client()) {
  if (!/^[a-z0-9][a-z0-9._-]*$/i.test(username || '')) throw new Error('Invalid Credly username')
  const seen = new Map()
  let total, pages
  for (let page = 1; ; page++) {
    const { data, metadata: m } = await get(`https://www.credly.com/users/${username}/badges.json?page=${page}`)
    total ??= m.total_count
    pages ??= m.total_pages
    if (!Number.isSafeInteger(pages) || pages < 1 || pages > 100 ||
        !Array.isArray(data) || !data.length || m.current_page !== page ||
        m.count !== data.length || m.total_count !== total || m.total_pages !== pages)
      throw new Error('Empty or inconsistent Credly feed')
    for (const [index, b] of data.entries()) {
      const location = `Credly page ${page}, badge ${index + 1}`
      if (!b || b.public !== true || b.state !== 'accepted' || seen.has(b.id))
        throw new Error(`${location}: missing, non-public, unaccepted or duplicate badge`)
      const name = b.badge_template?.name
      if (!/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(b.id) ||
          !/^https:\/\/images\.credly\.com\/images\/[^\s\\]+$/.test(b.image_url) ||
          typeof name !== 'string' || !name.trim() ||
          !/^\d{4}-\d\d-\d\d$/.test(b.issued_at_date) ||
          Number.isNaN(Date.parse(b.issued_at_date)) ||
          new Date(b.issued_at_date).toISOString().slice(0, 10) !== b.issued_at_date)
        throw new Error(`${location}: invalid ID, image URL, name or issue date`)
      seen.set(b.id, b)
    }
    if (page === pages) break
  }
  if (seen.size !== total) throw new Error('Incomplete Credly feed')
  return [...seen.values()].sort((a, b) =>
    b.issued_at_date.localeCompare(a.issued_at_date) || a.id.localeCompare(b.id))
}

function escape(value) {
  return value.replaceAll('&', '&amp;').replaceAll('"', '&quot;')
    .replaceAll('<', '&lt;').replaceAll('>', '&gt;').replace(/\s+/g, ' ')
}

function update(text, items, size, limit) {
  const [before, rest, extra] = text.split(start)
  if (extra !== undefined || before.includes(end) || rest?.split(end).length !== 2)
    throw new Error('Expected exactly one ordered badge marker pair')
  const lines = items.slice(0, limit || items.length).map(b =>
    `<a href="https://www.credly.com/badges/${b.id}/public_url"><img src="${escape(b.image_url)}" alt="${escape(b.badge_template.name)}" width="${size}" height="${size}"></a>`)
  return [before + start, ...lines, end + rest.split(end)[1]].join(text.includes('\r\n') ? '\r\n' : '\n')
}

function client() {
  const deadline = AbortSignal.timeout(60000)
  return (url, options) => request(url, options, deadline)
}

async function run(env, api = client()) {
  const size = Number(env.INPUT_SIZE)
  const limit = Number(env.INPUT_LIMIT)
  if (!Number.isSafeInteger(size) || size < 1 || !Number.isSafeInteger(limit) || limit < 0)
    throw new Error('Expected integer size > 0 and limit >= 0')
  const items = await badges(env.INPUT_USERNAME, api)
  const repo = `${env.GITHUB_API_URL}/repos/${env.GITHUB_REPOSITORY}`
  const headers = { Authorization: 'Bearer ' + env.INPUT_TOKEN, 'Content-Type': 'application/json' }
  const file = await api(repo + '/readme', { headers })
  if (file.encoding !== 'base64' || file.type !== 'file') throw new Error('Unsupported README')
  const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(Buffer.from(file.content, 'base64'))
  const next = update(text, items, size, limit)
  if (text === next) return console.log('README unchanged')
  const path = file.path.split('/').map(encodeURIComponent).join('/')
  await api(repo + '/contents/' + path, { headers, method: 'PUT', body: JSON.stringify({
    message: 'docs: sync Credly badges', sha: file.sha, content: Buffer.from(next).toString('base64')
  }) })
  console.log('README updated')
}

module.exports = { badges, update, run, request }
if (require.main === module) run(process.env).catch(error => {
  console.error(error.message)
  process.exitCode = 1
})
