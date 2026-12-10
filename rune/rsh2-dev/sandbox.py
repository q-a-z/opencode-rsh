"""Open Rune only against an explicitly provisioned rsh2 development backend."""
import argparse
import base64
import json
from pathlib import Path
import re
import subprocess
import tempfile
from urllib.request import Request, urlopen

RUNE = Path(__file__).resolve().parents[1]
DEFAULT_APP = "/Applications/OpenCode RSH.app/Contents/MacOS/opencode-rsh-desktop"


def origin(root):
    log = (root / "backend.log").read_text()
    address = re.findall(r"^server listening on (http://127\.0\.0\.1:(\d+))$", log, re.M)
    if not address or int(address[-1][1]) < 49152:
        raise RuntimeError("The scratch backend must advertise an ephemeral loopback port")
    return address[-1][0]


def api(root, path, method="GET", body=None):
    token = base64.b64encode(b"opencode:" + (root / "password").read_bytes()).decode()
    data = None if body is None else json.dumps(body).encode()
    header = {"Authorization": f"Basic {token}", "Content-Type": "application/json"}
    with urlopen(Request(origin(root) + path, data=data, headers=header, method=method), timeout=12) as res:
        value = res.read()
        return json.loads(value) if value else None


def environment(root, profile):
    paths = {}
    for key in ("config", "cache", "data", "state"):
        path = profile / key
        path.mkdir(parents=True, exist_ok=True)
        paths["XDG_" + key.upper() + "_HOME"] = str(path)
    return {
        **paths,
        "PATH": "/usr/bin:/bin:/usr/sbin:/sbin",
        "RUNE_DIRS_ROOT": str(profile),
        "OPENCODE_RUNE_HOME": str(profile),
        "OPENCODE_SERVER_PASSWORD": (root / "password").read_text(),
        "OPENCODE_RUNE_OTEL": "0",
        "RUNE_PERF": "0",
        "OPENCODE_RUNE_HOLD_UPDATER_DORMANT": "1",
        "OPENCODE_BROWSER_MOCK_KEYCHAIN": "1",
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("root", type=Path)
    parser.add_argument("--exe", default=DEFAULT_APP)
    parser.add_argument("--profile", type=Path)
    parser.add_argument("--session")
    parser.add_argument("--at", help="Snapshot time for headless scripts")
    parser.add_argument("--tree", type=Path)
    parser.add_argument("--script", type=Path)
    parser.add_argument("--snap", type=Path)
    args = parser.parse_args()
    root = args.root.resolve()
    # Verify the rsh2 fork's contract before opening the client.
    prompts = api(root, "/api/experimental/prompt")
    if not isinstance(prompts, list) or not any(p.get("id") == "system" for p in prompts):
        raise RuntimeError("The server has no rsh2 prompt registry")
    profile = (args.profile or Path(tempfile.mkdtemp(prefix="rune-rsh2-", dir=root))).resolve()
    if not profile.is_relative_to(root):
        raise ValueError("The Rune profile must remain inside the scratch backend root")
    command = [args.exe, "--server", origin(root), "--size", "1280x820"]
    if args.session:
        command += ["--session", args.session]
    if args.tree:
        command += ["--live", "--tree", str(args.tree)]
    if args.at:
        command += ["--at", args.at]
    if args.snap:
        command += ["--snap", str(args.snap)]
    if args.script:
        command += ["--realtime", "--harness-writes", "--script", str(args.script)]
    print(f"Rune profile: {profile}", flush=True)
    subprocess.run(command, env=environment(root, profile), cwd=root/"project", check=True)


if __name__ == "__main__":
    main()
