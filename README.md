# LyricBox

歌词清理与格式转换工具箱。纯前端，所有处理在浏览器本地完成，不上传任何数据。

Vue 3 + Vite，无后端、无网络请求（简繁转换字典随包分发）。

## 功能

**清理**

- 去行内空格：删除行内所有空白（含全角空格、零宽字符）
- 删空行
- 去作词作曲等制作信息：识别中英文的 `作词：`、`Lyrics by:`、`编曲 :` 等约 80 个关键词，带时间戳的制作者行同样会被删除
- 去元信息：`[ti:]`、`[ar:]`、`[al:]`、`[by:]` 等标签
- 去段落标记：`[Chorus]`、`（间奏）`、`Verse 1`、`副歌` 等

**转换**

- 简繁转换：简→繁、简→台湾正体、简→台湾正体（含词汇）、简→香港繁体、繁→简（基于 opencc-js，字典按需加载）
- 时间轴偏移：以秒或毫秒为单位整体平移，支持负数，结果不会小于 `00:00.00`
- 无时间轴时补时间轴：按固定行时长（默认 3 秒）生成 `[mm:ss.xx]`，用于把纯文本歌词变成可用的 LRC

**格式互转**

输入格式自动识别，输出格式任选：

| 格式 | 时间轴 | 说明 |
| --- | --- | --- |
| LRC | 逐行 | `[mm:ss.xx]歌词` |
| ELRC | 逐字 | `[mm:ss.xx]<mm:ss.xx>字<mm:ss.xx>字` |
| TTML | 逐行/逐字 | Apple Music 风格 XML，含 `ttm:agent`、`itunes:key` |
| 纯文本 | 无 | 只有歌词正文 |
| JSON | 逐行/逐字 | 自有结构，兼容 Apple Music v1 的 `{text,start,end}` |

导出：结果可一键复制，或下载为文件（格式对应的扩展名，文件名取 `[ti:]` 标题）。

## 使用

在线版：<https://xlone9773.github.io/lyricbox-web/>

本地开发：

```bash
npm install
npm run dev      # 开发服务器
npm run build    # 产物输出到 dist/
npm run preview  # 预览构建产物
npm test         # 单元测试（vitest）
```

## 结构

```
src/
  App.vue             界面与状态编排
  style.css           全局样式（浅色/深色自适应）
  core/
    format.js         五种格式的解析、序列化与自动识别
    transform.js      清理、简繁、偏移、补时间轴
    opencc.js         简繁转换封装（opencc-js 动态加载）
tests/core.test.js    核心逻辑测试
```

核心数据模型是单一中间表示：`{ meta: [{key,value}], lines: [{time,end,text,words}] }`，所有输入先解析成它，所有清理与转换都作用在它上面，最后再序列化成目标格式。逐字信息在 LRC/ELRC/TTML/JSON 之间往返时不会丢失。

## License

MIT
