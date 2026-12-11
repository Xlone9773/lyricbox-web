import { describe, expect, it, vi } from 'vitest'
import {
  detectFormat,
  docStats,
  formatLrcTime,
  formatTtmlTime,
  parse,
  parseTimeToken,
  serialize,
  toTtml
} from '../src/core/format.js'
import { applyTransforms } from '../src/core/transform.js'
import { clearState, loadState, saveState } from '../src/core/persist.js'

const noConvert = (t) => t

function run(text, options = {}, needTimeline = true, format = 'lrc') {
  const doc = parse(text, 'auto')
  const result = applyTransforms(doc, options, noConvert, needTimeline)
  return serialize(result, format, { digits: 'auto' })
}

describe('时间工具', () => {
  it('解析各种时间写法', () => {
    expect(parseTimeToken('00:01.50')).toBe(1500)
    expect(parseTimeToken('1:02:03.004')).toBe(3723004)
    expect(parseTimeToken('12.5s')).toBe(12500)
    expect(parseTimeToken('3.25')).toBe(3250)
    expect(parseTimeToken('abc')).toBe(null)
  })

  it('格式化 LRC 与 TTML 时间', () => {
    expect(formatLrcTime(1000, 2)).toBe('[00:01.00]')
    expect(formatLrcTime(60000, 2)).toBe('[01:00.00]')
    expect(formatLrcTime(61499.9, 2)).toBe('[01:01.50]')
    expect(formatTtmlTime(1000)).toBe('00:00:01.000')
    expect(formatTtmlTime(3661234)).toBe('01:01:01.234')
  })
})

describe('格式识别', () => {
  it('识别五种输入', () => {
    expect(detectFormat('[00:01.00]歌词')).toBe('lrc')
    expect(detectFormat('[00:01.00]<00:01.00>你<00:01.50>好')).toBe('elrc')
    expect(detectFormat('<?xml version="1.0"?><tt><body><div><p begin="1s">a</p></div></body></tt>')).toBe('ttml')
    expect(detectFormat('{"lines":[{"time":0,"text":"a"}]}')).toBe('json')
    expect(detectFormat('就是一行歌词\n[这是标记]')).toBe('plain')
  })
})

describe('LRC 解析与序列化', () => {
  const src = '[ti:Test]\n[00:01.00]你 好\n[00:03.50]世界'

  it('解析元信息与时间轴', () => {
    const doc = parse(src)
    expect(doc.meta).toEqual([{ key: 'ti', value: 'Test' }])
    expect(doc.lines.map((l) => l.time)).toEqual([1000, 3500])
    expect(docStats(doc).timed).toBe(2)
  })

  it('原样往返', () => {
    expect(run(src, { dropMeta: false })).toBe(src)
  })

  it('去空格并删除元信息', () => {
    expect(run(src, { removeInlineSpace: true, dropMeta: true })).toBe('[00:01.00]你好\n[00:03.50]世界')
  })

  it('时间轴偏移', () => {
    expect(run(src, { dropMeta: true, offsetMs: 1000 })).toBe('[00:02.00]你 好\n[00:04.50]世界')
    expect(run(src, { dropMeta: true, offsetMs: -2000 })).toBe('[00:00.00]你 好\n[00:01.50]世界')
  })

  it('一行多个时间戳会展开', () => {
    const doc = parse('[00:01.00][00:05.00]重复')
    expect(doc.lines.map((l) => l.time)).toEqual([1000, 5000])
  })
})

describe('ELRC 逐字', () => {
  const src = '[00:01.00]<00:01.00>你<00:01.50>好<00:02.00>'

  it('解析逐字时间', () => {
    const doc = parse(src)
    expect(doc.lines[0].time).toBe(1000)
    expect(doc.lines[0].text).toBe('你好')
    expect(doc.lines[0].words).toEqual([
      { time: 1000, text: '你' },
      { time: 1500, text: '好' }
    ])
    expect(doc.lines[0].end).toBe(2000)
  })

  it('输出 ELRC', () => {
    expect(run(src, { dropMeta: true }, true, 'elrc')).toBe(src)
  })

  it('降级到普通 LRC 仍然可用', () => {
    expect(run(src, { dropMeta: true }, true, 'lrc')).toBe('[00:01.00]你好')
  })
})

