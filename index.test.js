const test = require('node:test')
const assert = require('node:assert/strict')
const { run, update, badges } = require('./index')
const env = { INPUT_USERNAME: 'example', INPUT_TOKEN: 'test', INPUT_SIZE: '80', INPUT_LIMIT: '1',
  GITHUB_API_URL: 'https://api.github.com', GITHUB_REPOSITORY: 'owner/repo' }
const markers = '<!--START_SECTION:badges--><!--END_SECTION:badges-->'
function feed(page) {
  return { metadata: { count: 1, total_count: 2, current_page: page, total_pages: 2 },
    data: [{ id: '11111111-1111-1111-1111-11111111111' + page, public: true, state: 'accepted',
      image_url: 'https://images.credly.com/images/a.png', issued_at_date: '2025-01-0' + page,
      badge_template: { name: 'Badge "' + page + '" & <test>' } }] }
}
test('fetch all pages without credentials, limit after sorting, write once with SHA', async () => {
  let text = 'Intro\r\n' + markers + '\r\nTail'
  let writes = 0
  async function api(url, options) {
    if (url.startsWith('https://www.credly.com/')) {
      assert.equal(options, undefined)
      return feed(Number(new URL(url).searchParams.get('page')))
    }
    assert.equal(options.headers.Authorization, 'Bearer test')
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
