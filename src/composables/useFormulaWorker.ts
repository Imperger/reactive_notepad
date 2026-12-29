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
