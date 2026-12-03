/* 适配器检查：纯解析，不联网。用夹具验证 NexusPHP 的分类、列表、搜索 URL、登录表单。
   用法：node pta/checks/adapter.js，退出码 0 = 全绿。 */
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..', '..');
const adapter = require(path.join(ROOT, 'server', 'src', 'infra', 'adapters', 'nexusphp.js'));

const results = [];
function check(name, fn) {
  try { fn(); results.push([true, name, '']); }
  catch (e) { results.push([false, name, e && e.message ? e.message : String(e)]); }
}
function need(cond, msg) { if (!cond) throw new Error(msg); }

const html = fs.readFileSync(path.join(ROOT, 'server', 'fixtures', 'nexusphp-browse.html'), 'utf8');

check('识别 NexusPHP 页面', () => {
  need(adapter.detect(html) === true, '没有识别出 NexusPHP');
  need(adapter.detect('<html><body>nothing</body></html>') === false, '把普通页面当成 NexusPHP');
});

check('解析分类（链接与图标两种写法）', () => {
  const cats = adapter.parseCategories(html);
  const ids = cats.map(c => c.id).sort();
  need(ids.join(',') === '401,402,404,405,406,407', '分类 id 不对：' + ids.join(','));
  const movie = cats.find(c => c.id === '401');
  need(movie && movie.label === '电 影', '分类标签没去掉 &nbsp;：' + JSON.stringify(movie));
  need(cats.some(c => c.label === '电影演唱会' || c.label === '音乐演唱会'), '组合 catNNN=1 的分类没解析出来');
});

check('解析列表', () => {
  const rows = adapter.parseList(html);
  need(rows.length === 3, '行数不对：' + rows.length);
  const r = rows[0];
  need(r.id === '1001', 'id 不对：' + r.id);
  need(r.title === 'Fixture Movie 2020 1080p Blu-ray AVC', '标题不对：' + r.title);
  need(r.size === '22.10 GB', '大小不对：' + r.size);
  need(r.SearchCategoryId === '401', '分类 id 不对：' + r.SearchCategoryId);
  need(/download\.php\?id=1001/.test(r.downloadUrl), '下载链接没取到：' + r.downloadUrl);
  need(/details\.php\?id=1001/.test(r.detailsUrl), '详情链接没取到：' + r.detailsUrl);
  need(r.tags.indexOf('HR') >= 0 && r.tags.indexOf('禁转') >= 0, '行内 HR/禁转 标签没取到：' + JSON.stringify(r.tags));
  need(r.tags.indexOf('独占') < 0, 'tag_exclusive 链接被误判成独占：' + JSON.stringify(r.tags));
  const r2 = rows[1];
  need(['限转', '独占', 'DIY'].every(function (x) { return r2.tags.indexOf(x) >= 0; }), '行内限转/独占/DIY 标签没取到：' + JSON.stringify(r2.tags));
  need(rows[2].tags.indexOf('HR') < 0, 'HR-HDTV 被误判成 H&R：' + JSON.stringify(rows[2].tags));
});

check('标题里的单引号不截断', () => {
  const want = "L'empire de la nuit 1962 1080p GER Blu-ray AVC DTS-HD MA 2.0-FULLSiZE";
  const dataRow = '<div data-torrent-id="9001" data-title="' + want + '" data-size="1 GB"><a href="/details.php?id=9001">L</a></div>';
  const a = adapter.parseList(dataRow);
  need(a[0] && a[0].title === want, 'data-title 被单引号截断：' + JSON.stringify(a[0] && a[0].title));
  const fallback = '<a href="details.php?id=9002" title="' + want + '">L</a><a href="download.php?id=9002">下载</a>';
  const b = adapter.parseList(fallback);
  need(b[0] && b[0].title === want, 'title 属性被单引号截断：' + JSON.stringify(b[0] && b[0].title));
  const hex = '<div data-torrent-id="9003" data-title="L&#x27;empire de la nuit 1962"><a href="/details.php?id=9003">L</a></div>';
  const c = adapter.parseList(hex);
  need(c[0] && c[0].title === "L'empire de la nuit 1962", '十六进制单引号没解码：' + JSON.stringify(c[0] && c[0].title));
  const shortAttr = '<div data-torrent-id="9004" data-title="L"><a href="/details.php?id=9004">L\'empire de la nuit 1962</a></div>';
  const d = adapter.parseList(shortAttr);
  need(d[0] && d[0].title === "L'empire de la nuit 1962", '短属性没退回链接文字：' + JSON.stringify(d[0] && d[0].title));
});

