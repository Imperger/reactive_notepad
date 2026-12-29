<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref } from 'vue'
import type {
  AppPersistedState,
  CondRule,
  CondTone,
  DisplayMode,
  EvalResult,
  HistorySnapshot,
  ReactiveDoc,
  ReactiveToken,
  SidebarTab,
  TokenKind,
  ValueFormat,
  ValueType
} from './types/reactive'
import { createDefaultDocs } from './data/defaults'
import { useFormulaWorker } from './composables/useFormulaWorker'
import { cloneTokens, useHistory } from './composables/useHistory'
import { IDENT_RE, JS_RESERVED, escapeHtml, uid } from './utils/ids'
import { FORMULA_POLL_MIN_SEC, formatValue, normalizePollIntervalSec, parseVarValue } from './utils/values'
import { extractDependencies } from './utils/deps'
import { getMatchingCondTone } from './utils/cond'
import { normalizeColorToHex } from './utils/color'
import { decodeShareDoc, encodeShareDoc } from './utils/share'
import ColorPickerPopover from './components/ColorPickerPopover.vue'
import ContextMenu from './components/ContextMenu.vue'
import InspectorPanel from './components/InspectorPanel.vue'

const STORAGE_KEY = 'reactive_notepad_state_v1'
const THEME_KEY = 'reactive_notepad_theme_v1'
const SIDEBAR_WIDTH_KEY = 'reactive_notepad_sidebar_width_v1'

const DEFAULT_SIDEBAR_WIDTH = 340
const MIN_SIDEBAR_WIDTH = 260
const MAX_SIDEBAR_WIDTH = 640
const MIN_ZOOM = 50
const MAX_ZOOM = 200
const ZOOM_STEP = 10

const docs = ref<ReactiveDoc[]>([])
const activeDocId = ref<string | null>(null)
const displayMode = ref<DisplayMode>('value')
const sheetZoom = ref<number>(100)
const selectedTokenId = ref<string | null>(null)
const sidebarTab = ref<SidebarTab>('inspector')
const sidebarOpen = ref<boolean>(window.innerWidth > 900)
const sidebarWidth = ref<number>(DEFAULT_SIDEBAR_WIDTH)
const isResizingSidebar = ref<boolean>(false)
const theme = ref<'light' | 'dark'>('light')
const saveIndicator = ref<string>('Saved locally')

const editorRef = ref<HTMLDivElement | null>(null)
const importInputRef = ref<HTMLInputElement | null>(null)

const evalResults = reactive(new Map<string, EvalResult>())
const runtimeDeps = new Map<string, Set<string>>()
const tokenEvalSeq = new Map<string, number>()
const refreshingCount = new Map<string, number>()
const pollTimers = new Map<string, ReturnType<typeof setInterval>>()
const pollStartedAt = new Map<string, number>()

const toastMessage = ref<string>('')
let toastTimer: ReturnType<typeof setTimeout> | null = null
let saveTimer: ReturnType<typeof setTimeout> | null = null
let evalRunSeq = 0

// Formatting toolbar state
const fmtBold = ref(false)
const fmtItalic = ref(false)
const fmtUnderline = ref(false)
const currentColor = ref('#2563eb')
const colorPopOpen = ref(false)
const colorPopLeft = ref(0)
const colorPopTop = ref(0)
const documentColors = ref<string[]>([])
let savedRange: Range | null = null

// Context menu state
const ctxMenu = reactive({
  open: false,
  mode: 'selection' as 'selection' | 'token',
  left: 0,
  top: 0,
  tokenId: null as string | null,
  tokenKind: undefined as TokenKind | undefined
})

const { runFormula, dispose: disposeWorker } = useFormulaWorker()
const history = useHistory(() => selectedTokenId.value)

const activeDoc = computed(() => docs.value.find(d => d.id === activeDocId.value) || docs.value[0])

const docTokenCount = computed(() => activeDoc.value ? Object.keys(activeDoc.value.tokens).length : 0)
const docErrorCount = computed(() => {
  let count = 0
  evalResults.forEach((res) => { if (res.error) count++ })
  return count
})
const docPollCount = computed(() => {
  if (!activeDoc.value) return 0
  return Object.values(activeDoc.value.tokens).filter(t => t.kind === 'formula' && t.pollEnabled).length
})

const statusText = computed(() => {
  if (docErrorCount.value > 0) return `${docErrorCount.value} formula error${docErrorCount.value === 1 ? '' : 's'}`
  if (docPollCount.value > 0) return `All computed · ${docPollCount.value} live`
  return 'All computed'
})

function showToast(msg: string) {
  toastMessage.value = msg
  if (toastTimer) clearTimeout(toastTimer)
  toastTimer = setTimeout(() => { toastMessage.value = '' }, 2200)
}

function clampSidebarWidth(width: number): number {
  const maxAllowed = Math.min(MAX_SIDEBAR_WIDTH, Math.max(MIN_SIDEBAR_WIDTH, window.innerWidth - 280))
  return Math.round(Math.min(maxAllowed, Math.max(MIN_SIDEBAR_WIDTH, width)))
}

function loadSidebarWidth(): number {
  try {
    const raw = Number(localStorage.getItem(SIDEBAR_WIDTH_KEY))
    if (Number.isFinite(raw) && raw > 0) return clampSidebarWidth(raw)
  } catch { /* ignore */ }
  return DEFAULT_SIDEBAR_WIDTH
}

function saveSidebarWidth(width: number) {
  try { localStorage.setItem(SIDEBAR_WIDTH_KEY, String(width)) } catch { /* ignore */ }
}

function applyTheme(next: 'light' | 'dark') {
  theme.value = next
  document.documentElement.setAttribute('data-theme', next)
  try { localStorage.setItem(THEME_KEY, next) } catch { /* ignore */ }
}

function toggleTheme() {
  applyTheme(theme.value === 'dark' ? 'light' : 'dark')
}

function persistStateNow() {
  const payload: AppPersistedState = {
    docs: docs.value,
    activeDocId: activeDocId.value,
    displayMode: displayMode.value,
    sheetZoom: sheetZoom.value
  }
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(payload))
    saveIndicator.value = 'Saved locally'
  } catch {
    saveIndicator.value = 'Save failed (storage full)'
  }
}

function scheduleSave() {
  saveIndicator.value = 'Saving…'
  if (saveTimer) clearTimeout(saveTimer)
  saveTimer = setTimeout(() => {
    saveTimer = null
    persistStateNow()
  }, 220)
}

function loadState() {
  try {
    const savedTheme = localStorage.getItem(THEME_KEY)
    if (savedTheme === 'dark' || savedTheme === 'light') {
      applyTheme(savedTheme)
    }
  } catch { /* ignore */ }

  sidebarWidth.value = loadSidebarWidth()

  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<AppPersistedState>
      if (Array.isArray(parsed.docs) && parsed.docs.length > 0) {
        docs.value = parsed.docs
        activeDocId.value = parsed.activeDocId && parsed.docs.some(d => d.id === parsed.activeDocId)
          ? parsed.activeDocId
          : parsed.docs[0].id
        if (parsed.displayMode === 'value' || parsed.displayMode === 'labeled' || parsed.displayMode === 'formula') {
          displayMode.value = parsed.displayMode
        }
        if (typeof parsed.sheetZoom === 'number' && Number.isFinite(parsed.sheetZoom)) {
          sheetZoom.value = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Math.round(parsed.sheetZoom)))
        }
        return
      }
    }
  } catch { /* ignore */ }

  const defaults = createDefaultDocs()
  docs.value = defaults
  activeDocId.value = defaults[0].id
}

function setZoom(next: number) {
  sheetZoom.value = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Math.round(next)))
  scheduleSave()
}

