'use strict'

const start = '<!--START_SECTION:badges-->'
const end = '<!--END_SECTION:badges-->'

const { setTimeout: sleep } = require('node:timers/promises')

async function request(url, options = {}, deadline = AbortSignal.timeout(60000), format = 'json') {
  for (let attempt = 0; ; attempt++) {
    deadline.throwIfAborted()
    const retry = !options.method && attempt < 2
    let delay = 500 * 2 ** attempt
    try {
      const signal = AbortSignal.any([deadline, AbortSignal.timeout(15000)])
      const response = await fetch(url, { ...options, redirect: 'error', signal })
      if (response.ok) {
        if (format === 'image') {
          const image = /^image\//i.test(response.headers.get('content-type') || '')
          await response.body?.cancel()
          return image
        }
        return format === 'text' ? await response.text() : await response.json()
      }
      await response.body?.cancel()
      const { status } = response
      if (format === 'image' && ([400, 404, 413, 415].includes(status) || (status >= 500 && attempt === 2)))
        return false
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

function imageCandidates(url) {
  return [url, ...[80, 110, 220, 340, 680].map(size =>
    url.replace('https://images.credly.com/images/', `https://images.credly.com/size/${size}x${size}/images/`))]
}

function previousImage(url, previous) {
  return imageCandidates(url).find(candidate => previous.includes(` src="${escape(candidate)}"`)) ?? url
}

async function imageProxies(candidates, api, githubUrl, headers) {
  const text = candidates.flatMap((variants, i) => variants.map((url, j) =>
    `<img src="${escape(url)}" alt="badge-${i}-${j}">`)).join('\n')
  const html = await api(githubUrl + '/markdown', {
    headers, method: 'POST', body: JSON.stringify({ text, mode: 'gfm' })
  }, 'text')
  const proxies = candidates.map(variants => Array(variants.length))
  for (const [tag] of html.matchAll(/<img\s[^>]*>/g)) {
    const alt = tag.match(/\salt="badge-(\d+)-(\d+)"/)
    const src = tag.match(/\ssrc="([^"]+)"/)
    if (!alt || !src) throw new Error('Unexpected GitHub Markdown image response')
    const i = Number(alt[1]), j = Number(alt[2])
    if (!proxies[i] || j >= proxies[i].length || proxies[i][j] ||
        !/^https:\/\/camo\.githubusercontent\.com\/[a-f0-9/]+$/.test(src[1]))
      throw new Error('Unexpected GitHub Markdown image response')
    proxies[i][j] = src[1]
  }
  if (proxies.some(variants => variants.filter(Boolean).length !== variants.length))
    throw new Error('Incomplete GitHub Markdown image response')
  return proxies
}

// Credly's image variants can return different content types through GitHub's proxy.
async function selectImages(items, api, githubUrl, headers, previous = '') {
  const urls = [...new Set(items.map(item => item.image_url))]
  const selected = new Map(urls.map(url => [url, previousImage(url, previous)]))
  for (let offset = 0; offset < urls.length; offset += 50) {
    const batch = urls.slice(offset, offset + 50)
    const candidates = batch.map(imageCandidates)
    let proxies
    try {
      proxies = await imageProxies(candidates, api, githubUrl, headers)
    } catch (error) {
      console.warn(`Badge image checks unavailable: ${error.message}; keeping existing or original URLs for unchecked badges`)
      break
    }
    let next = 0
    async function worker() {
      for (let i; (i = next++) < batch.length;) {
        let found = false
        for (let j = 0; j < candidates[i].length; j++) {
          let works
          try {
            works = await api(proxies[i][j], undefined, 'image')
          } catch {
            continue
          }
          if (works) {
            selected.set(batch[i], candidates[i][j])
            found = true
            break
          }
        }
        if (!found) console.warn(`No working image variant for ${batch[i]}; keeping the existing or original URL`)
      }
    }
    await Promise.all(Array.from({ length: Math.min(8, batch.length) }, worker))
  }
  return items.map(item => ({ ...item, image_url: selected.get(item.image_url) }))
}

function client(deadline = AbortSignal.timeout(60000)) {
  return (url, options, format) => request(url, options, deadline, format)
}

async function run(env, api = client(), imageApi) {
  // Leave at least 15 seconds in the sync budget for the README write.
  const imageCutoff = AbortSignal.timeout(45000)
  const size = Number(env.INPUT_SIZE)
  const limit = Number(env.INPUT_LIMIT)
  const fallback = env['INPUT_IMAGE-FALLBACK'] ?? 'false'
  if (!Number.isSafeInteger(size) || size < 1 || !Number.isSafeInteger(limit) || limit < 0)
    throw new Error('Expected integer size > 0 and limit >= 0')
  if (fallback !== 'true' && fallback !== 'false')
    throw new Error('Expected image-fallback to be true or false')
  const items = await badges(env.INPUT_USERNAME, api)
  const repo = `${env.GITHUB_API_URL}/repos/${env.GITHUB_REPOSITORY}`
  const headers = { Authorization: 'Bearer ' + env.INPUT_TOKEN, 'Content-Type': 'application/json' }
  const file = await api(repo + '/readme', { headers })
  if (file.encoding !== 'base64' || file.type !== 'file') throw new Error('Unsupported README')
  const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(Buffer.from(file.content, 'base64'))
  let next = update(text, items, size, limit)
  if (fallback === 'true' && env.GITHUB_API_URL === 'https://api.github.com') {
    const previous = text.split(start)[1].split(end)[0]
    const probe = imageApi ?? client(AbortSignal.any([imageCutoff, AbortSignal.timeout(10000)]))
    const images = await selectImages(items.slice(0, limit || undefined), probe, env.GITHUB_API_URL, headers, previous)
    next = update(text, images, size, limit)
  }
  if (text === next) return console.log('README unchanged')
  const path = file.path.split('/').map(encodeURIComponent).join('/')
  await api(repo + '/contents/' + path, { headers, method: 'PUT', body: JSON.stringify({
    message: 'docs: sync Credly badges', sha: file.sha, content: Buffer.from(next).toString('base64')
  }) })
  console.log('README updated')
}

module.exports = { badges, update, run, request, selectImages }
if (require.main === module) run(process.env).catch(error => {
  console.error(error.message)
  process.exitCode = 1
})
