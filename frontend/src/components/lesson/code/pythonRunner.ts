export interface CheckResult {
  name: string
  status: "ok" | "todo" | "fail" | "error"
  message?: string
}

export interface RunResult {
  checks: CheckResult[]
  output: string
  /** A traceback when the file itself failed to run. */
  error: string | null
  /** Matplotlib figures as base64 PNGs. */
  figures: string[]
  ms: number
}

const TIME_LIMIT_MS = 60_000
/** Downloading Python and its packages on a slow connection; past this the run gives up instead of spinning forever. */
const LOAD_LIMIT_MS = 180_000

let worker: Worker | null = null
let nextId = 0

/**
 * Runs Python in a background worker. Only one run at a time; a run that passes the time limit has its worker
 * terminated (the next run starts a fresh one), so an infinite loop never freezes the page.
 */
export function runPython(code: string, opts: { project: boolean; onStatus?: (text: string) => void }): Promise<RunResult> {
  worker ??= new Worker(new URL("./python.worker.ts", import.meta.url), { type: "module" })
  const w = worker
  const id = ++nextId
  return new Promise((resolve, reject) => {
    let started = 0
    let timer: number | undefined
    const done = () => {
      window.clearTimeout(timer)
      w.removeEventListener("message", onMessage)
      w.removeEventListener("error", onError)
    }
    const fail = (message: string) => {
      done()
      worker = null
      w.terminate()
      reject(new Error(message))
    }
    const onError = () => fail("Python couldn't start. Check your internet connection and try again.")
    const onMessage = (e: MessageEvent) => {
      const m = e.data as { id: number; type: string; text?: string; message?: string; result?: Omit<RunResult, "ms"> }
      if (m.id !== id) return
      if (m.type === "status") opts.onStatus?.(m.text ?? "")
      else if (m.type === "started") {
        started = performance.now()
        opts.onStatus?.("Running…")
        window.clearTimeout(timer)
        timer = window.setTimeout(() => fail(`Time limit exceeded: your code ran for more than ${TIME_LIMIT_MS / 1000} seconds. Look for an infinite loop or very large loops.`), TIME_LIMIT_MS)
      } else if (m.type === "result" && m.result) {
        done()
        resolve({ ...m.result, ms: Math.round(performance.now() - started) })
      } else if (m.type === "crash") {
        done()
        reject(new Error(m.message || "Python stopped unexpectedly."))
      }
    }
    w.addEventListener("message", onMessage)
    w.addEventListener("error", onError)
    timer = window.setTimeout(() => fail("Python took too long to load. Check your internet connection and try again."), LOAD_LIMIT_MS)
    w.postMessage({ id, code, project: opts.project })
  })
}

/** A friendlier line for imports the browser can't provide (PyTorch and other native packages). */
export function missingPackage(result: RunResult): string | null {
  const m = /No module named '([\w.]+)'/.exec(result.error ?? "")
  if (!m) return null
  const pkg = m[1].split(".")[0]
  return pkg === "torch" || pkg === "torchvision" || pkg === "tensorflow"
    ? `${pkg} can't run in the browser. Work through this exercise on your computer (pip install ${pkg}), then paste your finished code here to submit.`
    : `The package "${pkg}" isn't available in the browser runner.`
}