function serializeEditorHtml(): string {
  const el = editorRef.value
  if (!el) return ''
  const clone = el.cloneNode(true) as HTMLElement
  clone.querySelectorAll('.reactive-token').forEach((node) => {
    const id = node.getAttribute('data-id')
    if (!id) {
      node.remove()
      return
    }
    const ph = document.createElement('span')
    ph.setAttribute('data-id', id)
    ph.className = 'tok-ph'
    node.replaceWith(ph)
  })
  return clone.innerHTML
}

function syncEditorFromDoc() {
  const el = editorRef.value
  const doc = activeDoc.value
  if (!el || !doc) return
  el.innerHTML = doc.html || ''
  renderInlineTokens(false)
}

function renderTokenEl(span: HTMLElement, tok: ReactiveToken, res: EvalResult | undefined, flash = false) {
  const kindClass = tok.kind === 'formula' ? 'token-formula' : 'token-var'
  const errClass = res?.error ? 'token-error' : ''
  const selClass = tok.id === selectedTokenId.value ? 'selected' : ''
  const pollClass = (tok.kind === 'formula' && tok.pollEnabled) ? 'token-polling' : ''
  const condTone = (!res?.error) ? getMatchingCondTone(tok, res) : null
  const condClass = condTone ? `cond-${condTone}` : ''

  let depClass = ''
  if (selectedTokenId.value && selectedTokenId.value !== tok.id) {
    const selRes = evalResults.get(selectedTokenId.value)
    if (selRes?.deps.has(tok.id)) depClass = 'dep-upstream'
    else if (selRes?.dependents.has(tok.id)) depClass = 'dep-downstream'
  }

  const isCheckbox = tok.kind === 'var' && !!tok.checkboxEnabled && !res?.error && typeof res?.value === 'boolean' && displayMode.value !== 'formula'
  const checkboxClass = isCheckbox ? 'token-checkbox' : ''
  const showPollProgress = tok.kind === 'formula' && !!tok.pollEnabled && !!tok.pollProgressEnabled
  const pollProgressClass = showPollProgress ? 'token-poll-progress' : ''

  span.className = `reactive-token ${kindClass} ${errClass} ${selClass} ${pollClass} ${condClass} ${depClass} ${checkboxClass} ${pollProgressClass}`.trim().replace(/\s+/g, ' ')
  span.setAttribute('contenteditable', 'false')
  span.setAttribute('data-id', tok.id)
  if (showPollProgress) {
    const sec = normalizePollIntervalSec(tok.pollIntervalSec)
    const ms = Math.max(FORMULA_POLL_MIN_SEC * 1000, Math.round(sec * 1000))
    span.style.setProperty('--poll-duration', `${ms}ms`)
  } else {
    span.style.removeProperty('--poll-duration')
  }

  const displayVal = res?.error ? `#ERR` : (res?.formatted ?? '')
  const showRefresh = tok.kind === 'formula' && !!tok.refreshButtonEnabled
  let bodyEl = span.querySelector(':scope > .tok-body') as HTMLElement | null
  if (!bodyEl) {
    span.textContent = ''
    bodyEl = document.createElement('span')
    bodyEl.className = 'tok-body'
    span.appendChild(bodyEl)
  }

  if (isCheckbox) {
    const checkedAttr = res?.value ? ' checked' : ''
    const cbHtml = `<input type="checkbox" class="tok-checkbox"${checkedAttr} aria-label="${escapeHtml(tok.name)}" />`
    if (displayMode.value === 'labeled') {
      bodyEl.innerHTML = `${cbHtml}<span class="tok-name">${escapeHtml(tok.name)}</span>`
    } else {
      bodyEl.innerHTML = cbHtml
    }
  } else if (displayMode.value === 'labeled') {
    bodyEl.innerHTML = `<span class="tok-name">${escapeHtml(tok.name)}</span><span class="tok-eq">=</span><span class="tok-val">${escapeHtml(displayVal)}</span>`
  } else if (displayMode.value === 'formula') {
    const expr = tok.kind === 'formula' ? `= ${tok.formula}` : tok.value
    bodyEl.innerHTML = `<span class="tok-name">${escapeHtml(tok.name)}</span><span class="tok-eq">:</span><span class="tok-val">${escapeHtml(expr)}</span>`
  } else {
    bodyEl.textContent = displayVal || '""'
  }

  let btn = span.querySelector(':scope > .tok-refresh-btn') as HTMLButtonElement | null
  if (showRefresh) {
    if (!btn) {
      btn = document.createElement('button')
      btn.type = 'button'
      btn.className = 'tok-refresh-btn'
      btn.title = 'Recalculate formula'
      btn.textContent = '↻'
      span.insertBefore(btn, bodyEl)
    } else if (btn.nextSibling !== bodyEl) {
      span.insertBefore(btn, bodyEl)
    }
    btn.setAttribute('aria-label', `Recalculate ${tok.name}`)
    btn.classList.toggle('is-spinning', (refreshingCount.get(tok.id) || 0) > 0)
  } else if (btn) {
    btn.remove()
  }

  let pollBar = span.querySelector(':scope > .tok-poll-bar') as HTMLElement | null
  if (showPollProgress) {
    if (!pollBar) {
      pollBar = document.createElement('span')
      pollBar.className = 'tok-poll-bar'
      pollBar.setAttribute('aria-hidden', 'true')
      span.appendChild(pollBar)
    }
  } else if (pollBar) {
    pollBar.remove()
  }

  span.title = res?.error
    ? `${tok.name}: ${res.error}`
    : `${tok.name} (${tok.kind === 'formula' ? tok.formula : tok.value})`

  if (flash) {
    span.classList.remove('flash')
    void span.offsetWidth
    span.classList.add('flash')
  }
}

function renderInlineTokens(flashChangedIds?: Set<string> | boolean) {
  const el = editorRef.value
  const doc = activeDoc.value
  if (!el || !doc) return

  const nodes = el.querySelectorAll('[data-id]')
  nodes.forEach((node) => {
    const id = node.getAttribute('data-id')
    if (!id || !doc.tokens[id]) {
      node.remove()
      return
    }
    const span = node as HTMLElement
    const shouldFlash = flashChangedIds instanceof Set ? flashChangedIds.has(id) : false
    renderTokenEl(span, doc.tokens[id], evalResults.get(id), shouldFlash)
  })
}

function buildGraph(doc: ReactiveDoc) {
  const tokens = doc.tokens
  const nameToId = new Map<string, string>()
  Object.values(tokens).forEach((t) => {
    nameToId.set(t.name, t.id)
  })

  const depsMap = new Map<string, Set<string>>()
  const dependentsMap = new Map<string, Set<string>>()
  Object.values(tokens).forEach((t) => {
    depsMap.set(t.id, new Set())
    dependentsMap.set(t.id, new Set())
  })

  Object.values(tokens).forEach((t) => {
    if (t.kind !== 'formula') return
    const tracked = runtimeDeps.get(t.id)
    const depIds = tracked ?? extractDependencies(t.formula, nameToId, t.id)
    depIds.forEach((depId) => {
      if (depId === t.id || !tokens[depId]) return
      depsMap.get(t.id)!.add(depId)
      dependentsMap.get(depId)!.add(t.id)
    })
  })

  return { nameToId, depsMap, dependentsMap }
}

function refreshEvalGraphLinks(doc: ReactiveDoc) {
  const { depsMap, dependentsMap } = buildGraph(doc)
  Object.keys(doc.tokens).forEach((id) => {
    const existing = evalResults.get(id)
    if (!existing) return
    existing.deps = depsMap.get(id) || new Set()
    existing.dependents = dependentsMap.get(id) || new Set()
  })
}

function topoSort(ids: string[], depsMap: Map<string, Set<string>>) {
  const idSet = new Set(ids)
  const visited = new Set<string>()
  const visiting = new Set<string>()
  const cycleIds = new Set<string>()
  const order: string[] = []

  function dfs(id: string) {
    if (visited.has(id)) return
    if (visiting.has(id)) {
      cycleIds.add(id)
      return
    }
    visiting.add(id)
    const deps = depsMap.get(id)
    if (deps) {
      deps.forEach((d) => {
        if (idSet.has(d)) dfs(d)
      })
    }
    visiting.delete(id)
    visited.add(id)
    order.push(id)
  }

  ids.forEach(dfs)
  return { order, cycleIds }
}

