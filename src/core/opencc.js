/**
 * 简繁转换：opencc-js 按需动态加载，避免首屏加载字典。
 */

export const CONVERT_MODES = [
  { id: 'none', label: '不转换' },
  { id: 'cn2t', label: '简 → 繁' },
  { id: 'cn2tw', label: '简 → 台湾正体' },
  { id: 'cn2twp', label: '简 → 台湾正体（含词汇）' },
  { id: 'cn2hk', label: '简 → 香港繁体' },
  { id: 't2cn', label: '繁 → 简' }
]

const MODE_MAP = {
  cn2t: { from: 'cn', to: 't' },
  cn2tw: { from: 'cn', to: 'tw' },
  cn2twp: { from: 'cn', to: 'twp' },
  cn2hk: { from: 'cn', to: 'hk' },
  t2cn: { from: 't', to: 'cn' }
}

let modPromise = null
let mod = null
const converters = new Map()

export function isReady() {
  return mod !== null
}

export function preload() {
  if (!modPromise) {
    modPromise = import('opencc-js')
      .then((m) => {
        mod = m
        return m
      })
      .catch((err) => {
        modPromise = null
        throw err
      })
  }
  return modPromise
}

function build(mode) {
  if (converters.has(mode)) return converters.get(mode)
  const cfg = MODE_MAP[mode]
  if (!cfg || !mod) return null
  const Converter = mod.Converter || mod.default?.Converter
  const fn = typeof Converter === 'function' ? Converter(cfg) : null
  if (fn) converters.set(mode, fn)
  return fn
}

/** 未加载完成或 mode 为 none 时原样返回 */
export function convert(text, mode) {
  if (!text || !mode || mode === 'none') return text
  const fn = build(mode)
  if (!fn) return text
  try {
    return fn(text)
  } catch {
    return text
  }
}