check('拼搜索 URL', () => {
  const def = { base: 'https://example.org/', searchPath: '/torrents.php', params: { search: '{q}', search_area: '0', search_mode: '0', cat: '{cats}' }, catMode: 'single' };
  const u1 = adapter.buildSearchUrl(def, '金瓶双艳', ['401']);
  need(u1.indexOf('https://example.org/torrents.php?') === 0, '基础地址不对：' + u1);
  need(/search=%E9%87%91%E7%93%B6/.test(u1), '搜索词没编码：' + u1);
  need(/cat=401/.test(u1), '分类没拼进去：' + u1);
  need(/search_area=0/.test(u1) && /search_mode=0/.test(u1), '固定参数没拼进去：' + u1);

  const multi = adapter.buildSearchUrl(Object.assign({}, def, { catMode: 'bracket' }), 'x', ['401', '402']);
  need(/cat%5B%5D=401/.test(multi) && /cat%5B%5D=402/.test(multi), '多分类 bracket 拼法不对：' + multi);

  const indexed = adapter.buildSearchUrl({ base: 'https://example.org/', searchPath: '/torrents.php', params: { name: '{q}', 'categories[0]': '{cats}' }, catMode: 'indexed' }, '', ['401', '402']);
  need(/categories%5B0%5D=401/.test(indexed) && /categories%5B1%5D=402/.test(indexed), '多分类 indexed 拼法不对：' + indexed);
  need(/^https:\/\/example\.org\/torrents\.php\?name=&/.test(indexed), '空关键词不该丢参数：' + indexed);

  const none = adapter.buildSearchUrl(def, 'x', []);
  need(none.indexOf('cat=') < 0, '没有分类时不该带 cat：' + none);

  /* NexusPHP 的 cat401=1 写法；空 params 也要补默认 search/cat 和 incldead=0 */
  const key = adapter.buildSearchUrl({ base: 'https://example.org', searchPath: '/torrents.php', params: { cat: '{cats}' }, catMode: 'key' }, '', ['401', '402']);
  need(/cat401=1/.test(key) && /cat402=1/.test(key), 'key 分类拼法不对：' + key);
  need(/incldead=0/.test(key), '默认没带 incldead=0：' + key);
  const empty = adapter.buildSearchUrl({ base: 'https://example.org', searchPath: '/torrents.php', params: {}, catMode: 'single' }, '', ['401']);
  need(/cat=401/.test(empty) && /incldead=0/.test(empty), '空 params 默认值不对：' + empty);
});

check('解析登录表单', () => {
  const loginHtml = '<html><body><form action="takelogin.php" method="post">' +
    '<input type="text" name="username"><input type="password" name="password">' +
    '<input type="hidden" name="trackerssl" value="1"><input type="submit" value="登录"></form></body></html>';
  const f = adapter.parseLoginForm(loginHtml);
  need(f && f.action === 'takelogin.php', '提交地址不对：' + JSON.stringify(f));
  const names = f.fields.map(x => x.name).sort().join(',');
  need(names === 'password,trackerssl,username', '字段不对：' + names);
  need(adapter.parseLoginForm('<html></html>') === null, '没有登录表单时应返回 null');
});

const unit3d = require(path.join(ROOT, 'server', 'src', 'infra', 'adapters', 'unit3d.js'));
const gazelle = require(path.join(ROOT, 'server', 'src', 'infra', 'adapters', 'gazelle.js'));
const adapters = require(path.join(ROOT, 'server', 'src', 'infra', 'adapters', 'index.js'));
const u3dHtml = fs.readFileSync(path.join(ROOT, 'server', 'fixtures', 'unit3d-browse.html'), 'utf8');
const gzHtml = fs.readFileSync(path.join(ROOT, 'server', 'fixtures', 'gazelle-browse.html'), 'utf8');

check('识别 UNIT3D 且不误判成别的引擎', () => {
  need(unit3d.detect(u3dHtml) === true, '没有识别出 UNIT3D');
  need(adapters.detectEngine(u3dHtml) === 'unit3d', '入口分发没选 unit3d：' + adapters.detectEngine(u3dHtml));
  need(adapter.detect(u3dHtml) === false, 'UNIT3D 页面被当成 NexusPHP');
  need(gazelle.detect(u3dHtml) === false, 'UNIT3D 页面被当成 Gazelle');
});

