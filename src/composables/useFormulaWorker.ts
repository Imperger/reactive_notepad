import type { WorkerResponse } from '../types/reactive'
import { stripCommentsAndStrings } from '../utils/deps'

const FORMULA_TIMEOUT_MS = 350
const ASYNC_FORMULA_TIMEOUT_MS = 5000

interface ActiveJob {
  timer: ReturnType<typeof setTimeout>
  resolve: (res: WorkerResponse) => void
  isAsync: boolean
  asyncTimeoutMs: number
}

interface WorkerMessage extends WorkerResponse {
  phase?: 'pending'
}

export function useFormulaWorker() {
  let formulaWorker: Worker | null = null
  let formulaWorkerUrl: string | null = null
  let workerJobSeq = 0
  const activeWorkerJobs = new Map<number, ActiveJob>()

  function resetFormulaWorker() {
    if (formulaWorker) {
      formulaWorker.terminate()
      formulaWorker = null
    }
    if (formulaWorkerUrl) {
      URL.revokeObjectURL(formulaWorkerUrl)
      formulaWorkerUrl = null
    }
  }

  function scheduleTimeout(jobId: number, timeoutMs: number, isAsync: boolean): ReturnType<typeof setTimeout> {
    return setTimeout(() => {
      const job = activeWorkerJobs.get(jobId)
      if (!job) return
      activeWorkerJobs.delete(jobId)

      if (isAsync) {
        job.resolve({
          ok: false,
          timeout: true,
          error: `Timed out (>${timeoutMs}ms)`
        })
      } else {
        activeWorkerJobs.forEach((other) => {
          clearTimeout(other.timer)
          other.resolve({ ok: false, cancelled: true })
        })
        activeWorkerJobs.clear()
        resetFormulaWorker()
        job.resolve({
          ok: false,
          timeout: true,
          error: `Timed out (>${timeoutMs}ms) — possible infinite loop`
        })
      }
    }, timeoutMs)
  }

  function buildFormulaWorker(): Worker {
    const source = `
      const AsyncFunction = Object.getPrototypeOf(async function(){}).constructor;
      async function fetch_text(url, init) {
        const res = await fetch(url, init);
        if (!res.ok) throw new Error('HTTP ' + res.status + ' ' + res.statusText);
        return await res.text();
      }
      async function fetch_json(url, init) {
        const res = await fetch(url, init);
        if (!res.ok) throw new Error('HTTP ' + res.status + ' ' + res.statusText);
        return await res.json();
      }
      function rnd(length = 8, alphabet = 'alnum', literal = false) {
        const len = Math.max(0, Math.floor(Number(length) || 0));
        if (len === 0) return '';
        let chars = String(alphabet ?? 'alnum');
        if (!literal) {
          const presets = {
            num: '0123456789',
            numbers: '0123456789',
            digits: '0123456789',
            lower: 'abcdefghijklmnopqrstuvwxyz',
            en: 'abcdefghijklmnopqrstuvwxyz',
            upper: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ',
            EN: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ',
            alpha: 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ',
            letters: 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ',
            alnum: 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789',
            hex: '0123456789abcdef',
            HEX: '0123456789ABCDEF',
            sym: '!@#$%^&*()-_=+[]{};:,.<>?',
            symbols: '!@#$%^&*()-_=+[]{};:,.<>?',
            all: 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789!@#$%^&*()-_=+[]{};:,.<>?'
          };
          const hasOwn = Object.prototype.hasOwnProperty;
          if (hasOwn.call(presets, chars)) {
            chars = presets[chars];
          } else if (chars.includes('+')) {
            const parts = chars.split('+').map(p => p.trim());
            if (parts.length > 1 && parts.every(p => hasOwn.call(presets, p))) {
              chars = Array.from(new Set(parts.map(p => presets[p]).join(''))).join('');
            }
          }
        }
        if (!chars) throw new Error('rnd: alphabet cannot be empty');
        const n = chars.length;
        const maxValid = Math.floor(0x100000000 / n) * n;
        const buf = new Uint32Array(1);
        let out = '';
        for (let i = 0; i < len; i++) {
          let val;
          do {
            crypto.getRandomValues(buf);
            val = buf[0];
          } while (val >= maxValid);
          out += chars[val % n];
        }
        return out;
      }
      self.onmessage = async function(e) {
        const { jobId, code, looksLikeBody, scopeNames, scopeValues } = e.data;
        const accessed = new Set();
        try {
          if (!code) {
            self.postMessage({ jobId, ok: true, value: '', deps: [] });
            return;
          }
          const scopeObj = Object.create(null);
          for (let i = 0; i < scopeNames.length; i++) {
            scopeObj[scopeNames[i]] = scopeValues[i];
          }
          const hasOwn = Object.prototype.hasOwnProperty;
          const proxy = new Proxy(scopeObj, {
            has(target, key) {
              if (key === Symbol.unscopables) return false;
              return hasOwn.call(target, key);
            },
            get(target, key) {
              if (key === Symbol.unscopables) return undefined;
              if (typeof key === 'string' && hasOwn.call(target, key)) {
                accessed.add(key);
                return target[key];
              }
              return undefined;
            },
            set(target, key, value) {
              target[key] = value;
              return true;
            }
          });
          const inner = looksLikeBody ? code : 'return (\\n' + code + '\\n);';
          const fnBody = 'with (__scope__) {\\n' + inner + '\\n}';
          const fn = new AsyncFunction('__scope__', fnBody);
          const p = fn(proxy);
          let settled = false;
          p.then(
            () => { settled = true; },
            () => { settled = true; }
          );
          queueMicrotask(() => {
            if (!settled) {
              self.postMessage({ jobId, phase: 'pending' });
            }
          });
          const value = await p;
          const deps = Array.from(accessed);
          try {
            self.postMessage({ jobId, ok: true, value, deps });
          } catch (_) {
            self.postMessage({ jobId, ok: true, value: String(value), deps });
          }
        } catch (err) {
          self.postMessage({
            jobId,
            ok: false,
            error: (err && err.message) ? err.message : String(err),
            deps: Array.from(accessed)
          });
        }
      };
    `
    const blob = new Blob([source], { type: 'application/javascript' })
    formulaWorkerUrl = URL.createObjectURL(blob)
    const worker = new Worker(formulaWorkerUrl)

    worker.onmessage = (e: MessageEvent<WorkerMessage>) => {
      const data = e.data
      if (data.jobId === undefined) return
      const job = activeWorkerJobs.get(data.jobId)
      if (!job) return

      if (data.phase === 'pending') {
        if (!job.isAsync) {
          clearTimeout(job.timer)
          job.isAsync = true
          job.timer = scheduleTimeout(data.jobId, job.asyncTimeoutMs, true)
        }
        return
      }

      clearTimeout(job.timer)
      activeWorkerJobs.delete(data.jobId)
      job.resolve(data)
    }

    worker.onerror = (e) => {
      const errMsg = e.message || 'Worker execution error'
      activeWorkerJobs.forEach((job) => {
        clearTimeout(job.timer)
        job.resolve({ ok: false, error: errMsg })
      })
      activeWorkerJobs.clear()
      resetFormulaWorker()
    }

    return worker
  }

  function runFormula(
    formula: string,
    scopeNames: string[],
    scopeValues: unknown[],
    timeoutMs?: number
  ): Promise<WorkerResponse> {
    const code = String(formula || '').trim()
    if (!code) return Promise.resolve({ ok: true, value: '' })

    if (!formulaWorker) {
      formulaWorker = buildFormulaWorker()
    }

    const jobId = ++workerJobSeq
    const looksLikeBody = /\breturn\b/.test(stripCommentsAndStrings(code)) || code.includes(';')
    const syncTimeoutMs = timeoutMs ?? FORMULA_TIMEOUT_MS
    const asyncTimeoutMs = timeoutMs ?? ASYNC_FORMULA_TIMEOUT_MS
    const safeValues = scopeValues.map(v => (typeof v === 'function' || typeof v === 'symbol') ? String(v) : v)

    return new Promise((resolve) => {
      const timer = scheduleTimeout(jobId, syncTimeoutMs, false)
      activeWorkerJobs.set(jobId, { timer, resolve, isAsync: false, asyncTimeoutMs })
      try {
        formulaWorker!.postMessage({ jobId, code, looksLikeBody, scopeNames, scopeValues: safeValues })
      } catch (err) {
        clearTimeout(timer)
        activeWorkerJobs.delete(jobId)
        resolve({ ok: false, error: (err as Error).message || 'Could not send data to formula worker' })
      }
    })
  }

  return { runFormula, dispose: resetFormulaWorker }
}
