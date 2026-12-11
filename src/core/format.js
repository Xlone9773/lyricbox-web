/**
 * 歌词文本的解析与序列化。
 *
 * 统一文档模型：
 *   {
 *     meta:  [{ key, value }],                       // LRC 元信息标签，保留出现顺序
 *     lines: [{ time, end, text, words }]            // time/end 为毫秒，可为 null
 *   }                                                // words: [{ time, text }] 逐字时间，可为 null
 *
 * 支持格式：lrc / elrc / ttml / plain / json
 */

export const FORMATS = [
  { id: 'lrc', label: 'LRC', hint: '逐行时间轴 [mm:ss.xx]' },
  { id: 'elrc', label: 'ELRC', hint: '逐字时间轴，递进式 <mm:ss.xx>字' },
  { id: 'ilrc', label: '独立LRC', hint: '逐字时间轴，独立式 [字开始]字[字结束]' },
  { id: 'ttml', label: 'TTML', hint: 'Apple Music 逐字 XML' },
  { id: 'plain', label: '纯文本', hint: '仅歌词，无时间轴' },
  { id: 'json', label: 'JSON', hint: '结构化数据' }
]

export const FORMAT_LABEL = Object.fromEntries(FORMATS.map((f) => [f.id, f.label]))

export const FILE_EXT = { lrc: 'lrc', elrc: 'lrc', ilrc: 'lrc', ttml: 'ttml', plain: 'txt', json: 'json' }

/* ------------------------------------------------------------------ */
/* 基础工具                                                            */
/* ------------------------------------------------------------------ */

export function splitLines(text) {
  return String(text ?? '').replace(/\r\n?/g, '\n').split('\n')
}

/** 解析任意时间写法：12.5 / 12.5s / 0:12.34 / 01:02:03.456 → 毫秒 */
export function parseTimeToken(token) {
  if (token == null) return null
  const s = String(token).trim()
  if (!s) return null
  if (/^\d+(?:\.\d+)?s$/i.test(s)) return Math.round(parseFloat(s) * 1000)
  const parts = s.split(':')
  if (parts.length > 3 || parts.some((p) => p === '')) return null
  let h = 0
  let m = 0
  let sec = 0
  if (parts.length === 3) [h, m, sec] = parts.map(Number)
  else if (parts.length === 2) [m, sec] = parts.map(Number)
  else sec = Number(parts[0])
  if (![h, m, sec].every(Number.isFinite)) return null
  return Math.round(((h * 60 + m) * 60 + sec) * 1000)
}

const RE_LRC_TIME = /^(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?$/

/** 解析 LRC 方括号内的时间：[00:12.34] 里的 00:12.34 → { ms, digits } */
function parseLrcTimeFull(inner) {
  const m = RE_LRC_TIME.exec(inner)
  if (!m) return null
  const frac = m[3] ? parseInt((m[3] + '000').slice(0, 3), 10) : 0
  return {
    ms: (parseInt(m[1], 10) * 60 + parseInt(m[2], 10)) * 1000 + frac,
    digits: m[3] ? m[3].length : 0
  }
}

function parseLrcTime(inner) {
  const parsed = parseLrcTimeFull(inner)
  return parsed ? parsed.ms : null
}

function pad(n, len = 2) {
  return String(n).padStart(len, '0')
}

/** 毫秒 → [mm:ss.xx]；digits 为小数位数（0-3，默认 2），先按目标精度取整再拆分，避免浮点误差 */
export function formatLrcTime(ms, digits = 2) {
  const d = Math.min(3, Math.max(0, Math.trunc(digits)))
  const unit = 10 ** (3 - d)
  const perMinute = 60000 / unit
  const perSecond = 1000 / unit
  const ticks = Math.round(Math.max(0, ms) / unit)
  const min = Math.floor(ticks / perMinute)
  const rest = ticks - min * perMinute
  const sec = Math.floor(rest / perSecond)
  const frac = rest - sec * perSecond
  const fracStr = d > 0 ? `.${String(frac).padStart(d, '0')}` : ''
  return `[${pad(min)}:${pad(sec)}${fracStr}]`
}

/** 毫秒 → 00:00:12.340（TTML 标准写法） */
export function formatTtmlTime(ms) {
  const t = Math.max(0, Math.round(ms))
  return `${pad(Math.floor(t / 3600000))}:${pad(Math.floor(t / 60000) % 60)}:${pad(
    Math.floor(t / 1000) % 60
  )}.${pad(t % 1000, 3)}`
}

/* ------------------------------------------------------------------ */
/* 解析                                                                */
/* ------------------------------------------------------------------ */

const RE_BRACKET = /\[([^\]]*)\]/g
const RE_BRACKET_SCAN = /\[([^\]]*)\]/g
const RE_WORD_TAG = /<(\d{1,3}:\d{1,2}(?:[.:]\d{1,3})?)>/g

