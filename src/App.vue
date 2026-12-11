<script setup>
import { computed, onUnmounted, ref, watch } from 'vue'
import { FILE_EXT, FORMATS, FORMAT_LABEL, detectFormat, docStats, parse, resolveDigits, serialize } from './core/format.js'
import { applyTransforms, splitBlocks } from './core/transform.js'
import { CONVERT_MODES, convert, isReady, preload } from './core/opencc.js'
import { loadState, saveState } from './core/persist.js'

const SAMPLE = `[ti:示例歌曲]
[ar:示例歌手]
[al:示例专辑]
[00:00.00]作词：张三
[00:02.00]作曲：李四 / 编曲：王五
[00:04.50]你 好 世 界
[00:07.20]这是 一段 用来演示 的歌词
[00:10.00][Chorus]
[00:11.00]让 我们 一起 把 时间轴 往 后 挪
[00:14.00]Lyric box rocks`

const TOGGLES = [
  { key: 'removeInlineSpace', label: '去行内空格', fallback: false },
  { key: 'dropBlankLines', label: '删空行', fallback: false },
  { key: 'dropCredits', label: '去作词作曲等制作信息', fallback: true },
  { key: 'dropMeta', label: '去 [ti:]/[ar:] 元信息', fallback: true },
  { key: 'dropSectionMarks', label: '去 [Chorus] 等段落标记', fallback: true },
  { key: 'dropRoleMarks', label: '去 v1:/v2: 角色标记', fallback: true }
]

const MERGE_MODES = [
  { id: 'off', label: '不合并' },
  { id: 'first', label: '合并，第一段作主行' },
  { id: 'last', label: '合并，最后一段作主行' }
]

const DIGITS_MODES = [
  { id: 'auto', label: '自动识别' },
  { id: 1, label: '1 位小数（0.1 秒）' },
  { id: 2, label: '2 位小数（0.01 秒）' },
  { id: 3, label: '3 位小数（0.001 秒）' }
]

const saved = loadState()
const savedString = (value, fallback) => (typeof value === 'string' ? value : fallback)
const savedNumber = (value, fallback) => (typeof value === 'number' && Number.isFinite(value) ? value : fallback)
const savedOneOf = (value, allowed, fallback) => (allowed.includes(value) ? value : fallback)

const input = ref(savedString(saved?.input, ''))
const outFormat = ref(savedOneOf(saved?.outFormat, FORMATS.map((f) => f.id), 'lrc'))
const convertMode = ref(savedOneOf(saved?.convertMode, CONVERT_MODES.map((m) => m.id), 'none'))
const mergeMode = ref(savedOneOf(saved?.mergeMode, MERGE_MODES.map((m) => m.id), 'off'))
const digitsMode = ref(savedOneOf(saved?.digitsMode, DIGITS_MODES.map((m) => m.id), 'auto'))
const offsetValue = ref(savedNumber(saved?.offsetValue, 0))
const offsetUnit = ref(savedOneOf(saved?.offsetUnit, ['s', 'ms'], 's'))
const lineDuration = ref(savedNumber(saved?.lineDuration, 3))
const openccReady = ref(isReady())
const toast = ref('')
const toggles = ref({
  ...Object.fromEntries(
    TOGGLES.map((item) => [
      item.key,
      typeof saved?.toggles?.[item.key] === 'boolean' ? saved.toggles[item.key] : item.fallback
    ])
  ),
  autoTimeline: typeof saved?.toggles?.autoTimeline === 'boolean' ? saved.toggles.autoTimeline : true
})

let toastTimer = null

function showToast(message) {
  toast.value = message
  clearTimeout(toastTimer)
  toastTimer = setTimeout(() => (toast.value = ''), 1600)
}

let saveTimer = null

function flushSave() {
  clearTimeout(saveTimer)
  saveTimer = null
  saveState({
    input: input.value,
    outFormat: outFormat.value,
    convertMode: convertMode.value,
    mergeMode: mergeMode.value,
    digitsMode: digitsMode.value,
    offsetValue: offsetValue.value,
    offsetUnit: offsetUnit.value,
    lineDuration: lineDuration.value,
    toggles: { ...toggles.value }
  })
}

watch(
  () => [
    input.value,
    outFormat.value,
    convertMode.value,
    mergeMode.value,
    digitsMode.value,
    offsetValue.value,
    offsetUnit.value,
    lineDuration.value,
    JSON.stringify(toggles.value)
  ],
  () => {
    clearTimeout(saveTimer)
    saveTimer = setTimeout(flushSave, 400)
  }
)