check('解析 UNIT3D 列表与分类', () => {
  const rows = unit3d.parseList(u3dHtml);
  need(rows.length === 2, '行数不对：' + rows.length);
  need(rows[0].id === '1234', 'id 不对：' + rows[0].id);
  need(rows[0].size === '12.34 GiB', '大小不对：' + rows[0].size);
  need(/\/torrents\/1234\/download/.test(rows[0].downloadUrl), '下载地址不对：' + rows[0].downloadUrl);
  need(rows[0].tags.indexOf('HR') >= 0 && rows[0].tags.indexOf('独占') >= 0, 'UNIT3D 行内 HR/独占 标签没取到：' + JSON.stringify(rows[0].tags));
  need(rows[1].tags.indexOf('禁转') >= 0 && rows[1].tags.indexOf('DIY') >= 0, 'UNIT3D 行内禁转/DIY 标签没取到：' + JSON.stringify(rows[1].tags));
  const cats = unit3d.parseCategories(u3dHtml);
  need(cats.map(c => c.id).join(',') === '1,2,3', '分类 id 不对：' + cats.map(c => c.id).join(','));
  need(cats[0].label === 'Movies', '分类标签不对：' + cats[0].label);
});

check('拼 UNIT3D 搜索 URL', () => {
  const def = { base: 'https://example.org', engine: 'unit3d', searchPath: '/torrents' };
  const u = unit3d.buildSearchUrl(def, '金瓶双艳', ['1', '2']);
  need(u.indexOf('https://example.org/torrents?') === 0, '基础地址不对：' + u);
  need(/name=%E9%87%91%E7%93%B6/.test(u), '搜索词没编码：' + u);
  need((u.match(/categories%5B0%5D%5B%5D=/g) || []).length === 2, '多分类拼法不对：' + u);
});

check('识别并解析 Gazelle', () => {
  need(gazelle.detect(gzHtml) === true, '没有识别出 Gazelle');
  need(adapters.detectEngine(gzHtml) === 'gazelle', '入口分发没选 gazelle：' + adapters.detectEngine(gzHtml));
  const rows = gazelle.parseList(gzHtml);
  need(rows.length === 3, '行数不对：' + rows.length);
  need(rows[0].id === '5551' && rows[0].size === '333.33 MB', '第一行不对：' + JSON.stringify(rows[0]));
  need(rows[0].title === 'Fixture Album 2020 FLAC', '标题没取到组名：' + rows[0].title);
  const cats = gazelle.parseCategories(gzHtml);
  need(cats.map(c => c.id).join(',') === '1,2,3', '分类 id 不对：' + cats.map(c => c.id).join(','));
  /* 复选框写法（filter_cat[1] + label）也要认 */
  const boxHtml = '<input type="checkbox" name="filter_cat[1]" id="cat_1" value="1"><label for="cat_1">Music</label>';
  need(gazelle.parseCategories(boxHtml)[0].label === 'Music', '复选框分类没解析出来');
});

check('拼 Gazelle 搜索 URL', () => {
  const def = { base: 'https://example.org', engine: 'gazelle', searchPath: '/torrents.php', catSlot: 1 };
  const u = gazelle.buildSearchUrl(def, 'fixture', ['1']);
  need(/searchstr=fixture/.test(u), '搜索词没拼：' + u);
  need(/filter_cat%5B1%5D=1/.test(u), '分类槽位不对：' + u);
});

check('跨引擎登录态判定', () => {
  need(adapters.isLoggedIn(u3dHtml) === true, 'UNIT3D 已登录页面判成未登录');
  need(adapters.isLoggedIn(gzHtml) === true, 'Gazelle 已登录页面判成未登录');
  const npLogged = html.replace('</body>', '<a href="userdetails.php?id=42">me</a></body>');
  need(adapters.isLoggedIn(npLogged) === true, 'NexusPHP 已登录页面判成未登录');
  const wall = '<html><body><form action="takelogin.php" method="post"><input name="username"></form>请先登录</body></html>';
  need(adapters.isLoggedIn(wall) === false, '登录墙没判成未登录');
  need(adapters.isLoggedIn('<html><body>nothing</body></html>') === null, '空白页面应该判不出来');
});

