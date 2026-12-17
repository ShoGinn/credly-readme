const test = require('node:test')
const assert = require('node:assert/strict')
const { run, update, badges, selectImages } = require('./index')
const env = { INPUT_USERNAME: 'example', INPUT_TOKEN: 'test', INPUT_SIZE: '80', INPUT_LIMIT: '1',
  GITHUB_API_URL: 'https://api.github.com', GITHUB_REPOSITORY: 'owner/repo' }
const markers = '<!--START_SECTION:badges--><!--END_SECTION:badges-->'
function feed(page) {
  return { metadata: { count: 1, total_count: 2, current_page: page, total_pages: 2 },
    data: [{ id: '11111111-1111-1111-1111-11111111111' + page, public: true, state: 'accepted',
      image_url: 'https://images.credly.com/images/a.png', issued_at_date: '2025-01-0' + page,
      badge_template: { name: 'Badge "' + page + '" & <test>' } }] }
}
function markdownResponse(options) {
  const { text } = JSON.parse(options.body)
  return [...text.matchAll(/alt="badge-(\d+)-(\d+)"/g)].map(([, i, j]) =>
    `<img src="https://camo.githubusercontent.com/${i}/${j}" alt="badge-${i}-${j}">`).join('\n')
}
test('fetch all pages without credentials, limit after sorting, write once with SHA', async () => {
  let text = 'Intro\r\n' + markers + '\r\nTail'
  let writes = 0
  async function api(url, options, format) {
    if (url.startsWith('https://www.credly.com/')) {
      assert.equal(options, undefined)
      return feed(Number(new URL(url).searchParams.get('page')))
    }
    if (format === 'image') {
      assert.equal(options, undefined)
      return true
    }
    assert.equal(options.headers.Authorization, 'Bearer test')
    if (url === 'https://api.github.com/markdown') {
      assert.equal(format, 'text')
      return markdownResponse(options)
    }
    if (url.endsWith('/readme')) return { path: 'README.md', type: 'file', sha: 'old',
      encoding: 'base64', content: Buffer.from(text).toString('base64') }
    assert.equal(url, 'https://api.github.com/repos/owner/repo/contents/README.md')
    assert.equal(options.method, 'PUT')
    const body = JSON.parse(options.body)
    assert.equal(body.sha, 'old')
    text = Buffer.from(body.content, 'base64').toString()
    writes++
  }
  await run(env, api)
  await run(env, api)
  assert.equal(writes, 1)
  assert.match(text, /Badge &quot;2&quot; &amp; &lt;test&gt;/)
  assert.equal(text.match(/<img/g).length, 1)
  assert.match(text, /width="80" height="80"/)
  assert.ok(text.startsWith('Intro\r\n') && text.endsWith('\r\nTail'))
})
test('select a working Credly variant and probe duplicate images only once', async () => {
  const item = feed(1).data[0]
  const calls = []
  async function api(url, options, format) {
    if (format === 'text') return markdownResponse(options)
    assert.equal(options, undefined)
    calls.push(url)
    return url.endsWith('/0/3')
  }
  const result = await selectImages([item, item], api, env.GITHUB_API_URL, {})
  assert.equal(result[0].image_url, 'https://images.credly.com/size/220x220/images/a.png')
  assert.equal(result[1].image_url, result[0].image_url)
  assert.equal(calls.length, 4)
  assert.equal(item.image_url, 'https://images.credly.com/images/a.png')
})
test('preserve working originals and select variants independently', async () => {
  const first = feed(1).data[0]
  const second = { ...feed(2).data[0], image_url: 'https://images.credly.com/images/b.png' }
  async function api(url, options, format) {
    if (format === 'text') return markdownResponse(options)
    return url.endsWith('/0/0') || url.endsWith('/1/1')
  }
  const result = await selectImages([first, second], api, env.GITHUB_API_URL, {})
  assert.equal(result[0].image_url, first.image_url)
  assert.equal(result[1].image_url, 'https://images.credly.com/size/80x80/images/b.png')
})
test('do not write the README if no image variant works', async () => {
  let writes = 0
  async function api(url, options, format) {
    if (url.startsWith('https://www.credly.com/')) return feed(Number(new URL(url).searchParams.get('page')))
    if (format === 'image') return false
    if (format === 'text') return markdownResponse(options)
    if (url.endsWith('/readme')) return { path: 'README.md', type: 'file', sha: 'old',
      encoding: 'base64', content: Buffer.from(markers).toString('base64') }
    writes++
  }
  await assert.rejects(run(env, api), /No working image/)
  assert.equal(writes, 0)
})
test('reject incomplete or untrusted GitHub Markdown image responses', async () => {
  const item = feed(1).data[0]
  await assert.rejects(selectImages([item], () => '<img src="https://example.com/image" alt="badge-0-0">',
    env.GITHUB_API_URL, {}), /Unexpected GitHub Markdown/)
  await assert.rejects(selectImages([item], () => '', env.GITHUB_API_URL, {}), /Incomplete GitHub Markdown/)
})
test('reject missing, reversed and duplicate markers', () => {
  for (const text of ["", markers + markers, "<!--END_SECTION:badges--><!--START_SECTION:badges-->"])
    assert.throws(() => update(text, [], 80, 0), /marker/)
})
test('inconsistent, private, duplicate and empty results fail before GitHub access', async () => {
  for (const change of [f => f.metadata.total_count++, f => f.data[0].public = false,
    f => f.data = feed(1).data, f => f.data = [], f => f.data[0].image_url = 'https://example.com/x']) {
    const second = feed(2)
    change(second)
    let calls = 0
    await assert.rejects(run(env, () => ++calls === 1 ? feed(1) : second), /Credly/)
    assert.equal(calls, 2)
  }
})
test('validate inputs', async () => {
  await assert.rejects(badges('../other'), /username/)
  await assert.rejects(run({ ...env, INPUT_LIMIT: '-1' }), /integer/)
})