/**
 * 独立式逐字行：[行时间][字1开始]字1[字1结束][字2开始]字2[字2结束]…
 * 行首第一个方括号固定是行起始时间，之后每三个 token 一组。不符合该结构的返回 null。
 */
export function tryParseDiscreteLine(raw) {
  const s = String(raw ?? '').trim()
  if (s[0] !== '[') return null
  const parts = []
  let last = 0
  RE_BRACKET_SCAN.lastIndex = 0
  let m
  while ((m = RE_BRACKET_SCAN.exec(s)) !== null) {
    const parsed = parseLrcTimeFull(m[1].trim())
    if (!parsed) return null
    if (m.index > last) {
      const text = s.slice(last, m.index)
      if (!text.trim()) return null
      parts.push({ type: 'text', text })
    }
    parts.push({ type: 'time', ms: parsed.ms, digits: parsed.digits })
    last = m.index + m[0].length
  }
  if (last !== s.length || parts[0]?.type !== 'time') return null
  const rest = parts.slice(1)
  if (rest.length < 3 || rest.length % 3 !== 0) return null
  for (let i = 0; i < rest.length; i += 3) {
    if (rest[i].type !== 'time' || rest[i + 1].type !== 'text' || rest[i + 2].type !== 'time') return null
  }
  const words = []
  let end = null
  let digits = parts[0].digits
  for (let i = 0; i < rest.length; i += 3) {
    words.push({ time: rest[i].ms, end: rest[i + 2].ms, text: rest[i + 1].text })
    end = rest[i + 2].ms
    digits = Math.max(digits, rest[i].digits, rest[i + 2].digits)
  }
  return { time: parts[0].ms, end, text: words.map((w) => w.text).join(''), words, digits }
}

