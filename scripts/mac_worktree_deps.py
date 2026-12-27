#!/usr/bin/python3 -I
"""Give new linked worktrees a private APFS copy of a clean Pubmax install.

Opt in by copying this executable from a trusted checkout to the clone's
unused post-checkout hook. Worktree managers that bypass hooks can run the
same installed copy without arguments in the new root before the agent starts.
The first matching checkout runs npm ci. Remove the hook to stop the setup.
"""

import ctypes
import fcntl
import os
from pathlib import Path
import subprocess
import sys


ALLOWLIST = "scripts/ci/install-script-allowlist.mjs"
CHECK = "scripts/check_node_modules_fresh.mjs"
INPUTS = ("package.json", "package-lock.json", ".npmrc", ALLOWLIST, CHECK)
INSTALL = "Run npm ci --prefer-offline and then node " + ALLOWLIST


def output(*args, cwd=None):
    return subprocess.check_output(args, cwd=cwd, text=True).strip()


def matches(cache, inputs, runtime):
    ready = cache / "ready"
    return (
        ready.is_file()
        and ready.read_text() == runtime
        and (cache / "node_modules/.package-lock.json").is_file()
        and all(
            (cache / name).is_file() and (cache / name).read_bytes() == data
            for name, data in inputs.items()
        )
    )


def prepare(cache, inputs, runtime):
    # Only execute install code that matches a single revision of origin/main.
    main = output("git", "rev-parse", "--verify", "refs/remotes/origin/main")
    for name, data in inputs.items():
        if subprocess.check_output(["git", "cat-file", "blob", f"{main}:{name}"]) != data:
            print(f"Pubmax: {name} differs from origin/main. {INSTALL}", file=sys.stderr)
            return False

    ready = cache / "ready"
    ready.unlink(missing_ok=True)
    for name, data in inputs.items():
        path = cache / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(data)
    subprocess.run(
        ["npm", "ci", "--ignore-scripts", "--include=dev", "--prefer-offline", "--no-fund", "--no-audit"],
        cwd=cache, check=True,
    )
    subprocess.run(["node", ALLOWLIST], cwd=cache, check=True)
    subprocess.run(["node", CHECK], cwd=cache, check=True)
    ready.write_text(runtime)
    return True


def setup():
    if sys.platform != "darwin" or not Path(".git").is_file() or os.path.lexists("node_modules"):
        return
    if not all(Path(name).is_file() and Path(name).resolve() == Path.cwd() / name for name in INPUTS):
        return
    common = Path(output("git", "rev-parse", "--path-format=absolute", "--git-common-dir"))
    cache = common / "pubmax-mac-deps"
    cache.mkdir(mode=0o700, exist_ok=True)
    inputs = {name: Path(name).read_bytes() for name in INPUTS}
    node = output("node", "-p", "process.version + ' ' + process.arch", cwd=common)
    runtime = node + " " + output("npm", "--version", cwd=common)

    with (cache / "lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_SH)
        if not matches(cache, inputs, runtime):
            # Another checkout may have finished the install while we waited.
            fcntl.flock(lock, fcntl.LOCK_EX)
            if not matches(cache, inputs, runtime) and not prepare(cache, inputs, runtime):
                return
        if os.path.lexists("node_modules"):
            return
        # clonefile atomically creates the directory and refuses an existing target.
        libc = ctypes.CDLL(None, use_errno=True)
        if libc.clonefile(os.fsencode(cache / "node_modules"), b"node_modules", 0):
            error = ctypes.get_errno()
            raise OSError(error, os.strerror(error))
        print("Pubmax: copied verified dependencies into this worktree.")


if __name__ == "__main__":
    # Git passes a null previous object ID for the initial checkout.
    direct = len(sys.argv) == 1
    if direct or (len(sys.argv) == 4 and sys.argv[3] == "1" and set(sys.argv[1]) == {"0"}):
        try:
            setup()
        except (OSError, subprocess.CalledProcessError) as error:
            print(f"Pubmax: {error}\n{INSTALL}", file=sys.stderr)
            if direct:
                sys.exit(1)