const { request } = require('./index')
const url = 'https://example.com/'
test('retry rate-limited reads but never replay a write or retry a 404', async t => {
  const fetch = t.mock.method(global, 'fetch', async () => Response.json({ ok: true }))
  fetch.mock.mockImplementationOnce(async () => new Response(null, { status: 429, headers: { 'Retry-After': '0' } }))
  assert.deepEqual(await request(url), { ok: true })
  fetch.mock.mockImplementation(async () => new Response(null, { status: 503 }))
  await assert.rejects(request(url, { method: 'PUT' }), /503/)
  fetch.mock.mockImplementation(async () => new Response(null, { status: 404 }))
  await assert.rejects(request(url), /404/)
  assert.equal(fetch.mock.callCount(), 4)
})
test('retry timed out reads twice and stop', async t => {
  const fetch = t.mock.method(global, 'fetch', async () => { throw new DOMException('timeout', 'TimeoutError') })
  await assert.rejects(request(url), /timeout/)
  assert.equal(fetch.mock.callCount(), 3)
})
test('overall deadline interrupts retry delays', async t => {
  const fetch = t.mock.method(global, 'fetch', async () =>
    new Response(null, { status: 429, headers: { 'Retry-After': '30' } }))
  await assert.rejects(request(url, {}, AbortSignal.timeout(20)), { name: 'AbortError' })
  assert.equal(fetch.mock.callCount(), 1)
})
test('invalid issue dates identify the source row', async () => {
  const page = feed(1)
  page.data[0].issued_at_date = '2026-02-30'
  await assert.rejects(badges('example', () => page), /Credly page 1, badge 1/)
})
test('retry GitHub throttling but stop on ordinary forbidden responses', async t => {
  const fetch = t.mock.method(global, 'fetch', async () => new Response(null, { status: 403 }))
  fetch.mock.mockImplementationOnce(async () => new Response(null, { status: 403, headers: { 'Retry-After': '0' } }))
  await assert.rejects(request(url), /403/)
  assert.equal(fetch.mock.callCount(), 2)
})
test('image probes reject non-images and unavailable variants', async t => {
  const fetch = t.mock.method(global, 'fetch', async () => new Response(null, { status: 400 }))
  assert.equal(await request(url, {}, AbortSignal.timeout(1000), 'image'), false)
  fetch.mock.mockImplementation(async () => new Response(null, { status: 504, headers: { 'Retry-After': '0' } }))
  assert.equal(await request(url, {}, AbortSignal.timeout(1000), 'image'), false)
  assert.equal(fetch.mock.callCount(), 4)
  fetch.mock.mockImplementation(async () => new Response('not an image', { headers: { 'Content-Type': 'text/plain' } }))
  assert.equal(await request(url, {}, AbortSignal.timeout(1000), 'image'), false)
  fetch.mock.mockImplementation(async () => new Response('image', { headers: { 'Content-Type': 'image/png' } }))
  assert.equal(await request(url, {}, AbortSignal.timeout(1000), 'image'), true)
})