function parseLrcLine(raw) {
  const meta = []
  const times = []
  let digits = 0
  let text = ''
  let last = 0
  RE_BRACKET.lastIndex = 0
  let m
  while ((m = RE_BRACKET.exec(raw)) !== null) {
    const inner = m[1].trim()
    const parsed = parseLrcTimeFull(inner)
    if (parsed) {
      times.push(parsed.ms)
      digits = Math.max(digits, parsed.digits)
      text += raw.slice(last, m.index)
      last = m.index + m[0].length
      continue
    }
    if (/^[A-Za-z#][\w#.-]*\s*:/.test(inner)) {
      const i = inner.indexOf(':')
      meta.push({ key: inner.slice(0, i).trim(), value: inner.slice(i + 1).trim() })
      text += raw.slice(last, m.index)
      last = m.index + m[0].length
    }
  }
  text += raw.slice(last)
  return { meta, times, digits, text: text.trim() }
}

/** 拆出 ELRC 的 <mm:ss.xx> 逐字标记 */
function parseWordTags(body) {
  if (!body.includes('<')) return { text: body, words: null, end: null, digits: 0 }
  const marks = [...body.matchAll(RE_WORD_TAG)]
  if (!marks.length) return { text: body, words: null, end: null, digits: 0 }
  const words = []
  let end = null
  let plain = ''
  let digits = 0
  const head = body.slice(0, marks[0].index)
  if (head) {
    words.push({ time: null, text: head })
    plain += head
  }
  for (let i = 0; i < marks.length; i++) {
    const info = parseLrcTimeFull(marks[i][1])
    const start = info ? info.ms : null
    if (info) digits = Math.max(digits, info.digits)
    const from = marks[i].index + marks[i][0].length
    const to = i + 1 < marks.length ? marks[i + 1].index : body.length
    const chunk = body.slice(from, to)
    if (i === marks.length - 1 && !chunk.trim()) {
      end = start
      break
    }
    if (!chunk) continue
    words.push({ time: start, text: chunk })
    plain += chunk
  }
  return { text: plain, words: words.length ? words : null, end, digits }
}

export function parseLrc(text) {
  const doc = { meta: [], lines: [] }
  let digits = 0
  const pushBlank = () => {
    const prev = doc.lines[doc.lines.length - 1]
    if (prev && (prev.text || prev.time != null)) {
      doc.lines.push({ time: null, end: null, text: '', words: null })
    }
  }
  for (const raw of splitLines(text)) {
    const line = raw.trim()
    if (!line) {
      pushBlank()
      continue
    }
    const discrete = tryParseDiscreteLine(line)
    if (discrete) {
      digits = Math.max(digits, discrete.digits)
      doc.lines.push({ time: discrete.time, end: discrete.end, text: discrete.text, words: discrete.words })
      continue
    }
    const { meta, times, text: body, digits: lineDigits } = parseLrcLine(line)
    digits = Math.max(digits, lineDigits)
    for (const kv of meta) {
      if (!doc.meta.some((e) => e.key === kv.key && e.value === kv.value)) doc.meta.push(kv)
    }
    const { text: plain, words, end, digits: wordDigits } = parseWordTags(body)
    digits = Math.max(digits, wordDigits)
    if (!times.length) {
      if (plain) doc.lines.push({ time: null, end: null, text: plain, words })
      continue
    }
    for (const t of times) {
      doc.lines.push({ time: t, end: end ?? null, text: plain, words: words ? words.map((w) => ({ ...w })) : null })
    }
  }
  while (doc.lines.length && !doc.lines[doc.lines.length - 1].text && doc.lines[doc.lines.length - 1].time == null) {
    doc.lines.pop()
  }
  if (digits) doc.digits = Math.max(2, digits)
  return doc
}

export function parsePlain(text) {
  const doc = { meta: [], lines: [] }
  for (const raw of splitLines(text)) {
    const s = raw.trim()
    if (!s) {
      doc.lines.push({ time: null, end: null, text: '', words: null })
      continue
    }
    doc.lines.push({ time: null, end: null, text: s, words: null })
  }
  while (doc.lines.length && !doc.lines[doc.lines.length - 1].text) doc.lines.pop()
  return doc
}

function coerceTime(v) {
  if (v == null) return null
  if (typeof v === 'number' && Number.isFinite(v)) return Math.round(v)
  return parseTimeToken(v)
}

/** 兼容自有格式与 Apple Music v1（{text, start, end} / {content: []}） */
export function parseJson(text) {
  const data = JSON.parse(text)
  const doc = { meta: [], lines: [] }
  let list = []
  if (Array.isArray(data)) {
    list = data
  } else if (data && typeof data === 'object') {
    if (Array.isArray(data.meta)) {
      for (const e of data.meta) {
        if (e && e.key != null) doc.meta.push({ key: String(e.key), value: String(e.value ?? '') })
      }
    }
    list = Array.isArray(data.lines) ? data.lines : Array.isArray(data.content) ? data.content : []
  }
  for (const item of list) {
    if (item == null) continue
    if (typeof item === 'string') {
      doc.lines.push({ time: null, end: null, text: item, words: null })
      continue
    }
    const text2 = String(item.text ?? item.words ?? item.body ?? '')
    const time = coerceTime(item.time ?? item.start ?? item.begin)
    const end = coerceTime(item.end ?? item.stop)
    let words = null
    if (Array.isArray(item.words)) {
      words = item.words
        .map((w) => {
          const word = { time: coerceTime(w?.time ?? w?.start), text: String(w?.text ?? '') }
          const end = coerceTime(w?.end ?? w?.stop)
          if (end != null) word.end = end
          return word
        })
        .filter((w) => w.text !== '')
      if (!words.length) words = null
    }
    doc.lines.push({ time, end, text: text2, words })
  }
  return doc
}

const RE_XML_ENT = /&(amp|lt|gt|quot|apos|#\d+|#x[0-9a-fA-F]+);/g

export function decodeXml(s) {
  return String(s).replace(RE_XML_ENT, (all, e) => {
    switch (e) {
      case 'amp': return '&'
      case 'lt': return '<'
      case 'gt': return '>'
      case 'quot': return '"'
      case 'apos': return "'"
      default: {
        const code = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)
        return Number.isFinite(code) ? String.fromCodePoint(code) : all
      }
    }
  })
}

export function encodeXml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[c]))
}

