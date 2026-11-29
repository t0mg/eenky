/**
 * pyodideWorker.js
 * Runs pure-Python converter scripts inside a sandboxed Pyodide (WASM) runtime
 * in a Node worker_threads Worker so Electron's main thread never blocks.
 *
 * Only two directories are mounted via NODEFS:
 *   /work      -> isolated temporary copy of the converter repository
 *   /materials -> recipe's downloaded source materials
 *
 * Includes an in-process subprocess.run -> runpy.run_path shim so orchestrator
 * scripts (like Lone Wolf's tools/build.py) run unmodified inside WASM.
 */

const fs = require('fs');
const { parentPort } = require('worker_threads');
const { loadPyodide } = require('pyodide');

let pyodideInstance = null;
let mountedWork = false;
let mountedMaterials = false;

async function ensurePyodide(logFn) {
    if (pyodideInstance) return pyodideInstance;
    logFn('Initializing embedded Python (Pyodide WASM)...');
    const t0 = Date.now();
    pyodideInstance = await loadPyodide();
    const pyVer = pyodideInstance.runPython('import sys; sys.version.split()[0]');
    logFn(`Python ${pyVer} ready (${((Date.now() - t0) / 1000).toFixed(1)}s)`);
    return pyodideInstance;
}

function safeUnmount(FS, mountPoint) {
    try {
        FS.unmount(mountPoint);
    } catch (_) {
        // Ignore if not mounted
    }
}

parentPort.on('message', async (msg) => {
    if (!msg || msg.type !== 'run') return;

    const { id, workDir, materialsDir, entrypoint, args = [], env = {}, packages = [] } = msg;
    const sendLog = (text) => {
        if (!text) return;
        const trimmed = String(text).trimEnd();
        if (trimmed) {
            parentPort.postMessage({ type: 'log', id, text: trimmed });
        }
    };

    try {
        const pyodide = await ensurePyodide(sendLog);

        if (Array.isArray(packages) && packages.length > 0) {
            sendLog(`Loading Python packages: ${packages.join(', ')}...`);
            await pyodide.loadPackage(packages);
        }

        pyodide.setStdout({ batched: (line) => sendLog(line) });
        pyodide.setStderr({ batched: (line) => sendLog(line) });

        // Reset mounts cleanly for this run
        if (mountedWork) {
            safeUnmount(pyodide.FS, '/work');
            mountedWork = false;
        }
        if (mountedMaterials) {
            safeUnmount(pyodide.FS, '/materials');
            mountedMaterials = false;
        }

        const realWorkDir = fs.realpathSync(workDir);
        pyodide.FS.mkdirTree('/work');
        pyodide.FS.mount(pyodide.FS.filesystems.NODEFS, { root: realWorkDir }, '/work');
        mountedWork = true;

        if (materialsDir) {
            const realMaterialsDir = fs.realpathSync(materialsDir);
            pyodide.FS.mkdirTree('/materials');
            pyodide.FS.mount(pyodide.FS.filesystems.NODEFS, { root: realMaterialsDir }, '/materials');
            mountedMaterials = true;
        }

        const resolvedEnv = {};
        for (const [k, v] of Object.entries(env)) {
            resolvedEnv[k] = String(v)
                .replace(/\{materialsDir\}/g, '/materials')
                .replace(/\{workDir\}/g, '/work');
        }

        pyodide.globals.set('_eenky_entrypoint', `/work/${entrypoint.replace(/^\/+/, '')}`);
        pyodide.globals.set('_eenky_args', pyodide.toPy(args.map(String)));
        pyodide.globals.set('_eenky_env', pyodide.toPy(resolvedEnv));

        const exitCode = await pyodide.runPythonAsync(`
import os, sys, runpy, subprocess, types

_prev_env = dict(os.environ)
for _k, _v in _eenky_env.items():
    os.environ[_k] = _v

os.chdir("/work")

def _inproc_run(cmd, cwd=None, **kwargs):
    if not cmd:
        return types.SimpleNamespace(returncode=1)
    script = str(cmd[1]) if str(cmd[0]) == sys.executable else str(cmd[0])
    argv = [script] + [str(a) for a in cmd[2:]]
    old_argv = sys.argv[:]
    old_cwd = os.getcwd()
    old_path = sys.path[:]
    script_dir = os.path.dirname(os.path.abspath(script))
    rc = 0
    try:
        if cwd:
            os.chdir(str(cwd))
        sys.argv = argv
        sys.path = [script_dir] + [p for p in old_path if p != script_dir]
        runpy.run_path(script, run_name="__main__")
    except SystemExit as e:
        code = e.code
        rc = 0 if code is None else (int(code) if isinstance(code, int) else 1)
    finally:
        sys.argv = old_argv
        sys.path = old_path
        os.chdir(old_cwd)
    return types.SimpleNamespace(returncode=rc)

_orig_subprocess_run = subprocess.run
subprocess.run = _inproc_run

_old_argv = sys.argv[:]
_old_path = sys.path[:]
_entry_dir = os.path.dirname(os.path.abspath(_eenky_entrypoint))
_rc = 0
try:
    sys.argv = [_eenky_entrypoint] + list(_eenky_args)
    sys.path = [_entry_dir] + [p for p in _old_path if p != _entry_dir]
    runpy.run_path(_eenky_entrypoint, run_name="__main__")
except SystemExit as e:
    _rc = 0 if e.code is None else (int(e.code) if isinstance(e.code, int) else 1)
finally:
    subprocess.run = _orig_subprocess_run
    sys.argv = _old_argv
    sys.path = _old_path
    os.environ.clear()
    os.environ.update(_prev_env)

_rc
`);

        // Unmount immediately so the host can safely delete/move temp directories
        safeUnmount(pyodide.FS, '/work');
        mountedWork = false;
        if (mountedMaterials) {
            safeUnmount(pyodide.FS, '/materials');
            mountedMaterials = false;
        }

        parentPort.postMessage({ type: 'done', id, exitCode: Number(exitCode) || 0 });
    } catch (err) {
        if (pyodideInstance) {
            if (mountedWork) {
                safeUnmount(pyodideInstance.FS, '/work');
                mountedWork = false;
            }
            if (mountedMaterials) {
                safeUnmount(pyodideInstance.FS, '/materials');
                mountedMaterials = false;
            }
        }
        parentPort.postMessage({
            type: 'error',
            id,
            error: err && err.message ? err.message : String(err)
        });
    }
});
