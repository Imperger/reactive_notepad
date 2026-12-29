import type { DocHistory, HistorySnapshot, ReactiveDoc, ReactiveToken } from '../types/reactive'

const MAX_HISTORY = 100
const HISTORY_DEBOUNCE_MS = 350

export function cloneTokens(tokens: Record<string, ReactiveToken>): Record<string, ReactiveToken> {
  return JSON.parse(JSON.stringify(tokens || {})) as Record<string, ReactiveToken>
}

export function cloneSnapshot(snap: HistorySnapshot): HistorySnapshot {
  return {
    title: snap.title,
    html: snap.html,
    tokens: cloneTokens(snap.tokens),
    selectedTokenId: snap.selectedTokenId || null
  }
}

function snapshotsEqual(a: HistorySnapshot | null, b: HistorySnapshot | null): boolean {
  if (!a || !b) return false
  return a.title === b.title && a.html === b.html && JSON.stringify(a.tokens) === JSON.stringify(b.tokens)
}

export function useHistory(getSelectedTokenId: () => string | null) {
  const docHistories = new Map<string, DocHistory>()
  let historyTimer: ReturnType<typeof setTimeout> | null = null
  let isRestoring = false

  function captureSnapshot(doc: ReactiveDoc): HistorySnapshot {
    return {
      title: doc.title || '',
      html: doc.html || '',
      tokens: cloneTokens(doc.tokens),
      selectedTokenId: getSelectedTokenId()
    }
  }

  function initDocHistory(doc: ReactiveDoc): DocHistory {
    const existing = docHistories.get(doc.id)
    if (existing) return existing
    const hist: DocHistory = {
      undo: [],
      redo: [],
      current: captureSnapshot(doc)
    }
    docHistories.set(doc.id, hist)
    return hist
  }

  function pushSnapshot(doc: ReactiveDoc) {
    if (isRestoring) return
    const hist = initDocHistory(doc)
    const next = captureSnapshot(doc)
    if (snapshotsEqual(hist.current, next)) return
    hist.undo.push(cloneSnapshot(hist.current))
    if (hist.undo.length > MAX_HISTORY) hist.undo.shift()
    hist.current = next
    hist.redo = []
  }

  function flushPending(doc: ReactiveDoc | undefined) {
    if (historyTimer !== null) {
      clearTimeout(historyTimer)
      historyTimer = null
      if (doc) pushSnapshot(doc)
    }
  }

  function scheduleSnapshot(getDoc: () => ReactiveDoc | undefined) {
    if (isRestoring) return
    if (historyTimer !== null) clearTimeout(historyTimer)
    historyTimer = setTimeout(() => {
      historyTimer = null
      const doc = getDoc()
      if (doc) pushSnapshot(doc)
    }, HISTORY_DEBOUNCE_MS)
  }

  function commitNow(doc: ReactiveDoc | undefined) {
    if (isRestoring) return
    if (historyTimer !== null) {
      clearTimeout(historyTimer)
      historyTimer = null
    }
    if (doc) pushSnapshot(doc)
  }

  function undo(doc: ReactiveDoc | undefined, apply: (snap: HistorySnapshot) => void): boolean {
    if (!doc) return false
    flushPending(doc)
    const hist = initDocHistory(doc)
    if (hist.undo.length === 0) return false
    const prev = hist.undo.pop()!
    hist.redo.push(cloneSnapshot(hist.current))
    isRestoring = true
    try {
      hist.current = cloneSnapshot(prev)
      apply(prev)
    } finally {
      isRestoring = false
    }
    return true
  }

  function redo(doc: ReactiveDoc | undefined, apply: (snap: HistorySnapshot) => void): boolean {
    if (!doc) return false
    flushPending(doc)
    const hist = initDocHistory(doc)
    if (hist.redo.length === 0) return false
    const next = hist.redo.pop()!
    hist.undo.push(cloneSnapshot(hist.current))
    isRestoring = true
    try {
      hist.current = cloneSnapshot(next)
      apply(next)
    } finally {
      isRestoring = false
    }
    return true
  }

  return {
    initDocHistory,
    flushPending,
    scheduleSnapshot,
    commitNow,
    undo,
    redo,
    isRestoringHistory: () => isRestoring
  }
}