function stripTags(s) {
  return String(s).replace(/<[^>]*>/g, '')
}

function attrMap(s) {
  const out = {}
  const re = /([\w:.-]+)\s*=\s*("([^"]*)"|'([^']*)')/g
  let m
  while ((m = re.exec(s)) !== null) out[m[1].toLowerCase()] = decodeXml(m[3] ?? m[4] ?? '')
  return out
}

export function parseTtml(text) {
  const doc = { meta: [], lines: [] }
  const src = String(text ?? '')
  const title = /<ttm:title[^>]*>([\s\S]*?)<\/ttm:title>/.exec(src)
  if (title) doc.meta.push({ key: 'ti', value: decodeXml(stripTags(title[1])).trim() })
  const lang = /\bxml:lang\s*=\s*["']([^"']+)["']/.exec(src)
  if (lang) doc.meta.push({ key: 'lang', value: lang[1] })

  const pRe = /<p\b([^>]*?)(?:\/>|>([\s\S]*?)<\/p>)/g
  let m
  while ((m = pRe.exec(src)) !== null) {
    const attrs = attrMap(m[1] || '')
    const inner = m[2] ?? ''
    const begin = parseTimeToken(attrs.begin)
    const end = parseTimeToken(attrs.end)
    const segs = parseTtmlParagraph(inner)
    const useful = segs.filter((s) => s.text.trim() !== '')
    if (!useful.length) continue
    useful.forEach((seg, i) => {
      const words = seg.words.every((w) => w.time == null) ? null : seg.words
      doc.lines.push({
        time: i === 0 ? begin : null,
        end: i === useful.length - 1 ? end : null,
        text: seg.text,
        words
      })
    })
  }
  return doc
}

function parseTtmlParagraph(inner) {
  const segs = []
  let cur = { text: '', words: [] }
  const tokens = inner.split(/(<span\b[^>]*>[\s\S]*?<\/span>|<br\s*\/?>)/g)
  for (const token of tokens) {
    if (!token) continue
    if (/^<br\b/i.test(token)) {
      segs.push(cur)
      cur = { text: '', words: [] }
      continue
    }
    const span = /^<span\b([^>]*)>([\s\S]*?)<\/span>$/.exec(token)
    if (span) {
      const t = parseTimeToken(attrMap(span[1]).begin)
      const txt = decodeXml(stripTags(span[2]))
      if (!txt) continue
      cur.text += txt
      cur.words.push({ time: t, text: txt })
      continue
    }
    const txt = decodeXml(stripTags(token.replace(/^<[^>]*>/, '')))
    if (!txt) continue
    cur.text += txt
    cur.words.push({ time: null, text: txt })
  }
  segs.push(cur)
  return segs
}

/* ------------------------------------------------------------------ */
/* 格式检测                                                            */
/* ------------------------------------------------------------------ */

export function detectFormat(text) {
  const raw = String(text ?? '')
  const s = raw.trim()
  if (!s) return 'plain'
  if (/^<\?xml/i.test(s) || /<tt[\s>]/i.test(s.slice(0, 3000))) return 'ttml'
  if (s[0] === '{' || s[0] === '[') {
    try {
      JSON.parse(s)
      return 'json'
    } catch {
      /* 不是 JSON，继续判断 */
    }
  }
  for (const line of splitLines(s)) {
    const one = line.trim()
    if (!one || one[0] !== '[') continue
    if (tryParseDiscreteLine(one)) return 'ilrc'
  }
  if (/\[\d{1,3}:\d{1,2}(?:[.:]\d{1,3})?\]/.test(s)) {
    return /<\d{1,3}:\d{1,2}(?:[.:]\d{1,3})?>/.test(s) ? 'elrc' : 'lrc'
  }
  return 'plain'
}