async function evaluateOneToken(
  tok: ReactiveToken,
  scopeValuesMap: Map<string, unknown>,
  deps: Set<string>,
  dependents: Set<string>,
  doc: ReactiveDoc,
  nameToId: Map<string, string>
): Promise<EvalResult> {
  if (tok.kind === 'var') {
    runtimeDeps.delete(tok.id)
    try {
      const value = parseVarValue(tok.value, tok.valueType)
      return { value, formatted: formatValue(value, tok.format, tok.suffix), error: null, deps, dependents }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      return { value: undefined, formatted: '#ERR', error: msg, deps, dependents }
    }
  }

  const scopeNames: string[] = []
  const scopeValues: unknown[] = []
  Object.values(doc.tokens).forEach((other) => {
    if (other.id === tok.id) return
    if (IDENT_RE.test(other.name) && !JS_RESERVED.has(other.name)) {
      scopeNames.push(other.name)
      scopeValues.push(scopeValuesMap.get(other.id))
    }
  })

  const res = await runFormula(tok.formula, scopeNames, scopeValues)
  if (res.cancelled) {
    const prev = evalResults.get(tok.id)
    return prev || { value: undefined, formatted: '…', error: null, deps, dependents }
  }
  if (Array.isArray(res.deps)) {
    const trackedIds = new Set<string>()
    res.deps.forEach((depName) => {
      const depId = nameToId.get(depName)
      if (depId && depId !== tok.id && doc.tokens[depId]) {
        trackedIds.add(depId)
      }
    })
    runtimeDeps.set(tok.id, trackedIds)
  }
  if (!res.ok) {
    return { value: undefined, formatted: '#ERR', error: res.error || 'Formula error', deps, dependents }
  }
  return { value: res.value, formatted: formatValue(res.value, tok.format, tok.suffix), error: null, deps, dependents }
}

async function recomputeAll(flashChanges = false) {
  const doc = activeDoc.value
  if (!doc) return
  const mySeq = ++evalRunSeq
  const prevFormatted = new Map<string, string>()
  evalResults.forEach((v, k) => prevFormatted.set(k, v.formatted))

  const { nameToId, depsMap, dependentsMap } = buildGraph(doc)
  const ids = Object.keys(doc.tokens)
  const { order, cycleIds } = topoSort(ids, depsMap)

  const scopeVals = new Map<string, unknown>()
  const nextResults = new Map<string, EvalResult>()

  for (const id of order) {
    if (mySeq !== evalRunSeq) return
    const tok = doc.tokens[id]
    if (!tok) continue
    const deps = depsMap.get(id) || new Set()
    const dependents = dependentsMap.get(id) || new Set()

    if (cycleIds.has(id)) {
      nextResults.set(id, { value: undefined, formatted: '#CYCLE', error: 'Circular reference detected', deps, dependents })
      continue
    }

    const r = await evaluateOneToken(tok, scopeVals, deps, dependents, doc, nameToId)
    if (mySeq !== evalRunSeq) return
    scopeVals.set(id, r.value)
    nextResults.set(id, r)
  }

  evalResults.clear()
  const changed = new Set<string>()
  nextResults.forEach((val, key) => {
    evalResults.set(key, val)
    if (prevFormatted.has(key) && prevFormatted.get(key) !== val.formatted) {
      changed.add(key)
    }
  })

  refreshEvalGraphLinks(doc)
  renderInlineTokens(flashChanges ? changed : false)
}

async function recomputeSubset(rootId: string, flashChanges = false) {
  const doc = activeDoc.value
  if (!doc || !doc.tokens[rootId]) return

  const { nameToId, depsMap, dependentsMap } = buildGraph(doc)
  const subset = new Set<string>()
  const queue = [rootId]
  while (queue.length > 0) {
    const cur = queue.shift()!
    if (subset.has(cur)) continue
    subset.add(cur)
    const down = dependentsMap.get(cur)
    if (down) down.forEach(d => { if (!subset.has(d)) queue.push(d) })
  }

  const { order, cycleIds } = topoSort(Array.from(subset), depsMap)
  const scopeVals = new Map<string, unknown>()
  evalResults.forEach((res, id) => scopeVals.set(id, res.value))

  const changed = new Set<string>()
  for (const id of order) {
    const tok = doc.tokens[id]
    if (!tok) continue
    const myTokSeq = (tokenEvalSeq.get(id) || 0) + 1
    tokenEvalSeq.set(id, myTokSeq)

    const deps = depsMap.get(id) || new Set()
    const dependents = dependentsMap.get(id) || new Set()
    const prevFmt = evalResults.get(id)?.formatted

    let r: EvalResult
    if (cycleIds.has(id)) {
      r = { value: undefined, formatted: '#CYCLE', error: 'Circular reference detected', deps, dependents }
    } else {
      r = await evaluateOneToken(tok, scopeVals, deps, dependents, doc, nameToId)
    }

    if (tokenEvalSeq.get(id) !== myTokSeq) continue
    scopeVals.set(id, r.value)
    evalResults.set(id, r)
    if (prevFmt !== undefined && prevFmt !== r.formatted) changed.add(id)
  }

  refreshEvalGraphLinks(doc)
  renderInlineTokens(flashChanges ? changed : false)
}

function clearAllPollTimers() {
  pollTimers.forEach(t => clearInterval(t))
  pollTimers.clear()
  pollStartedAt.clear()
}

function restartPollProgressBar(tokId: string, elapsedMs = 0) {
  const bar = editorRef.value?.querySelector(`[data-id="${CSS.escape(tokId)}"] > .tok-poll-bar`) as HTMLElement | null
  if (!bar) return
  bar.style.animation = 'none'
  void bar.offsetWidth
  bar.style.animation = ''
  bar.style.animationDelay = elapsedMs > 0 ? `-${Math.round(elapsedMs)}ms` : '0ms'
}

function syncPollTimers() {
  clearAllPollTimers()
  const doc = activeDoc.value
  if (!doc) return
  Object.values(doc.tokens).forEach((tok) => {
    if (tok.kind === 'formula' && tok.pollEnabled) {
      const sec = normalizePollIntervalSec(tok.pollIntervalSec)
      const ms = Math.max(FORMULA_POLL_MIN_SEC * 1000, Math.round(sec * 1000))
      pollStartedAt.set(tok.id, performance.now())
      const timer = setInterval(() => {
        if (!activeDoc.value || !activeDoc.value.tokens[tok.id]) return
        pollStartedAt.set(tok.id, performance.now())
        if (activeDoc.value.tokens[tok.id].pollProgressEnabled) {
          restartPollProgressBar(tok.id, 0)
        }
        void recomputeSubset(tok.id, true)
      }, ms)
      pollTimers.set(tok.id, timer)
    }
  })
}

function focusVarValueInput(id: string) {
  const tok = activeDoc.value?.tokens[id]
  if (!tok || tok.kind !== 'var') return
  if (!sidebarOpen.value || window.innerWidth <= 900) return
  void nextTick(() => {
    const input = document.getElementById('tokenValueInput') as HTMLInputElement | null
    if (!input) return
    input.focus({ preventScroll: true })
    input.select()
  })
}

function selectToken(id: string | null, scrollIntoView = false, focusValue = false) {
  selectedTokenId.value = id
  if (id) {
    sidebarTab.value = 'inspector'
    if (window.innerWidth <= 900) sidebarOpen.value = true
  }
  renderInlineTokens(false)
  if (scrollIntoView && id && editorRef.value) {
    const node = editorRef.value.querySelector(`[data-id="${CSS.escape(id)}"]`)
    if (node) node.scrollIntoView({ behavior: 'smooth', block: 'center' })
  }
  if (focusValue && id) {
    focusVarValueInput(id)
  }
}