describe('TTML', () => {
  const ttml = `<?xml version="1.0" encoding="UTF-8"?>
<tt xmlns="http://www.w3.org/ns/ttml" xml:lang="zh-Hans">
  <head><metadata><ttm:title>标题</ttm:title></metadata></head>
  <body><div>
    <p begin="00:00:01.000" end="00:00:03.000"><span begin="00:00:01.000" end="00:00:01.500">你</span><span begin="00:00:01.500" end="00:00:03.000">好</span></p>
    <p begin="00:00:03.000" end="00:00:05.000">世界<br/>第二行</p>
  </div></body>
</tt>`

  it('解析段落、换行与逐字', () => {
    const doc = parse(ttml)
    expect(doc.lines.length).toBe(3)
    expect(doc.lines[0].time).toBe(1000)
    expect(doc.lines[0].words.map((w) => w.text).join('')).toBe('你好')
    expect(doc.lines[1].text).toBe('世界')
    expect(doc.lines[2].text).toBe('第二行')
    expect(doc.meta.find((e) => e.key === 'ti').value).toBe('标题')
  })

  it('生成可再次解析的 TTML', () => {
    const doc = parse('[ti:歌名]\n[00:01.00]你好\n[00:04.00]世界')
    const xml = toTtml(doc, { title: '歌名' })
    expect(xml).toContain('<tt xmlns="http://www.w3.org/ns/ttml"')
    expect(xml).toContain('begin="00:00:01.000"')
    const back = parse(xml)
    expect(back.lines.map((l) => l.text)).toEqual(['你好', '世界'])
    expect(back.lines[0].time).toBe(1000)
  })

  it('LRC → TTML → LRC 保持一致', () => {
    const src = '[00:01.00]你好\n[00:04.00]世界'
    const xml = run(src, {}, true, 'ttml')
    expect(run(xml, {}, true, 'lrc')).toBe(src)
  })
})

describe('JSON', () => {
  it('往返保留逐字信息', () => {
    const src = '[00:01.00]<00:01.00>你<00:01.50>好<00:02.00>'
    const json = run(src, {}, true, 'json')
    const doc = parse(json)
    expect(doc.lines[0].words).toEqual([
      { time: 1000, text: '你' },
      { time: 1500, text: '好' }
    ])
  })

  it('兼容 Apple Music 风格数组', () => {
    const doc = parse('[{"text":"你好","start":1000,"end":2000},{"text":"世界","start":2000,"end":3000}]')
    expect(doc.lines.map((l) => l.time)).toEqual([1000, 2000])
    expect(serialize(doc, 'lrc')).toBe('[00:01.00]你好\n[00:02.00]世界')
  })
})

describe('清理规则', () => {
  const src = '[00:00.00]作词：张三\n[00:01.00][Chorus]\n[00:02.00]真 正 的 歌 词\n\n[00:05.00]感谢聆听'

  it('去掉制作信息行与段落标记', () => {
    const out = run(src, { dropMeta: true, dropCredits: true, dropSectionMarks: true })
    expect(out).toBe('[00:02.00]真 正 的 歌 词\n[00:05.00]感谢聆听')
  })

  it('删空行与去空格', () => {
    const out = run(src, { dropMeta: true, dropBlankLines: true, removeInlineSpace: true, dropCredits: false, dropSectionMarks: false })
    expect(out).toBe('[00:00.00]作词：张三\n[00:01.00][Chorus]\n[00:02.00]真正的歌词\n[00:05.00]感谢聆听')
  })

  it('纯文本行首的制作者信息也会被识别', () => {
    const out = run('作词：张三\n作曲 : 李四\nLyrics by: Sam\n第一句歌词', {
      dropMeta: true,
      dropCredits: true,
      dropSectionMarks: true
    }, false, 'plain')
    expect(out).toBe('第一句歌词')
  })
})

describe('无时间轴补时间轴', () => {
  it('按每行固定时长生成', () => {
    const out = run('第一行\n第二行\n第三行', { autoTimeline: true, lineDuration: 3000 })
    expect(out).toBe('[00:00.00]第一行\n[00:03.00]第二行\n[00:06.00]第三行')
  })

  it('纯文本输出不补时间轴', () => {
    const out = run('第一行\n第二行', { autoTimeline: true }, false, 'plain')
    expect(out).toBe('第一行\n第二行')
  })
})

