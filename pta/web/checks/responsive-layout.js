/* 响应式布局检查：临时后端 + 真实 dist + 登录后逐页量宽度。
   覆盖 360 / 390 / 768 / 1280；只查布局，不发真实站请求。 */
const { spawn } = require('child_process')
const fs = require('fs')
const os = require('os')
const path = require('path')
const { DatabaseSync } = require('node:sqlite')
const { loadPlaywright, launchChromium } = require('./browser')

const ROOT = path.resolve(__dirname, '..', '..')
const TMP_ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'pta-responsive-'))
const DATA = path.join(TMP_ROOT, 'data')
fs.mkdirSync(DATA)
const PORT = Number(process.env.PTA_RESPONSIVE_PORT || 8092)
const BASE = 'http://127.0.0.1:' + PORT
const USER = 'admin'
const PASS = 'demo-pass'
const WIDTHS = [320, 360, 390, 768, 1280]
const failures = []
const passes = []
const { chromium } = loadPlaywright()

function fail(where, msg) { failures.push(where + ' · ' + msg) }
function ok(where, msg) { passes.push(where + ' · ' + msg) }
function need(where, cond, msg) { if (!cond) fail(where, msg) }

async function waitUp() {
  const end = Date.now() + 10000
  while (Date.now() < end) {
    try { const r = await fetch(BASE + '/api/health'); if (r.ok) return } catch (e) { /* 忽略：失败不影响主流程 */ }
    await new Promise(r => setTimeout(r, 120))
  }
  throw new Error('临时后端没起来')
}

function seedDb() {
  const db = new DatabaseSync(path.join(DATA, 'seedpod.db'))
  db.exec(`CREATE TABLE IF NOT EXISTS sites (host TEXT PRIMARY KEY, data TEXT NOT NULL, updated_at TEXT);
    CREATE TABLE IF NOT EXISTS logs (id INTEGER PRIMARY KEY AUTOINCREMENT, ts TEXT, level TEXT, src TEXT, msg TEXT);
    CREATE TABLE IF NOT EXISTS catalog (id TEXT PRIMARY KEY, site TEXT, site_id TEXT, infohash TEXT, title TEXT, status TEXT, data TEXT NOT NULL, created_at TEXT, updated_at TEXT);`)
  const now = new Date().toISOString()
  const ins = db.prepare('INSERT OR REPLACE INTO sites(host, data, updated_at) VALUES(?, ?, ?)')
  for (let i = 1; i <= 305; i++) {
    const host = 'site-' + String(i).padStart(3, '0') + '.example'
    const title = i === 1 ? '这是一个比较长的站点名称示例' : '测试站点 ' + String(i).padStart(3, '0')
    ins.run(host, JSON.stringify({ meta: { name: title, nameZh: title, engine: i % 3 === 0 ? 'unit3d' : (i % 3 === 1 ? 'nexusphp' : 'gazelle') }, search: { cats: { movie: ['401'] } }, publish: {}, settings: {} }), now)
  }
  const log = db.prepare('INSERT INTO logs(ts, level, src, msg) VALUES(?, ?, ?, ?)')
  const logs = [
    ['info', '调度', '定时抓取已关闭'],
    ['warn', '发布', '目标站上传页未识别到表单，已跳过'],
    ['error', '下载器', 'qBittorrent 连接超时，稍后重试'],
    ['info', '查重', '本地库比对完成'],
    ['warn', '站点', '站点 cookie 还有 2 天过期'],
    ['error', '发布', '真发布默认关闭，未发送请求']
  ]
  logs.forEach(function (x, i) { log.run(new Date(Date.now() - i * 60000).toISOString(), x[0], x[1], x[2]) })
  const cat = db.prepare('INSERT OR REPLACE INTO catalog(id, site, site_id, infohash, title, status, data, created_at, updated_at) VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?)')
  for (let i = 1; i <= 30; i++) {
    const id = 'layout_cat_' + i
    cat.run(id, 'site-001.example', String(i), '', '仓库行 ' + i + ' 2024 2160p UHD Blu-ray', 'new',
      JSON.stringify({ id: id, site: 'site-001.example', siteId: String(i), title: '仓库行 ' + i + ' 2024 2160p UHD Blu-ray', status: 'new', version: '2160p', size: '61.8 GB', addedAt: Date.now() - i * 60000 }), now, now)
  }
  db.close()

  fs.writeFileSync(path.join(DATA, 'site-status.json'), JSON.stringify({
    'site-001.example': { pass: true },
    'site-002.example': { pass: true },
    'site-003.example': { pass: true }
  }))
  fs.copyFileSync(path.join(ROOT, '..', 'CHANGELOG.md'), path.join(TMP_ROOT, 'CHANGELOG.md'))
}

