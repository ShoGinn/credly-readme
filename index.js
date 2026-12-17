'use strict'

const start = '<!--START_SECTION:badges-->'
const end = '<!--END_SECTION:badges-->'

async function request(url, options = {}) {
  for (let attempt = 0; ; attempt++) {
    try {
      const response = await fetch(url, { ...options, redirect: 'error', signal: AbortSignal.timeout(15000) })
      if (response.ok) return await response.json()
      if (response.status < 500 || options.method || attempt === 2)
        throw new Error(`HTTP ${response.status} from ${new URL(url).hostname}`)
    } catch (error) {
      if (options.method || attempt === 2 || !(error instanceof TypeError || error.name === 'TimeoutError')) throw error
    }
    await new Promise(resolve => setTimeout(resolve, 500 * 2 ** attempt))
  }
}

async function badges(username, get = request) {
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
    for (const b of data) {
      const name = b.badge_template?.name
      if (b.public !== true || b.state !== 'accepted' || seen.has(b.id) ||
          !/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(b.id) ||
          !/^https:\/\/images\.credly\.com\/images\/[^\s\\]+$/.test(b.image_url) ||
          typeof name !== 'string' || !name.trim() ||
          !/^\d{4}-\d\d-\d\d$/.test(b.issued_at_date) ||
          new Date(b.issued_at_date).toISOString().slice(0, 10) !== b.issued_at_date)
        throw new Error('Invalid or duplicate Credly badge')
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

async function run(env, api = request) {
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

module.exports = { badges, update, run }
if (require.main === module) run(process.env).catch(error => {
  console.error(error.message)
  process.exitCode = 1
})