check('反推搜索参数', () => {
  const np = adapters.detectSearchSpec(html);
  need(np.params && np.params.search === '{q}', 'NexusPHP 参数没反推出来：' + JSON.stringify(np.params));
  const u3 = adapters.detectSearchSpec(u3dHtml);
  need(u3.params && u3.params.name === '{q}', 'UNIT3D 参数没反推出来：' + JSON.stringify(u3.params));
  const gz = adapters.detectSearchSpec(gzHtml);
  need(gz.params && gz.params.searchstr === '{q}', 'Gazelle 参数没反推出来：' + JSON.stringify(gz.params));
  need(/filter_cat/.test(gz.catParam), 'Gazelle 分类参数名没取到：' + gz.catParam);
});

check('兜底适配：认不出的 tracker 也能列出条目', () => {
  const custom = require(path.join(ROOT, 'server', 'src', 'infra', 'adapters', 'generic.js'));
  const gHtml = fs.readFileSync(path.join(ROOT, 'server', 'fixtures', 'custom-browse.html'), 'utf8');
  need(adapters.detectEngine(gHtml) === 'custom', '兜底引擎没接上：' + adapters.detectEngine(gHtml));
  const rows = custom.parseList(gHtml);
  need(rows.length === 3, '兜底行数不对：' + rows.length);
  need(rows[0].id === '1001' && rows[0].size === '8.88 GB', '兜底第一行不对：' + JSON.stringify(rows[0]));
  need(/dl\.php\?id=1001/.test(rows[0].downloadUrl), '兜底下载链接没取到：' + rows[0].downloadUrl);
  const cats = custom.parseCategories(gHtml);
  need(cats.map(c => c.id).join(',') === '1,2', '兜底下拉框分类没解析：' + JSON.stringify(cats));
  const u = custom.buildSearchUrl({ base: 'https://example.org', searchPath: '/search.php', params: { search: '{q}', cat: '{cats}' } }, 'x', ['1']);
  need(u === 'https://example.org/search.php?search=x&cat=1', '兜底搜索 URL 不对：' + u);
});

check('JS 空壳页也能认出引擎', () => {
  const u3Shell = fs.readFileSync(path.join(ROOT, 'server', 'fixtures', 'unit3d-shell.html'), 'utf8');
  const gzShell = fs.readFileSync(path.join(ROOT, 'server', 'fixtures', 'gazelle-shell.html'), 'utf8');
  need(adapters.detectEngine(u3Shell) === '', '空壳页不该被解析型适配器认出来：' + adapters.detectEngine(u3Shell));
  need(adapters.detectShellEngine(u3Shell) === 'unit3d', 'UNIT3D 空壳页没认出来：' + adapters.detectShellEngine(u3Shell));
  need(adapters.detectShellEngine(gzShell) === 'gazelle', 'Gazelle 空壳页没认出来：' + adapters.detectShellEngine(gzShell));
  need(adapters.detectShellEngine('<html><body>nothing</body></html>') === '', '普通页面被当成空壳 tracker');
});

check('从首页导航里找种子页路径', () => {
  const nav = require(path.join(ROOT, 'server', 'src', 'infra', 'adapters', 'nav.js'));
  const home = fs.readFileSync(path.join(ROOT, 'server', 'fixtures', 'home-nav.html'), 'utf8');
  const cands = nav.findTorrentLinks(home);
  need(cands.length > 0, '首页导航里没找到候选');
  need(cands[0].path === '/torrents.php', '首选路径不对：' + cands[0].path);
  const paths = cands.map(c => c.path);
  need(paths.indexOf('/rules.php') < 0 && paths.indexOf('/forums.php') < 0, '把规则/论坛当成了种子页：' + paths.join(','));
  const pick = nav.pickBrowsePath(home, ['/torrents.php']);
  need(pick === null, '试过的路径应被排除，却给了 ' + (pick && pick.path));
  const unit3dHome = '<a href="/torrents">Torrents</a><a href="/login">Login</a><a href="/users/x">u</a>';
  need(nav.pickBrowsePath(unit3dHome, []).path === '/torrents', 'UNIT3D 的 /torrents 没认出来');
  need(nav.findTorrentLinks('<a href="/rules.php">规则</a>').length === 0, '只有规则链接时不该给候选');
});

