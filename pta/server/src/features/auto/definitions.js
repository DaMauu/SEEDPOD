/* 一键方案：只放数据，不放抓取/发布代码。
   enabled=false 的方案在界面显示“开发中”，不执行。 */
module.exports = [
  {
    id: 'movie-remux',
    label: '原盘电影',
    hint: '只收原盘，目标站同版本已有就跳过',
    targetVersion: '原盘',
    types: ['电影', '剧集'],
    max: 20,
    enabled: true
  },
  {
    id: 'music-lossless',
    label: '无损音乐',
    hint: '只收无损音频，目标站同版本已有就跳过',
    targetVersion: '无损音乐',
    types: ['音乐'],
    max: 20,
    enabled: true
  },
  {
    id: 'game-windows',
    label: 'Win 游戏',
    hint: '只收 Windows 平台游戏',
    targetVersion: 'Win游戏',
    types: ['游戏'],
    max: 20,
    enabled: true
  },
  {
    id: 'book-txt',
    label: 'TXT 书籍',
    hint: '只收 txt 电子书',
    targetVersion: 'TXT书籍',
    types: ['电子书'],
    max: 20,
    enabled: true
  }
];
