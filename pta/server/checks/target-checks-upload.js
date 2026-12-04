/* target 上传/计划检查组：干跑字段、分类/标签/BDInfo、门禁、提交与查重。 */
const fs = require('fs');
const path = require('path');
const { infoHash } = require('./target-mock');
const { pickAnnounce, setVerify, markVerifyFailed } = require('../src/features/publish/target-upload');
const torrentClean = require('../src/features/publish/torrent-clean');
const { sameSiteUrl } = require('../src/features/publish/target-submit');
const { looksLikeTitle } = require('../src/features/publish/target-service-common');
async function runUpload(C) {
  const { check, need, json, BASE, DATA, torrent, hash, hits, state, mockPort, makeTorrent2 } = C;
  let qid = '';
  await check('标题识别：文件名不算标题', function () {
    need(looksLikeTitle('Green Lantern 2011 1080p WEB-DL H265') === true, '发布标题没认出来');
    need(looksLikeTitle('[绿灯侠].Green.Lantern.2011.1080p.WEB-DL.H265.mkv') === false, '文件名被当成标题');
    need(looksLikeTitle('绿灯侠') === true, '中文标题没认出来');
    need(looksLikeTitle('种子详情') === false, '页面标题被当成标题');
  });

  await check('队列条目与干跑表单映射', async function () {
    const add = await json(BASE + '/api/queue', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ title: 'Target Upload 2024 1080p Blu-ray', cn: '目标站测试', intro: '测试简介',
        site: 'source.example', targetSite: '127.0.0.1', status: 'approved', cat: 'movie', res: '1080p', size: '20 GB', anonymous: false,
        shots: ['shot-1.jpg', 'shot-2.jpg', 'shot-3.jpg'] })
    });
    need(add.status === 200 && add.body.ok, '建队列失败');
    qid = add.body.data.id;
    const plan = await json(BASE + '/api/targets/127.0.0.1/plan', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ queueId: qid })
    });
    need(plan.status === 200 && plan.body.ok, '计划失败：' + JSON.stringify(plan.body && plan.body.error));
    const d = plan.body.data;
    need(d.url.indexOf('/takeupload.php') >= 0, '上传地址不对：' + d.url);
    need(d.fileField === 'file', '文件字段不对');
    need(d.fields.name === 'Target Upload 2024 1080p Blu-ray', '标题映射不对：' + d.fields.name);
    need(d.fields.small_desc === '目标站测试', '副标题映射不对：' + d.fields.small_desc);
    need(d.fields.descr === '测试简介', '简介映射不对');
    need(d.fields.anon === '0', '匿名映射不对');
    need(d.verifyUrl.indexOf('/torrents.php?search=') >= 0, '回查地址不对');
    need(d.hasCookie === true && d.ready === true, '有 cookie 的站预检应就绪：' + JSON.stringify({ hasCookie: d.hasCookie, ready: d.ready }));
    need(!(d.warnings || []).includes('目标站没有 cookie'), '有 cookie 还报缺 cookie：' + JSON.stringify(d.warnings));
    const dry = await json(BASE + '/api/targets/127.0.0.1/upload', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ queueId: qid, torrentBase64: torrent.toString('base64'), dryRun: true })
    });
    need(dry.status === 200 && dry.body.ok && dry.body.data.dryRun === true && dry.body.data.sent === false, '干跑不对');
    need(dry.body.data.torrent && dry.body.data.torrent.hash === hash, '种子哈希不对');
    need(hits.length === 0, '干跑不该发请求，实际发了 ' + hits.length + ' 次');
    const multi = await json(BASE + '/api/queue/' + encodeURIComponent(qid) + '/targets/upload', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ targets: ['127.0.0.1'], torrentBase64: torrent.toString('base64'), dryRun: true })
    });
    need(multi.status === 200 && multi.body.ok, '多目标接口失败：' + multi.status);
    need(Array.isArray(multi.body.data.targets) && multi.body.data.targets.length === 1 && multi.body.data.targets[0].ok, '多目标干跑结果不对');
    need(hits.length === 0, '多目标干跑发了请求：' + hits.length);
    const second = makeTorrent2();
    const multi2 = await json(BASE + '/api/queue/' + encodeURIComponent(qid) + '/targets/upload', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ targets: ['127.0.0.1'], torrentBase64: torrent.toString('base64'), targetTorrents: { '127.0.0.1': second.toString('base64') }, dryRun: true })
    });
    need(multi2.status === 200 && multi2.body.ok, '每站种子干跑失败：' + multi2.status);
    const m2 = multi2.body.data.targets[0] && multi2.body.data.targets[0].data && multi2.body.data.targets[0].data.torrent;
    need(m2 && m2.hash === infoHash(second), '多目标没用每站指定种子：' + JSON.stringify(m2));
    need(hits.length === 0, '每站种子干跑发了请求：' + hits.length);
    const multi3 = await json(BASE + '/api/queue/' + encodeURIComponent(qid) + '/targets/upload', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ targets: ['127.0.0.1'], torrentBase64: torrent.toString('base64'), targetAnnounces: { '127.0.0.1': 'http://127.0.0.1:' + mockPort + '/announce.php?passkey=test' }, dryRun: true })
    });
    need(multi3.status === 200 && multi3.body.ok, '清洗干跑失败：' + multi3.status);
    need(multi3.body.data.targets[0].data.cleaned === true, '清洗标记没出来');
    need(multi3.body.data.targets[0].data.torrent.hash === hash, '清洗后 infohash 变了');
    need(hits.length === 0, '清洗干跑发了请求：' + hits.length);
  });

  await check('计划返回可读分类/制作组标签', async function () {
    const add = await json(BASE + '/api/queue', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ title: 'Label 2024 1080p Blu-ray', cn: '标签', intro: 'x', targetSite: 'labels.example', status: 'approved', cat: '电影', team: 'CMCT', anonymous: true })
    });
    need(add.status === 200 && add.body.ok, '建标签队列失败');
    const p = await json(BASE + '/api/targets/labels.example/plan', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ queueId: add.body.data.id })
    });
    need(p.status === 200 && p.body.ok, '标签计划失败：' + JSON.stringify(p.body && p.body.error));
    need(p.body.data.labels && p.body.data.labels.type === '电影', '分类标签没回填：' + JSON.stringify(p.body.data.labels));
    need(p.body.data.labels.team_sel === 'CMCT', '制作组标签没回填：' + JSON.stringify(p.body.data.labels));
    need(p.body.data.fields.uplver === 'yes', '站点空字段覆盖了匿名默认：' + JSON.stringify(p.body.data.fields));
  });

  await check('标签只按来源字段推断，不扫整页', async function () {
    const add = await json(BASE + '/api/queue', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ title: 'Tag Infer 2024 1080p Blu-ray', subtitle: '内封简繁 简繁英双语字幕', targetSite: '127.0.0.1', status: 'approved', cat: 'movie' })
    });
    need(add.status === 200 && add.body.ok, '建标签推断队列失败');
    const p = await json(BASE + '/api/targets/127.0.0.1/plan', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ queueId: add.body.data.id })
    });
    need(p.status === 200 && p.body.ok, '标签推断计划失败：' + JSON.stringify(p.body && p.body.error));
    const f = p.body.data.fields;
    need(f.zhongzi === 'yes' && f.ensub === 'yes', '副标题里的中字/英字没推断出来：' + JSON.stringify({ tags: p.body.data.tags, fields: f }));
    need(f.jinzhuan === undefined && f.guanfang === undefined, '没证据的限制标签不该勾：' + JSON.stringify(f));
  });

  await check('发布前检查只读返回计划，不发目标站请求', async function () {
    const before = hits.length;
    const pv = await json(BASE + '/api/queue/' + encodeURIComponent(qid) + '/publish-preview?host=127.0.0.1');
    need(pv.status === 200 && pv.body.ok, '预览失败：' + pv.status + ' ' + JSON.stringify(pv.body && pv.body.error));
    const d = pv.body.data;
    need(d.host === '127.0.0.1' && d.ready === true, '预览计划没就绪：' + JSON.stringify(d));
    need(typeof d.realPublish === 'boolean' && d.fieldCount > 0, '预览缺发布方式/字段数：' + JSON.stringify(d));
    need(typeof d.trackerNote === 'string' && d.trackerNote.length > 0, '预览缺 tracker 说明');
    need(d.dupe && d.dupe.state === 'unchecked' && /发布时自动查/.test(d.dupe.label), '目标站查重默认状态不对：' + JSON.stringify(d.dupe));
    need(d.torrent && d.torrent.hash === '', '没有源种时不该编 hash：' + JSON.stringify(d.torrent));
    need(hits.length === before, '预览不该发目标站请求：' + (hits.length - before));
  });

  await check('发布前检查用缓存源种验证清洗不改 infohash', async function () {
    const dir = path.join(DATA, 'torrents');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'source-' + hash + '.torrent'), torrent, { mode: 0o600 });
    const { DatabaseSync } = require('node:sqlite');
    const db = new DatabaseSync(path.join(DATA, 'seedpod.db'));
    const row = db.prepare('SELECT data FROM queue WHERE id = ?').get(qid);
    const it = JSON.parse(row.data);
    it.sourceState = { ok: true, at: new Date().toISOString(), hash: hash, name: 'Source.Torrent.2024', progress: 1, complete: true };
    db.prepare('UPDATE queue SET data = ? WHERE id = ?').run(JSON.stringify(it), qid);
    db.close();
    const pv = await json(BASE + '/api/queue/' + encodeURIComponent(qid) + '/publish-preview?host=127.0.0.1');
    need(pv.status === 200 && pv.body.ok, '预览失败：' + JSON.stringify(pv.body && pv.body.error));
    const d = pv.body.data;
    need(d.torrent && d.torrent.hash === hash, '预览没读到缓存源种：' + JSON.stringify(d.torrent));
    need(d.checked === true && d.hashUnchanged === true, '清洗校验没通过：' + JSON.stringify({ checked: d.checked, hashUnchanged: d.hashUnchanged }));
  });

  await check('源站简介里的 MediaInfo 自动带入计划与发布前检查', async function () {
    const miBb = '[quote]\nGeneral\nComplete name : Auto.Media.2024.mkv\nFormat : Matroska\nFile size : 1.0 GiB\n\nVideo\nFormat : HEVC\nWidth : 3840 pixels\nHeight : 2160 pixels\nBit depth : 10 bits\n\nAudio #1\nFormat : DTS XLL\nCommercial name : DTS-HD Master Audio\nChannel(s) : 6 channels\nLanguage : Chinese\n[/quote]';
    const add = await json(BASE + '/api/queue', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ title: 'Auto.Media.2024.2160p', status: 'pending', site: 'demo-a.example', targetSite: '127.0.0.1', descrBb: miBb })
    });
    need(add.status === 200 && add.body.ok, '建自动媒体队列失败');
    const id = add.body.data.id;
    const p = await json(BASE + '/api/targets/127.0.0.1/plan', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ queueId: id })
    });
    need(p.status === 200 && p.body.ok, '自动媒体计划失败：' + JSON.stringify(p.body && p.body.error));
    const descr = String(p.body.data.fields.descr || '');
    need(/\[hide=mediainfo\]/.test(descr) && /General/.test(descr), '计划没自动补 MediaInfo：' + descr.slice(-160));
    const pv = await json(BASE + '/api/queue/' + encodeURIComponent(id) + '/publish-preview?host=127.0.0.1');
    need(pv.status === 200 && pv.body.ok, '自动媒体预览失败');
    need(pv.body.data.media && pv.body.data.media.kind === 'mediainfo' && /2160p/.test(pv.body.data.media.summary || ''), '预览没显示自动识别的媒体信息：' + JSON.stringify(pv.body.data.media));
  });

  await check('数字源分类不直通目标站 SearchCategoryId', async function () {
    const add = await json(BASE + '/api/queue', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ title: 'Numeric Cat 2024 1080p', targetSite: '127.0.0.1', status: 'approved', cat: '413', res: '1080p', size: '20 GB' })
    });
    need(add.status === 200 && add.body.ok, '建数字分类队列失败');
    const p = await json(BASE + '/api/targets/127.0.0.1/plan', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ queueId: add.body.data.id })
    });
    need(p.status === 200 && p.body.ok, '计划失败：' + JSON.stringify(p.body && p.body.error));
    const f = p.body.data.fields || {};
    need(f.type !== '413', '数字源分类被直通到目标站：' + JSON.stringify(f));
    need(f.type === undefined || String(f.type) === '', '没映射时不该硬填 type：' + JSON.stringify(f.type));
  });

  await check('目标站副标题优先用源副标题', async function () {
    const add = await json(BASE + '/api/queue', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ title: 'Source Sub 2024 1080p Blu-ray', subtitle: '源站副标题 / 别名 [国配中字]', cn: '源站副标题', intro: 'x',
        site: 'source.example', targetSite: '127.0.0.1', status: 'approved', cat: 'movie', res: '1080p', size: '7.90 GB' })
    });
    need(add.status === 200 && add.body.ok, '建队列失败');
    const p = await json(BASE + '/api/targets/127.0.0.1/plan', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ queueId: add.body.data.id })
    });
    need(p.status === 200 && p.body.ok, '计划失败');
    need(p.body.data.fields.small_desc === '源站副标题 / 别名 [国配中字]', '副标题没原样用源副标题：' + p.body.data.fields.small_desc);
  });

  await check('分类映射以中文为准', async function () {
    async function planOf(cat) {
      const add = await json(BASE + '/api/queue', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ title: 'Cat Map 2024 1080p', cn: '分类映射', intro: 'x', cat, targetSite: '127.0.0.1', status: 'approved', res: '1080p', size: '20 GB' })
      });
      need(add.status === 200 && add.body.ok, '建队列失败');
      const p = await json(BASE + '/api/targets/127.0.0.1/plan', {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ queueId: add.body.data.id })
      });
      need(p.status === 200 && p.body.ok, '计划失败');
      return p.body.data;
    }
    need((await planOf('movie')).fields.type === '401', 'movie 没映射到 401');
    need((await planOf('电影')).fields.type === '401', '中文电影没映射到 401');
    need((await planOf('doc')).fields.type === '402', 'doc 没映射到纪录片 402');
  });

  await check('目标站没有专用字段时补 hide 块', async function () {
    const add = await json(BASE + '/api/queue', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        title: 'No Info Field 2024 1080p Blu-ray', targetSite: 'noinfo.example', status: 'approved',
        cat: 'movie', res: '1080p', size: '20 GB',
        bdinfo: 'Disc Title: TEST', mediainfo: 'General\nComplete name: TEST.mkv',
        descrBb: '正文'
      })
    });
    need(add.status === 200 && add.body.ok, '建条目失败');
    const p = await json(BASE + '/api/targets/noinfo.example/plan', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ queueId: add.body.data.id })
    });
    need(p.status === 200 && p.body.ok, '计划失败：' + JSON.stringify(p.body && p.body.error));
    const descr = p.body.data.fields.descr || '';
    need(/\[hide=bdinfo\]/.test(descr) && /Disc Title: TEST/.test(descr), 'BDInfo 没补进简介：' + descr);
    need(/\[hide=mediainfo\]/.test(descr) && /Complete name: TEST/.test(descr), 'MediaInfo 没补进简介：' + descr);
  });

  await check('简介已有 DISC INFO 时不重复追加 BDInfo', async function () {
    const add = await json(BASE + '/api/queue', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        title: 'No Dup BDInfo 2024 1080p Blu-ray', targetSite: 'noinfo.example', status: 'approved',
        cat: 'movie', res: '1080p', size: '20 GB',
        bdinfo: 'Disc Title: TEST\nDisc Size: 20 GB',
        descrBb: '正文\n[quote]\nDISC INFO:\nDisc Title: TEST\nDisc Size: 20 GB\n[/quote]'
      })
    });
    need(add.status === 200 && add.body.ok, '建条目失败');
    const p = await json(BASE + '/api/targets/noinfo.example/plan', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ queueId: add.body.data.id })
    });
    need(p.status === 200 && p.body.ok, '计划失败：' + JSON.stringify(p.body && p.body.error));
    const descr = p.body.data.fields.descr || '';
    need((descr.match(/DISC INFO/g) || []).length === 1, 'DISC INFO 重复了：' + descr.slice(-400));
    need(!/\[hide=bdinfo\]/.test(descr), '已有 DISC INFO 还追加了 hide=bdinfo：' + descr.slice(-400));
  });

  await check('BDInfo 填专用字段并从简介去重', async function () {
    const add = await json(BASE + '/api/queue', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        title: 'BDInfo Field 2024 1080p Blu-ray', targetSite: '127.0.0.1', status: 'approved',
        cat: 'movie', res: '1080p', size: '20 GB',
        bdinfo: 'Disc Title: TEST\nDisc Size: 20 GB',
        descrBb: '正文段落\n[hide=bdinfo]Disc Title: TEST\nDisc Size: 20 GB[/hide]\n结尾'
      })
    });
    need(add.status === 200 && add.body.ok, '建 BDInfo 条目失败');
    const p = await json(BASE + '/api/targets/127.0.0.1/plan', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ queueId: add.body.data.id })
    });
    need(p.status === 200 && p.body.ok, 'BDInfo 计划失败：' + JSON.stringify(p.body && p.body.error));
    const f = p.body.data.fields;
    need(f.bdinfo === 'Disc Title: TEST\nDisc Size: 20 GB', 'BDInfo 没填专用字段：' + JSON.stringify(f.bdinfo));
    need(f.descr.indexOf('[hide=bdinfo]') < 0 && f.descr.indexOf('正文段落') >= 0 && f.descr.indexOf('结尾') >= 0, '简介里的 BDInfo 没去重：' + f.descr);
  });

  await check('站点映射总表覆盖分类和制作组', async function () {
    const put = await json(BASE + '/api/maps/127.0.0.1', {
      method: 'PUT', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ cat: { '电影': '999' }, team: { 'CMCT': '77' } })
    });
    need(put.status === 200 && put.body.ok, '映射保存失败');
    const maps = await json(BASE + '/api/maps');
    need(maps.status === 200 && maps.body.data.sites['127.0.0.1'].cat['电影'] === '999', '总表没存上');
    const add = await json(BASE + '/api/queue', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ title: 'Site Map 2024 1080p', cn: '映射总表', intro: 'x', cat: 'movie', team: 'CMCT', targetSite: '127.0.0.1', status: 'approved', res: '1080p', size: '20 GB' })
    });
    const p = await json(BASE + '/api/targets/127.0.0.1/plan', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ queueId: add.body.data.id })
    });
    need(p.status === 200 && p.body.ok, '计划失败');
    need(p.body.data.fields.type === '999', '总表分类没覆盖：' + p.body.data.fields.type);
    need(p.body.data.fields.team_sel === '77', '总表制作组没覆盖：' + p.body.data.fields.team_sel);
    need(!(p.body.data.warnings || []).some(function (x) { return /制作组.*没映射/.test(x); }), '有映射还报没映射');
  });

  await check('制作组只认数字或映射，没映射留空并提示', async function () {
    await json(BASE + '/api/maps/127.0.0.1', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ cat: {}, team: {} }) });
    async function planOf(team) {
      const add = await json(BASE + '/api/queue', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ title: 'Team Map 2024 1080p', cn: '组映射', intro: 'x', team, targetSite: '127.0.0.1', status: 'approved', cat: 'movie', res: '1080p', size: '20 GB' })
      });
      need(add.status === 200 && add.body.ok, '建队列失败');
      const p = await json(BASE + '/api/targets/127.0.0.1/plan', {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ queueId: add.body.data.id })
      });
      need(p.status === 200 && p.body.ok, '计划失败');
      return p.body.data;
    }
    const mapped = await planOf('CMCT');
    need(mapped.fields.team_sel === '8', '映射没生效：' + mapped.fields.team_sel);
    const numeric = await planOf('12');
    need(numeric.fields.team_sel === '12', '数字 id 应直通：' + numeric.fields.team_sel);
    const unknown = await planOf('SomeGroup');
    need(unknown.fields.team_sel === undefined, '没映射不该硬塞：' + unknown.fields.team_sel);
    need((unknown.warnings || []).some(function (x) { return /没映射/.test(x); }), '没提示没映射：' + JSON.stringify(unknown.warnings));
    need(Array.isArray(unknown.autoActions) && unknown.autoActions.length === 3, '自动动作没列出');
    need(/换成目标站通用 announce/.test(unknown.autoActions[0]), '默认应清洗 tracker：' + unknown.autoActions[0]);
    const offFlow = await json(BASE + '/api/flow', {
      method: 'PUT', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ sets: { pub: [[{ t: '上传前清洗 tracker', on: false }, { t: 'BDInfo', on: false }, { t: '截图至少几张', on: false }]] } })
    });
    need(offFlow.status === 200 && offFlow.body.ok, '关清洗失败');
    const offPlan = await planOf('CMCT');
    need(/不清洗 tracker/.test(offPlan.autoActions[0]), '关掉后动作没变：' + offPlan.autoActions[0]);
    const onFlow = await json(BASE + '/api/flow', {
      method: 'PUT', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ sets: { pub: [[{ t: '上传前清洗 tracker', on: true }, { t: 'BDInfo', on: false }, { t: '截图至少几张', on: false }]] } })
    });
    need(onFlow.status === 200 && onFlow.body.ok, '恢复清洗失败');
  });

  await check('目标站标签与来源一一对应，没来源就不勾', async function () {
    async function planOf(payload) {
      const add = await json(BASE + '/api/queue', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify(Object.assign({ site: 'source.example', targetSite: '127.0.0.1', status: 'approved', cat: 'movie', res: '1080p', size: '20 GB' }, payload))
      });
      need(add.status === 200 && add.body.ok, '建队列失败');
      const p = await json(BASE + '/api/targets/127.0.0.1/plan', {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ queueId: add.body.data.id })
      });
      need(p.status === 200 && p.body.ok, '计划失败：' + JSON.stringify(p.body && p.body.error));
      return p.body.data;
    }
    const a = await planOf({ title: 'Tag Map 2024 1080p Blu-ray', cn: '标签测试', intro: 'x', tags: ['国语', '中字', '禁转', '官方', '自购', '原创', '应求'] });
    ['guoyu', 'zhongzi', 'jinzhuan', 'guanfang', 'bim', 'pr', 'yingqiu'].forEach(function (k) {
      need(a.fields[k] === 'yes', k + ' 没按来源勾：' + JSON.stringify(a.fields));
    });
    const b = await planOf({ title: 'Foo 2024 国配 中字 1080p Blu-ray', cn: '标题推断', intro: 'x' });
    need(b.fields.guoyu === 'yes' && b.fields.zhongzi === 'yes', '标题标签没推断出来：' + JSON.stringify({ tags: b.tags, fields: b.fields }));
    const c = await planOf({ title: 'Bar 2024 1080p Blu-ray', cn: '无标签', intro: 'x', tags: ['粤语'] });
    need(c.fields.yueyu === 'yes' && c.fields.guoyu === undefined, '粤语映射不对：' + JSON.stringify(c.fields));
    const d = await planOf({ title: 'Plain 2025 1080p Blu-ray', cn: '没标签', intro: 'x' });
    ['guoyu', 'zhongzi', 'jinzhuan', 'guanfang', 'bim', 'pr', 'yingqiu', 'yueyu', 'ensub', 'diy'].forEach(function (k) {
      need(d.fields[k] === undefined, '来源没标签却勾了 ' + k + '：' + JSON.stringify(d.fields));
    });
  });

  await check('UNIT3D / Gazelle 默认映射', async function () {
    async function mk(title, targetSite) {
      const r = await json(BASE + '/api/queue', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ title: title, targetSite: targetSite, status: 'approved', cat: 'movie', res: '1080p', size: '20 GB' })
      });
      need(r.status === 200 && r.body.ok, '建队列失败：' + targetSite);
      return r.body.data.id;
    }
    const uid = await mk('UNIT3D Target 2024 1080p', 'unit3d.example');
    const gid = await mk('Gazelle Target 2024 1080p', 'gazelle.example');
    const up = await json(BASE + '/api/targets/unit3d.example/plan', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ queueId: uid })
    });
    need(up.status === 200 && up.body.ok, 'UNIT3D 计划失败');
    need(up.body.data.fileField === 'torrent', 'UNIT3D 文件字段不对：' + up.body.data.fileField);
    need(up.body.data.url.indexOf('/torrents/create') >= 0, 'UNIT3D 上传路径不对');
    need(up.body.data.fields.name === 'UNIT3D Target 2024 1080p', 'UNIT3D 标题映射不对');
    need(up.body.data.hasCookie === false && up.body.data.ready === false, '无 cookie 的站预检不该就绪：' + JSON.stringify({ hasCookie: up.body.data.hasCookie, ready: up.body.data.ready }));
    need((up.body.data.warnings || []).includes('目标站没有 cookie'), '无 cookie 的站没提示：' + JSON.stringify(up.body.data.warnings));
    const gp = await json(BASE + '/api/targets/gazelle.example/plan', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ queueId: gid })
    });
    need(gp.status === 200 && gp.body.ok, 'Gazelle 计划失败');
    need(gp.body.data.fileField === 'file_input', 'Gazelle 文件字段不对：' + gp.body.data.fileField);
    need(gp.body.data.url.indexOf('/upload.php') >= 0, 'Gazelle 上传路径不对');
    need(gp.body.data.fields.title === 'Gazelle Target 2024 1080p', 'Gazelle 标题映射不对');
    need((gp.body.data.warnings || []).includes('目标站没有 cookie'), 'Gazelle 无 cookie 没提示');
  });

  await check('UNIT3D 从标题补季/集号', async function () {
    const add = await json(BASE + '/api/queue', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ title: 'UNIT3D Season 2024 S02E07 1080p', targetSite: 'unit3d-fields.example', status: 'approved', cat: 'tv', size: '2 GB' })
    });
    need(add.status === 200 && add.body.ok, '建季集测试队列失败');
    const p = await json(BASE + '/api/targets/unit3d-fields.example/plan', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ queueId: add.body.data.id })
    });
    need(p.status === 200 && p.body.ok, '季集计划失败：' + JSON.stringify(p.body && p.body.error));
    const f = p.body.data.fields;
    need(f.season_number === '2' && f.episode_number === '7', '季集号没补对：' + JSON.stringify({ season: f.season_number, episode: f.episode_number }));
    need(f.resolution_id === '3', '标题里的 1080p 没补成 3：' + JSON.stringify(f.resolution_id));
    await json(BASE + '/api/queue/' + encodeURIComponent(add.body.data.id), { method: 'DELETE' });
  });

  await check('UNIT3D resolution_id 按分辨率标签补数字 ID', async function () {
    const add = await json(BASE + '/api/queue', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ title: 'UNIT3D Res 2024 2160p', targetSite: 'unit3d-fields.example', status: 'approved', cat: 'movie', res: '2160p', size: '20 GB' })
    });
    need(add.status === 200 && add.body.ok, '建分辨率测试队列失败');
    const p = await json(BASE + '/api/targets/unit3d-fields.example/plan', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ queueId: add.body.data.id })
    });
    need(p.status === 200 && p.body.ok, '分辨率计划失败：' + JSON.stringify(p.body && p.body.error));
    need(p.body.data.fields.resolution_id === '2', 'resolution_id 没补成 2：' + JSON.stringify(p.body.data.fields));
    await json(BASE + '/api/queue/' + encodeURIComponent(add.body.data.id), { method: 'DELETE' });
  });

  await check('UNIT3D 多种字段名识别 BDInfo/MediaInfo', async function () {
    const add = await json(BASE + '/api/queue', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ title: 'UNIT3D Fields 2024 1080p', targetSite: 'unit3d-fields.example', status: 'approved',
        cat: 'movie', res: '1080p', size: '20 GB', bdinfo: 'BDINFO-CONTENT', mediainfo: 'MEDIAINFO-CONTENT' })
    });
    need(add.status === 200 && add.body.ok, '建字段测试队列失败');
    const p = await json(BASE + '/api/targets/unit3d-fields.example/plan', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ queueId: add.body.data.id })
    });
    need(p.status === 200 && p.body.ok, '字段测试计划失败：' + JSON.stringify(p.body && p.body.error));
    const f = p.body.data.fields;
    need(f.disc_info === 'BDINFO-CONTENT', 'disc_info 没识别成 BDInfo：' + JSON.stringify(f));
    need(f.media_info === 'MEDIAINFO-CONTENT', 'media_info 没识别成 MediaInfo：' + JSON.stringify(f));
    need(!/BDINFO-CONTENT/.test(String(f.description || '')), '有专用字段时简介里不该重复 BDInfo');
    await json(BASE + '/api/queue/' + encodeURIComponent(add.body.data.id), { method: 'DELETE' });
  });

  await check('NexusPHP 默认字段与分类数组', async function () {
    async function mk(title, anonymous) {
      const r = await json(BASE + '/api/queue', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ title: title, targetSite: 'nexus-default.example', status: 'approved', cat: 'movie', res: '1080p', size: '20 GB', anonymous: anonymous })
      });
      need(r.status === 200 && r.body.ok, '建队列失败');
      return r.body.data.id;
    }
    const id1 = await mk('Nexus Default 2024 1080p', true);
    const p1 = await json(BASE + '/api/targets/nexus-default.example/plan', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ queueId: id1 })
    });
    need(p1.status === 200 && p1.body.ok, '默认计划失败：' + JSON.stringify(p1.body && p1.body.error));
    const f1 = p1.body.data.fields;
    need(f1.name === 'Nexus Default 2024 1080p', '标题默认映射不对');
    need(f1.small_descr === undefined, '没副标题/中文名时不该硬拼：' + f1.small_descr);
    need(f1.type === '401', '分类数组没转成目标分类：' + f1.type);
    need(f1.uplver === 'yes', '匿名默认值不对：' + f1.uplver);
    const id2 = await mk('Nexus Default 2024 1080p', false);
    const p2 = await json(BASE + '/api/targets/nexus-default.example/plan', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ queueId: id2 })
    });
    need(p2.status === 200 && p2.body.ok, '非匿名计划失败');
    need(p2.body.data.fields.uplver === undefined, '非匿名不该带 uplver');
  });

  await check('真发布门禁', async function () {
    await json(BASE + '/api/flow', {
      method: 'PUT', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ sets: { pub: [[{ t: 'BDInfo', on: false }, { t: '截图至少几张', on: false }]] } })
    });
    const r = await json(BASE + '/api/targets/127.0.0.1/upload', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ queueId: qid, torrentBase64: torrent.toString('base64'), dryRun: false })
    });
    need(r.status === 409 && r.body && r.body.error && r.body.error.code === 'REAL_PUBLISH_DISABLED', '门禁不对：' + r.status + ' ' + JSON.stringify(r.body && r.body.error));
    need(hits.length === 0, '门禁不该发请求');
    const cfg = await json(BASE + '/api/config/user', {
      method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ realPublish: true })
    });
    need(cfg.status === 200 && cfg.body.ok, '打开 realPublish 失败');
  });

  await check('截图保留拦真发布', async function () {
    const put = await json(BASE + '/api/flow', {
      method: 'PUT', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ sets: { pub: [[{ t: '截图至少几张', on: true }, { t: 'BDInfo', on: false }]] } })
    });
    need(put.status === 200 && put.body.ok, '写截图门槛失败');
    const add = await json(BASE + '/api/queue', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ title: 'No Shots 2024 1080p', targetSite: '127.0.0.1', status: 'approved', cat: 'movie', res: '1080p', size: '20 GB',
        sourceImages: ['https://example.org/keep.jpg'], descrBb: '正文 [img]https://example.org/other.jpg[/img]' })
    });
    need(add.status === 200 && add.body.ok, '建无图队列失败');
    const id = add.body.data.id;
    const r = await json(BASE + '/api/targets/127.0.0.1/upload', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ queueId: id, torrentBase64: torrent.toString('base64'), dryRun: false })
    });
    need(r.status === 400 && r.body && r.body.error && r.body.error.code === 'SHOTS_REQUIRED', '截图没拦住：' + r.status + ' ' + JSON.stringify(r.body && r.body.error));
    need(hits.length === 0, '截图不足不该发请求，实际发了 ' + hits.length);
    const off = await json(BASE + '/api/flow', {
      method: 'PUT', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ sets: { pub: [[{ t: '截图至少几张', on: false }, { t: 'BDInfo', on: false }]] } })
    });
    need(off.status === 200 && off.body.ok, '恢复截图门槛失败');
    await json(BASE + '/api/queue/' + encodeURIComponent(id), { method: 'DELETE' });
  });

  await check('BDInfo 门槛拦真发布', async function () {
    const put = await json(BASE + '/api/flow', {
      method: 'PUT', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ sets: { pub: [[{ t: 'BDInfo', on: true }, { t: '截图至少几张', on: false }]] } })
    });
    need(put.status === 200 && put.body.ok, '写 BDInfo 门槛失败');
    const add = await json(BASE + '/api/queue', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ title: 'No BDInfo 2024 1080p', targetSite: '127.0.0.1', status: 'approved', cat: 'movie', res: '1080p', size: '20 GB',
        shots: ['shot-1.jpg', 'shot-2.jpg', 'shot-3.jpg'] })
    });
    need(add.status === 200 && add.body.ok, '建无 BDInfo 队列失败');
    const before = hits.length;
    const r = await json(BASE + '/api/targets/127.0.0.1/upload', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ queueId: add.body.data.id, torrentBase64: torrent.toString('base64'), dryRun: false })
    });
    need(r.status === 400 && r.body && r.body.error && r.body.error.code === 'BDINFO_REQUIRED', 'BDInfo 门槛没拦住：' + r.status + ' ' + JSON.stringify(r.body && r.body.error));
    need(hits.length === before, 'BDInfo 不足不该发请求');
    const off = await json(BASE + '/api/flow', {
      method: 'PUT', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ sets: { pub: [[{ t: 'BDInfo', on: false }, { t: '截图至少几张', on: false }]] } })
    });
    need(off.status === 200 && off.body.ok, '恢复 BDInfo 不要求失败');
    await json(BASE + '/api/queue/' + encodeURIComponent(add.body.data.id), { method: 'DELETE' });
  });

  await check('禁转源在发布阶段被拦住', async function () {
    const add = await json(BASE + '/api/queue', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ title: 'Restricted 2024 1080p Blu-ray 禁转', targetSite: '127.0.0.1', status: 'approved', size: '20 GB' })
    });
    need(add.status === 200 && add.body.ok, '建禁转条目失败');
    const before = hits.length;
    const up = await json(BASE + '/api/targets/127.0.0.1/upload', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ queueId: add.body.data.id, torrentBase64: torrent.toString('base64'), dryRun: false })
    });
    need(up.status === 409 && up.body.error && up.body.error.code === 'RESTRICTED_SOURCE', '禁转没拦住：' + JSON.stringify(up.body));
    need(hits.length === before, '禁转条目仍发了上传请求');
  });

  await check('真提交与目标站回查', async function () {
    const up = await json(BASE + '/api/targets/127.0.0.1/upload', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ queueId: qid, torrentBase64: torrent.toString('base64'), dryRun: false, verify: true })
    });
    need(up.status === 200 && up.body.ok, '提交失败：' + up.status + ' ' + JSON.stringify(up.body && up.body.error));
    const d = up.body.data;
    need(d.sent === true && d.detailsUrl.indexOf('details.php?id=42') >= 0, '没拿到详情地址：' + d.detailsUrl);
    need(d.detailsUrl.indexOf('999') < 0 && /uploaded=1/.test(d.detailsUrl), '详情地址没优先取 uploaded=1：' + d.detailsUrl);
    need(d.cleaned === true, '目标站上传前没清洗种子');
    need(d.verify && d.verify.found === true, '提交后回查没找到');
    need(hits.length === 1, '应发 1 次上传，实际 ' + hits.length);
    need(hits[0].fields.name === 'Target Upload 2024 1080p Blu-ray', '目标站收到的标题不对');
    need(hits[0].fields.small_desc === '目标站测试', '目标站收到的副标题不对：' + hits[0].fields.small_desc);
    need(hits[0].file && hits[0].file.field === 'file' && hits[0].file.bytes > 0, '种子文件没到目标站');
    need(/mock=1/.test(hits[0].cookie) && /fixture_session=new/.test(hits[0].cookie), 'cookie 没合并新会话：' + hits[0].cookie);
    const g = await json(BASE + '/api/queue/' + encodeURIComponent(qid));
    need(g.body.data.targetUpload && g.body.data.targetUpload.host === '127.0.0.1', '队列没记 targetUpload');
    need(g.body.data.targetVerify && g.body.data.targetVerify.found === true, '队列没记 targetVerify');
    const tt = g.body.data.targetResults && g.body.data.targetResults['127.0.0.1'] && g.body.data.targetResults['127.0.0.1'].targetTorrent;
    need(!tt, '上传阶段不该提前抓权威种：' + JSON.stringify(tt));
    need(state.downloadHits === 0, '上传阶段不该抓目标站权威种子，实际 ' + state.downloadHits + ' 次');
    need(!(g.body.data.targetUpload && g.body.data.targetUpload.targetTorrent), 'targetUpload 不该在发布前记录权威种');
    need(g.body.data.stage === 'submitted', '状态机不是 submitted：' + g.body.data.stage);
    need(g.body.data.stageEvidence && g.body.data.stageEvidence.infohash, '没有提交证据 infohash');
    const again = await json(BASE + '/api/targets/127.0.0.1/upload', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ queueId: qid, torrentBase64: torrent.toString('base64'), dryRun: false, verify: false })
    });
    need(again.status === 409 && again.body.error && again.body.error.code === 'ALREADY_SUBMITTED', '重复提交没被拦住');
    need(hits.length === 1, '重复提交又发了请求：' + hits.length);
  });

  await check('手动单目标 fullPublish：上传后落账并辅种', async function () {
    const add = await json(BASE + '/api/queue', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ title: 'Full Publish 2024 1080p Blu-ray', site: '127.0.0.1', targetSite: '127.0.0.1',
        status: 'approved', downloadUrl: 'http://127.0.0.1:' + mockPort + '/download.php?id=1' })
    });
    need(add.status === 200 && add.body.ok, '建 fullPublish 条目失败');
    const up = await json(BASE + '/api/targets/127.0.0.1/upload', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ queueId: add.body.data.id, torrentBase64: torrent.toString('base64'), dryRun: false, verify: true, fullPublish: true })
    });
    need(up.status === 200 && up.body.ok, 'fullPublish 上传失败：' + JSON.stringify(up.body));
    const q = await json(BASE + '/api/queue/' + add.body.data.id);
    need(q.body.data.status === 'published', 'fullPublish 没落账 published：' + JSON.stringify(q.body.data.status));
    const pub = await json(BASE + '/api/published');
    need((pub.body.data.items || []).some(function (x) { return x.id === add.body.data.id; }), 'published 历史没写入');
    need(state.downloadHits >= 1, 'fullPublish 没取源种/权威种：' + state.downloadHits);
  });

  await check('手动多目标 fullPublish：上传后落账', async function () {
    const add = await json(BASE + '/api/queue', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ title: 'Multi Full Publish 2024 1080p Blu-ray', site: '127.0.0.1', targetSite: '127.0.0.1',
        status: 'approved', downloadUrl: 'http://127.0.0.1:' + mockPort + '/download.php?id=1' })
    });
    need(add.status === 200 && add.body.ok, '建多目标 fullPublish 条目失败');
    const up = await json(BASE + '/api/queue/' + add.body.data.id + '/targets/upload', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ targets: ['127.0.0.1'], torrentBase64: torrent.toString('base64'), dryRun: false, verify: true, fullPublish: true })
    });
    need(up.status === 200 && up.body.ok, '多目标 fullPublish 失败：' + JSON.stringify(up.body));
    const q = await json(BASE + '/api/queue/' + add.body.data.id);
    need(q.body.data.status === 'published', '多目标 fullPublish 没落账：' + q.body.data.status);
    const pub = await json(BASE + '/api/published');
    need((pub.body.data.items || []).some(function (x) { return x.id === add.body.data.id; }), '多目标 published 历史没写入');
  });

  await check('发布前检查返回全部目标站计划', async function () {
    const add = await json(BASE + '/api/queue', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ title: 'Preview Multi 2024 1080p Blu-ray', targetSite: '127.0.0.1', targets: ['127.0.0.1', 'labels.example'], status: 'approved' })
    });
    need(add.status === 200 && add.body.ok, '建预检条目失败');
    const p = await json(BASE + '/api/queue/' + add.body.data.id + '/publish-preview');
    need(p.status === 200 && p.body.ok, '预检失败：' + JSON.stringify(p.body && p.body.error));
    const d = p.body.data;
    need(Array.isArray(d.hosts) && d.hosts.length === 2 && d.hosts[0] === '127.0.0.1' && d.hosts[1] === 'labels.example', 'hosts 不全：' + JSON.stringify(d.hosts));
    need(Array.isArray(d.plans) && d.plans.length === 2 && d.plans[1].host === 'labels.example', 'plans 不全：' + JSON.stringify(d.plans));
    need(d.plans[1].ready === false && d.plans[1].warnings.length > 0, '第二目标站状态不对：' + JSON.stringify(d.plans[1]));
    await json(BASE + '/api/queue/' + encodeURIComponent(add.body.data.id), { method: 'DELETE' });
  });

  await check('目标站提示种子已存在：跳过且不抓侧栏详情', async function () {
    state.uploadExists = true;
    try {
      const add = await json(BASE + '/api/queue', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ title: 'Exists 2024 1080p Blu-ray', targetSite: '127.0.0.1', status: 'approved',
          sourceState: { ok: true, hash: hash, progress: 1, complete: true } })
      });
      need(add.status === 200 && add.body.ok, '建 exists 条目失败');
      const up = await json(BASE + '/api/targets/127.0.0.1/upload', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ queueId: add.body.data.id, torrentBase64: torrent.toString('base64'), dryRun: false, verify: false, preCheckDupe: false })
      });
      need(up.status === 200 && up.body.ok === false, 'exists 没当失败返回：' + JSON.stringify(up.body));
      need(up.body.error && up.body.error.code === 'TARGET_EXISTS', '错误码不对：' + JSON.stringify(up.body.error));
      const q = await json(BASE + '/api/queue/' + add.body.data.id);
      const tr = q.body.data.targetResults && q.body.data.targetResults['127.0.0.1'];
      need(tr && tr.stage === 'skipped', '目标结果没标 skipped：' + JSON.stringify(tr));
      need(!tr.detailsUrl, 'exists 不该记侧栏详情：' + JSON.stringify(tr.detailsUrl));
    } finally { state.uploadExists = false; }
  });

  await check('同一目标站并发提交只放行一个', async function () {
    const add = await json(BASE + '/api/queue', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ title: 'Lock Upload 2024 1080p', targetSite: '127.0.0.1', status: 'approved', cat: 'movie', res: '1080p' })
    });
    need(add.status === 200 && add.body.ok, '建并发队列失败');
    const id = add.body.data.id;
    const before = hits.length;
    state.uploadDelayMs = 400;
    const mk = function () {
      return json(BASE + '/api/targets/127.0.0.1/upload', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ queueId: id, torrentBase64: makeTorrent2().toString('base64'), dryRun: false, verify: false, preCheckDupe: false })
      });
    };
    const both = await Promise.all([mk(), mk()]);
    state.uploadDelayMs = 0;
    const okc = both.filter(function (r) { return r.status === 200 && r.body && r.body.ok; }).length;
    const busy = both.filter(function (r) { return r.status === 409 && r.body && r.body.error && r.body.error.code === 'UPLOAD_IN_PROGRESS'; }).length;
    need(okc === 1, '并发提交成功数不对：' + JSON.stringify(both.map(function (r) { return r.status; })));
    need(busy === 1, '并发提交没拦住第二个：' + JSON.stringify(both.map(function (r) { return r.body && r.body.error && r.body.error.code; })));
    need(hits.length === before + 1, '并发提交发了多次上传：' + (hits.length - before));
  });

  await check('来源种子 URL 只允许同站', async function () {
    need(sameSiteUrl('source.example', 'https://source.example', 'https://source.example/download.php?id=1') === true, '同站被拒');
    need(sameSiteUrl('source.example', 'https://source.example', 'https://cdn.source.example/t.torrent') === true, '子域被拒');
    need(sameSiteUrl('source.example', 'https://source.example', 'https://evil.example/t.torrent') === false, '外部 host 没拒');
  });

  await check('回查结果按目标站隔离', async function () {
    const item = { data: {} };
    setVerify(item.data, 'a.example', { found: true, detailsUrl: 'https://a.example/t/1' });
    setVerify(item.data, 'b.example', { found: false });
    need(item.data.targetVerifyByHost['a.example'].found === true, 'a 站回查丢了：' + JSON.stringify(item.data.targetVerifyByHost));
    need(item.data.targetVerifyByHost['b.example'].found === false, 'b 站回查丢了：' + JSON.stringify(item.data.targetVerifyByHost));
    need(item.data.targetVerifyByHost['a.example'].detailsUrl === 'https://a.example/t/1', 'a 站详情被覆盖');
  });

  await check('回查失败写 found:false 且不覆盖其他站', async function () {
    const item = { data: { targetResults: { 'a.example': { stage: 'injected', verify: { found: true } }, 'b.example': { stage: 'injected' } } } };
    setVerify(item.data, 'b.example', { found: true });
    const rec = markVerifyFailed(item.data, 'a.example', { url: 'https://a.example/t/1', found: false });
    need(rec.found === false && rec.url === 'https://a.example/t/1', '失败记录字段不对：' + JSON.stringify(rec));
    need(item.data.targetVerifyByHost['a.example'].found === false, '失败没写 byHost');
    need(item.data.targetVerifyByHost['b.example'].found === true, 'b 站被覆盖');
    need(item.data.targetVerify.found === false, '旧字段没同步失败');
    need(item.data.targetResults['a.example'].verify.found === false, 'targetResults.verify 没同步失败');
    need(item.data.targetResults['a.example'].stage === 'injected', 'targetResults 阶段被改');
    need(item.data.targetResults['b.example'].verify.found === true, 'b 站 targetResults 回查不对');
  });

  await check('announce 候选优先 passkey', async function () {
    const pick = pickAnnounce([{ kind: 'generic', announce: 'https://target.example/announce' }, { kind: 'passkey', announce: 'https://target.example/announce.php?passkey=x' }]);
    need(pick && pick.kind === 'passkey', '没优先 passkey：' + JSON.stringify(pick));
  });

  await check('上传前通用 announce 清洗', async function () {
    const j = await json(BASE + '/api/targets/127.0.0.1/upload', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ queueId: qid, torrentBase64: torrent.toString('base64'), dryRun: true })
    });
    need(j.status === 200 && j.body.ok, '自动清洗干跑失败：' + j.status);
    need(j.body.data.cleaned === true, '缓存 announce 没触发自动清洗：' + JSON.stringify(j.body.data && { cleaned: j.body.data.cleaned }));
    need(j.body.data.torrent && j.body.data.torrent.hash === hash, '自动清洗后 infohash 变了');
    const off = await json(BASE + '/api/flow', {
      method: 'PUT', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ sets: { pub: [[{ t: '上传前清洗 tracker', on: false }, { t: 'BDInfo', on: false }, { t: '截图至少几张', on: false }]] } })
    });
    need(off.status === 200 && off.body.ok, '关清洗失败');
    const raw = await json(BASE + '/api/targets/127.0.0.1/upload', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ queueId: qid, torrentBase64: torrent.toString('base64'), dryRun: true })
    });
    need(raw.status === 200 && raw.body.ok, '关清洗干跑失败');
    need(raw.body.data.cleaned === false, '关掉开关后仍清洗了');
    const passTorrent = torrentClean.replaceAnnounce(torrent, 'https://source.example/announce.php?passkey=sourcepass');
    const blocked = await json(BASE + '/api/targets/127.0.0.1/upload', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ queueId: qid, torrentBase64: passTorrent.toString('base64'), dryRun: true })
    });
    need(blocked.status === 409 && blocked.body && blocked.body.error && blocked.body.error.code === 'CLEAN_REQUIRED', '关清洗时源种 passkey 没被拦住：' + blocked.status + ' ' + JSON.stringify(blocked.body && blocked.body.error));
    const on = await json(BASE + '/api/flow', {
      method: 'PUT', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ sets: { pub: [[{ t: '上传前清洗 tracker', on: true }, { t: 'BDInfo', on: false }, { t: '截图至少几张', on: false }]] } })
    });
    need(on.status === 200 && on.body.ok, '恢复清洗失败');
  });

  await check('手工 announce 只允许目标站域名', async function () {
    const evil = await json(BASE + '/api/targets/127.0.0.1/upload', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ queueId: qid, torrentBase64: torrent.toString('base64'), dryRun: true,
        cleanAnnounce: 'https://evil.example/announce.php?passkey=evilpass123456' })
    });
    need(evil.status === 400 && evil.body && evil.body.error && evil.body.error.code === 'BAD_ANNOUNCE', '外部 announce 没拦住：' + evil.status + ' ' + JSON.stringify(evil.body && evil.body.error));
    const good = await json(BASE + '/api/targets/127.0.0.1/upload', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ queueId: qid, torrentBase64: torrent.toString('base64'), dryRun: true,
        cleanAnnounce: 'http://127.0.0.1:' + mockPort + '/announce.php?passkey=okpass1234567890' })
    });
    need(good.status === 200 && good.body.ok && good.body.data.cleaned === true, '本站 announce 被误拦：' + good.status + ' ' + JSON.stringify(good.body && good.body.error));
  });

  await check('上传前查重：已有资源跳过且不发请求', async function () {
    const add = await json(BASE + '/api/queue', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ title: 'Target Upload 2024 1080p Blu-ray', targetSite: '127.0.0.1', status: 'approved', cat: 'movie', res: '1080p', size: '20 GB', shots: ['a', 'b', 'c'] })
    });
    need(add.status === 200 && add.body.ok, '建重复队列失败');
    const id = add.body.data.id;
    const before = hits.length;
    const up = await json(BASE + '/api/targets/127.0.0.1/upload', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ queueId: id, torrentBase64: torrent.toString('base64'), dryRun: false })
    });
    need(up.status === 200 && up.body && up.body.error && up.body.error.code === 'TARGET_EXISTS', '已有资源没跳过：' + up.status + ' ' + JSON.stringify(up.body && up.body.error));
    need(hits.length === before, '已有资源跳过后仍发了上传');
    await json(BASE + '/api/queue/' + encodeURIComponent(id), { method: 'DELETE' });
  });


  return qid;
}

module.exports = { runUpload };