check('解析种子文件：体积、名字、infohash', () => {
  const crypto = require('crypto');
  const torrent = require(path.join(ROOT, 'server', 'src', 'infra', 'adapters', 'torrent.js'));
  const info = 'd6:lengthi1024e4:name8:test.iso12:piece lengthi16384ee';
  const buf = Buffer.from('d8:announce9:http://x/4:info' + info + 'e', 'binary');
  const r = torrent.torrentInfo(buf);
  need(r, '单文件种子没解析出来');
  need(r.size === 1024, '体积不对：' + r.size);
  need(r.name === 'test.iso', '名字不对：' + r.name);
  const expect = crypto.createHash('sha1').update(Buffer.from(info, 'binary')).digest('hex');
  need(r.infohash === expect, 'infohash 不对：' + r.infohash + ' ≠ ' + expect);

  const files = 'ld6:lengthi100e4:pathl1:aee' + 'd6:lengthi2048e4:pathl1:beee' + 'e';
  const multi = 'd5:files' + files + '4:name3:abc12:piece lengthi16384ee';
  const mbuf = Buffer.from('d4:info' + multi + 'e', 'binary');
  const m = torrent.torrentInfo(mbuf);
  need(m && m.size === 2148, '多文件体积不对：' + (m && m.size));
  need(m.files === 2, '文件数不对：' + (m && m.files));
  need(torrent.torrentInfo(Buffer.from('not a torrent')) === null, '坏数据应返回 null');
});

check('判同一个种子：标题/年份/分辨率/体积/infohash', () => {
  const match = require(path.join(ROOT, 'server', 'src', 'features', 'screen', 'match.js'));
  const a = { title: 'Some Movie 2020 1080p BluRay AVC-GRP', year: 2020, res: '1080p', size: '22.10 GB' };
  need(match.compare(a, { title: 'Some Movie 2020 1080p Blu-ray x264-OTHER', year: 2020, res: '1080p', size: '22.05 GB' }).same === true, '同片不同发布组应判同');
  need(match.compare(a, { title: 'Some Movie 2020 2160p BluRay x265-GRP', year: 2020, res: '2160p', size: '22.05 GB' }).same === false, '分辨率不同应判不同');
  need(match.compare(a, { title: 'Some Movie 2020 1080p BluRay AVC-GRP', year: 2020, res: '1080p', size: '3.00 GB' }).same === false, '体积差太多应判不同');
  need(match.compare({ title: 'X 2020 1080p', infohash: 'a'.repeat(40) }, { title: '完全不同的标题', infohash: 'a'.repeat(40) }).same === true, 'infohash 相同应判同');
  need(match.compare({ title: 'X 2020 1080p', infohash: 'a'.repeat(40) }, { title: 'X 2020 1080p', infohash: 'b'.repeat(40) }).same === false, 'infohash 不同应判不同');
  need(match.normTitle('【某站】Some Movie 2020 1080p WEB-DL DDP5.1-GRP') === 'some movie 2020', '标题归一把站点前缀/编码/组名没清干净：' + match.normTitle('【某站】Some Movie 2020 1080p WEB-DL DDP5.1-GRP'));
});