function applySnapshot(snap: HistorySnapshot) {
  const doc = activeDoc.value
  if (!doc) return
  doc.title = snap.title
  doc.html = snap.html
  doc.tokens = cloneTokens(snap.tokens)
  selectedTokenId.value = snap.selectedTokenId && doc.tokens[snap.selectedTokenId] ? snap.selectedTokenId : null
  syncEditorFromDoc()
  void recomputeAll(false)
  syncPollTimers()
  scheduleSave()
}

function handleUndo() {
  if (history.undo(activeDoc.value, applySnapshot)) {
    showToast('Undid last change')
  }
}

function handleRedo() {
  if (history.redo(activeDoc.value, applySnapshot)) {
    showToast('Redid change')
  }
}

// Document CRUD
function switchDoc(docId: string) {
  history.flushPending(activeDoc.value)
  runtimeDeps.clear()
  activeDocId.value = docId
  selectedTokenId.value = null
  const doc = activeDoc.value
  if (doc) history.initDocHistory(doc)
  syncEditorFromDoc()
  void recomputeAll(false)
  syncPollTimers()
  scheduleSave()
}

function createNewDoc() {
  history.flushPending(activeDoc.value)
  const doc: ReactiveDoc = {
    id: uid('doc'),
    title: 'Untitled Document',
    html: '<p>Start writing here. Select any text and right-click to turn it into a reactive variable or formula.</p>',
    tokens: {}
  }
  docs.value.push(doc)
  switchDoc(doc.id)
  showToast('Created new document')
}

function deleteActiveDoc() {
  if (docs.value.length <= 1) {
    showToast('At least one document is required')
    return
  }
  const idx = docs.value.findIndex(d => d.id === activeDocId.value)
  if (idx === -1) return
  const title = docs.value[idx].title || 'Untitled Document'
  if (!window.confirm(`Delete "${title}"?`)) return
  docs.value.splice(idx, 1)
  switchDoc(docs.value[Math.max(0, idx - 1)].id)
  showToast(`Deleted "${title}"`)
}

function setDisplayMode(mode: DisplayMode) {
  displayMode.value = mode
  renderInlineTokens(false)
  scheduleSave()
}

function onTitleInput(e: Event) {
  const doc = activeDoc.value
  if (!doc) return
  doc.title = (e.target as HTMLInputElement).value
  history.scheduleSnapshot(() => activeDoc.value)
  scheduleSave()
}

function onEditorInput() {
  const doc = activeDoc.value
  if (!doc || !editorRef.value) return
  doc.html = serializeEditorHtml()
  const presentIds = new Set<string>()
  editorRef.value.querySelectorAll('[data-id]').forEach(n => {
    const id = n.getAttribute('data-id')
    if (id) presentIds.add(id)
  })
  let removedAny = false
  Object.keys(doc.tokens).forEach((id) => {
    if (!presentIds.has(id)) {
      delete doc.tokens[id]
      if (selectedTokenId.value === id) selectedTokenId.value = null
      removedAny = true
    }
  })
  if (removedAny) {
    void recomputeAll(false)
    syncPollTimers()
  }
  history.scheduleSnapshot(() => activeDoc.value)
  scheduleSave()
}

function makeUniqueName(base: string, doc: ReactiveDoc): string {
  let clean = base.trim().toLowerCase().replace(/[^a-z0-9_$]+/g, '_').replace(/^_+|_+$/g, '')
  if (!clean || /^[0-9]/.test(clean) || JS_RESERVED.has(clean)) clean = 'item'
  const existing = new Set(Object.values(doc.tokens).map(t => t.name))
  if (!existing.has(clean)) return clean
  let i = 2
  while (existing.has(`${clean}_${i}`)) i++
  return `${clean}_${i}`
}

function insertTokenFromSelection(kind: TokenKind, range?: Range | null) {
  const doc = activeDoc.value
  const el = editorRef.value
  if (!doc || !el) return

  const sel = window.getSelection()
  const useRange = range || (sel && sel.rangeCount > 0 ? sel.getRangeAt(0) : null)
  let rawText = ''
  if (useRange && el.contains(useRange.commonAncestorContainer)) {
    rawText = useRange.toString().trim()
  }

  const id = uid('t')
  const name = makeUniqueName(kind === 'formula' ? 'result' : (rawText.replace(/[$,€₴\s]/g, '') || 'value'), doc)
  const tok: ReactiveToken = {
    id,
    name,
    kind,
    value: kind === 'var' ? (rawText || '0') : '0',
    valueType: 'auto',
    formula: kind === 'formula' ? (rawText || '0') : '0',
    format: 'auto',
    suffix: '',
    condRules: []
  }
  doc.tokens[id] = tok

  const span = document.createElement('span')
  renderTokenEl(span, tok, { value: tok.value, formatted: rawText || '0', error: null, deps: new Set(), dependents: new Set() })

  if (useRange && el.contains(useRange.commonAncestorContainer)) {
    useRange.deleteContents()
    useRange.insertNode(span)
    const after = document.createRange()
    after.setStartAfter(span)
    after.collapse(true)
    sel?.removeAllRanges()
    sel?.addRange(after)
  } else {
    el.appendChild(span)
    el.appendChild(document.createTextNode(' '))
  }

  doc.html = serializeEditorHtml()
  selectToken(id)
  if (window.innerWidth <= 900) sidebarOpen.value = true
  void recomputeAll(true)
  history.commitNow(doc)
  scheduleSave()
}