/** 解析入口；format 省略或为 auto 时自动检测 */
export function parse(text, format = 'auto') {
  const fmt = !format || format === 'auto' ? detectFormat(text) : format
  switch (fmt) {
    case 'ttml':
      return parseTtml(text)
    case 'json':
      try {
        return parseJson(text)
      } catch {
        return parsePlain(text)
      }
    case 'plain':
      return parsePlain(text)
    default:
      return parseLrc(text)
  }
}

/* ------------------------------------------------------------------ */
/* 序列化                                                              */
/* ------------------------------------------------------------------ */

function isBlank(line) {
  return line.time == null && !line.text
}

function metaText(doc, key) {
  const hit = doc.meta.find((e) => e.key.toLowerCase() === key)
  return hit ? hit.value : ''
}

export function toLrc(doc, { digits = 2 } = {}) {
  const out = []
  for (const { key, value } of doc.meta) out.push(`[${key}:${value}]`)
  for (const line of doc.lines) {
    if (isBlank(line)) continue
    if (line.time == null) out.push(line.text)
    else out.push(`${formatLrcTime(line.time, digits)}${line.text}`)
  }
  return out.join('\n')
}

export function toElrc(doc, { digits = 2 } = {}) {
  const out = []
  for (const { key, value } of doc.meta) out.push(`[${key}:${value}]`)
  for (let i = 0; i < doc.lines.length; i++) {
    const line = doc.lines[i]
    if (isBlank(line)) continue
    if (line.time == null || !line.words || !line.words.length) {
      if (line.time == null) out.push(line.text)
      else out.push(`${formatLrcTime(line.time, digits)}${line.text}`)
      continue
    }
    let s = formatLrcTime(line.time, digits)
    for (let w = 0; w < line.words.length; w++) {
      const word = line.words[w]
      const t = word.time ?? (w === 0 ? line.time : null)
      if (t != null) s += `<${formatLrcTime(t, digits).slice(1, -1)}>`
      s += word.text
    }
    const lastTime = line.end ?? nextStart(doc.lines, i, line.words)
    const endTag = lastTime != null ? lastTime : (line.words[line.words.length - 1].time ?? line.time) + 500
    s += `<${formatLrcTime(endTag, digits).slice(1, -1)}>`
    out.push(s)
  }
  return out.join('\n')
}

function nextStart(lines, index, words) {
  const lastWord = words[words.length - 1]
  const base = lastWord.time ?? null
  for (let i = index + 1; i < lines.length; i++) {
    if (lines[i].time != null) {
      if (base == null || lines[i].time > base) return lines[i].time
      break
    }
  }
  return base
}

/** 独立式逐字：[行时间][字1开始]字1[字1结束][字2开始]字2[字2结束]… */
export function toIlrc(doc, { digits = 2 } = {}) {
  const out = []
  for (const { key, value } of doc.meta) out.push(`[${key}:${value}]`)
  for (let i = 0; i < doc.lines.length; i++) {
    const line = doc.lines[i]
    if (isBlank(line)) continue
    if (line.time == null || !line.words || !line.words.length) {
      if (line.time == null) out.push(line.text)
      else out.push(`${formatLrcTime(line.time, digits)}${line.text}`)
      continue
    }
    let s = formatLrcTime(line.time, digits)
    const fallbackStop = line.end ?? nextStart(doc.lines, i, line.words) ?? (line.time ?? 0) + 1000
    for (let w = 0; w < line.words.length; w++) {
      const word = line.words[w]
      const start = word.time ?? line.time
      const stop = word.end ?? line.words[w + 1]?.time ?? fallbackStop
      s += `${formatLrcTime(start, digits)}${word.text}${formatLrcTime(stop, digits)}`
    }
    out.push(s)
  }
  return out.join('\n')
}

export function toPlain(doc) {
  const out = []
  for (const line of doc.lines) {
    if (line.time == null && !line.text) {
      out.push('')
      continue
    }
    if (line.text) out.push(line.text)
  }
  while (out.length && out[out.length - 1] === '') out.pop()
  return out.join('\n')
}

export function toJson(doc) {
  const payload = {
    format: 'lyricbox',
    version: 1,
    meta: doc.meta.map((e) => ({ key: e.key, value: e.value })),
    lines: doc.lines.map((line) => {
      const o = { time: line.time, end: line.end, text: line.text }
      if (line.words && line.words.length) {
        o.words = line.words.map((w) => {
          const word = { time: w.time, text: w.text }
          if (w.end != null) word.end = w.end
          return word
        })
      }
      return o
    })
  }
  return JSON.stringify(payload, null, 2)
}