check('解析详情页（大小/分类/媒介/标签/简介/海报/原盘）', () => {
  const adapters = require(path.join(ROOT, 'server', 'src', 'infra', 'adapters'));
  const dhtml = fs.readFileSync(path.join(ROOT, 'server', 'fixtures', 'nexusphp-details.html'), 'utf8');
  const d = adapters.parseDetail(dhtml);
  need(d.sizeText === '22.10 GB', '大小文本不对：' + d.sizeText);
  need(Math.round(d.sizeBytes / 1024 / 1024 / 1024) === 22, '大小字节不对：' + d.sizeBytes);
  need(d.category === '电 影' || d.category === '电影', '分类不对：' + d.category);
  need(/Blu-ray/.test(d.medium), '媒介不对：' + d.medium);
  need(/DTS-HD/.test(d.tags), '标签不对：' + d.tags);
  need(d.subtitle === '中英字幕', '副标题不对：' + d.subtitle);
  need(d.infohash === 'abcdef0123456789abcdef0123456789abcdef01', 'infohash 没转小写：' + d.infohash);
  need(/夹具/.test(d.descr) && /DTS-HD/.test(d.descr), '简介不对：' + d.descr);
  need(/夹具/.test(d.descrBb || '') && !/<img|<br/i.test(d.descrBb || ''), '简介 BBCode 不对：' + String(d.descrBb).slice(0, 120));
  need(/\/p\/1001\.jpg/.test(d.poster), '海报不对：' + d.poster);
  need(d.fullDisc === true, '原盘判定不对');
  need(/Fixture Movie/.test(d.pageTitle), '页面标题不对：' + d.pageTitle);
  const empty = adapters.parseDetail('<html><body><p>nothing</p></body></html>');
  need(empty.sizeBytes === undefined && empty.medium === undefined, '空页面不该编出字段：' + JSON.stringify(empty));
  const tagged = adapters.parseDetail('<html><body>'
    + '<a class="sb-tag" href="torrents.php?tag_exclusive=yes">禁转</a>'
    + '<h1>Foo 2024 <b>[<font color="red">限转</font>]</b></h1>'
    + '<a class="chs_tag details-tag" href="torrents.php?tag_exclusive=yes">禁转</a>'
    + '<a class="details-tag" href="torrents.php?tag_doityourself=yes">DIY原盘</a>'
    + '</body></html>');
  need(/禁转/.test(tagged.tags || '') && /限转/.test(tagged.tags || ''), '详情限制标签没取到：' + tagged.tags);
  need(/DIY/.test(tagged.tags || ''), '详情 DIY 没取到：' + tagged.tags);
  need(!/独占/.test(tagged.tags || ''), 'tag_exclusive 又被当成独占了：' + tagged.tags);
});

check('Unit3D 原始 BBCode 与独立 BDInfo/MediaInfo', () => {
  const adapters = require(path.join(ROOT, 'server', 'src', 'infra', 'adapters'));
  const html = fs.readFileSync(path.join(ROOT, 'server', 'fixtures', 'unit3d-details.html'), 'utf8');
  const d = adapters.parseDetail(html);
  need(/\[center\]/.test(d.descrBb) && /\[img\]https:\/\/i\.slow\.pics\/a\.png\[\/img\]/.test(d.descrBb), '没拿到 Unit3D 原始 BBCode：' + String(d.descrBb).slice(0, 160));
  need(/General/.test(d.mediainfo) && /Complete name/.test(d.mediainfo), '独立 MediaInfo 没解析：' + String(d.mediainfo).slice(0, 120));
  need(/Disc Title/.test(d.bdinfo) && /Disc Size/.test(d.bdinfo), '独立 BDInfo 没解析：' + String(d.bdinfo).slice(0, 120));
});

check('MediaInfo 隐藏块还原成 hide=MediaInfo', () => {
  const adapters = require(path.join(ROOT, 'server', 'src', 'infra', 'adapters'));
  const html = '<html><body><div id="kdescr"><div class="codetop"><a>MediaInfo - Movie.mkv</a></div><div class="hide"><div class="codemain">General<br /> Complete name: Movie.mkv<br /> Format: MPEG-4</div></div></div></body></html>';
  const d = adapters.parseDetail(html);
  need(/\[hide=mediainfo\]/.test(d.descrBb), '没还原 hide=mediainfo：' + String(d.descrBb).slice(0, 200));
  need(/\[\/hide\]/.test(d.descrBb), '没闭合 hide');
  need(/Complete name: Movie\.mkv/.test(d.descrBb), '内容丢了：' + String(d.descrBb).slice(0, 200));
});

check('简介嵌套 div 不截断，pre 变 code', () => {
  const adapters = require(path.join(ROOT, 'server', 'src', 'infra', 'adapters'));
  const html = '<html><body><div id="kdescr"><div class="quote">引用文字</div><p>正文段落</p>'
    + '<table><tr><td>General</td><td>Video</td></tr></table>'
    + '<pre>[img]https://img.example/a.jpg[/img]</pre>'
    + '<div class="images"><img src="https://img.example/1.jpg"><img src="https://img.example/2.jpg"></div></div></body></html>';
  const d = adapters.parseDetail(html);
  need(/正文段落/.test(d.descrBb), '嵌套正文丢了：' + String(d.descrBb).slice(0, 200));
  need(/General/.test(d.descrBb), '表格内容丢了');
  need(/\[code\]/.test(d.descrBb) && /a\.jpg/.test(d.descrBb), 'pre 没变 code');
  need(/1\.jpg/.test(d.descrBb) && /2\.jpg/.test(d.descrBb), '图片丢了：' + String(d.descrBb).slice(0, 300));
});

