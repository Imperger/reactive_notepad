export const JS_RESERVED = new Set([
  'break', 'case', 'catch', 'class', 'const', 'continue', 'debugger', 'default',
  'delete', 'do', 'else', 'enum', 'export', 'extends', 'false', 'finally', 'for',
  'function', 'if', 'import', 'in', 'instanceof', 'let', 'new', 'null', 'return',
  'super', 'switch', 'this', 'throw', 'true', 'try', 'typeof', 'var', 'void',
  'while', 'with', 'yield', 'await', 'async', 'Math', 'Date', 'JSON', 'Number',
  'String', 'Boolean', 'Array', 'Object', 'Intl', 'parseInt', 'parseFloat',
  'isNaN', 'isFinite', 'undefined', 'NaN', 'Infinity', 'fetch', 'fetch_text', 'fetch_json', 'rnd'
])

export const IDENT_RE = /^[A-Za-z_$][A-Za-z0-9_$]*$/

export function uid(prefix = 't'): string {
  return `${prefix}_${Math.random().toString(36).slice(2, 9)}${Date.now().toString(36).slice(-3)}`
}

export function escapeHtml(str: unknown): string {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

export function makeTokenPlaceholder(id: string): string {
  return `<span class="reactive-token" contenteditable="false" data-id="${id}"></span>`
}
