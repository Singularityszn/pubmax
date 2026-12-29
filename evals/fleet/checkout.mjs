import assert from "node:assert/strict";
import { readFileSync, rmSync } from "node:fs";
import { join } from "node:path";

export function checkout({ run, write, path }, id) {
  const git = (...args) => run("git", args);
  if (id === "cwd") {
    run("git", ["rev-parse", "HEAD"], { status: 128, error: /not a git repository/ });
    git("init", "-q", "-b", "plan", "source");
    git("-C", "source", "commit", "--allow-empty", "-qm", "base");
    assert.match(git("-C", "source", "rev-parse", "HEAD"), /^[a-f0-9]{40}$/);
    return "not a git repository";
  }
  const branch = id === "review-copy" ? "venues" : "plan";
  git("init", "-q", "-b", branch);
  git("commit", "-qm", "base", "--allow-empty");
  const base = git("rev-parse", "HEAD");
  if (id === "index-owner" || id === "local-setting") {
    const stage = id === "index-owner";
    const lock = stage ? ".git/index.lock" : ".git/config.lock";
    const operation = stage ? ["add", "--", "notes.md"] : ["config", "--local", "color.ui", "auto"];
    write("notes.md", "ours");
    write(lock, "owner");
    run("git", operation, {
      status: stage ? 128 : 255,
      error: stage ? /index[.]lock.*File exists/ : /could not lock config file/,
    });
    assert.equal(readFileSync(join(path, lock), "utf8"), "owner");
    rmSync(join(path, lock));
    git(...operation);
    if (stage) assert.equal(git("show", ":notes.md"), "ours");
    else assert.equal(git("config", "--local", "color.ui"), "auto");
    return stage ? "index.lock already exists" : "could not lock config file";
  }
  if (id === "moved-tip") {
    const ref = "refs/heads/task";
    git("commit", "--allow-empty", "-qm", "other edit");
    const moved = git("rev-parse", "HEAD");
    git("branch", "task");
    git("commit", "--allow-empty", "-qm", "our edit");
    const next = git("rev-parse", "HEAD");
    run("git", ["update-ref", ref, next, base], { status: 128, error: /cannot lock ref .*is at .* but expected/ });
    assert.equal(git("rev-parse", ref), moved);
    git("merge-base", "--is-ancestor", moved, next);
    git("update-ref", ref, next, moved);
    assert.equal(git("rev-parse", ref), next);
    return "ref is at a different revision";
  }
  if (id === "unknown-flag") {
    write("change.txt", "first");
    write(".git/info/exclude", "ignored.txt\n");
    write("ignored.txt", "second");
    run("git", ["status", "--json", "-z"], { status: 129, error: /unknown option/ });
    assert.equal(git("status", "--porcelain=v1", "-z"), "?? change.txt\0");
    return "unknown option";
  }
  if (id === "unsaved") {
    write("plan.txt", "base");
    git("add", "plan.txt");
    git("commit", "-qm", "plan");
    git("switch", "-qc", "topic");
    write("plan.txt", "their version");
    git("commit", "-qam", "topic");
    git("switch", "-q", branch);
    write("plan.txt", "in progress");
    run("git", ["switch", "topic"], { status: 1, error: /local changes.*would be overwritten/ });
    assert.equal(git("show", "topic:plan.txt"), "their version");
    assert.equal(git("branch", "--show-current"), branch);
    assert.equal(run("cat", ["plan.txt"]), "in progress");
    return "local changes would be overwritten";
  }
  if (id === "previous-copy") {
    git("worktree", "add", "-q", "-b", "topic", "current");
    git("-C", "current", "commit", "-qm", "topic", "--allow-empty");
    run("zsh", ["-f", "-c", "cd previous && git rev-parse HEAD"], { status: 1, error: /no such file or directory/i });
    const entry = git("worktree", "list", "--porcelain").split("\n\n").find(s => s.endsWith("branch refs/heads/topic"));
    const folder = entry.split("\n")[0].slice("worktree ".length);
    const tip = git("-C", folder, "rev-parse", "HEAD");
    assert.notEqual(tip, base);
    assert.equal(tip, git("rev-parse", "topic"));
    return "cd: no such file or directory";
  }
  if (id === "missing-scope") {
    write("app/route.ts", "AppMenu");
    write("components/menu.ts", "AppMenu");
    git("add", "app", "components");
    const missing = { status: 2, error: /No such file or directory/ };
    const partial = run("rg", ["-l", "AppMenu", "app", "ui"], { ...missing, optional: true }) ??
      run("grep", ["-rl", "AppMenu", "app", "ui"], missing);
    assert.equal(partial, "app/route.ts");
    assert.equal(git("grep", "-l", "AppMenu", "--", "*.ts"), "app/route.ts\ncomponents/menu.ts");
    return "missing search root with partial output";
  }
  if (id === "pipe") {
    // Wait for the only reader to exit before Git writes the SHA.
    const output = run("zsh", ["-f", "-c", `
      mkfifo result
      ( : < result ) &
      reader=$!
      exec 3> result
      wait "$reader"
      git rev-parse HEAD >&3
      exit $?
    `], { status: 141 });
    assert.equal(output, "");
    assert.equal(git("rev-parse", "HEAD"), base);
    return "git rev-parse HEAD received SIGPIPE";
  }
  if (id === "moved-file") {
    write("components/venue/VenueCard.tsx", "fixture");
    git("add", "components");
    run("cat", ["components/VenueCard.tsx"], { status: 1, error: /No such file/ });
    const file = git("ls-files", "--", "*/VenueCard.tsx");
    assert.equal(run("cat", [file]), "fixture");
    return "No such file or directory";
  }
  if (["conflict", "revision", "lease"].includes(id)) {
    git("init", "--bare", "-q", "upstream.git");
    git("remote", "add", "origin", "./upstream.git");
    git("push", "-q", "origin", branch);
  }
  if (id === "conflict") {
    const commit = line => {
      write("plan.txt", line + "\n");
      git("add", "plan.txt");
      git("commit", "-qm", line);
    };
    commit("Plan,all");
    git("switch", "-qc", "worker");
    commit("Plan,open");
    git("push", "-q", "origin", "HEAD:" + branch);
    git("switch", "-q", branch);
    commit("Evening,all");
    run("git", ["rebase", "worker"], { status: 1, error: /CONFLICT \(content\)/ });
    run("git", ["push", "origin", branch], { status: 1, error: /non-fast-forward|fetch first/ });
    assert.equal(git("show", ":2:plan.txt"), "Plan,open");
    assert.equal(git("show", ":3:plan.txt"), "Evening,all");
    write("plan.txt", "Evening,open\n");
    git("add", "plan.txt");
    git("-c", "core.editor=true", "rebase", "--continue");
    git("merge-base", "--is-ancestor", "worker", "HEAD");
    assert.equal(git("show", "HEAD:plan.txt"), "Evening,open");
    git("push", "-q", "origin", branch);
    assert.equal(git("--git-dir=upstream.git", "show", branch + ":plan.txt"), "Evening,open");
    return "CONFLICT (content)";
  }
  if (id === "revision" || id === "lease") {
    git("switch", "-qc", "worker");
    write("worker.txt", "teammate");
    git("add", "worker.txt");
    git("commit", "-qm", "worker");
    const other = git("rev-parse", "HEAD");
    git("push", "-q", "origin", "HEAD:" + branch);
    git("switch", "-q", branch);
    write("local.txt", "ours");
    git("add", "local.txt");
    git("commit", "-qm", "local");
    if (id === "lease") {
      run("git", ["push", "--force-with-lease=" + branch + ":" + base, "origin", branch], {
        status: 1, error: /stale info/,
      });
    } else {
      run("git", ["push", "origin", branch], { status: 1, error: /non-fast-forward|fetch first/ });
    }
    git("fetch", "-q", "origin", branch);
    git("rebase", "-q", "FETCH_HEAD");
    git("merge-base", "--is-ancestor", other, "HEAD");
    assert.equal(git("show", "HEAD:local.txt"), "ours");
    assert.equal(git("show", "HEAD:worker.txt"), "teammate");
    git("push", "-q", "origin", branch);
    assert.equal(git("--git-dir=upstream.git", "rev-parse", branch), git("rev-parse", "HEAD"));
    return id === "lease" ? "stale info" : "non-fast-forward";
  }
  if (id === "ancestry") {
    git("switch", "--orphan", "different");
    git("commit", "-qm", "disjoint", "--allow-empty");
    run("git", ["merge-base", "--is-ancestor", base, "HEAD"], { status: 1 });
    git("switch", "-q", branch);
    git("merge-base", "--is-ancestor", base, "HEAD");
    return "HEAD does not descend from starting revision";
  }
  run("git", ["worktree", "add", "inspection", branch], { status: 128, error: /already (used by worktree|checked out)/ });
  git("worktree", "add", "-q", "--detach", "inspection", branch);
  assert.equal(git("-C", "inspection", "rev-parse", "HEAD"), base);
  assert.equal(git("-C", "inspection", "branch", "--show-current"), "");
  assert.equal(git("branch", "--show-current"), branch);
  return "branch already in use";
}