function handleVisibilityChange() {
  if (document.hidden) flushSave()
}

window.addEventListener('beforeunload', flushSave)
document.addEventListener('visibilitychange', handleVisibilityChange)

onUnmounted(() => {
  clearTimeout(toastTimer)
  clearTimeout(saveTimer)
  window.removeEventListener('beforeunload', flushSave)
  document.removeEventListener('visibilitychange', handleVisibilityChange)
})

const detected = computed(() => (input.value.trim() ? detectFormat(input.value) : null))
const detectLabel = computed(() => (detected.value ? `识别为 ${FORMAT_LABEL[detected.value]}` : '等待输入'))
const needTimeline = computed(() => ['lrc', 'elrc', 'ilrc', 'ttml'].includes(outFormat.value))
const offsetMs = computed(() =>
  offsetUnit.value === 's' ? Math.round(offsetValue.value * 1000) : Math.round(offsetValue.value)
)

const sourceDoc = computed(() => parse(input.value, 'auto'))

const resultDoc = computed(() => {
  const ready = openccReady.value
  const convertFn = ready && convertMode.value !== 'none' ? (text) => convert(text, convertMode.value) : (text) => text
  return applyTransforms(
    sourceDoc.value,
    {
      removeInlineSpace: toggles.value.removeInlineSpace,
      dropBlankLines: toggles.value.dropBlankLines,
      dropCredits: toggles.value.dropCredits,
      dropMeta: toggles.value.dropMeta,
      dropSectionMarks: toggles.value.dropSectionMarks,
      dropRoleMarks: toggles.value.dropRoleMarks,
      mergeBilingual: mergeMode.value,
      convert: convertMode.value,
      offsetMs: offsetMs.value,
      autoTimeline: toggles.value.autoTimeline,
      lineDuration: Math.max(500, (Number(lineDuration.value) || 3) * 1000)
    },
    convertFn,
    needTimeline.value
  )
})

const output = computed(() =>
  input.value.trim() ? serialize(resultDoc.value, outFormat.value, { digits: digitsMode.value }) : ''
)

const autoDigits = computed(() => resolveDigits(resultDoc.value, 'auto'))

const stats = computed(() => docStats(resultDoc.value))
const statsText = computed(() => {
  if (!input.value.trim()) return ''
  const parts = [`${stats.value.lines} 行`]
  if (stats.value.timed) parts.push(`${stats.value.timed} 行含时间轴`)
  if (stats.value.wordCount) parts.push(`${stats.value.wordCount} 个逐字标记`)
  parts.push(`${stats.value.chars} 字`)
  return parts.join(' · ')
})

const mergeStatus = computed(() => {
  if (mergeMode.value === 'off' || !input.value.trim()) return ''
  const blocks = splitBlocks(sourceDoc.value.lines)
  if (blocks.length < 2) return '没有空行分隔的多段，未合并'
  if (blocks.some((block) => block.some((line) => line.time == null))) return '有段落缺少时间轴，未合并'
  return `已按时间戳合并 ${blocks.length} 段`
})

