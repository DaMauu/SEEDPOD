/* api-v2 媒体/图床契约检查：从主契约文件拆出，检查项和行为不变。 */
module.exports = async function (deps) {
  const { BASE, fetchA, check, need, getImageHits } = deps;

  await check('MediaInfo/BDInfo 准备与解析', async () => {
    const bd = 'Disc Title: Media.Info.Test.2024.2160p\nDisc Label: Media Info Test\nDisc Size: 1,000,000,000 bytes\nSize: 900,000,000 bytes\nLength: 1:30:00.000\nVideo: MPEG-H HEVC Video / 2160p / 23.976 fps / 10 bits / HDR10\nAudio: Chinese / DTS-HD Master Audio / 5.1\nSubtitle: Chinese / 20 kbps';
    const add = await (await fetchA(BASE + '/api/queue', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ title: 'Media Info Test 2024 2160p', status: 'pending', site: 'demo-a.example' })
    })).json();
    const prep = await (await fetchA(BASE + '/api/queue/' + add.data.id + '/prepare', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ mediaInfo: bd })
    })).json();
    need(prep.ok, 'prepare 失败：' + JSON.stringify(prep));
    const p = prep.data.prepared;
    need(p.media && p.media.kind === 'bdinfo', 'media kind 不对：' + JSON.stringify(p.media));
    need(/2160p/.test(p.media.summary) && /HEVC/.test(p.media.summary), 'summary 不对：' + p.media.summary);
    need(/【BDInfo】/.test(p.description) && /\[quote\]/.test(p.description), '简介没拼 BDInfo');
    const got = await (await fetchA(BASE + '/api/queue/' + add.data.id)).json();
    need(got.ok && String(got.data.mediaInfo || '').indexOf('Disc Title') === 0, 'mediaInfo 没存进队列');
    need(String(got.data.bdinfo || '').indexOf('Disc Title') === 0, 'bdinfo 没写回队列');
    const parsed = await (await fetchA(BASE + '/api/meta/mediainfo', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text: bd })
    })).json();
    need(parsed.ok && parsed.data.kind === 'bdinfo', '解析接口不对：' + JSON.stringify(parsed));
    const no = await fetchA(BASE + '/api/meta/mediainfo', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text: 'nope' })
    });
    need(no.status === 422, '无法识别时应 422，实际 ' + no.status);
  });

  await check('图床演练与真上传门禁', async () => {
    const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/p9sAAAAASUVORK5CYII=';
    const add = await (await fetchA(BASE + '/api/queue', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ title: 'Image Host Test 2024 2160p', status: 'pending', site: 'demo-a.example', imageHost: '本地图床' })
    })).json();
    const addShot = await (await fetchA(BASE + '/api/queue/' + add.data.id + '/shots', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ shots: [{ name: 'shot1.png', url: png }] })
    })).json();
    need(addShot.ok && addShot.data.count === 1, '截图没存进队列');
    const dry = await (await fetchA(BASE + '/api/queue/' + add.data.id + '/images', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ imageHost: '本地图床', dryRun: true })
    })).json();
    need(dry.ok && dry.data.dryRun === true && dry.data.total === 1 && dry.data.code === 'IMAGE_DRY_RUN', '图床演练结果不对：' + JSON.stringify(dry));
    const got = await (await fetchA(BASE + '/api/queue/' + add.data.id)).json();
    need(got.ok && got.data.imagePlan && got.data.imagePlan.dryRun === true, '图床演练没落库');
    const real = await fetchA(BASE + '/api/queue/' + add.data.id + '/images', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ imageHost: '本地图床', dryRun: false })
    });
    need(real.status === 409, '真上传关闭时状态码是 ' + real.status);
    const rj = await real.json();
    need(rj.error && rj.error.code === 'REAL_IMAGES_DISABLED', '真上传错误码不对：' + JSON.stringify(rj));
    const cfg = await (await fetchA(BASE + '/api/config/user', {
      method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ realImages: true })
    })).json();
    need(cfg.ok && cfg.data.realImages === true, 'realImages 没打开：' + JSON.stringify(cfg));
    const up = await (await fetchA(BASE + '/api/queue/' + add.data.id + '/images', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ imageHost: '本地图床', dryRun: false, retries: 0 })
    })).json();
    need(up.ok && up.data.uploaded === 1 && up.data.failed === 0, '真上传结果不对：' + JSON.stringify(up));
    need(getImageHits() === 1, '图床请求数不对：' + getImageHits());
    const got2 = await (await fetchA(BASE + '/api/queue/' + add.data.id)).json();
    need(got2.ok && got2.data.imageLinks && got2.data.imageLinks.length === 1, 'imageLinks 没落库');
    need(/\/img\/1\.jpg/.test(got2.data.imageLinks[0].url), 'imageLinks 地址不对：' + JSON.stringify(got2.data.imageLinks));
    need(got2.data.prepared && /\[img\]http:\/\/127\.0\.0\.1:/.test(got2.data.prepared.description), '简介没替换图床链接：' + ((got2.data.prepared && got2.data.prepared.description) || '').slice(-200));
    need(got2.data.prepared.description.indexOf('data:image') < 0, '简介里还留着 data URL');
    const flowOff = await (await fetchA(BASE + '/api/flow', {
      method: 'PUT', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ sets: { pub: [[{ t: '简介图片', on: false }]] } })
    })).json();
    need(flowOff.ok, '写简介图片规则失败');
    await fetchA(BASE + '/api/queue/' + add.data.id + '/prepare', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}'
    });
    const noImg = await (await fetchA(BASE + '/api/queue/' + add.data.id)).json();
    need(noImg.data.prepared.description.indexOf('[img]http://127.0.0.1:') < 0, '关闭图床后仍替换了图床链接：' + noImg.data.prepared.description.slice(-160));
    const flowOn = await (await fetchA(BASE + '/api/flow', {
      method: 'PUT', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ sets: { pub: [[{ t: '简介图片', on: true }]] } })
    })).json();
    need(flowOn.ok, '恢复简介图片规则失败');
    await fetchA(BASE + '/api/queue/' + add.data.id + '/prepare', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}'
    });
    const withImg = await (await fetchA(BASE + '/api/queue/' + add.data.id)).json();
    need(withImg.data.prepared.description.indexOf('[img]http://127.0.0.1:') >= 0, '转存模式没写回图床链接');
  });

};
