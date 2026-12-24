const test = require('node:test')
const assert = require('node:assert/strict')
const { run, update, badges, selectImages } = require('./index')
const env = { INPUT_USERNAME: 'example', INPUT_TOKEN: 'test', INPUT_SIZE: '80', INPUT_LIMIT: '1',
  GITHUB_API_URL: 'https://api.github.com', GITHUB_REPOSITORY: 'owner/repo' }
const markers = '<!--START_SECTION:badges--><!--END_SECTION:badges-->'
function feed(page) {
  return { metadata: { count: 1, total_count: 2, current_page: page, total_pages: 2 },
    data: [{ id: '11111111-1111-1111-1111-11111111111' + page, public: true, state: 'accepted',
      image_url: 'https://images.credly.com/images/badge-' + page + '.png', issued_at_date: '2025-01-0' + page,
      badge_template: { name: 'Badge "' + page + '" & <test>' } }] }
}
function markdownResponse(options) {
  const { text } = JSON.parse(options.body)
  return [...text.matchAll(/alt="badge-(\d+)-(\d+)"/g)].map(([, i, j]) =>
    `<img src="https://camo.githubusercontent.com/${i}/${j}" alt="badge-${i}-${j}">`).join('\n')
}
for (const config of [env, { ...env, GITHUB_API_URL: 'https://github.example/api/v3', 'INPUT_IMAGE-FALLBACK': 'true' }]) {
  test(`sync original images with one SHA-guarded write on ${config.GITHUB_API_URL}`, async () => {
    let text = 'Intro\r\n' + markers + '\r\nTail'
    let writes = 0
    let probes = 0
    const probe = async () => { probes++; throw new Error('Unexpected image probe') }
    async function api(url, options) {
      if (url.startsWith('https://www.credly.com/')) {
        assert.equal(options, undefined)
        return feed(Number(new URL(url).searchParams.get('page')))
      }
      assert.equal(options.headers.Authorization, 'Bearer test')
      if (url.endsWith('/readme')) return { path: 'README.md', type: 'file', sha: 'old',
        encoding: 'base64', content: Buffer.from(text).toString('base64') }
      assert.equal(url, config.GITHUB_API_URL + '/repos/owner/repo/contents/README.md')
      assert.equal(options.method, 'PUT')
      const body = JSON.parse(options.body)
      assert.equal(body.sha, 'old')
      text = Buffer.from(body.content, 'base64').toString()
      writes++
    }
    await run(config, api, probe)
    await run(config, api, probe)
    assert.equal(probes, 0)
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
}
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
  assert.equal(result[0].image_url, 'https://images.credly.com/size/220x220/images/badge-1.png')
  assert.equal(result[1].image_url, result[0].image_url)
  assert.equal(calls.length, 4)
  assert.equal(item.image_url, feed(1).data[0].image_url)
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
test('opt in to image checks and keep syncing when one badge exhausts its candidates', async t => {
  const warn = t.mock.method(console, 'warn', () => {})
  const previous = 'https://images.credly.com/size/110x110/images/badge-2.png'
  const initial = markers.replace('<!--END', `<img src="${previous}"><!--END`)
  const writes = []
  async function api(url, options) {
    if (url.startsWith('https://www.credly.com/')) return feed(Number(new URL(url).searchParams.get('page')))
    if (url.endsWith('/readme')) return { path: 'README.md', type: 'file', sha: 'old',
      encoding: 'base64', content: Buffer.from(initial).toString('base64') }
    assert.equal(url, 'https://api.github.com/repos/owner/repo/contents/README.md')
    assert.equal(options.method, 'PUT')
    writes.push(JSON.parse(options.body))
  }
  async function probe(url, options, format) {
    if (format === 'text') {
      assert.equal(url, 'https://api.github.com/markdown')
      assert.equal(options.headers.Authorization, 'Bearer test')
      return markdownResponse(options)
    }
    assert.equal(options, undefined)
    if (url.endsWith('/0/0')) throw new Error('Image connection failed')
    return url.endsWith('/1/1')
  }
  await run({ ...env, 'INPUT_IMAGE-FALLBACK': 'true', INPUT_LIMIT: '0' }, api, probe)
  assert.equal(writes.length, 1)
  assert.equal(writes[0].sha, 'old')
  const output = Buffer.from(writes[0].content, 'base64').toString()
  assert.ok(output.includes(`src="${previous}"`))
  assert.ok(output.includes('src="https://images.credly.com/size/80x80/images/badge-1.png"'))
  assert.equal(warn.mock.callCount(), 1)
})
test('skip image probes after incomplete or untrusted GitHub Markdown responses', async t => {
  const warn = t.mock.method(console, 'warn', () => {})
  const item = feed(1).data[0]
  let probes = 0
  for (const html of ['<img src="https://example.com/image" alt="badge-0-0">', '', '<img-placeholder src="https://camo.githubusercontent.com/0/0" alt="badge-0-0">']) {
    const result = await selectImages([item], async (url, options, format) => {
      if (format === 'text') return html
      probes++
      return true
    }, env.GITHUB_API_URL, {})
    assert.equal(result[0].image_url, item.image_url)
  }
  assert.equal(probes, 0)
  assert.equal(warn.mock.callCount(), 3)
})
test('keep completed image choices when a later Markdown batch fails', async t => {
  t.mock.method(console, 'warn', () => {})
  const items = Array.from({ length: 51 }, (_, n) => ({
    image_url: `https://images.credly.com/images/badge-${n}.png`
  }))
  let batches = 0
  const result = await selectImages(items, async (url, options, format) => {
    if (format === 'text') {
      if (++batches === 2) throw new Error('Markdown unavailable')
      return markdownResponse(options)
    }
    return url.endsWith('/1')
  }, env.GITHUB_API_URL, {})
  assert.equal(result[0].image_url, 'https://images.credly.com/size/80x80/images/badge-0.png')
  assert.equal(result[50].image_url, items[50].image_url)
})
test('a stalled Markdown request loses its probe budget before the README write', async t => {
  t.mock.method(console, 'warn', () => {})
  const deadlines = []
  t.mock.method(AbortSignal, 'timeout', milliseconds => {
    const controller = new AbortController()
    deadlines.push({ milliseconds, controller })
    return controller.signal
  })
  let probeAborted = false
  const writes = []
  t.mock.method(global, 'fetch', async (target, options) => {
    if (target.startsWith('https://www.credly.com/'))
      return Response.json(feed(Number(new URL(target).searchParams.get('page'))))
    if (target.endsWith('/readme')) return Response.json({
      path: 'README.md', type: 'file', sha: 'old', encoding: 'base64',
      content: Buffer.from(markers).toString('base64')
    })
    if (target === 'https://api.github.com/markdown') {
      for (const { milliseconds, controller } of deadlines)
        if (milliseconds <= 10000) controller.abort(new DOMException('Probe timed out', 'TimeoutError'))
      probeAborted = options.signal.aborted
      throw options.signal.reason ?? new Error('Probe was still running after its budget')
    }
    assert.equal(target, 'https://api.github.com/repos/owner/repo/contents/README.md')
    assert.equal(options.method, 'PUT')
    assert.equal(probeAborted, true, 'The Markdown request must be aborted within its 10-second budget before writing')
    assert.equal(options.signal.aborted, false)
    writes.push(JSON.parse(options.body))
    return Response.json({})
  })
  await run({ ...env, 'INPUT_IMAGE-FALLBACK': 'true' })
  assert.equal(writes.length, 1)
  assert.equal(writes[0].sha, 'old')
  assert.ok(Buffer.from(writes[0].content, 'base64').toString().includes(feed(2).data[0].image_url))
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