export function toTtml(doc, { lang = 'zh-Hans', title = '' } = {}) {
  const xmlLang = metaText(doc, 'lang') || lang
  const name = title || metaText(doc, 'ti')
  const head = [
    '  <head>',
    '    <metadata>',
    ...(name ? [`      <ttm:title>${encodeXml(name)}</ttm:title>`] : []),
    '    </metadata>',
    '  </head>'
  ]
  const body = ['  <body>', '    <div>']
  let index = 0
  for (const line of doc.lines) {
    if (isBlank(line)) continue
    const key = `L${++index}`
    const begin = formatTtmlTime(line.time ?? 0)
    const endMs = Math.max(
      line.end ?? (line.time != null ? line.time + estimateDuration(line) : 0),
      (line.time ?? 0) + 10
    )
    const end = formatTtmlTime(endMs)
    const attrs = `begin="${begin}" end="${end}" ttm:agent="v1" itunes:key="${key}"`
    if (line.words && line.words.length) {
      const spans = line.words
        .map((w, i) => {
          const wb = formatTtmlTime(w.time ?? line.time ?? 0)
          const next = w.end ?? line.words[i + 1]?.time ?? endMs
          const we = formatTtmlTime(Math.max(next, (parseTimeToken(wb) ?? 0) + 1))
          return `<span begin="${wb}" end="${we}">${encodeXml(w.text)}</span>`
        })
        .join('')
      body.push(`      <p ${attrs}>${spans}</p>`)
    } else {
      body.push(`      <p ${attrs}>${encodeXml(line.text)}</p>`)
    }
  }
  body.push('    </div>', '  </body>')
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<tt xmlns="http://www.w3.org/ns/ttml" xmlns:ttm="http://www.w3.org/ns/ttml#metadata" xmlns:itunes="http://music.apple.com/lyric-ttml-internal" xml:lang="${xmlLang}">`,
    ...head,
    ...body,
    '</tt>'
  ].join('\n')
}

function estimateDuration(line) {
  if (line.words && line.words.length > 1) {
    const first = line.words[0].time ?? line.time ?? 0
    const last = line.words[line.words.length - 1].time ?? first
    const step = (last - first) / (line.words.length - 1)
    return Math.max(800, Math.round(last - first + Math.max(step, 400)))
  }
  return 3000
}

/** 若存在非 10ms 整数倍的时间戳，返回 3（毫秒精度），否则返回 2 */
export function detectDigits(doc) {
  for (const line of doc?.lines ?? []) {
    if (line.time != null && line.time % 10 !== 0) return 3
    if (line.end != null && line.end % 10 !== 0) return 3
    if (line.words) {
      for (const word of line.words) {
        if (word.time != null && word.time % 10 !== 0) return 3
      }
    }
  }
  return 2
}

/** 显式传入数字则用该位数；否则取解析精度与数值精度的较大值，下限 2 位 */
export function resolveDigits(doc, value) {
  if (typeof value === 'number') return value
  return Math.max(2, doc?.digits ?? 0, detectDigits(doc))
}

export function serialize(doc, format, opts = {}) {
  const digits = resolveDigits(doc, opts.digits)
  const options = { ...opts, digits }
  switch (format) {
    case 'elrc':
      return toElrc(doc, options)
    case 'ilrc':
      return toIlrc(doc, options)
    case 'ttml':
      return toTtml(doc, options)
    case 'plain':
      return toPlain(doc)
    case 'json':
      return toJson(doc)
    default:
      return toLrc(doc, options)
  }
}

/* ------------------------------------------------------------------ */
/* 统计                                                                */
/* ------------------------------------------------------------------ */

export function docStats(doc) {
  let timed = 0
  let words = 0
  let chars = 0
  for (const line of doc.lines) {
    if (line.time != null) timed += 1
    if (line.words && line.words.length) words += line.words.length
    chars += (line.text || '').length
  }
  return { lines: doc.lines.filter((l) => l.text || l.time != null).length, timed, wordCount: words, chars }
}
