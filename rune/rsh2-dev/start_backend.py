"""Run the rsh2 backend as a foreground-mode service in its own scratch directory."""
import argparse
import os
from pathlib import Path
import secrets
import subprocess
import tempfile
import time

from sandbox import RUNE, api, origin


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--repo", type=Path, default=RUNE.parent / "gateway-composer")
    parser.add_argument("--bun", type=Path, default=Path.home() / ".bun/bin/bun")
    parser.add_argument("--scratch", type=Path, help="Reuse a stopped scratch backend's files")
    parser.add_argument("--memory-worker", type=Path)
    parser.add_argument("--memory-model", type=Path)
    args = parser.parse_args()
    if bool(args.memory_worker) != bool(args.memory_model):
        parser.error("--memory-worker and --memory-model must be supplied together")
    if args.scratch is None:
        root = Path(tempfile.mkdtemp(prefix="rsh2-rune-dev."))
        for name in ("home", "config", "cache", "data", "state", "tmp", "project"):
            (root / name).mkdir()
        password = secrets.token_urlsafe(27)
        descriptor = os.open(root / "password", os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        with os.fdopen(descriptor, "w") as file:
            file.write(password)
    else:
        root = args.scratch.resolve()
        if not root.name.startswith("rsh2-rune-dev.") or not root.is_relative_to(Path(tempfile.gettempdir()).resolve()) and not root.is_relative_to(Path("/tmp").resolve()):
            raise ValueError("Only a dedicated rsh2 scratch directory can be reused")
        if root.stat().st_uid != os.getuid() or root.stat().st_mode & 0o077:
            raise ValueError("The scratch directory must be private")
        pid = int((root / "backend.pid").read_text())
        try:
            os.kill(pid, 0)
        except ProcessLookupError:
            pass
        else:
            raise RuntimeError(f"The previous scratch process still exists (PID {pid})")
        password = (root / "password").read_text()
    env = {
        "PATH": f"{args.bun.resolve().parent}:/usr/bin:/bin:/usr/sbin:/sbin",
        "TMPDIR": str(root / "tmp"),
        "OPENCODE_TEST_HOME": str(root / "home"),
        "OPENCODE_CONFIG_DIR": str(root / "config"),
        "OPENCODE_DB": str(root / "data/opencode.sqlite"),
        "OPENCODE_CONFIG_PROJECT_DISABLE": "1",
        "OPENCODE_DISABLE_CLAUDE_CODE": "1",
        "OPENCODE_DISABLE_MODELS_FETCH": "1",
        "OPENCODE_PASSWORD": password,
        **{f"XDG_{name.upper()}_HOME": str(root / name) for name in ("config", "cache", "data", "state")},
    }
    if args.memory_worker:
        env["OPENCODE_RSH_MEMORY_BINARY"] = str(args.memory_worker.resolve(strict=True))
        env["OPENCODE_RSH_MEMORY_MODEL"] = str(args.memory_model.resolve(strict=True))
    command = [str(args.bun.resolve()), "--preload", "@opentui/solid/preload", "src/index.ts",
               "serve", "--hostname", "127.0.0.1", "--port", "0"]
    with (root / "backend.log").open("w") as log:
        process = subprocess.Popen(command, cwd=args.repo.resolve() / "packages/cli", env=env,
                                   stdin=subprocess.DEVNULL, stdout=log, stderr=log, start_new_session=True)
    (root / "backend.pid").write_text(f"{process.pid}\n")
    try:
        until = time.monotonic() + 20
        while time.monotonic() < until and process.poll() is None:
            try:
                prompts = api(root, "/api/experimental/prompt")
                if isinstance(prompts, list) and any(p["id"] == "system" for p in prompts):
                    print(root)
                    print(origin(root))
                    return
            except (OSError, ValueError, RuntimeError):
                time.sleep(0.1)
        raise RuntimeError(f"Scratch backend did not become ready; see {root / 'backend.log'}")
    except BaseException:
        if process.poll() is None:
            process.terminate()
            process.wait(timeout=5)
        raise


if __name__ == "__main__":
    main()
