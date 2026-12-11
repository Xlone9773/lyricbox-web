/**
 * 界面状态的本地持久化：输入内容、输出格式、各项开关与参数。
 * 隐私模式、配额不足或禁用存储时静默降级为不保存。
 */

const KEY = 'lyricbox.state.v1'

function store() {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage
  } catch {
    return null
  }
}

export function loadState() {
  const ls = store()
  if (!ls) return null
  try {
    const raw = ls.getItem(KEY)
    if (!raw) return null
    const data = JSON.parse(raw)
    return data && typeof data === 'object' ? data : null
  } catch {
    return null
  }
}

export function saveState(state) {
  const ls = store()
  if (!ls) return
  try {
    ls.setItem(KEY, JSON.stringify(state))
  } catch {
    /* 忽略写入失败 */
  }
}

export function clearState() {
  const ls = store()
  if (!ls) return
  try {
    ls.removeItem(KEY)
  } catch {
    /* 忽略 */
  }
}
