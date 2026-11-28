/// <reference lib="webworker" />
// Runs a student's Python in this worker with Pyodide (CPython compiled to WebAssembly), away from the page.
// Pinned version; packages (numpy, matplotlib, pandas, scikit-learn) load on demand from the same CDN.
const PYODIDE = "https://cdn.jsdelivr.net/pyodide/v0.26.4/full/"

/**
 * Runs the code the way `python assignment.py` would for these exercises: every (name, fn) in CHECKS is called and
 * reported as ok / todo (NotImplementedError) / fail (AssertionError) / error, then project() runs if asked.
 * A file without CHECKS just runs as a script. Matplotlib figures come back as PNGs.
 */
const HARNESS = `
import sys, io, os, json, base64, traceback
os.environ["MPLBACKEND"] = "AGG"

def __qlms_run(code, run_project):
    out = io.StringIO()
    saved = sys.stdout, sys.stderr
    sys.stdout = sys.stderr = out
    has_checks = "CHECKS" in code
    ns = {"__name__": "__qlms__" if has_checks else "__main__", "__file__": "solution.py"}
    checks, error = [], None
    try:
        exec(compile(code, "solution.py", "exec"), ns)
        for name, fn in (ns.get("CHECKS") or []):
            try:
                fn()
                checks.append({"name": name, "status": "ok"})
            except NotImplementedError as e:
                checks.append({"name": name, "status": "todo", "message": str(e) or "Not done yet"})
            except AssertionError as e:
                checks.append({"name": name, "status": "fail", "message": str(e) or "Wrong answer"})
            except Exception as e:
                checks.append({"name": name, "status": "error", "message": f"{type(e).__name__}: {e}"})
        if run_project and has_checks and callable(ns.get("project")):
            print("Mini project")
            print("-" * 60)
            try:
                ns["project"]()
            except NotImplementedError as e:
                print(f"Not finished yet: {e}")
            except Exception:
                print(traceback.format_exc(limit=-3))
    except BaseException:
        error = traceback.format_exc(limit=-6)
    finally:
        sys.stdout, sys.stderr = saved
    figures = []
    plt = sys.modules.get("matplotlib.pyplot")
    if plt is not None:
        for n in plt.get_fignums()[:8]:
            buf = io.BytesIO()
            plt.figure(n).savefig(buf, format="png", dpi=90, bbox_inches="tight")
            figures.append(base64.b64encode(buf.getvalue()).decode())
        plt.close("all")
    return json.dumps({"checks": checks, "output": out.getvalue()[-50000:], "error": error, "figures": figures})
`

type Pyodide = {
  runPython(code: string): unknown
  runPythonAsync(code: string): Promise<unknown>
  loadPackagesFromImports(code: string, options?: { messageCallback?: (m: string) => void }): Promise<unknown>
  globals: { set(name: string, value: unknown): void }
}

const post = (message: unknown) => (self as unknown as DedicatedWorkerGlobalScope).postMessage(message)
let ready: Promise<Pyodide> | null = null

self.onmessage = async (event: MessageEvent<{ id: number; code: string; project: boolean }>) => {
  const { id, code, project } = event.data
  try {
    if (!ready) {
      post({ id, type: "status", text: "Starting Python (first run takes a few seconds)…" })
      ready = (async () => {
        const { loadPyodide } = (await import(/* @vite-ignore */ `${PYODIDE}pyodide.mjs`)) as { loadPyodide: (o: { indexURL: string }) => Promise<Pyodide> }
        const py = await loadPyodide({ indexURL: PYODIDE })
        py.runPython(HARNESS)
        return py
      })()
    }
    const py = await ready
    post({ id, type: "status", text: "Loading packages…" })
    await py.loadPackagesFromImports(code)
    post({ id, type: "started" })
    py.globals.set("__qlms_code", code)
    const json = (await py.runPythonAsync(`__qlms_run(__qlms_code, ${project ? "True" : "False"})`)) as string
    post({ id, type: "result", result: JSON.parse(json) })
  } catch (err) {
    ready = null
    post({ id, type: "crash", message: err instanceof Error ? err.message : String(err) })
  }
}