async function run() {
  seedDb()
  const dist = path.join(ROOT, 'web', 'dist')
  if (!fs.existsSync(path.join(dist, 'index.html'))) {
    console.error('没有 dist，先 npm run build')
    process.exit(2)
  }
  const child = spawn(process.execPath, [path.join(ROOT, 'server', 'src', 'main.js')], {
    cwd: path.join(ROOT, '..'),
    env: Object.assign({}, process.env, {
      PTA_PORT: String(PORT), PTA_DATA: DATA, PTA_WEB: dist,
      PTA_USER: USER, PTA_PASS: PASS
    }),
    stdio: ['ignore', 'pipe', 'pipe']
  })
  let out = ''
  child.stdout.on('data', d => { out += d })
  child.stderr.on('data', d => { out += d })
  let browser
  try {
    await waitUp()
    /* 塞多条超长日志：既检查横向不撑开，也检查卡片内部可滚动 */
    try {
      const db = new DatabaseSync(path.join(DATA, 'seedpod.db'))
      const insLog = db.prepare('INSERT INTO logs(ts, level, src, msg) VALUES(?, ?, ?, ?)')
      for (let i = 0; i < 20; i++) insLog.run(new Date().toISOString(), 'info', 'layout', 'log ' + i + ' https://example.invalid/' + 'very-long-log-segment-'.repeat(20))
      const insPub = db.prepare('INSERT OR REPLACE INTO published(id, data, created_at) VALUES(?, ?, ?)')
      for (let i = 0; i < 10; i++) {
        insPub.run('layout_pub_' + i, JSON.stringify({
          cn: '响应式最近发布超长标题 ' + i + ' 2024 2160p UHD Blu-ray HEVC TrueHD 7.1',
          site: 'site-001.example', size: '61.8 GB', at: new Date().toISOString()
        }), new Date(Date.now() - i * 60000).toISOString())
      }
      db.close()
    } catch (e) { /* 日志表还没建好时忽略 */ }
    browser = await launchChromium(chromium)
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } })
    const pageErrors = []
    page.on('pageerror', e => pageErrors.push(e.message))

    await page.goto(BASE + '/#dashboard', { waitUntil: 'load' })
    await page.waitForTimeout(700)
    if (await page.locator('#login-mask').isVisible().catch(() => false)) {
      await page.fill('#login-user', USER)
      await page.fill('#login-pass', PASS)
      await page.click('#login-submit')
      await page.waitForSelector('#login-mask', { state: 'detached', timeout: 8000 })
      await page.waitForTimeout(500)
    }

    await page.evaluate(async () => {
      await fetch('/api/catalog', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ items: [
          { title: '响应式检查词条 2024 2160p UHD Blu-ray HEVC TrueHD 7.1 超长标题测试', site: 'site-001.example', res: '2160p', size: '61.8 GB', cat: 'movie', status: 'new' },
          { title: '响应式检查词条 2023 1080p Blu-ray AVC DTS-HD MA', site: 'site-002.example', res: '1080p', size: '22.4 GB', cat: 'movie', status: 'selected' },
          { title: '响应式检查词条 2022 1080i HDTV', site: 'site-003.example', res: '1080i', size: '8.1 GB', cat: 'tv', status: 'archived' }
        ] })
      })
      for (const n of [1, 2, 3]) {
        await fetch('/api/queue', {
          method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            title: '响应式检查待审核标题 ' + n + ' 2024 2160p UHD Blu-ray HEVC TrueHD 7.1 超长内容测试',
            cn: '响应式待审核布局测试标题 ' + n,
            intro: '这里是待审核页的简介文字，用来检查卡片和按钮布局是否正常。',
            site: 'site-001.example', targetSite: 'site-002.example', status: 'pending',
            cat: 'movie', res: '2160p', size: '61.8 GB', shots: ['a.jpg', 'b.jpg', 'c.jpg'], anonymous: false
          })
        })
      }
      for (const [name, url] of [['qB One', 'http://127.0.0.1:1'], ['qB Two', 'http://127.0.0.1:2']]) {
        await fetch('/api/downloaders', {
          method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ name, url, user: 'demo', pass: 'demo' })
        })
      }
    })

    const goto = async (view) => {
      await page.evaluate(v => { location.hash = '#' + v }, view)
      await page.waitForTimeout(800)
      await page.evaluate(() => { document.body.scrollTop = 0; window.scrollTo(0, 0) })
    }

    const measureBase = async (view, width) => {
      const info = await page.evaluate(() => {
        const active = document.querySelector('.view:not([hidden])')
        return {
          active: active ? active.getAttribute('data-view') : '',
          doc: document.documentElement.scrollWidth,
          iw: innerWidth
        }
      })
      const where = view + '@' + width
      need(where, info.active === view, '当前视图不是 ' + view + '（' + info.active + '）')
      need(where, info.doc <= info.iw + 1, '页面横向滚动 doc=' + info.doc + ' iw=' + info.iw)
    }

    const checkSites = async (where) => {
      const r = await page.evaluate(() => {
        const items = [...document.querySelectorAll('[data-view="sites"] .site-item')]
        const first = items[0]
        const name = first && first.querySelector('.si-txt b')
        const list = document.querySelector('[data-view="sites"] .sites-rows')
        const box = e => e ? { right: Math.round(e.getBoundingClientRect().right), w: Math.round(e.getBoundingClientRect().width) } : null
        return { items: items.length, list: box(list), first: box(first), name: name ? { right: Math.round(name.getBoundingClientRect().right), cw: name.clientWidth, sw: name.scrollWidth } : null }
      })
      need(where, r.items > 0, '站点列表没有行')
      need(where, r.first && r.first.right <= (await page.evaluate(() => innerWidth)) + 1, '站点行超出视口')
      need(where, r.name && r.name.sw <= r.name.cw + 1, '站点名被横向裁切')
      const stats = await page.evaluate(() => {
        const box = e => e ? { top: Math.round(e.getBoundingClientRect().top), bottom: Math.round(e.getBoundingClientRect().bottom), right: Math.round(e.getBoundingClientRect().right), cw: e.clientWidth, sw: e.scrollWidth, h: e.clientHeight } : null
        return { bar: box(document.querySelector('#sites-stats .ss-bar')), nums: box(document.querySelector('#sites-stats .ss-nums')), stats: box(document.querySelector('#sites-stats')), iw: innerWidth }
      })
      need(where + '-stats', stats.bar && stats.bar.h >= 6 && stats.bar.right <= stats.iw + 1, '架构进度条没显示或超出视口：' + JSON.stringify(stats.bar))
      need(where + '-stats', stats.stats && stats.stats.sw <= stats.stats.cw + 1, '统计条横向溢出')
      if (Number(where.split('@')[1]) <= 900) {
        need(where + '-stats', stats.bar && stats.nums && stats.bar.bottom <= stats.nums.top + 1, '移动端进度条和数字没分行：' + JSON.stringify({ bar: stats.bar, nums: stats.nums }))
      }
      /* 表盘和展开详情不能横向滚动：手机点开后应完整落在视口内 */
      const first = page.locator('[data-view="sites"] .site-item').first()
      await first.click()
      await page.waitForTimeout(250)
      for (const label of ['登录', '站点', 'Cookie', '识别', '覆盖']) {
        const face = page.locator('#site-detail .watch-tile').filter({ hasText: label }).locator('.watch-face')
        if (!(await face.count())) continue
        await face.click()
        await page.waitForTimeout(80)
        const m = await page.evaluate(() => {
          const grid = document.querySelector('#site-detail .watch-grid')
          const detail = document.querySelector('#site-detail .watch-detail')
          return {
            iw: innerWidth,
            doc: document.documentElement.scrollWidth,
            grid: grid ? { cw: grid.clientWidth, sw: grid.scrollWidth } : null,
            detail: detail ? { cw: detail.clientWidth, sw: detail.scrollWidth } : null
          }
        })
        need(where + '-' + label, m.doc <= m.iw + 1, '详情页横向滚动 doc=' + m.doc + ' iw=' + m.iw)
        need(where + '-' + label, m.grid && m.grid.sw <= m.grid.cw + 1, '表盘横向滚动 sw=' + (m.grid && m.grid.sw) + ' cw=' + (m.grid && m.grid.cw))
        need(where + '-' + label, m.detail && m.detail.sw <= m.detail.cw + 1, '表盘详情横向溢出 sw=' + (m.detail && m.detail.sw) + ' cw=' + (m.detail && m.detail.cw))
      }
      const close = page.locator('#site-detail .sheet-x')
      if (await close.count()) await close.click()
      await page.waitForTimeout(150)
    }

    /* 整页必须真能滚：仓库页列表最长，刷新后从顶部滚到底部必须落到最后一行附近 */
    const checkPageScroll = async (where) => {
      await page.evaluate(() => { location.hash = '#sources' })
      await page.reload({ waitUntil: 'domcontentloaded' })
      await page.waitForTimeout(2000)
      const r = await page.evaluate(async () => {
        window.scrollTo(0, 0)
        await new Promise(res => requestAnimationFrame(() => requestAnimationFrame(res)))
        const el = document.querySelector('[data-view="sources"]')
        const html = document.documentElement
        const maxTop = Math.max(0, html.scrollHeight - innerHeight)
        window.scrollTo(0, maxTop)
        await new Promise(res => requestAnimationFrame(() => requestAnimationFrame(res)))
        const lands = Math.round(window.scrollY)
        const rows = document.querySelectorAll('#dl-body .dl-row').length
        const foot = document.querySelector('.dl-foot')
        const footBottom = foot ? Math.round(foot.getBoundingClientRect().bottom) : null
        window.scrollTo(0, 0)
        return { tall: el ? el.scrollHeight : 0, maxTop, lands, rows, innerH: innerHeight, htmlH: html.scrollHeight, footBottom }
      })
      /* 只有列表够长才要求整页滚：短列表本来就不该把页面撑长 */
      if (r.rows < 20) return
      need(where + '-pagescroll', r.maxTop > 0, '仓库长列表没有把页面撑高：' + JSON.stringify(r))
      if (r.maxTop <= 0) return
      need(where + '-pagescroll', Math.abs(r.lands - r.maxTop) <= 4, '仓库整页滚不到底部：' + JSON.stringify(r))
      need(where + '-pagescroll', r.footBottom !== null && r.footBottom <= r.innerH + 4, '仓库滚到底后分页栏还不在视口内：' + JSON.stringify(r))
    }

    /* 上传字段编辑器只在“识别过上传表单”的站点出现（后端识别要联网，检查不发真实请求），
       所以直接读构建后的 CSS 文本：删除按钮在桌面上 ≥22px，窄屏触控 ≥36px。 */
    const checkUploadField = async (where, width) => {
      const css = await page.evaluate(async () => {
        const href = [...document.querySelectorAll('link[rel="stylesheet"]')].map(l => l.getAttribute('href') || '').find(h => h)
        if (!href) return ''
        const r = await fetch(href, { cache: 'no-store' })
        return r.ok ? r.text() : ''
      })
      /* 用出现位置判断规则在哪个媒体块里：先找最近的 @media 起点，再和块尾比较 */
      const hits = []
      for (let i = css.indexOf('.upload-del'); i >= 0; i = css.indexOf('.upload-del', i + 1)) {
        const open = css.indexOf('{', i)
        const close = css.indexOf('}', open)
        if (open < 0 || close < 0) continue
        const body = css.slice(i, close + 1)
        if (!/^\.upload-del(\[|\s*\{|\s*,)/.test(body)) continue
        const at = css.lastIndexOf('@media', i)
        const prevClose = css.lastIndexOf('}', i)
        const head = at > prevClose ? css.slice(at, css.indexOf('{', at)) : ''
        const w = /max-width:\s*(\d+)px/.exec(head)
        hits.push({ media: head.replace(/@media\s*/, '').slice(0, 24), cap: w ? Number(w[1]) : null, body: body })
      }
      const narrow = hits.filter(h => h.cap !== null && h.cap >= width)
      if (width <= 600) {
        const ws = narrow.map(h => parseFloat((/(?:min-)?width:\s*(\d+(?:\.\d+)?)px/.exec(h.body) || [])[1]) || 0)
        need(where, ws.length > 0 && Math.max.apply(null, ws) >= 36, '上传字段删除按钮窄屏触控宽度不足：' + JSON.stringify(hits.map(h => h.media + ':' + h.body.slice(0, 40))))
      }
    }

    const checkSources = async (where) => {
      const r = await page.evaluate(() => {
        const body = document.querySelector('#dl-body')
        const ops = document.querySelector('.dl-ops')
        const bar = document.querySelector('.dl-bar')
        const panel = document.querySelector('.dl-panel')
        const box = e => e ? { right: Math.round(e.getBoundingClientRect().right), cw: e.clientWidth, sw: e.scrollWidth, ch: e.clientHeight, sh: e.scrollHeight, oy: getComputedStyle(e).overflowY } : null
        return { body: box(body), panel: box(panel), ops: box(ops), bar: box(bar), iw: innerWidth }
      })
      need(where, r.body && r.body.sw <= r.body.cw + 1, '仓库横向溢出')
      if (r.iw <= 900) {
        /* 窄屏：词条在列表框里自己滚，整页能往下滚到分页和页脚，且不被裁 */
        need(where + '-scroll', r.body && r.body.oy === 'auto', '仓库窄屏列表没有内层滚动：' + JSON.stringify({ oy: r.body && r.body.oy }))
        need(where + '-height', r.panel && r.panel.ch >= 300, '仓库窄屏列表框被锁太小：' + JSON.stringify({ ch: r.panel && r.panel.ch }))
        /* 列表框最底（分页栏）必须能滚进视口 */
        const reach = await page.evaluate(() => {
          const foot = document.querySelector('.dl-foot')
          if (!foot) return null
          foot.scrollIntoView({ block: 'end' })
          const v = document.querySelector('[data-view="sources"]')
          const r = foot.getBoundingClientRect()
          return { top: Math.round(r.top), bot: Math.round(r.bottom), innerH: innerHeight, viewCH: v.clientHeight, viewSH: v.scrollHeight }
        })
        need(where + '-reach', reach && reach.bot <= reach.innerH + 1, '仓库分页栏滚不进视口：' + JSON.stringify(reach))
        need(where + '-reach', reach && reach.viewSH <= reach.viewCH + 2, '仓库页面内容被裁：' + JSON.stringify(reach))
        await page.evaluate(() => window.scrollTo(0, 0))
      }
      need(where, r.ops && r.ops.right <= r.iw + 1, '送审/归档操作区超出视口')
      need(where, r.bar && r.bar.right <= r.iw + 1, '筛选栏超出视口')
      if (r.iw <= 600) {
        const mark = await page.evaluate(() => {
          const b = [...document.querySelectorAll('#dl-body .mark-btn')].find(x => x.getBoundingClientRect().width > 0)
          return b ? Math.round(b.getBoundingClientRect().height) : null
        })
        need(where + '-tap', mark === null || mark >= 36, '仓库标记按钮触控高度不足：' + mark)
      }
    }

    const clickQueueTab = async (label) => {
      await page.evaluate(l => {
        const b = [...document.querySelectorAll('[data-view="queue"] .seg-tabs button')].find(x => x.textContent.trim() === l)
        if (b) b.click()
      }, label)
      await page.waitForTimeout(1200)
    }

    const checkQueue = async (where, empty) => {
      /* 先量整页高度：多开一条待审就能看出整页有没有被条目撑长 */
      const docM = await page.evaluate(() => ({ docH: document.documentElement.scrollHeight, innerH: innerHeight }))
      if (docM.innerH <= 900) need(where + '-scroll', docM.docH <= docM.innerH + 180, '审核窄屏整页被条目撑长：' + JSON.stringify(docM))
      const r = await page.evaluate(() => {
        const list = document.querySelector('[data-view="queue"] .queue-list')
        const detail = document.querySelector('[data-view="queue"] .queue-detail')
        const item = document.querySelector('[data-view="queue"] .q-item')
        const title = document.querySelector('[data-view="queue"] .qd-title-row h2')
        const grid = document.querySelector('[data-view="queue"] .qd-pubinfo')
        const items = document.querySelector('[data-view="queue"] .queue-items')
        const box = e => e ? { x: Math.round(e.getBoundingClientRect().x), right: Math.round(e.getBoundingClientRect().right), w: Math.round(e.getBoundingClientRect().width), h: Math.round(e.getBoundingClientRect().height), ch: e.clientHeight, sh: e.scrollHeight, oy: getComputedStyle(e).overflowY } : null
        return { list: box(list), items: box(items), detail: box(detail), item: box(item), title: box(title), grid: box(grid), iw: innerWidth }
      })
      need(where, r.list && r.list.right <= r.iw + 1, '队列列表超出视口')
      need(where, r.detail && r.detail.right <= r.iw + 1, '队列详情超出视口')
      if (r.iw <= 900) {
        need(where, r.list && r.detail && r.list.x === r.detail.x && Math.abs(r.list.w - r.detail.w) <= 1, '小屏队列列表/详情不同宽')
        need(where + '-scroll', !r.items || r.items.oy === 'auto', '审核窄屏列表没有内层滚动：' + JSON.stringify(r.items && { oy: r.items.oy }))

      }
      if (r.item) {
        /* 列表行不能把页面撑到几千像素：行高了要自己滚，标题最多两行 */
        need(where, r.item.h <= 120, '队列条目高度失控：' + r.item.h)
      }
      if (r.iw <= 900 && r.detail && r.detail.h > 0) {
        /* 详情卡片是看信息的地方：至少大半屏，不能跟列表挤成一绺 */
        need(where + '-detail', r.detail.h >= 480, '审核窄屏详情卡片被锁太小：' + JSON.stringify(r.detail))
      }
      if (!empty) {
        need(where, r.item, '队列没有条目')
        need(where, r.title && r.title.h <= 32, '待审核标题被挤成多行')
        need(where, r.grid && r.grid.right <= r.iw + 1, '待审核卡片超出视口')
      }
    }

    /* 窄屏触控高度：小按钮抬到 36px 才点得准；查不到元素就跳过 */
    const checkTapHeight = async (where, selector) => {
      const h = await page.evaluate(sel => {
        const b = [...document.querySelectorAll(sel)].find(x => x.getBoundingClientRect().width > 0)
        return b ? Math.round(b.getBoundingClientRect().height) : null
      }, selector)
      need(where, h === null || h >= 36, selector + ' 触控高度不足：' + h)
    }

    const checkLogs = async (where) => {
      const r = await page.evaluate(() => {
        const bar = document.querySelector('[data-view="logs"] .log-bar')
        const buttons = [...document.querySelectorAll('[data-view="logs"] .log-bar button')]
        const panel = document.querySelector('[data-view="logs"] .log-panel')
        const box = e => e ? { right: Math.round(e.getBoundingClientRect().right), cw: e.clientWidth, sw: e.scrollWidth, ch: e.clientHeight, sh: e.scrollHeight } : null
        return { bar: box(bar), panel: box(panel), buttons: buttons.map(b => ({ t: b.textContent.trim(), right: Math.round(b.getBoundingClientRect().right), cw: b.clientWidth, sw: b.scrollWidth })), iw: innerWidth }
      })
      need(where, r.bar && r.bar.right <= r.iw + 1, '日志工具条超出视口')
      need(where, r.panel && r.panel.right <= r.iw + 1, '日志面板超出视口')
      if (r.iw <= 900) need(where + '-scroll', !r.panel || r.panel.sh <= r.panel.ch + 2, '日志窄屏还在内层滚动：' + JSON.stringify(r.panel && { sh: r.panel.sh, ch: r.panel.ch }))
      r.buttons.forEach(b => need(where, b.sw <= b.cw + 1, '日志按钮文字溢出：' + b.t))
    }

    const checkSettings = async (where) => {
      const r = await page.evaluate(() => {
        const box = e => e ? { left: Math.round(e.getBoundingClientRect().left), top: Math.round(e.getBoundingClientRect().top), right: Math.round(e.getBoundingClientRect().right), w: Math.round(e.getBoundingClientRect().width), h: Math.round(e.getBoundingClientRect().height), cw: e.clientWidth, sw: e.scrollWidth } : null
        const btns = [...document.querySelectorAll('[data-view="settings"] .set-card-head > button')]
        const stack = document.querySelector('[data-view="settings"] .set-stack')
        const cards = stack ? [...stack.querySelectorAll(':scope > .set-card')] : []
        const ctls = stack ? [...stack.querySelectorAll('.set-field .ctl')] : []
        const heads = stack ? [...stack.querySelectorAll(':scope > .set-card > .set-card-head')] : []
        const labels = stack ? [...stack.querySelectorAll('.set-field .lbl')] : []
        const firstRows = cards.map(c => box(c.querySelector('.set-field')))
        const fieldHeights = cards.map(c => [...c.querySelectorAll('.set-field')].map(f => Math.round(f.getBoundingClientRect().height)))
        const fields = stack ? [...stack.querySelectorAll('.set-field')].map(f => ({ lbl: box(f.querySelector('.lbl')), ctl: box(f.querySelector('.ctl')) })) : []
        return { iw: innerWidth, docSw: document.documentElement.scrollWidth, buttons: btns.map(b => ({ t: b.textContent.trim(), right: Math.round(b.getBoundingClientRect().right), cw: b.clientWidth, sw: b.scrollWidth })), cards: cards.map(box), ctls: ctls.map(box), heads: heads.map(box), labels: labels.map(l => ({ lbl: box(l), span: box(l.querySelector('span')), t: l.textContent.trim() })), firstRows: firstRows, fieldHeights: fieldHeights, fields: fields }
      })
      r.buttons.forEach(b => {
        need(where, b.right <= r.iw + 1, '设置按钮超出视口：' + b.t)
        need(where, b.sw <= b.cw + 1, '设置按钮文字溢出：' + b.t)
      })
      need(where, r.docSw <= r.iw + 1, '设置页横向溢出：' + r.docSw + ' > ' + r.iw)
      need(where, r.cards.length >= 3, '设置页卡片数量不足')
      r.cards.forEach(c => {
        need(where, c && c.right <= r.iw + 1, '设置卡片超出视口：' + JSON.stringify(c))
        need(where, c && c.sw <= c.cw + 1, '设置卡片内容横向溢出：' + JSON.stringify(c))
      })
      r.ctls.forEach(c => need(where, c && c.sw <= c.cw + 1, '设置控件横向溢出：' + JSON.stringify(c)))
      r.labels.forEach(l => {
        need(where, l.span && l.lbl && l.span.right <= l.lbl.right + 1, '设置标签文字被截断：' + l.t + ' ' + JSON.stringify(l))
      })
      r.fields.forEach(f => need(where, f.lbl && f.ctl && f.lbl.right <= f.ctl.left + 2, '设置字段不是左右排列：' + JSON.stringify(f)))
      const hs = r.heads.map(h => h.h)
      need(where, r.heads.length === 3 && Math.max.apply(null, hs) - Math.min.apply(null, hs) <= 1, '设置卡片头高度不一致：' + JSON.stringify(hs))
      const cols = r.iw >= 1200 ? 3 : (r.iw > 700 ? 2 : 1)
      if (cols === 3) {
        need(where, Math.abs(r.cards[0].top - r.cards[1].top) <= 1 && Math.abs(r.cards[1].top - r.cards[2].top) <= 1, '设置页桌面不是一行三卡：' + JSON.stringify(r.cards))
        need(where, r.cards[0].left < r.cards[1].left && r.cards[1].left < r.cards[2].left, '设置页三卡没有横向排开：' + JSON.stringify(r.cards))
        need(where, r.cards.every(c => c.w < r.iw * 0.45), '设置页三卡没有变窄：' + JSON.stringify(r.cards))
        const chs = r.cards.map(c => c.h)
        need(where, Math.max.apply(null, chs) - Math.min.apply(null, chs) <= 1, '设置页同一行三卡高度不一致：' + JSON.stringify(chs))
        const tops = r.firstRows.map(c => c && c.top)
        need(where, Math.abs(tops[0] - tops[1]) <= 1 && Math.abs(tops[1] - tops[2]) <= 1, '设置页首行没有对齐：' + JSON.stringify(tops))
        const minRows = Math.min.apply(null, r.fieldHeights.map(x => x.length))
        for (let i = 0; i < minRows; i++) {
          const hs = r.fieldHeights.map(x => x[i])
          need(where, Math.max.apply(null, hs) - Math.min.apply(null, hs) <= 1, '设置页第 ' + (i + 1) + ' 行高度不一致：' + JSON.stringify(hs))
        }
      } else if (cols === 2) {
        need(where, Math.abs(r.cards[0].top - r.cards[1].top) <= 1 && r.cards[0].left !== r.cards[1].left, '设置页中屏不是两列：' + JSON.stringify(r.cards.slice(0, 2)))
        need(where, r.cards[2].top > r.cards[0].top && r.cards[2].left === r.cards[0].left, '设置页第三张卡没有换行到左侧：' + JSON.stringify(r.cards))
        need(where, r.cards[0].w < r.iw * 0.6 && r.cards[1].w < r.iw * 0.6, '设置页两列没有变窄')
        need(where, Math.abs(r.cards[0].h - r.cards[1].h) <= 1, '设置页两列卡片高度不一致：' + JSON.stringify(r.cards.slice(0, 2)))
      } else {
        need(where, r.cards.every(c => c.left === r.cards[0].left), '设置页手机不是单列：' + JSON.stringify(r.cards))
        need(where, r.cards[0].top < r.cards[1].top && r.cards[1].top < r.cards[2].top, '设置页手机卡片没有纵向排开：' + JSON.stringify(r.cards))
      }
    }

    const checkChangelog = async (where) => {
      const r = await page.evaluate(() => {
        const body = document.querySelector('[data-view="changelog"] .changelog-body')
        return { body: body ? { right: Math.round(body.getBoundingClientRect().right), cw: body.clientWidth, sw: body.scrollWidth } : null, iw: innerWidth }
      })
      need(where, r.body && r.body.sw <= r.body.cw + 1, '更新日志横向溢出')
      need(where, r.body && r.body.right <= r.iw + 1, '更新日志超出视口')
    }

    const checkCrawlCut = async (where) => {
      if (await page.evaluate(() => innerWidth) > 900) return
      /* 窄屏：每张卡自身高度等于内容高度（内容没被 overflow:hidden 裁掉），抓取卡不超 600px */
      const cards = await page.evaluate(() => [...document.querySelectorAll('[data-view="crawl"] #crawl-panel > *')]
        .filter(el => el.getBoundingClientRect().height > 0)
        .map(el => {
          const t = (el.querySelector('.drawer-title') || el).innerText.slice(0, 8).replace(/\n/g, ' ')
          return { t, h: Math.round(el.getBoundingClientRect().height), sh: el.scrollHeight }
        }))
      const cut = cards.filter(c => c.sh > c.h + 4)
      need(where + '-cut', cut.length === 0, '流程页卡片内容被裁：' + JSON.stringify(cut))
      const crawlCard = cards.find(c => /抓取/.test(c.t))
      need(where + '-grab', crawlCard && crawlCard.h <= 600, '流程页抓取卡手机上太长：' + JSON.stringify(crawlCard))
      /* 整页能滚到底：页面高度跟内容一致，不被裁 */
      const pg = await page.evaluate(() => {
        const v = document.querySelector('[data-view="crawl"]')
        return { viewCH: v.clientHeight, viewSH: v.scrollHeight }
      })
      need(where + '-cut', pg.viewSH <= pg.viewCH + 2, '流程页内容被裁：' + JSON.stringify(pg))
    }

    const checkCrawl = async (where) => {
      const before = await page.evaluate(() => {
        const rows = [...document.querySelectorAll('[data-view="crawl"] .node-row')]
        const badges = [...document.querySelectorAll('[data-view="crawl"] .todo-badge')]
        const box = e => e ? { top: Math.round(e.getBoundingClientRect().top), bottom: Math.round(e.getBoundingClientRect().bottom), right: Math.round(e.getBoundingClientRect().right) } : null
        return { rows: rows.map(box), badges: badges.map(b => { const p = b.parentElement; return { badge: box(b), parent: box(p), display: p ? getComputedStyle(p).display : '' } }), iw: innerWidth }
      })
      need(where, before.rows.length > 0, '下载器行没有渲染')
      before.rows.forEach(r => need(where, r.right <= before.iw + 1, '下载器行超出视口'))
      before.badges.forEach(b => need(where, b.badge && b.parent && b.badge.top >= b.parent.top - 1 && b.badge.bottom <= b.parent.bottom + 1, '未接徽标掉到标签下一行'))
      await page.locator('#tp-change').click()
      await page.waitForTimeout(400)
      const modal = await page.evaluate(() => {
        const items = [...document.querySelectorAll('#crawl-target-modal .target-item')]
        return { items: items.length, iw: innerWidth, rights: items.map(x => Math.round(x.getBoundingClientRect().right)) }
      })
      need(where, modal.items > 0, '目标站弹窗没有目标站')
      modal.rights.forEach(r => need(where, r <= modal.iw + 1, '目标站行超出视口'))
      await page.evaluate(() => { const b = document.querySelector('#crawl-target-modal .modal-head button'); if (b) b.click() })
      await page.waitForTimeout(200)
    }

    const checkDashboard = async (where) => {
      const r = await page.evaluate(() => {
        const box = e => e ? { left: Math.round(e.getBoundingClientRect().left), right: Math.round(e.getBoundingClientRect().right), bottom: Math.round(e.getBoundingClientRect().bottom), cw: e.clientWidth, sw: e.scrollWidth } : null
        const cards = [...document.querySelectorAll('[data-view="dashboard"] .stat-card, [data-view="dashboard"] .status-card')]
        const allCards = [...document.querySelectorAll('[data-view="dashboard"] .bento-top > .card, [data-view="dashboard"] .bento-bottom > .card')]
        const logs = document.querySelector('[data-view="dashboard"] #dash-logs')
        const logCard = logs ? logs.closest('.card') : null
        const msgs = [...document.querySelectorAll('[data-view="dashboard"] #dash-logs .msg')]
        const stat = document.querySelector('[data-view="dashboard"] .stat-card')
        const pending = document.querySelector('[data-view="dashboard"] #dash-pending')
        const published = document.querySelector('[data-view="dashboard"] #dash-published')
        const iw = innerWidth
        return {
          n: cards.length,
          cards: cards.map(box),
          heights: allCards.map(c => Math.round(c.getBoundingClientRect().height)),
          clips: allCards.map(c => ({ clip: c.scrollHeight - c.clientHeight, top: Math.round(c.getBoundingClientRect().top), title: (c.querySelector('.panel-head h2') || {}).textContent || '' })),
          statClip: stat ? stat.scrollHeight - stat.clientHeight : 0,
          logOverflow: logs ? getComputedStyle(logs).overflowY : '',
          logScroll: logs ? { ch: logs.clientHeight, sh: logs.scrollHeight, top: logs.scrollTop } : null,
          pendingOverflow: pending ? getComputedStyle(pending).overflowY : '',
          pending: pending ? { ch: pending.clientHeight, sh: pending.scrollHeight, top: pending.scrollTop } : null,
          publishedOverflow: published ? getComputedStyle(published).overflowY : '',
          published: published ? { ch: published.clientHeight, sh: published.scrollHeight, top: published.scrollTop } : null,
          logs: box(logs),
          logCard: box(logCard),
          msgs: msgs.map(box),
          iw
        }
      })
      need(where, r.n > 0, '总览统计卡没有渲染')
      need(where, r.logOverflow === 'auto' || r.logOverflow === 'scroll', '实时日志没有鼠标滚动：' + r.logOverflow)
      if (r.logScroll && r.logScroll.sh > r.logScroll.ch + 1) {
        await page.locator('#dash-logs').hover()
        await page.mouse.wheel(0, 120)
        await page.waitForTimeout(120)
        const top = await page.evaluate(() => document.querySelector('#dash-logs').scrollTop)
        need(where, top > 0, '实时日志滚轮没滚动：' + JSON.stringify({ top, log: r.logScroll }))
        await page.evaluate(() => { document.querySelector('#dash-logs').scrollTop = 0 })
      }
      need(where, r.pendingOverflow === 'auto' || r.pendingOverflow === 'scroll', '待审核没有鼠标滚动：' + r.pendingOverflow)
      if (r.pending && r.pending.sh > r.pending.ch + 1) {
        await page.locator('#dash-pending').hover()
        await page.mouse.wheel(0, 120)
        await page.waitForTimeout(120)
        const top = await page.evaluate(() => document.querySelector('#dash-pending').scrollTop)
        need(where, top > 0, '待审核滚轮没滚动：' + JSON.stringify({ top, pending: r.pending }))
        await page.evaluate(() => { document.querySelector('#dash-pending').scrollTop = 0 })
      }
      need(where, r.publishedOverflow === 'auto' || r.publishedOverflow === 'scroll', '最近发布没有鼠标滚动：' + r.publishedOverflow)
      if (r.published && r.published.sh > r.published.ch + 1) {
        await page.locator('#dash-published').hover()
        await page.mouse.wheel(0, 120)
        await page.waitForTimeout(120)
        const top = await page.evaluate(() => document.querySelector('#dash-published').scrollTop)
        need(where, top > 0, '最近发布滚轮没滚动：' + JSON.stringify({ top, published: r.published }))
        await page.evaluate(() => { document.querySelector('#dash-published').scrollTop = 0 })
      }
      r.clips.forEach(x => need(where, x.clip <= 1, '首页卡片内容超出：' + JSON.stringify(x)))
      r.cards.forEach(x => {
        need(where, x && x.right <= r.iw + 1, '总览统计卡超出视口：' + JSON.stringify({ card: x, iw: r.iw }))
        need(where, x && x.sw <= x.cw + 1, '总览统计卡横向溢出：' + JSON.stringify(x))
      })
      if (Number(where.split('@')[1]) <= 600) {
        need(where, r.heights.length > 1 && Math.max.apply(null, r.heights) - Math.min.apply(null, r.heights) <= 1, '首页卡片高度不一致：' + JSON.stringify(r.heights))
        need(where, r.statClip <= 1, '统计卡内容被裁切：' + r.statClip)
      }
      need(where, r.logs && r.logs.right <= r.iw + 1, '实时日志超出视口：' + JSON.stringify({ logs: r.logs, iw: r.iw }))
      need(where, r.logs && r.logs.sw <= r.logs.cw + 1, '实时日志横向溢出：' + JSON.stringify(r.logs))
      if (Number(where.split('@')[1]) <= 600) {
        need(where, r.logs && r.logCard && r.logs.left >= r.logCard.left - 1 && r.logs.right <= r.logCard.right + 1 && r.logs.bottom <= r.logCard.bottom + 1, '实时日志框超出父卡片：' + JSON.stringify({ logs: r.logs, card: r.logCard }))
      }
      r.msgs.forEach(x => need(where, x && x.right <= r.iw + 1, '实时日志文本超出视口：' + JSON.stringify(x)))
    }

    const pages = ['dashboard', 'sites', 'crawl', 'queue', 'sources', 'logs', 'settings', 'changelog']
    for (const width of WIDTHS) {
      await page.setViewportSize({ width, height: 900 })
      await page.waitForTimeout(300)
      for (const view of pages) {
        await goto(view)
        const where = view + '@' + width
        await measureBase(view, width)
        if (view === 'dashboard') await checkDashboard(where)
        if (view === 'sites') await checkSites(where)
        if (view === 'sites' && (width === 390 || width === 1280)) await checkUploadField('sites@' + width + '-upload', width)
        if (view === 'sources') await checkSources(where)
        if (view === 'sources' && width === 1280) await checkPageScroll(where)
        if (view === 'logs') await checkLogs(where)
        if (view === 'settings') await checkSettings(where)
        if (view === 'changelog') await checkChangelog(where)
        if (view === 'crawl') {
          await checkCrawl(where)
          await checkCrawlCut(where)
          if (width <= 600) await checkTapHeight(where, '[data-view="crawl"] .task-ops .mini')
        }
        if (view === 'queue') {
          /* 再加 15 条待审：条目一多，整页也不该被撑长（检查完删掉，不能污染队列计数） */
          if (width <= 900) {
            await page.evaluate(async () => {
              for (let i = 0; i < 15; i++) {
                await fetch('/api/queue', {
                  method: 'POST', headers: { 'content-type': 'application/json' },
                  body: JSON.stringify({ title: '响应式积压检查 ' + i + ' 2024 2160p UHD Blu-ray', site: 'site-001.example', targetSite: 'site-002.example', status: 'pending', cat: 'movie', res: '2160p', size: '61.8 GB' })
                })
              }
            })
            await page.reload({ waitUntil: 'domcontentloaded' })
            await page.waitForTimeout(1500)
          }
          await clickQueueTab('已通过')
          await checkQueue(where + '-empty', true)
          await clickQueueTab('全部')
          await checkQueue(where + '-full', false)
          if (width <= 600) {
            await clickQueueTab('失败')
            await checkTapHeight(where, '[data-view="queue"] .qf-replay')
            await clickQueueTab('全部')
          }
          if (width <= 900) {
            const left = await page.evaluate(async () => {
              const j = await (await fetch('/api/queue?status=pending&limit=50')).json()
              const items = (j && j.data && (j.data.items || j.data.list)) || []
              for (const it of items.filter(x => /^响应式积压检查/.test(x.title || ''))) {
                await fetch('/api/queue/' + it.id, { method: 'DELETE' })
              }
              return items.filter(x => /^响应式积压检查/.test(x.title || '')).length
            })
            need(where, left > 0, '积压检查条目没造出来，整页撑长测不到')
          }
        }
        ok(where, '布局检查完成')
      }
    }

    if (pageErrors.length) fail('browser', 'JS 报错：' + pageErrors.slice(0, 2).join(' | '))
  } catch (e) {
    fail('run', e && e.message ? e.message : String(e))
    if (out) console.error(out.split('\n').slice(-8).join('\n'))
  } finally {
    if (browser) await browser.close().catch(() => {})
    child.kill()
    fs.rmSync(TMP_ROOT, { recursive: true, force: true })
  }

  console.log('响应式布局 · ' + WIDTHS.length + ' 宽度 × 8 页')
  passes.forEach(x => console.log('PASS  ' + x))
  if (failures.length) {
    failures.forEach(x => console.error('FAIL  ' + x))
    console.error(failures.length + ' 项失败')
    process.exit(1)
  }
  console.log(passes.length + ' 项通过')
}

run().catch(e => { console.error(e && e.stack ? e.stack : e); process.exit(2) })
