# 标题版本规则（初筛）

最后更新：2026-12-04

初筛只看标题里的**英文媒介 token**。这是源站发布者写下的版本声明；详情页 `fullDisc`、中文“原盘”和旧计划字段都不参与版本判断。

## 流程页的版本选项

流程页“目标版本”只有：

```text
全部 / 原盘 / Remux / Encode / WEB-DL / WEBRip / HDTV / DVD
```

## 判断优先级

从左到右，先命中先生效：

```text
Remux
> WEB-DL > WEBRip > HDTV > DVD
> DIY
> Encode / x264 / x265 / BDRip / BRRip / HDRip
> Full Disc / BDMV / ISO
> Blu-ray / BluRay / BD
> 其它/未知
```

说明：

- `Remux` 永远单独算 Remux，不算原盘。
- `WEB-DL` 等流媒体源优先于编码器词；`WEB-DL x264` 仍按 WEB-DL。
- `DIY` 单独标记；纯原盘筛选不包含 DIY。
- 有 `x264/x265/Encode/BDRip/BRRip/HDRip` 就是压制，即使标题同时写了 Blu-ray。
- 纯 `Blu-ray/BluRay/BD` 才按原盘。
- `H.264`、`AVC`、`HEVC` 只是编码名，不参与版本判断；`x264/x265` 是编码器名，按压制处理。

## 典型标题

| 标题片段 | 版本 |
|---|---|
| `Movie 2024 1080p BluRay AVC` | 原盘 |
| `Movie 2024 2160p UHD BluRay HEVC` | 原盘 |
| `Movie 2024 1080p BluRay Full Disc` | 原盘 |
| `Movie 2024 1080p BluRay Remux` | Remux |
| `Movie 2024 1080p BluRay DIY` | DIY |
| `Movie 2024 2160p BluRay x264` | 压制 |
| `Movie 2024 1080p BDRip x264` | 压制 |
| `Movie 2024 1080p WEB-DL x264` | WEB-DL |
| `Movie 2024 1080p WEBRip` | WEBRip |
| `Show 2024 S01 1080p HDTV` | HDTV |
| `Movie 2024 DVD` | DVD |
| `Movie 2024 1080p x265` | 压制 |
| `Movie 2024 1080p AVC` | 未知版本（只有编码） |

## 标题不明确时用副标题

标题是主证据。标题只写 `BluRay` 或完全认不出媒介时，用副标题补齐/细化：

| 标题 | 副标题 | 结果 |
|---|---|---|
| `BluRay` | `英版原盘 DIY简繁字幕` | DIY，不算纯原盘 |
| `BluRay` | `BluRay Remux` | Remux |
| `BluRay` | `重编码` | 压制 |
| `BluRay` | `简繁字幕` | 原盘（副标题没有版本信息） |
| 未知 | `原盘` | 原盘 |
| `WEB-DL` | `原盘` | WEB-DL（明确标题不被覆盖） |

副标题只做“细化”，不覆盖标题里已经明确的 `Remux / WEB-DL / WEBRip / HDTV / DVD / DIY / Encode`。

## 分类边界

“原盘/Remux/压制”只对视频类有意义：

- 视频：电影、剧集、动漫、综艺、纪录片、体育、舞台演出。
- 音乐：CD / SACD / Vinyl / Web / FLAC / MP3 / DSD。
- 电子书：EPUB / PDF / MOBI / AZW3。
- 软件：Windows / macOS / Linux / 版本号。
- 游戏：PC / PS5 / Xbox / Switch / 平台。
- 有声书：M4B / MP3 / 章节合集。

非视频分类不要套“原盘”；应使用“全部”或以后单独做分类版本规则。

## 维护

规则实现在 `pta/server/src/features/media/release-meta.js` 的 `mediumOf`；发布质量映射在 `pta/server/src/features/publish/target-defaults.js`。改规则必须同时补：

- `pta/server/checks/release-meta.js` 的标题样例
- `pta/server/checks/publish-scope.js` 的“原盘不匹配”断言
- `pta/server/checks/title-rules.js` 的分类样例
