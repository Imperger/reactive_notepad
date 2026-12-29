import type { CondOp, CondRule, CondTone, EvalResult, ReactiveToken } from '../types/reactive'

export const COND_OPS: Array<{ value: CondOp; label: string }> = [
  { value: '>', label: '>' },
  { value: '>=', label: '>=' },
  { value: '<', label: '<' },
  { value: '<=', label: '<=' },
  { value: '==', label: '==' },
  { value: '!=', label: '!=' },
  { value: 'contains', label: 'contains' },
  { value: 'regex', label: 'regex' }
]

export const COND_TONES: Array<{ value: CondTone; label: string; color: string }> = [
  { value: 'green', label: 'Green', color: '#10b981' },
  { value: 'amber', label: 'Amber', color: '#f59e0b' },
  { value: 'red', label: 'Red', color: '#ef4444' },
  { value: 'blue', label: 'Blue', color: '#3b82f6' },
  { value: 'purple', label: 'Purple', color: '#8b5cf6' },
  { value: 'gray', label: 'Gray', color: '#64748b' }
]

export const COND_TONE_COLOR_MAP: Record<CondTone, string> = {
  green: '#10b981',
  amber: '#f59e0b',
  red: '#ef4444',
  blue: '#3b82f6',
  purple: '#8b5cf6',
  gray: '#64748b'
}

export function evaluateCondRule(rule: CondRule, value: unknown): boolean {
  if (!rule || !rule.op) return false
  const rawTarget = String(rule.value ?? '').trim()
  if (rule.op === 'contains') {
    if (rawTarget === '') return false
    return String(value ?? '').toLowerCase().includes(rawTarget.toLowerCase())
  }
  if (rule.op === 'regex') {
    if (rawTarget === '') return false
    try {
      const slashMatch = rawTarget.match(/^\/(.+)\/([dgimsuvy]*)$/)
      const re = slashMatch ? new RegExp(slashMatch[1], slashMatch[2]) : new RegExp(rawTarget)
      return re.test(String(value ?? ''))
    } catch {
      return false
    }
  }

  const numVal = typeof value === 'number'
    ? value
    : (value !== '' && value !== null && value !== undefined ? Number(value) : NaN)
  const numTarget = rawTarget !== '' ? Number(rawTarget) : NaN
  const bothNumeric = Number.isFinite(numVal) && Number.isFinite(numTarget)

  switch (rule.op) {
    case '>': return bothNumeric && numVal > numTarget
    case '>=': return bothNumeric && numVal >= numTarget
    case '<': return bothNumeric && numVal < numTarget
    case '<=': return bothNumeric && numVal <= numTarget
    case '==':
      return bothNumeric
        ? numVal === numTarget
        : String(value ?? '').trim().toLowerCase() === rawTarget.toLowerCase()
    case '!=':
      return bothNumeric
        ? numVal !== numTarget
        : String(value ?? '').trim().toLowerCase() !== rawTarget.toLowerCase()
    default:
      return false
  }
}

export function getMatchingCondTone(tok: ReactiveToken | undefined, res: EvalResult | undefined): CondTone | null {
  if (!tok || !res || res.error || !Array.isArray(tok.condRules) || tok.condRules.length === 0) {
    return null
  }
  for (const rule of tok.condRules) {
    if (evaluateCondRule(rule, res.value)) {
      return COND_TONE_COLOR_MAP[rule.tone] ? rule.tone : 'green'
    }
  }
  return null
}