describe('双语合并', () => {
  const bilingual = [
    "[00:09.731]<00:09.731>The<00:09.927> <00:09.927>club<00:10.284> <00:10.284>isn't<00:10.570> <00:10.570>the<00:10.721> <00:10.721>best<00:10.996> <00:10.996>place<00:11.355> <00:11.355>to<00:11.473> <00:11.473>find<00:11.726> <00:11.726>a<00:11.826> <00:11.826>lover<00:12.105>",
    "[00:12.105]<00:12.105>So<00:12.310> <00:12.310>the<00:12.428> <00:12.428>bar<00:12.810> <00:12.810>is<00:13.024> <00:13.024>where<00:13.259> <00:13.259>I<00:13.460> <00:13.464>go<00:14.063>",
    '',
    '[00:09.731]夜店并非寻觅爱人的最佳去处',
    '[00:12.105]所以我转身走向了酒吧'
  ].join('\n')

  const expected = [
    "[00:09.731]<00:09.731>The<00:09.927> <00:09.927>club<00:10.284> <00:10.284>isn't<00:10.570> <00:10.570>the<00:10.721> <00:10.721>best<00:10.996> <00:10.996>place<00:11.355> <00:11.355>to<00:11.473> <00:11.473>find<00:11.726> <00:11.726>a<00:11.826> <00:11.826>lover<00:12.105>",
    '[00:09.731]夜店并非寻觅爱人的最佳去处',
    "[00:12.105]<00:12.105>So<00:12.310> <00:12.310>the<00:12.428> <00:12.428>bar<00:12.810> <00:12.810>is<00:13.024> <00:13.024>where<00:13.259> <00:13.259>I<00:13.460> <00:13.464>go<00:14.063>",
    '[00:12.105]所以我转身走向了酒吧'
  ].join('\n')

  it('空行分隔的原文与译文按时间戳交错', () => {
    expect(run(bilingual, { mergeBilingual: 'first' }, true, 'elrc')).toBe(expected)
  })

  it('最后一段作主行', () => {
    const swapped = [
      '[00:09.731]夜店并非寻觅爱人的最佳去处',
      '[00:12.105]所以我转身走向了酒吧',
      '',
      '[00:09.731]<00:09.731>The<00:09.927> <00:09.927>club<00:12.105>',
      '[00:12.105]<00:12.105>So<00:12.310> <00:12.310>the<00:12.428> <00:12.428>bar<00:14.063>'
    ].join('\n')
    const out = run(swapped, { mergeBilingual: 'last' }, true, 'elrc')
    expect(out.split('\n').map((line) => line.slice(0, 11))).toEqual([
      '[00:09.731]',
      '[00:09.731]',
      '[00:12.105]',
      '[00:12.105]'
    ])
    expect(out).toContain('<00:09.731>The')
    expect(out.split('\n')[1]).toBe('[00:09.731]夜店并非寻觅爱人的最佳去处')
  })

  it('关闭时不改动', () => {
    const out = run(bilingual, { mergeBilingual: 'off' }, true, 'plain')
    expect(out).toContain('\n\n')
    expect(out.split('\n').map((l) => l.slice(0, 3))).toEqual([
      'The',
      'So ',
      '',
      '夜店并',
      '所以我'
    ])
  })

  it('没有空行分隔时不合并', () => {
    const src = '[00:01.00]你好\n[00:02.00]世界'
    expect(run(src, { mergeBilingual: 'first' })).toBe(src)
  })

  it('有段落缺少时间轴时不合并', () => {
    const src = '[00:01.00]你好\n\n世界'
    expect(run(src, { mergeBilingual: 'first' }, true, 'plain')).toBe('你好\n\n世界')
  })

  it('合并后仍可继续偏移', () => {
    const out = run(bilingual, { mergeBilingual: 'first', offsetMs: 1000 }, true, 'elrc')
    expect(out.startsWith('[00:10.731]<00:10.731>The<00:10.927>')).toBe(true)
    expect(out).toContain('\n[00:10.731]夜店并非寻觅爱人的最佳去处\n')
  })

  it('三段的译文分别跟在主行之后', () => {
    const src = [
      '[00:01.00]first',
      '[00:02.00]second',
      '',
      '[00:01.00]第一',
      '[00:02.00]第二',
      '',
      '[00:01.00]一',
      '[00:02.00]二'
    ].join('\n')
    expect(run(src, { mergeBilingual: 'first' }, true, 'plain').split('\n')).toEqual([
      'first',
      '第一',
      '一',
      'second',
      '第二',
      '二'
    ])
  })
})