// Inspector Mutations
function onRenameToken(oldName: string, newName: string) {
  const doc = activeDoc.value
  const id = selectedTokenId.value
  if (!doc || !id || !doc.tokens[id] || oldName === newName) return
  doc.tokens[id].name = newName
  const re = new RegExp(`\\b${oldName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'g')
  Object.values(doc.tokens).forEach((t) => {
    if (t.id !== id && t.kind === 'formula' && t.formula) {
      t.formula = t.formula.replace(re, newName)
    }
  })
  void recomputeAll(false)
  history.scheduleSnapshot(() => activeDoc.value)
  scheduleSave()
}

function onChangeKind(kind: TokenKind) {
  const doc = activeDoc.value
  const tok = selectedTokenId.value ? doc?.tokens[selectedTokenId.value] : null
  if (!tok || tok.kind === kind) return
  tok.kind = kind
  if (kind === 'formula' && (!tok.formula || tok.formula === '0')) {
    tok.formula = tok.value || '0'
  }
  syncPollTimers()
  void recomputeAll(true)
  history.commitNow(doc)
  scheduleSave()
}

function onUpdateValue(val: string, commit: boolean) {
  const doc = activeDoc.value
  const tok = selectedTokenId.value ? doc?.tokens[selectedTokenId.value] : null
  if (!tok) return
  tok.value = val
  void recomputeSubset(tok.id, true)
  if (commit) history.commitNow(doc)
  else history.scheduleSnapshot(() => activeDoc.value)
  scheduleSave()
}

function onUpdateValueType(vt: ValueType) {
  const doc = activeDoc.value
  const tok = selectedTokenId.value ? doc?.tokens[selectedTokenId.value] : null
  if (!tok) return
  tok.valueType = vt
  void recomputeSubset(tok.id, true)
  history.commitNow(doc)
  scheduleSave()
}

function onUpdateSlider(patch: Partial<ReactiveToken>, recompute: boolean, commit: boolean) {
  const doc = activeDoc.value
  const tok = selectedTokenId.value ? doc?.tokens[selectedTokenId.value] : null
  if (!tok) return
  Object.assign(tok, patch)
  if (recompute) void recomputeSubset(tok.id, true)
  if (commit) history.commitNow(doc)
  else history.scheduleSnapshot(() => activeDoc.value)
  scheduleSave()
}

function onUpdateCheckbox(enabled: boolean) {
  const doc = activeDoc.value
  const tok = selectedTokenId.value ? doc?.tokens[selectedTokenId.value] : null
  if (!tok) return
  tok.checkboxEnabled = enabled
  renderInlineTokens(false)
  history.commitNow(doc)
  scheduleSave()
}

function onUpdateRefreshButton(enabled: boolean) {
  const doc = activeDoc.value
  const tok = selectedTokenId.value ? doc?.tokens[selectedTokenId.value] : null
  if (!tok) return
  tok.refreshButtonEnabled = enabled
  renderInlineTokens(false)
  history.commitNow(doc)
  scheduleSave()
}

function onUpdateFormula(formula: string, commit: boolean) {
  const doc = activeDoc.value
  const tok = selectedTokenId.value ? doc?.tokens[selectedTokenId.value] : null
  if (!tok) return
  tok.formula = formula
  runtimeDeps.delete(tok.id)
  void recomputeSubset(tok.id, true)
  if (commit) history.commitNow(doc)
  else history.scheduleSnapshot(() => activeDoc.value)
  scheduleSave()
}

function onUpdatePoll(enabled: boolean, intervalSec: number, commit: boolean) {
  const doc = activeDoc.value
  const tok = selectedTokenId.value ? doc?.tokens[selectedTokenId.value] : null
  if (!tok) return
  tok.pollEnabled = enabled
  tok.pollIntervalSec = intervalSec
  syncPollTimers()
  renderInlineTokens(false)
  if (commit) history.commitNow(doc)
  else history.scheduleSnapshot(() => activeDoc.value)
  scheduleSave()
}

function onUpdatePollProgress(enabled: boolean) {
  const doc = activeDoc.value
  const tok = selectedTokenId.value ? doc?.tokens[selectedTokenId.value] : null
  if (!tok) return
  tok.pollProgressEnabled = enabled
  renderInlineTokens(false)
  if (enabled && tok.pollEnabled) {
    const sec = normalizePollIntervalSec(tok.pollIntervalSec)
    const ms = Math.max(FORMULA_POLL_MIN_SEC * 1000, Math.round(sec * 1000))
    const startedAt = pollStartedAt.get(tok.id)
    const elapsed = startedAt !== undefined ? Math.max(0, performance.now() - startedAt) % ms : 0
    restartPollProgressBar(tok.id, elapsed)
  }
  history.commitNow(doc)
  scheduleSave()
}

function onUpdateFormat(format: ValueFormat) {
  const doc = activeDoc.value
  const tok = selectedTokenId.value ? doc?.tokens[selectedTokenId.value] : null
  if (!tok) return
  tok.format = format
  void recomputeSubset(tok.id, false)
  history.commitNow(doc)
  scheduleSave()
}

function onUpdateSuffix(suffix: string, commit: boolean) {
  const doc = activeDoc.value
  const tok = selectedTokenId.value ? doc?.tokens[selectedTokenId.value] : null
  if (!tok) return
  tok.suffix = suffix
  void recomputeSubset(tok.id, false)
  if (commit) history.commitNow(doc)
  else history.scheduleSnapshot(() => activeDoc.value)
  scheduleSave()
}

function onAddCondRule(defaultTone: CondTone) {
  const doc = activeDoc.value
  const tok = selectedTokenId.value ? doc?.tokens[selectedTokenId.value] : null
  if (!tok) return
  if (!Array.isArray(tok.condRules)) tok.condRules = []
  tok.condRules.push({ op: '>', value: '0', tone: defaultTone })
  renderInlineTokens(false)
  history.commitNow(doc)
  scheduleSave()
}

function onUpdateCondRule(idx: number, patch: Partial<CondRule>, commit: boolean) {
  const doc = activeDoc.value
  const tok = selectedTokenId.value ? doc?.tokens[selectedTokenId.value] : null
  if (!tok || !tok.condRules || !tok.condRules[idx]) return
  Object.assign(tok.condRules[idx], patch)
  renderInlineTokens(false)
  if (commit) history.commitNow(doc)
  else history.scheduleSnapshot(() => activeDoc.value)
  scheduleSave()
}

function onRemoveCondRule(idx: number) {
  const doc = activeDoc.value
  const tok = selectedTokenId.value ? doc?.tokens[selectedTokenId.value] : null
  if (!tok || !tok.condRules) return
  tok.condRules.splice(idx, 1)
  renderInlineTokens(false)
  history.commitNow(doc)
  scheduleSave()
}

function unlinkToken(id?: string | null) {
  const doc = activeDoc.value
  const el = editorRef.value
  const targetId = id ?? selectedTokenId.value
  if (!doc || !el || !targetId || !doc.tokens[targetId]) return
  const res = evalResults.get(targetId)
  const text = res?.error ? doc.tokens[targetId].value : (res?.formatted || doc.tokens[targetId].value || '')
  const node = el.querySelector(`[data-id="${CSS.escape(targetId)}"]`)
  if (node) node.replaceWith(document.createTextNode(text))
  delete doc.tokens[targetId]
  runtimeDeps.delete(targetId)
  if (selectedTokenId.value === targetId) selectedTokenId.value = null
  doc.html = serializeEditorHtml()
  syncPollTimers()
  void recomputeAll(false)
  history.commitNow(doc)
  scheduleSave()
  showToast('Unlinked token to plain text')
}

function deleteToken(id?: string | null) {
  const doc = activeDoc.value
  const el = editorRef.value
  const targetId = id ?? selectedTokenId.value
  if (!doc || !el || !targetId || !doc.tokens[targetId]) return
  const node = el.querySelector(`[data-id="${CSS.escape(targetId)}"]`)
  if (node) node.remove()
  delete doc.tokens[targetId]
  runtimeDeps.delete(targetId)
  if (selectedTokenId.value === targetId) selectedTokenId.value = null
  doc.html = serializeEditorHtml()
  syncPollTimers()
  void recomputeAll(false)
  history.commitNow(doc)
  scheduleSave()
  showToast('Deleted token')
}

// Formatting & Color Picker
function collectDocumentColors(): string[] {
  const el = editorRef.value
  if (!el) return []
  const seen = new Set<string>()
  el.querySelectorAll('[style*="color"], font[color]').forEach((node) => {
    if (node.closest('.reactive-token')) return
    const raw = (node as HTMLElement).style?.color || node.getAttribute('color') || ''
    const hex = normalizeColorToHex(raw)
    if (hex) seen.add(hex)
  })
  return Array.from(seen)
}

function updateFormatState() {
  try {
    fmtBold.value = document.queryCommandState('bold')
    fmtItalic.value = document.queryCommandState('italic')
    fmtUnderline.value = document.queryCommandState('underline')
  } catch { /* ignore */ }
}

function saveEditorSelection() {
  const sel = window.getSelection()
  if (sel && sel.rangeCount > 0 && editorRef.value?.contains(sel.getRangeAt(0).commonAncestorContainer)) {
    savedRange = sel.getRangeAt(0).cloneRange()
  }
}

function restoreEditorSelection() {
  if (!savedRange || !editorRef.value) return
  const sel = window.getSelection()
  if (!sel) return
  sel.removeAllRanges()
  sel.addRange(savedRange)
}

function execFormat(cmd: 'bold' | 'italic' | 'underline') {
  editorRef.value?.focus()
  document.execCommand(cmd, false)
  updateFormatState()
  onEditorInput()
}

function openColorPopover(e: MouseEvent) {
  saveEditorSelection()
  documentColors.value = collectDocumentColors()
  const rect = (e.currentTarget as HTMLElement).getBoundingClientRect()
  colorPopLeft.value = Math.min(window.innerWidth - 236, Math.max(8, rect.left))
  colorPopTop.value = rect.bottom + 6
  colorPopOpen.value = !colorPopOpen.value
}

function onPickColor(hex: string, commit: boolean) {
  currentColor.value = hex
  restoreEditorSelection()
  editorRef.value?.focus()
  document.execCommand('styleWithCSS', false, 'true')
  document.execCommand('foreColor', false, hex)
  const doc = activeDoc.value
  if (doc && editorRef.value) {
    doc.html = serializeEditorHtml()
    if (commit) history.commitNow(doc)
    scheduleSave()
  }
}

function resetTextColor() {
  restoreEditorSelection()
  editorRef.value?.focus()
  document.execCommand('removeFormat', false)
  onEditorInput()
}

// Editor clicks, double-click snapping & right-click menu
function onEditorClick(e: MouseEvent) {
  const target = e.target as HTMLElement
  const tokEl = target.closest('.reactive-token') as HTMLElement | null
  if (tokEl) {
    const id = tokEl.getAttribute('data-id')
    if (!id) return
    const checkbox = target.closest('.tok-checkbox') as HTMLInputElement | null
    const refreshBtn = target.closest('.tok-refresh-btn') as HTMLButtonElement | null
    const tok = activeDoc.value?.tokens[id]
    if (refreshBtn && tok && tok.kind === 'formula') {
      e.preventDefault()
      refreshingCount.set(tok.id, (refreshingCount.get(tok.id) || 0) + 1)
      refreshBtn.classList.add('is-spinning')
      void recomputeSubset(tok.id, true).finally(() => {
        const next = (refreshingCount.get(tok.id) || 1) - 1
        if (next <= 0) {
          refreshingCount.delete(tok.id)
          const liveBtn = editorRef.value?.querySelector(`[data-id="${CSS.escape(tok.id)}"] .tok-refresh-btn`)
          liveBtn?.classList.remove('is-spinning')
        } else {
          refreshingCount.set(tok.id, next)
        }
      })
      return
    }
    if (checkbox && tok && tok.kind === 'var' && tok.checkboxEnabled) {
      const curRes = evalResults.get(id)
      const nextVal = curRes && typeof curRes.value === 'boolean' ? !curRes.value : checkbox.checked
      tok.value = nextVal ? 'true' : 'false'
      selectToken(id, false, false)
      void recomputeSubset(tok.id, true)
      history.commitNow(activeDoc.value)
      scheduleSave()
      return
    }
    selectToken(id, false, true)
  } else {
    updateFormatState()
  }
}

function onEditorDblClick(e: MouseEvent) {
  const target = e.target as HTMLElement
  if (target.closest('.reactive-token')) return
  const sel = window.getSelection()
  if (!sel || sel.rangeCount === 0) return
  const range = sel.getRangeAt(0)
  if (!range.collapsed && range.toString().length > 0) {
    // Trim leading/trailing whitespace accidentally included next to a token pill
    const text = range.toString()
    const lead = text.length - text.trimStart().length
    const trail = text.length - text.trimEnd().length
    if (lead > 0 || trail > 0) {
      if (range.startContainer.nodeType === Node.TEXT_NODE && range.endContainer.nodeType === Node.TEXT_NODE) {
        const nextStart = range.startOffset + lead
        const nextEnd = Math.max(nextStart, range.endOffset - trail)
        const snapped = document.createRange()
        snapped.setStart(range.startContainer, nextStart)
        snapped.setEnd(range.endContainer, nextEnd)
        sel.removeAllRanges()
        sel.addRange(snapped)
      }
    }
  }
}

function onEditorContextMenu(e: MouseEvent) {
  const tokEl = (e.target as HTMLElement).closest('.reactive-token') as HTMLElement | null
  if (tokEl) {
    const id = tokEl.getAttribute('data-id')
    if (!id || !activeDoc.value?.tokens[id]) return
    e.preventDefault()
    selectToken(id)
    ctxMenu.mode = 'token'
    ctxMenu.tokenId = id
    ctxMenu.tokenKind = activeDoc.value.tokens[id].kind
    ctxMenu.left = Math.min(window.innerWidth - 230, Math.max(8, e.clientX))
    ctxMenu.top = Math.min(window.innerHeight - 210, Math.max(8, e.clientY))
    ctxMenu.open = true
    return
  }

  const sel = window.getSelection()
  if (sel && !sel.isCollapsed && sel.toString().trim().length > 0 && editorRef.value?.contains(sel.getRangeAt(0).commonAncestorContainer)) {
    e.preventDefault()
    savedRange = sel.getRangeAt(0).cloneRange()
    ctxMenu.mode = 'selection'
    ctxMenu.tokenId = null
    ctxMenu.tokenKind = undefined
    ctxMenu.left = Math.min(window.innerWidth - 110, Math.max(110, e.clientX))
    ctxMenu.top = Math.max(48, e.clientY - 8)
    ctxMenu.open = true
  }
}

function closeMenus() {
  ctxMenu.open = false
  colorPopOpen.value = false
}

async function onCtxPaste() {
  ctxMenu.open = false
  const id = ctxMenu.tokenId || selectedTokenId.value
  const tok = (id && activeDoc.value) ? activeDoc.value.tokens[id] : null
  if (!tok) return
  try {
    const text = (await navigator.clipboard.readText()).trim()
    if (!text) return
    if (tok.kind === 'formula') onUpdateFormula(text, true)
    else onUpdateValue(text, true)
    showToast(`Pasted into ${tok.name}`)
  } catch {
    showToast('Clipboard permission denied')
  }
}

async function onCtxCopyValue() {
  ctxMenu.open = false
  const id = ctxMenu.tokenId || selectedTokenId.value
  const res = id ? evalResults.get(id) : null
  if (!res) return
  try {
    await navigator.clipboard.writeText(res.formatted)
    showToast(`Copied "${res.formatted}"`)
  } catch { /* ignore */ }
}

async function onCtxCopyName() {
  ctxMenu.open = false
  const id = ctxMenu.tokenId || selectedTokenId.value
  const tok = (id && activeDoc.value) ? activeDoc.value.tokens[id] : null
  if (!tok) return
  try {
    await navigator.clipboard.writeText(tok.name)
    showToast(`Copied "${tok.name}"`)
  } catch { /* ignore */ }
}

// Export / Import / Copy / Share
function extractPlainTextFromFragment(root: HTMLElement): string {
  const BLOCK_TAGS = new Set(['DIV', 'P', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'LI', 'BLOCKQUOTE', 'PRE'])
  let out = ''
  const walk = (node: Node) => {
    if (node.nodeType === Node.TEXT_NODE) {
      out += node.textContent ?? ''
      return
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return
    const el = node as HTMLElement
    if (el.tagName === 'BR') {
      out += '\n'
      return
    }
    const isBlock = BLOCK_TAGS.has(el.tagName)
    if (isBlock && out.length > 0 && !out.endsWith('\n')) {
      out += '\n'
    }
    el.childNodes.forEach(walk)
    if (isBlock && out.length > 0 && !out.endsWith('\n')) {
      out += '\n'
    }
  }
  root.childNodes.forEach(walk)
  return out
}

function onEditorCopy(e: ClipboardEvent) {
  const el = editorRef.value
  const sel = window.getSelection()
  if (!el || !sel || sel.rangeCount === 0) return
  const range = sel.getRangeAt(0)
  if (range.collapsed || !el.contains(range.commonAncestorContainer)) return

  const wrapper = document.createElement('div')
  wrapper.appendChild(range.cloneContents())
  const tokenEls = wrapper.querySelectorAll('.reactive-token')
  if (tokenEls.length === 0) return

  tokenEls.forEach((tokEl) => {
    const id = tokEl.getAttribute('data-id')
    const tok = (id && activeDoc.value) ? activeDoc.value.tokens[id] : null
    const res = id ? evalResults.get(id) : undefined
    let valueText = ''
    if (tok && tok.kind === 'var' && tok.checkboxEnabled && typeof res?.value === 'boolean') {
      valueText = res.value ? 'true' : 'false'
    } else if (res && res.formatted !== undefined && res.formatted !== null) {
      valueText = res.formatted
    } else if (tok) {
      valueText = tok.value ?? ''
    } else {
      valueText = (tokEl.querySelector('.tok-body')?.textContent ?? tokEl.textContent ?? '').trim()
    }
    tokEl.replaceWith(document.createTextNode(valueText))
  })

  e.preventDefault()
  e.clipboardData?.setData('text/plain', extractPlainTextFromFragment(wrapper))
  e.clipboardData?.setData('text/html', wrapper.innerHTML)
}

async function copyPlainText() {
  const el = editorRef.value
  if (!el) return
  const text = `${activeDoc.value?.title || ''}\n\n${el.innerText}`.trim()
  try {
    await navigator.clipboard.writeText(text)
    showToast('Copied plain text to clipboard')
  } catch {
    showToast('Could not copy to clipboard')
  }
}

function exportJson() {
  const doc = activeDoc.value
  if (!doc) return
  const blob = new Blob([JSON.stringify(doc, null, 2)], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = `${(doc.title || 'reactive-doc').toLowerCase().replace(/[^a-z0-9]+/g, '-')}.json`
  a.click()
  URL.revokeObjectURL(url)
  showToast('Exported JSON')
}

function onImportFile(e: Event) {
  const input = e.target as HTMLInputElement
  const file = input.files?.[0]
  if (!file) return
  const reader = new FileReader()
  reader.onload = () => {
    try {
      const parsed = JSON.parse(String(reader.result || '')) as Partial<ReactiveDoc>
      if (typeof parsed.html !== 'string' || typeof parsed.tokens !== 'object' || !parsed.tokens) {
        throw new Error('Invalid document format')
      }
      const imported: ReactiveDoc = {
        id: uid('doc'),
        title: parsed.title || 'Imported Document',
        html: parsed.html,
        tokens: parsed.tokens
      }
      docs.value.push(imported)
      switchDoc(imported.id)
      showToast(`Imported "${imported.title}"`)
    } catch {
      showToast('Invalid JSON file')
    } finally {
      input.value = ''
    }
  }
  reader.readAsText(file)
}

async function shareLink() {
  const doc = activeDoc.value
  if (!doc) return
  try {
    const encoded = await encodeShareDoc(doc)
    const url = `${location.origin}${location.pathname}${location.search}#doc=${encoded}`
    await navigator.clipboard.writeText(url)
    showToast('Share link copied to clipboard')
  } catch {
    showToast('Could not create share link')
  }
}

