const test = require('node:test')
const assert = require('node:assert/strict')
const { run, update, badges } = require('./index')
const env = { INPUT_USERNAME: 'example', INPUT_TOKEN: 'test', INPUT_SIZE: '80', INPUT_LIMIT: '1',
  GITHUB_API_URL: 'https://api.github.com', GITHUB_REPOSITORY: 'owner/repo' }
const markers = '<!--START_SECTION:badges--><!--END_SECTION:badges-->'
function feed(page) {
  return { metadata: { count: 1, total_count: 2, current_page: page, total_pages: 2 },
    data: [{ id: '11111111-1111-1111-1111-11111111111' + page, public: true, state: 'accepted',
      image_url: 'https://images.credly.com/images/badge-' + page + '.png', issued_at_date: '2025-01-0' + page,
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
  assert.equal(text.match(/<img(?=\s|\/?>)/g).length, 1)
  const newest = feed(2).data[0]
  const badgeLink = text.match(/<a(\s[^>]*)>\s*<img(\s[^>]*)>\s*<\/a>/)
  assert.ok(badgeLink, 'Expected the badge image inside its verification link')
  assert.equal(badgeLink[2].match(/\ssrc\s*=\s*"([^"]+)"/)?.[1], newest.image_url)
  assert.equal(badgeLink[1].match(/\shref\s*=\s*"([^"]+)"/)?.[1],
    `https://www.credly.com/badges/${newest.id}/public_url`)
  assert.match(badgeLink[2], /\swidth\s*=\s*"80"/)
  assert.match(badgeLink[2], /\sheight\s*=\s*"80"/)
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
test('surface a stale README SHA conflict without another write or a success message', async t => {
  const log = t.mock.method(console, 'log', () => {})
  const writes = []
  t.mock.method(global, 'fetch', async (target, options) => {
    if (target.startsWith('https://www.credly.com/'))
      return Response.json(feed(Number(new URL(target).searchParams.get('page'))))
    if (target.endsWith('/readme')) return Response.json({
      path: 'README.md', type: 'file', sha: 'stale', encoding: 'base64',
      content: Buffer.from(markers).toString('base64')
    })
    assert.equal(target, 'https://api.github.com/repos/owner/repo/contents/README.md')
    assert.equal(options.method, 'PUT')
    writes.push(JSON.parse(options.body).sha)
    return Response.json({ message: 'README changed concurrently' }, { status: 409 })
  })
  await assert.rejects(run(env), /HTTP 409/)
  assert.deepEqual(writes, ['stale'])
  assert.ok(!log.mock.calls.some(({ arguments: args }) => args.includes('README updated')))
})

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
