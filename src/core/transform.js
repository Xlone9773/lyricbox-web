/**
 * 文档清理与转换：空格、非歌词行、简繁、时间轴偏移、无时间轴补时间。
 */

export const DEFAULT_OPTIONS = {
  removeInlineSpace: false,
  dropBlankLines: false,
  dropCredits: true,
  dropMeta: true,
  dropSectionMarks: true,
  dropRoleMarks: true,
  mergeBilingual: 'off',
  convert: 'none',
  offsetMs: 0,
  autoTimeline: false,
  lineDuration: 3000,
  digits: 2
}

const CREDIT_KEYS = [
  '作词', '作詞', '填词', '填詞', '词', '詞', '作曲', '曲', '编曲', '編曲', '改编', '改編',
  '制作人', '製作人', '制作', '製作', '监制', '監製', '总监制', '總監製', '监唱', '監唱',
  '出品', '出品人', '出品公司', '发行', '發行', '发行公司', '发行方', '唱片公司', '厂牌', '廠牌',
  '音乐总监', '音樂總監', '音乐制作', '音樂製作', '音乐统筹', '统筹', '統籌', '企划', '企劃', '策划', '策劃', '文案', '宣传', '宣傳',
  '吉他', '吉他手', '贝斯', '貝斯', '贝斯手', '鼓', '鼓手', '键盘', '鍵盤', '钢琴', '鋼琴',
  '弦乐', '弦樂', '小提琴', '大提琴', '和声', '和聲', '和音', '合声', '合聲', '和声编写', '和聲編寫',
  '混音', '混音师', '混音師', '母带', '母帶', '母带工程师', '母帶工程師',
  '录音', '錄音', '录音师', '錄音師', '录音室', '錄音室', '录音棚', '錄音棚', '录音助理',
  '配唱', '配唱制作人', '配唱製作人', '人声', '人聲', '人声编辑', '人聲編輯', '制作助理', '製作助理',
  'OP', 'SP', '词曲', '詞曲', '音乐', '音樂', '演唱', '原唱', '翻唱', '旁白', '念白',
  '封面', '设计', '設計', '插画', '插畫', '美术', '美術', '视觉', '視覺', '字体', '字體',
  '特别鸣谢', '特別鳴謝', '鸣谢', '鳴謝', '致谢', '致謝', '感谢', '感謝', '校对', '校對', '字幕', '翻译', '翻譯'
]

function escapeRe(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

const CREDIT_RE = new RegExp(`^\\s*(?:${CREDIT_KEYS.map(escapeRe).join('|')})\\s*[:：]`)
const CREDIT_EN_RE =
  /^\s*(?:lyrics?|lyricist|composers?|composed|music|arrang\w*|produc\w*|mix\w*|master\w*|written|vocals?|backing vocals?|guitar|bass|drum\w*|piano|keyboard\w*|strings?|cello|violin|recorded|recording|engineer\w*|studio|artwork|design\w*|a&r|executive producer|conductor|orchestra|choir|additional|op|sp|label)\b[^\n:：]{0,20}[:：]/i

const SECTION_MARK_RE =
  /^\s*(?:[[［(（【]\s*[^\]）)］】]{0,30}\s*[\]）)］】]|(?:verse|chorus|bridge|intro|outro|pre-?chorus|hook|refrain|interlude)\s*\d*|(?:副歌|主歌|前奏|间奏|尾奏|桥段|過門|过门|合唱|独唱|齊唱|齐唱|尾声|尾聲|念白|rap|RAP)\s*\d*)\s*$/

const RE_SPACE = /[\s\u3000\u200b\ufeff]+/g

/** ELRC 演唱角色标记：v1: / v2: / v2000:（前面不能是字母数字，避免误伤 TV2: 这类文本） */
const RE_ROLE_MARK = /\bv\d{1,6}:/gi

export function stripRoleMarks(text) {
  return String(text ?? '').replace(RE_ROLE_MARK, '').trim()
}

function stripRoleMarksInWords(words) {
  if (!words) return null
  const stripped = words
    .map((word) => ({ ...word, text: word.text.replace(RE_ROLE_MARK, '') }))
    .filter((word) => word.text !== '')
  return stripped.length ? stripped : null
}

export function isCreditLine(text) {
  const s = String(text ?? '')
  return CREDIT_RE.test(s) || CREDIT_EN_RE.test(s)
}

export function isSectionMark(text) {
  return SECTION_MARK_RE.test(String(text ?? ''))
}

function mapWords(line, fn) {
  return line.words ? line.words.map((w) => ({ ...w, text: fn(w.text) })) : null
}

/** 逐字文本跟随整行结果，避免逐字转换破坏词组 */
function convertLine(line, convert) {
  const full = convert(line.text)
  if (!line.words || !line.words.length) return { ...line, text: full }
  const perWord = line.words.map((w) => ({ ...w, text: convert(w.text) }))
  const joined = perWord.map((w) => w.text).join('')
  if (joined === full) return { ...line, text: full, words: perWord }
  if (joined.length === full.length) {
    let cursor = 0
    const realigned = perWord.map((w) => {
      const text = full.slice(cursor, cursor + w.text.length)
      cursor += w.text.length
      return { ...w, text }
    })
    return { ...line, text: full, words: realigned }
  }
  return { ...line, text: full, words: perWord }
}

