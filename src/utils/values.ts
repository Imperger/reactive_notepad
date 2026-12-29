import type { ValueFormat, ValueType } from '../types/reactive'

export function parseVarValue(raw: unknown, valueType: ValueType): unknown {
  const s = String(raw ?? '').trim()
  if (valueType === 'string') return String(raw ?? '')
  if (valueType === 'number') {
    const cleaned = s.replace(/[,$€₴%\s]/g, '')
    const n = Number(cleaned)
    if (Number.isNaN(n)) throw new Error(`"${s}" is not a valid number`)
    return n
  }
  if (valueType === 'boolean') {
    if (s.toLowerCase() === 'true' || s === '1') return true
    if (s.toLowerCase() === 'false' || s === '0') return false
    throw new Error('Expected true or false')
  }
  if (valueType === 'json') {
    return JSON.parse(s || 'null')
  }

  if (s === '') return ''
  if (s === 'true') return true
  if (s === 'false') return false
  if (s === 'null') return null

  const numericCandidate = s.replace(/^[+$€₴\s]+/, '').replace(/,/g, '').replace(/\s*%$/, '')
  if (/^-?\d+(\.\d+)?$/.test(numericCandidate)) {
    return Number(numericCandidate)
  }

  if ((s.startsWith('[') && s.endsWith(']')) || (s.startsWith('{') && s.endsWith('}'))) {
    try { return JSON.parse(s) } catch { /* fall through */ }
  }
  return String(raw ?? '')
}

export function formatValue(val: unknown, format: ValueFormat, suffix: string): string {
  let out: string
  if (val === undefined) {
    out = 'undefined'
  } else if (val === null) {
    out = 'null'
  } else if (typeof val === 'number') {
    if (Number.isNaN(val)) {
      out = 'NaN'
    } else if (!Number.isFinite(val)) {
      out = val > 0 ? '∞' : '-∞'
    } else {
      switch (format) {
        case 'integer':
          out = Math.round(val).toLocaleString('en-US')
          break
        case 'fixed2':
          out = val.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
          break
        case 'percent':
          out = (val * 100).toLocaleString('en-US', { maximumFractionDigits: 2 }) + '%'
          break
        case 'usd':
          out = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: val % 1 === 0 ? 0 : 2 }).format(val)
          break
        case 'eur':
          out = new Intl.NumberFormat('en-IE', { style: 'currency', currency: 'EUR', maximumFractionDigits: val % 1 === 0 ? 0 : 2 }).format(val)
          break
        case 'uah':
          out = new Intl.NumberFormat('uk-UA', { style: 'currency', currency: 'UAH', maximumFractionDigits: val % 1 === 0 ? 0 : 2 }).format(val)
          break
        case 'plain':
          out = String(val)
          break
        default:
          out = Number.isInteger(val)
            ? val.toLocaleString('en-US')
            : Number(val.toFixed(4)).toLocaleString('en-US', { maximumFractionDigits: 4 })
      }
    }
  } else if (typeof val === 'boolean') {
    out = val ? 'true' : 'false'
  } else if (typeof val === 'object') {
    try { out = JSON.stringify(val) } catch { out = String(val) }
  } else {
    out = String(val)
  }

  if (suffix && format !== 'percent') {
    out += suffix
  }
  return out
}

export function getDefaultSliderBounds(val: number): { min: number; max: number; step: number } {
  const v = Number.isFinite(val) ? val : 0
  if (v === 0) return { min: 0, max: 100, step: 1 }
  if (v > 0 && v <= 1 && !Number.isInteger(v)) return { min: 0, max: 1, step: 0.05 }
  const min = v < 0 ? Math.floor(v * 2) : 0
  const max = v > 0 ? Math.ceil(v * 2) : Math.max(100, Math.abs(v))
  const step = Number.isInteger(v) ? 1 : 0.1
  return { min, max, step }
}

export const FORMULA_POLL_MIN_SEC = 0.25
export const DEFAULT_POLL_INTERVAL_SEC = 1

export function normalizePollIntervalSec(val: unknown): number {
  const n = Number(val)
  if (!Number.isFinite(n) || n < FORMULA_POLL_MIN_SEC) return DEFAULT_POLL_INTERVAL_SEC
  return Math.round(n * 100) / 100
}