check('详情页 h1 标题去掉限制标签', () => {
  const adapters = require(path.join(ROOT, 'server', 'src', 'infra', 'adapters'));
  const d = adapters.parseDetail('<html><body><h1>Foo 2024 1080p Blu-ray [禁转] [免费] 剩余时间：1天16时</h1></body></html>');
  need(d.title === 'Foo 2024 1080p Blu-ray', 'h1 标题不对：' + d.title);
});

check('详情页基本信息行解析类型/媒介/编码/音频/分辨率/制作组', () => {
  const adapters = require(path.join(ROOT, 'server', 'src', 'infra', 'adapters'));
  const html = '<html><body><table><tr><td class="rowhead">基本信息</td><td class="rowfollow">'
    + '<b>大小：</b>28.29 GB&nbsp;&nbsp;&nbsp;<b>类型:</b>&nbsp;Movies/电影&nbsp;&nbsp;&nbsp;<b>媒介:</b>&nbsp;Blu-ray Remux&nbsp;&nbsp;&nbsp;'
    + '<b>编码:</b>&nbsp;H.264/AVC&nbsp;&nbsp;&nbsp;<b>音频编码:</b>&nbsp;DTS.HDMA&nbsp;&nbsp;&nbsp;<b>分辨率:</b>&nbsp;2K/1080p&nbsp;&nbsp;&nbsp;'
    + '<b>制作组:</b>&nbsp;52PT REMUX/重编码小组</td></tr></table></body></html>';
  const d = adapters.parseDetail(html);
  need(d.category === 'Movies/电影', '类型没解析：' + d.category);
  need(d.medium === 'Blu-ray Remux', '媒介没解析：' + d.medium);
  need(d.codec === 'H.264/AVC', '编码没解析：' + d.codec);
  need(d.audio === 'DTS.HDMA', '音频编码没解析：' + d.audio);
  need(d.resolution === '1080p', '分辨率没归一：' + d.resolution);
  need(d.team === '52PT REMUX/重编码小组', '制作组没解析：' + d.team);
  need(d.fullDisc === false, 'Blu-ray Remux 不该判成原盘');
});

check('原盘判定认副标题里的“原盘”，Remux 优先排除', () => {
  const adapters = require(path.join(ROOT, 'server', 'src', 'infra', 'adapters'));
  const full = adapters.parseDetail('<html><body><table><tr><td class="rowhead">副标题</td><td>英版原盘 DIY简繁字幕</td></tr></table></body></html>');
  need(full.fullDisc === true, '副标题里的原盘没识别：' + JSON.stringify(full.fullDisc));
  const remux = adapters.parseDetail('<html><body><table><tr><td class="rowhead">媒介</td><td>Blu-ray Remux</td></tr><tr><td class="rowhead">副标题</td><td>原盘 DIY</td></tr></table></body></html>');
  need(remux.fullDisc === false, 'Remux 被副标题误判成原盘：' + JSON.stringify(remux.fullDisc));
});

check('简介遇到未闭合 div 时在表格单元格边界停止', () => {
  const adapters = require(path.join(ROOT, 'server', 'src', 'infra', 'adapters'));
  const html = '<html><body><table><tr><td><div id="kdescr">简介正文<div class="quote">引用</div>'
    + '<fieldset><legend>引用</legend>技术块</fieldset></td><td>其它版本 种子文件 用户评论</td></tr></table></body></html>';
  const d = adapters.parseDetail(html);
  need(/简介正文/.test(d.descrBb || ''), '简介正文丢了：' + String(d.descrBb).slice(0, 200));
  need(/技术块/.test(d.descrBb || ''), '技术块丢了：' + String(d.descrBb).slice(0, 200));
  need(!/其它版本|用户评论/.test(d.descrBb || ''), '把表格后面的页面内容也吞进简介了：' + String(d.descrBb).slice(-300));
});