async function tryImportFromHash() {
  if (!location.hash.startsWith('#doc=')) return
  try {
    const encoded = location.hash.slice('#doc='.length)
    const imported = await decodeShareDoc(encoded)
    if (imported) {
      docs.value.push(imported)
      switchDoc(imported.id)
      showToast(`Opened shared doc "${imported.title}"`)
      window.history.replaceState(null, '', location.pathname + location.search)
    }
  } catch {
    showToast('Invalid or corrupted share link')
  }
}

// Sidebar resizing (left edge drag on desktop)
function onResizeStart(e: PointerEvent) {
  if (window.innerWidth <= 900) return
  e.preventDefault()
  isResizingSidebar.value = true
  document.body.classList.add('is-resizing-sidebar')
  const startX = e.clientX
  const startWidth = sidebarWidth.value

  const onMove = (ev: PointerEvent) => {
    sidebarWidth.value = clampSidebarWidth(startWidth + (startX - ev.clientX))
  }
  const onUp = () => {
    isResizingSidebar.value = false
    document.body.classList.remove('is-resizing-sidebar')
    saveSidebarWidth(sidebarWidth.value)
    window.removeEventListener('pointermove', onMove)
    window.removeEventListener('pointerup', onUp)
  }
  window.addEventListener('pointermove', onMove)
  window.addEventListener('pointerup', onUp)
}

