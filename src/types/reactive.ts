export type TokenKind = 'var' | 'formula'
export type ValueType = 'auto' | 'number' | 'string' | 'boolean' | 'json'
export type ValueFormat = 'auto' | 'plain' | 'integer' | 'fixed2' | 'percent' | 'usd' | 'eur' | 'uah'
export type DisplayMode = 'value' | 'labeled' | 'formula'
export type SidebarTab = 'inspector' | 'variables'

export type CondOp = '>' | '>=' | '<' | '<=' | '==' | '!=' | 'contains' | 'regex'
export type CondTone = 'green' | 'amber' | 'red' | 'blue' | 'purple' | 'gray'

export interface CondRule {
  op: CondOp
  value: string
  tone: CondTone
}

export interface ReactiveToken {
  id: string
  name: string
  kind: TokenKind
  value: string
  valueType: ValueType
  formula: string
  format: ValueFormat
  suffix: string
  pollEnabled?: boolean
  pollIntervalSec?: number
  pollProgressEnabled?: boolean
  sliderEnabled?: boolean
  sliderMin?: number
  sliderMax?: number
  sliderStep?: number
  checkboxEnabled?: boolean
  refreshButtonEnabled?: boolean
  condRules?: CondRule[]
}

export interface ReactiveDoc {
  id: string
  title: string
  html: string
  tokens: Record<string, ReactiveToken>
}

export interface EvalResult {
  value: unknown
  formatted: string
  error: string | null
  deps: Set<string>
  dependents: Set<string>
}

export interface HistorySnapshot {
  title: string
  html: string
  tokens: Record<string, ReactiveToken>
  selectedTokenId: string | null
}

export interface DocHistory {
  undo: HistorySnapshot[]
  redo: HistorySnapshot[]
  current: HistorySnapshot
}

export interface AppPersistedState {
  docs: ReactiveDoc[]
  activeDocId: string | null
  displayMode: DisplayMode
  sheetZoom?: number
}

export interface WorkerResponse {
  jobId?: number
  ok: boolean
  value?: unknown
  error?: string
  deps?: string[]
  timeout?: boolean
  cancelled?: boolean
}