check('简介里的嵌套表格不会提前截断', () => {
  const adapters = require(path.join(ROOT, 'server', 'src', 'infra', 'adapters'));
  const html = '<html><body><table><tr><td><div id="kdescr">正文'
    + '<table><tr><td>General</td><td>Video</td></tr></table>尾段</td><td>其它版本</td></tr></table></body></html>';
  const d = adapters.parseDetail(html);
  need(/正文/.test(d.descrBb || '') && /General/.test(d.descrBb || '') && /尾段/.test(d.descrBb || ''), '嵌套表格内容丢了：' + String(d.descrBb).slice(0, 300));
  need(!/其它版本/.test(d.descrBb || ''), '嵌套表格后没停在外层单元格：' + String(d.descrBb).slice(-300));
});

check('详情页简介转 BBCode 保留图片', () => {
  const adapters = require(path.join(ROOT, 'server', 'src', 'infra', 'adapters'));
  const h = '<html><body><div id="kdescr">第一段<br>第二段<img src="https://img.example/a.jpg"><a href="https://x.example">链接</a></div></body></html>';
  const d = adapters.parseDetail(h);
  need(/\[img\]https:\/\/img\.example\/a\.jpg\[\/img\]/.test(d.descrBb || ''), '图片没转 BBCode：' + String(d.descrBb));
  need(!/<img|<br|<a\s/i.test(d.descrBb || ''), 'BBCode 里还有 HTML：' + String(d.descrBb));
  need(/第一段\n第二段/.test(d.descrBb || ''), '换行没保留：' + JSON.stringify(d.descrBb));
  need(/链接/.test(d.descrBb || ''), '链接文字丢了：' + String(d.descrBb));
});

check('简介截图全部转载不截断', () => {
  const adapters = require(path.join(ROOT, 'server', 'src', 'infra', 'adapters'));
  const imgs = Array.from({ length: 12 }, function (_, i) { return '<img src="https://img.example/shot-' + (i + 1) + '.jpg">'; }).join('<br>');
  const d = adapters.parseDetail('<html><body><div id="kdescr">截图：' + imgs + '</div></body></html>');
  const got = (d.descrBb || '').match(/\[img\]/g) || [];
  need(got.length === 12, '截图数量不对：' + got.length);
  need(/shot-12\.jpg/.test(d.descrBb || ''), '最后一张被截掉了');
});

check('翻页地址拼接', () => {
  const adapters = require(path.join(ROOT, 'server', 'src', 'infra', 'adapters'));
  const base = 'https://x.example/torrents.php?search=&cat=401';
  need(adapters.withPage(base, 1) === base, '第 1 页不该改地址');
  need(/[?&]page=2$/.test(adapters.withPage(base, 2)), '第 2 页没拼上 page=2：' + adapters.withPage(base, 2));
  need(adapters.withPage('https://x.example/torrents?name=a', 3).indexOf('page=3') > 0, '不带路面的地址也要能拼 page');
});

check('分类游标会轮转', () => {
  const { nextCursor } = require(path.join(ROOT, 'server', 'src', 'features', 'crawl', 'cursor.js'));
  let r = nextCursor({ catCount: 3, SearchCategoryIndex: 0, page: 2, rows: 50 });
  need(r.SearchCategoryIndex === 0 && r.page === 2 && !r.rotated, '有下一页时不该换分类：' + JSON.stringify(r));
  r = nextCursor({ catCount: 3, SearchCategoryIndex: 0, page: 5, rows: 0 });
  need(r.SearchCategoryIndex === 1 && r.page === 0 && r.rotated, '空页应换到下一类：' + JSON.stringify(r));
  r = nextCursor({ catCount: 3, SearchCategoryIndex: 2, page: 5, rows: 0 });
  need(r.SearchCategoryIndex === 0 && r.page === 0, '最后一类应回到第一类：' + JSON.stringify(r));
  r = nextCursor({ catCount: 3, SearchCategoryIndex: 1, page: 5, rows: 0, rotate: false });
  need(r.SearchCategoryIndex === 1 && r.page === 0 && !r.rotated, '抓这一类不该换分类：' + JSON.stringify(r));
  r = nextCursor({ catCount: 1, SearchCategoryIndex: 0, page: 5, rows: 0 });
  need(r.SearchCategoryIndex === 0 && r.page === 0, '只有一类时原地归零：' + JSON.stringify(r));
});

for (const [ok, name, why] of results) console.log((ok ? 'PASS  ' : 'FAIL  ') + name + (ok ? '' : '  → ' + why));
const failed = results.filter(r => !r[0]).length;
console.log('\n' + (results.length - failed) + '/' + results.length + ' 通过');
process.exit(failed ? 1 : 0);