function onResizeReset() {
  sidebarWidth.value = DEFAULT_SIDEBAR_WIDTH
  saveSidebarWidth(DEFAULT_SIDEBAR_WIDTH)
}

// Keyboard shortcuts
function onGlobalKeyDown(e: KeyboardEvent) {
  const mod = e.ctrlKey || e.metaKey
  if (e.key === 'Escape') {
    closeMenus()
    return
  }
  if (mod && (e.key === '=' || e.key === '+')) {
    e.preventDefault()
    setZoom(sheetZoom.value + ZOOM_STEP)
    return
  }
  if (mod && e.key === '-') {
    e.preventDefault()
    setZoom(sheetZoom.value - ZOOM_STEP)
    return
  }
  if (mod && e.key === '0') {
    e.preventDefault()
    setZoom(100)
    return
  }
  if (mod && e.key.toLowerCase() === 'z' && !e.shiftKey) {
    const tag = (document.activeElement?.tagName || '').toLowerCase()
    if (tag !== 'input' && tag !== 'textarea') {
      e.preventDefault()
      handleUndo()
    }
    return
  }
  if (mod && (e.key.toLowerCase() === 'y' || (e.key.toLowerCase() === 'z' && e.shiftKey))) {
    const tag = (document.activeElement?.tagName || '').toLowerCase()
    if (tag !== 'input' && tag !== 'textarea') {
      e.preventDefault()
      handleRedo()
    }
  }
}

function onGlobalWheel(e: WheelEvent) {
  if (e.ctrlKey || e.metaKey) {
    e.preventDefault()
    setZoom(sheetZoom.value + (e.deltaY < 0 ? ZOOM_STEP : -ZOOM_STEP))
  }
}

function onWindowResize() {
  if (window.innerWidth > 900) {
    sidebarWidth.value = clampSidebarWidth(sidebarWidth.value)
  }
}

onMounted(async () => {
  loadState()
  if (activeDoc.value) history.initDocHistory(activeDoc.value)
  await nextTick()
  syncEditorFromDoc()
  await recomputeAll(false)
  syncPollTimers()
  await tryImportFromHash()

  window.addEventListener('keydown', onGlobalKeyDown)
  window.addEventListener('wheel', onGlobalWheel, { passive: false })
  window.addEventListener('resize', onWindowResize)
  window.addEventListener('hashchange', tryImportFromHash)
  window.addEventListener('mousedown', closeMenus)
})

onBeforeUnmount(() => {
  clearAllPollTimers()
  disposeWorker()
  window.removeEventListener('keydown', onGlobalKeyDown)
  window.removeEventListener('wheel', onGlobalWheel)
  window.removeEventListener('resize', onWindowResize)
  window.removeEventListener('hashchange', tryImportFromHash)
  window.removeEventListener('mousedown', closeMenus)
})
</script>