const fileBase = computed(() => {
  const title = sourceDoc.value.meta.find((item) => item.key.toLowerCase() === 'ti')?.value || ''
  const clean = title.replace(/[\\/:*?"<>|]/g, '_').trim()
  return clean || 'lyrics'
})

watch(convertMode, (mode) => {
  if (mode !== 'none' && !openccReady.value) {
    preload()
      .then(() => (openccReady.value = true))
      .catch(() => showToast('简繁字典加载失败'))
  }
})

function nudge(delta) {
  const next = offsetUnit.value === 's' ? offsetValue.value + delta : offsetValue.value + delta * 1000
  offsetValue.value = Number(next.toFixed(offsetUnit.value === 's' ? 2 : 0))
}

async function pasteFromClipboard() {
  try {
    const text = await navigator.clipboard.readText()
    if (text) input.value = text
    else showToast('剪贴板没有文本')
  } catch {
    showToast('无法读取剪贴板，请手动粘贴')
  }
}

async function copyOutput() {
  if (!output.value) return showToast('没有可复制的内容')
  try {
    await navigator.clipboard.writeText(output.value)
    showToast('已复制')
  } catch {
    showToast('复制失败，请手动选择文本')
  }
}

function downloadOutput() {
  if (!output.value) return showToast('没有可下载的内容')
  const blob = new Blob([output.value], { type: 'text/plain;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = `${fileBase.value}.${FILE_EXT[outFormat.value] || 'txt'}`
  document.body.appendChild(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
  showToast('已下载')
}
</script>

<template>
  <div class="page">
    <header class="head">
      <h1>LyricBox</h1>
      <p class="sub">歌词清理与格式转换，全部在本地浏览器完成</p>
    </header>

    <section class="card">
      <div class="row">
        <span class="label">输入</span>
        <span class="pill">{{ detectLabel }}</span>
        <span class="grow"></span>
        <button class="btn" @click="input = SAMPLE">示例</button>
        <button class="btn" @click="pasteFromClipboard">粘贴</button>
        <button class="btn" @click="input = ''">清空</button>
      </div>
      <textarea
        v-model="input"
        class="editor"
        spellcheck="false"
        placeholder="在此粘贴歌词，支持 LRC / ELRC / TTML / JSON / 纯文本，格式自动识别"
      ></textarea>
    </section>

    <section class="card">
      <div class="group">
        <span class="label">清理</span>
        <div class="chips">
          <label v-for="item in TOGGLES" :key="item.key" class="chip" :class="{ on: toggles[item.key] }">
            <input type="checkbox" v-model="toggles[item.key]" />
            <span>{{ item.label }}</span>
          </label>
        </div>
      </div>

      <div class="group">
        <span class="label">双语合并</span>
        <select v-model="mergeMode" class="select">
          <option v-for="mode in MERGE_MODES" :key="mode.id" :value="mode.id">{{ mode.label }}</option>
        </select>
        <span v-if="mergeStatus" class="hint">{{ mergeStatus }}</span>
      </div>

      <div class="group">
        <span class="label">简繁转换</span>
        <select v-model="convertMode" class="select">
          <option v-for="mode in CONVERT_MODES" :key="mode.id" :value="mode.id">{{ mode.label }}</option>
        </select>
        <span v-if="convertMode !== 'none' && !openccReady" class="hint">字典加载中…</span>
      </div>

      <div class="group">
        <span class="label">时间轴偏移</span>
        <div class="inline">
          <input v-model.number="offsetValue" class="num" type="number" step="0.5" />
          <select v-model="offsetUnit" class="select">
            <option value="s">秒</option>
            <option value="ms">毫秒</option>
          </select>
          <button class="btn" @click="nudge(-0.5)">-0.5s</button>
          <button class="btn" @click="nudge(0.5)">+0.5s</button>
          <button class="btn" @click="offsetValue = 0">归零</button>
        </div>
      </div>

      <div class="group">
        <span class="label">输出格式</span>
        <div class="segmented">
          <button
            v-for="format in FORMATS"
            :key="format.id"
            :class="{ on: outFormat === format.id }"
            :title="format.hint"
            @click="outFormat = format.id"
          >
            {{ format.label }}
          </button>
        </div>
      </div>

      <div class="group">
        <span class="label">时间精度</span>
        <select v-model="digitsMode" class="select">
          <option v-for="mode in DIGITS_MODES" :key="mode.id" :value="mode.id">{{ mode.label }}</option>
        </select>
        <span v-if="outFormat === 'ttml'" class="hint">TTML 固定 3 位小数</span>
        <span v-else-if="outFormat === 'json'" class="hint">JSON 用毫秒整数</span>
        <span v-else-if="digitsMode === 'auto'" class="hint">按输入识别为 {{ autoDigits }} 位</span>
      </div>

      <div v-if="needTimeline" class="group">
        <label class="chip" :class="{ on: toggles.autoTimeline }">
          <input type="checkbox" v-model="toggles.autoTimeline" />
          <span>无时间轴时按每行</span>
        </label>
        <input v-model.number="lineDuration" class="num" type="number" step="0.5" min="0.5" />
        <span class="hint">秒补出时间轴</span>
      </div>
    </section>

    <section class="card">
      <div class="row">
        <span class="label">结果</span>
        <span class="pill">{{ FORMAT_LABEL[outFormat] }}</span>
        <span class="hint">{{ statsText }}</span>
        <span class="grow"></span>
        <button class="btn" @click="copyOutput">复制</button>
        <button class="btn primary" @click="downloadOutput">下载</button>
      </div>
      <textarea class="editor out" :value="output" readonly spellcheck="false" placeholder="转换结果会实时显示在这里"></textarea>
    </section>

    <footer class="foot">LyricBox · Vue 3 + Vite · 不上传任何数据</footer>

    <transition name="fade">
      <div v-if="toast" class="toast">{{ toast }}</div>
    </transition>
  </div>
</template>