/**
 * @param {object} doc       解析后的文档
 * @param {object} options   见 DEFAULT_OPTIONS
 * @param {(text: string) => string} convert  简繁转换函数（已加载时同步）
 * @param {boolean} needTimeline  输出格式是否需要时间轴
 */
export function applyTransforms(doc, options = {}, convert = (t) => t, needTimeline = false) {
  const opt = { ...DEFAULT_OPTIONS, ...options }

  let lines = doc.lines.map((line) => ({ ...line, words: line.words ? line.words.map((w) => ({ ...w })) : null }))

  if (opt.mergeBilingual && opt.mergeBilingual !== 'off') {
    const merged = mergeBilingual(lines, opt.mergeBilingual)
    if (merged) lines = merged
  }

  if (opt.dropBlankLines) lines = lines.filter((l) => l.text || l.time != null)
  if (opt.dropCredits) lines = lines.filter((l) => !isCreditLine(l.text))
  if (opt.dropSectionMarks) lines = lines.filter((l) => !isSectionMark(l.text))

  if (opt.removeInlineSpace) {
    lines = lines
      .map((l) => ({ ...l, text: l.text.replace(RE_SPACE, ''), words: mapWords(l, (t) => t.replace(RE_SPACE, '')) }))
      .filter((l) => l.text || l.time != null)
  }

  if (opt.dropRoleMarks) {
    lines = lines.map((l) => ({
      ...l,
      text: stripRoleMarks(l.text),
      words: stripRoleMarksInWords(l.words)
    }))
  }

  if (opt.dropCredits || opt.dropSectionMarks || opt.removeInlineSpace) {
    lines = compactBlanks(lines)
  }

  if (opt.convert && opt.convert !== 'none') {
    lines = lines.map((l) => convertLine(l, convert))
  }

  if (opt.offsetMs) {
    const shift = (t) => (t == null ? null : Math.max(0, t + opt.offsetMs))
    lines = lines.map((l) => ({ ...l, time: shift(l.time), end: shift(l.end), words: shiftWords(l.words, shift) }))
  }

  if (opt.autoTimeline && needTimeline && !lines.some((l) => l.time != null)) {
    const step = Math.max(500, Math.round(opt.lineDuration) || 3000)
    let i = 0
    lines = lines.map((l) => {
      if (!l.text) return l
      const time = i * step
      i += 1
      return { ...l, time, end: time + step }
    })
  }

  const result = { meta: opt.dropMeta ? [] : doc.meta.map((e) => ({ ...e })), lines }
  if (doc.digits) result.digits = doc.digits
  return result
}

function shiftWords(words, shift) {
  return words
    ? words.map((w) => ({ ...w, time: shift(w.time), end: w.end == null ? w.end : shift(w.end) }))
    : null
}

/** 按空行把歌词切分成多个段落块（忽略首尾空行） */
export function splitBlocks(lines) {
  const blocks = []
  let current = []
  for (const line of lines) {
    if (!line.text && line.time == null) {
      if (current.length) {
        blocks.push(current)
        current = []
      }
      continue
    }
    current.push(line)
  }
  if (current.length) blocks.push(current)
  return blocks
}

/**
 * 双语合并：把空行分隔的多个段落按时间戳交错成主行 + 译文的形式。
 * primary 为 'first' 时第一段作主行，'last' 时最后一段作主行。
 * 段落数不足、或存在没有时间轴的行时返回 null（表示不做合并）。
 */
export function mergeBilingual(lines, primary = 'first') {
  const blocks = splitBlocks(lines)
  if (blocks.length < 2) return null
  if (blocks.some((block) => block.some((line) => line.time == null))) return null

  let base
  let others
  if (primary === 'last') {
    base = blocks[blocks.length - 1]
    others = blocks.slice(0, -1).flat()
  } else {
    base = blocks[0]
    others = blocks.slice(1).flat()
  }

  others = others
    .map((line, index) => ({ line, index }))
    .sort((a, b) => a.line.time - b.line.time || a.index - b.index)
    .map((item) => item.line)

  const out = []
  let i = 0
  let j = 0
  while (i < base.length || j < others.length) {
    if (i >= base.length) {
      out.push(others[j++])
      continue
    }
    if (j >= others.length) {
      out.push(base[i++])
      continue
    }
    // 时间戳相同时主行在前，保证原文紧跟下一行的译文
    if (base[i].time <= others[j].time) out.push(base[i++])
    else out.push(others[j++])
  }
  return out
}

/** 压缩连续空行并去掉首尾空行 */
export function compactBlanks(lines) {
  const out = []
  for (const l of lines) {
    const blank = !l.text && l.time == null
    if (blank) {
      const prev = out[out.length - 1]
      if (!prev || (!prev.text && prev.time == null)) continue
    }
    out.push(l)
  }
  while (out.length && !out[out.length - 1].text && out[out.length - 1].time == null) out.pop()
  return out
}