<template>
  <div class="app-shell">
    <!-- Top Bar -->
    <header class="topbar">
      <div class="topbar-left">
        <div class="brand">
          <span class="brand-icon">fx</span>
          <span class="brand-name">Reactive Notepad</span>
        </div>
        <div class="divider-v" />
        <div class="doc-controls">
          <select
            class="select-input doc-select"
            :value="activeDoc?.id"
            title="Switch document"
            @change="switchDoc(($event.target as HTMLSelectElement).value)"
          >
            <option v-for="doc in docs" :key="doc.id" :value="doc.id">
              {{ doc.title || 'Untitled Document' }}
            </option>
          </select>
          <button class="icon-btn" title="New document" aria-label="New document" @click="createNewDoc">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <path d="M12 5v14M5 12h14" />
            </svg>
          </button>
          <button class="icon-btn danger-hover" title="Delete current document" aria-label="Delete current document" @click="deleteActiveDoc">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <path d="M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6" />
            </svg>
          </button>
        </div>
      </div>

      <div class="topbar-right">
        <div class="segmented" role="group" aria-label="Display mode">
          <button class="seg-btn" :class="{ active: displayMode === 'value' }" @click="setDisplayMode('value')">Values</button>
          <button class="seg-btn" :class="{ active: displayMode === 'labeled' }" @click="setDisplayMode('labeled')">Labels</button>
          <button class="seg-btn" :class="{ active: displayMode === 'formula' }" @click="setDisplayMode('formula')">Formulas</button>
        </div>
        <div class="divider-v" />
        <button class="ghost-btn" title="Copy rendered plain text" @click="copyPlainText">Copy Text</button>
        <button class="ghost-btn" title="Copy shareable URL" @click="shareLink">Share</button>
        <button class="ghost-btn" title="Export document as JSON" @click="exportJson">Export</button>
        <label class="ghost-btn file-label" title="Import document from JSON">
          Import
          <input ref="importInputRef" type="file" accept=".json,application/json" hidden @change="onImportFile" />
        </label>
        <div class="divider-v" />
        <button class="icon-btn" title="Toggle light/dark theme" aria-label="Toggle theme" @click="toggleTheme">
          <svg v-if="theme === 'light'" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" />
          </svg>
          <svg v-else width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <circle cx="12" cy="12" r="5" />
            <path d="M12 1v2M12 21v2M4.22 4.22l1.42 1.42M18.36 18.36l1.42 1.42M1 12h2M21 12h2M4.22 19.78l1.42-1.42M18.36 5.64l1.42-1.42" />
          </svg>
        </button>
        <button
          class="icon-btn"
          :class="{ 'active-toggle': sidebarOpen }"
          title="Toggle inspector panel"
          aria-label="Toggle inspector panel"
          @click="sidebarOpen = !sidebarOpen"
        >
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <rect x="3" y="3" width="18" height="18" rx="2" />
            <path d="M15 3v18" />
          </svg>
        </button>
      </div>
    </header>

    <!-- Main Workspace -->
    <main class="workspace" :style="{ '--sidebar-width': `${sidebarWidth}px` }">
      <section class="editor-pane">
        <div class="editor-toolbar">
          <div class="format-toolbar" role="toolbar" aria-label="Text formatting">
            <button type="button" class="fmt-btn fmt-bold" :class="{ active: fmtBold }" title="Bold (Ctrl+B)" @mousedown.prevent @click="execFormat('bold')">B</button>
            <button type="button" class="fmt-btn fmt-italic" :class="{ active: fmtItalic }" title="Italic (Ctrl+I)" @mousedown.prevent @click="execFormat('italic')">I</button>
            <button type="button" class="fmt-btn fmt-underline" :class="{ active: fmtUnderline }" title="Underline (Ctrl+U)" @mousedown.prevent @click="execFormat('underline')">U</button>
            <div class="toolbar-divider" aria-hidden="true" />
            <button type="button" class="fmt-btn color-picker-btn" title="Text color" aria-label="Text color" @mousedown.prevent @click="openColorPopover">
              <span class="color-letter">A</span>
              <span class="color-swatch" :style="{ background: currentColor }" />
            </button>
            <button type="button" class="fmt-btn fmt-reset-btn" title="Reset text color" aria-label="Reset text color" @mousedown.prevent @click="resetTextColor">
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                <path d="M18 6 6 18M6 6l12 12" />
              </svg>
            </button>
          </div>
          <div class="toolbar-actions">
            <button class="toolbar-chip var-chip" title="Turn selection into a variable (or insert new)" @mousedown.prevent @click="insertTokenFromSelection('var')">+ Variable</button>
            <button class="toolbar-chip formula-chip" title="Turn selection into a JS formula (or insert new)" @mousedown.prevent @click="insertTokenFromSelection('formula')">+ fx Formula</button>
          </div>
        </div>

        <div class="paper-scroll">
          <div class="paper-sheet" :style="{ '--sheet-zoom': String(sheetZoom / 100) }">
            <input
              type="text"
              class="doc-title-input"
              :value="activeDoc?.title || ''"
              placeholder="Document title..."
              @input="onTitleInput"
            />
            <div
              ref="editorRef"
              class="doc-editor"
              contenteditable="true"
              spellcheck="true"
              data-placeholder="Start writing your document here..."
              @input="onEditorInput"
              @click="onEditorClick"
              @dblclick="onEditorDblClick"
              @keyup="updateFormatState"
              @contextmenu="onEditorContextMenu"
              @copy="onEditorCopy"
            />
          </div>
        </div>

        <footer class="statusbar">
          <div class="status-left">
            <span>{{ docTokenCount }} {{ docTokenCount === 1 ? 'token' : 'tokens' }}</span>
            <span class="sep">·</span>
            <span :class="docErrorCount > 0 ? 'status-err' : 'status-ok'">{{ statusText }}</span>
          </div>
          <div class="status-right">
            <div class="zoom-controls" aria-label="Document zoom">
              <button class="zoom-btn" :disabled="sheetZoom <= MIN_ZOOM" title="Zoom out (Ctrl+-)" @click="setZoom(sheetZoom - ZOOM_STEP)">−</button>
              <button class="zoom-readout" title="Reset zoom (Ctrl+0)" @click="setZoom(100)">{{ sheetZoom }}%</button>
              <button class="zoom-btn" :disabled="sheetZoom >= MAX_ZOOM" title="Zoom in (Ctrl++)" @click="setZoom(sheetZoom + ZOOM_STEP)">+</button>
            </div>
            <span class="sep">·</span>
            <span id="saveIndicator">{{ saveIndicator }}</span>
          </div>
        </footer>
      </section>

      <div v-if="sidebarOpen" class="sidebar-backdrop" @click="sidebarOpen = false" />

      <InspectorPanel
        :doc="activeDoc"
        :selected-token-id="selectedTokenId"
        :eval-results="evalResults"
        :tab="sidebarTab"
        :open="sidebarOpen"
        @update:tab="sidebarTab = $event"
        @close="sidebarOpen = false"
        @select-token="(id, scroll) => selectToken(id, scroll)"
        @rename="onRenameToken"
        @change-kind="onChangeKind"
        @update-value="onUpdateValue"
        @update-value-type="onUpdateValueType"
        @update-slider="onUpdateSlider"
        @update-checkbox="onUpdateCheckbox"
        @update-refresh-button="onUpdateRefreshButton"
        @update-formula="onUpdateFormula"
        @update-poll="onUpdatePoll"
        @update-poll-progress="onUpdatePollProgress"
        @update-format="onUpdateFormat"
        @update-suffix="onUpdateSuffix"
        @add-cond-rule="onAddCondRule"
        @update-cond-rule="onUpdateCondRule"
        @remove-cond-rule="onRemoveCondRule"
        @unlink="unlinkToken()"
        @delete="deleteToken()"
        @resize-start="onResizeStart"
        @resize-reset="onResizeReset"
      />
    </main>

    <ColorPickerPopover
      :open="colorPopOpen"
      :left="colorPopLeft"
      :top="colorPopTop"
      :current-color="currentColor"
      :document-colors="documentColors"
      @pick="onPickColor"
      @reset="resetTextColor"
      @close="colorPopOpen = false"
    />

    <ContextMenu
      :open="ctxMenu.open"
      :mode="ctxMenu.mode"
      :left="ctxMenu.left"
      :top="ctxMenu.top"
      :token-kind="ctxMenu.tokenKind"
      @make-var="insertTokenFromSelection('var', savedRange); closeMenus()"
      @make-formula="insertTokenFromSelection('formula', savedRange); closeMenus()"
      @paste="onCtxPaste"
      @copy-value="onCtxCopyValue"
      @copy-name="onCtxCopyName"
      @unlink="unlinkToken(ctxMenu.tokenId); closeMenus()"
      @delete="deleteToken(ctxMenu.tokenId); closeMenus()"
    />

    <div v-if="toastMessage" class="toast" role="status" aria-live="polite">
      {{ toastMessage }}
    </div>
  </div>
</template>