describe('ELRC 角色标记', () => {
  it('去掉行首的 v1: / v2000: 前缀', () => {
    const src = '[00:12.34]v1:Hello world\n[00:15.00]v2000:背景和声'
    expect(run(src, { dropMeta: true, dropRoleMarks: true })).toBe('[00:12.34]Hello world\n[00:15.00]背景和声')
  })

  it('逐字形式里标记随所属片段一起消失', () => {
    const src = '[00:12.340]<00:12.340>v1:Hello<00:12.600> world<00:13.000>'
    expect(run(src, { dropRoleMarks: true }, true, 'elrc')).toBe(
      '[00:12.340]<00:12.340>Hello<00:12.600> world<00:13.000>'
    )
  })

  it('标记独占一个片段时该片段整体移除', () => {
    const src = '[00:12.340]<00:12.340>v1:<00:12.400>Hi<00:13.000>'
    expect(run(src, { dropRoleMarks: true }, true, 'elrc')).toBe('[00:12.340]<00:12.400>Hi<00:13.000>')
  })

  it('标记在时间戳之前也能识别', () => {
    const src = '[00:09.731]v2:<00:09.731>The<00:10.000>'
    expect(run(src, { dropRoleMarks: true }, true, 'elrc')).toBe('[00:09.731]<00:09.731>The<00:10.000>')
  })

  it('关闭时原样保留', () => {
    const src = '[00:12.34]v1:Hello'
    expect(run(src, { dropMeta: true, dropRoleMarks: false })).toBe(src)
  })

  it('不误伤包含 v 与数字的普通文本', () => {
    const src = '[00:12.34]TV2: 现场版\n[00:15.00]vivo: 广告'
    expect(run(src, { dropMeta: true, dropRoleMarks: true })).toBe(src)
  })

  it('双语合并后的译文也一并清理', () => {
    const src = '[00:01.00]v1:first\n\n[00:01.00]v2:第一'
    expect(run(src, { dropRoleMarks: true, mergeBilingual: 'first' })).toBe('[00:01.00]first\n[00:01.00]第一')
  })
})

describe('输出时间精度', () => {
  const src = '[00:09.731]hello\n[00:12.105]world'

  it('自动识别跟随输入写法', () => {
    expect(run(src, { dropMeta: true })).toBe(src)
    expect(run('[00:09.73]hello\n[01:00.00]world', { dropMeta: true })).toBe('[00:09.73]hello\n[01:00.00]world')
    expect(run('[00:01]hello', { dropMeta: true })).toBe('[00:01.00]hello')
  })

  it('手动指定位数', () => {
    const doc = parse(src)
    const out = (digits) => serialize(applyTransforms(doc, {}, noConvert, true), 'lrc', { digits })
    expect(out(3)).toBe('[00:09.731]hello\n[00:12.105]world')
    expect(out(2)).toBe('[00:09.73]hello\n[00:12.11]world')
    expect(out(1)).toBe('[00:09.7]hello\n[00:12.1]world')
  })

  it('手动精度同样作用于逐字时间', () => {
    const elrc = '[00:09.731]<00:09.731>The<00:09.927> <00:09.927>club<00:10.284>'
    const doc = parse(elrc)
    const out = serialize(applyTransforms(doc, {}, noConvert, true), 'elrc', { digits: 2 })
    expect(out).toBe('[00:09.73]<00:09.73>The<00:09.93> <00:09.93>club<00:10.28>')
  })

  it('进位不会跨过整秒', () => {
    const doc = parse('[00:00.999]a\n[00:59.999]b')
    const out = (digits) => serialize(applyTransforms(doc, {}, noConvert, true), 'lrc', { digits })
    expect(out(2)).toBe('[00:01.00]a\n[01:00.00]b')
    expect(out(3)).toBe('[00:00.999]a\n[00:59.999]b')
  })
})

describe('独立式逐字时间戳', () => {
  const discrete = '[00:00.000][00:01.000]HarmonyOS[00:01.000][00:02.000]connect[00:02.000][00:03.000]us[00:03.000]'
  const progressive =
    '[00:04.884] <00:04.884>Traffic <00:05.811>dies <00:07.075>while <00:07.398>we <00:07.803>are <00:08.269>racing <00:08.979>home<00:10.267>'

  it('识别为独立式格式', () => {
    expect(detectFormat(discrete)).toBe('ilrc')
    expect(detectFormat('[00:01.00][00:05.00]重复行')).toBe('lrc')
  })

  it('解析出行时间、每个字的开始与结束', () => {
    const doc = parse(discrete)
    expect(doc.lines[0].time).toBe(0)
    expect(doc.lines[0].end).toBe(3000)
    expect(doc.lines[0].text).toBe('HarmonyOSconnectus')
    expect(doc.lines[0].words).toEqual([
      { time: 1000, end: 1000, text: 'HarmonyOS' },
      { time: 2000, end: 2000, text: 'connect' },
      { time: 3000, end: 3000, text: 'us' }
    ])
  })

  it('独立式转递进式', () => {
    const doc = parse(discrete)
    expect(serialize(applyTransforms(doc, { dropMeta: true }, noConvert, true), 'elrc', { digits: 3 })).toBe(
      '[00:00.000]<00:01.000>HarmonyOS<00:02.000>connect<00:03.000>us<00:03.000>'
    )
  })

  it('独立式往返一致', () => {
    expect(serialize(applyTransforms(parse(discrete), { dropMeta: true }, noConvert, true), 'ilrc', { digits: 3 })).toBe(
      discrete
    )
  })

  it('递进式转独立式', () => {
    const out = serialize(applyTransforms(parse(progressive), { dropMeta: true }, noConvert, true), 'ilrc', { digits: 3 })
    expect(out).toBe(
      '[00:04.884][00:04.884]Traffic [00:05.811][00:05.811]dies [00:07.075][00:07.075]while ' +
        '[00:07.398][00:07.398]we [00:07.803][00:07.803]are [00:08.269][00:08.269]racing ' +
        '[00:08.979][00:08.979]home[00:10.267]'
    )
  })

  it('递进式与独立式往返保持一致', () => {
    const doc = parse(progressive)
    const back = serialize(applyTransforms(doc, { dropMeta: true }, noConvert, true), 'ilrc', { digits: 3 })
    const again = serialize(applyTransforms(parse(back), { dropMeta: true }, noConvert, true), 'elrc', { digits: 3 })
    expect(again).toBe('[00:04.884]<00:04.884>Traffic <00:05.811>dies <00:07.075>while <00:07.398>we <00:07.803>are <00:08.269>racing <00:08.979>home<00:10.267>')
  })

  it('偏移同时作用于字的结束时间', () => {
    const doc = parse('[00:00.000][00:01.000]Hi[00:02.000]')
    const out = serialize(applyTransforms(doc, { dropMeta: true, offsetMs: 1000 }, noConvert, true), 'ilrc', { digits: 3 })
    expect(out).toBe('[00:01.000][00:02.000]Hi[00:03.000]')
  })

  it('双语合并后的译文行也可以写成独立式', () => {
    const src = `${progressive}\n\n[00:04.884]飞速驶回家的路上遇上了交通堵塞`
    const out = run(src, { mergeBilingual: 'first' }, true, 'ilrc')
    const lines = out.split('\n')
    expect(lines[1]).toBe('[00:04.884]飞速驶回家的路上遇上了交通堵塞')
    expect(lines[0].startsWith('[00:04.884][00:04.884]Traffic ')).toBe(true)
  })

  it('独立式存入 JSON 后仍保留字的结束时间', () => {
    const json = serialize(applyTransforms(parse(discrete), { dropMeta: true }, noConvert, true), 'json')
    const back = parse(json)
    expect(back.lines[0].words[0]).toEqual({ time: 1000, end: 1000, text: 'HarmonyOS' })
  })
})

describe('本地持久化', () => {
  it('没有 localStorage 时静默降级', () => {
    expect(loadState()).toBe(null)
    expect(() => saveState({ input: 'x' })).not.toThrow()
    expect(() => clearState()).not.toThrow()
  })

  it('有 localStorage 时保存与恢复', () => {
    const map = new Map()
    vi.stubGlobal('localStorage', {
      getItem: (k) => (map.has(k) ? map.get(k) : null),
      setItem: (k, v) => map.set(k, String(v)),
      removeItem: (k) => map.delete(k)
    })
    saveState({ input: 'abc', outFormat: 'ilrc', toggles: { dropMeta: false } })
    const back = loadState()
    expect(back).toEqual({ input: 'abc', outFormat: 'ilrc', toggles: { dropMeta: false } })
    expect(back.toggles.dropMeta).toBe(false)
    clearState()
    expect(loadState()).toBe(null)
    vi.unstubAllGlobals()
  })

  it('存储内容损坏时返回 null', () => {
    const map = new Map([['lyricbox.state.v1', '{oops']])
    vi.stubGlobal('localStorage', {
      getItem: (k) => (map.has(k) ? map.get(k) : null),
      setItem: (k, v) => map.set(k, String(v)),
      removeItem: (k) => map.delete(k)
    })
    expect(loadState()).toBe(null)
    vi.unstubAllGlobals()
  })
})
