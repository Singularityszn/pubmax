#!/usr/bin/env bash
# Cancel the merge queue runs of ci.yml whose merge group no longer exists.
#
# The queue deletes a merge group's branch when it replaces or removes the
# group, but GitHub lets the group's run finish. A run with no branch cannot
# merge, so its jobs only hold runners (docs/CI_RUNBOOK.md, "A replaced merge
# group stops its run").
#
# This script never fails its job. When a call fails, or the branch list does
# not hold this run's own branch, it cancels nothing.
#
# DRY_RUN=1 prints the runs it would cancel.
set -uo pipefail

repo="${GITHUB_REPOSITORY:?}"
prefix="gh-readonly-queue/"

give_up() {
  echo "::warning::Replaced merge queue runs were not checked: $1"
  exit 0
}

own="${GITHUB_REF_NAME:-}"
[[ "$own" == "$prefix"* ]] || give_up "this run is not a merge group."

# Read the runs first and the branches second. A merge group's branch exists
# before its run starts, so a branch missing from the later list was deleted.
runs="$(
  for status in in_progress queued; do
    gh api --paginate "repos/$repo/actions/workflows/ci.yml/runs?event=merge_group&status=$status&per_page=100" \
      --jq '.workflow_runs[] | [.id, .head_branch] | @tsv' || exit 1
  done
)" || give_up "the run list failed."

live="$(gh api --paginate "repos/$repo/git/matching-refs/heads/$prefix" \
  --jq '.[].ref | ltrimstr("refs/heads/")')" || give_up "the branch list failed."

grep -Fxq -- "$own" <<< "$live" ||
  give_up "the branch list does not hold this run's branch."

while IFS=$'\t' read -r id branch; do
  [ -n "$id" ] && [ "$id" != "${GITHUB_RUN_ID:-}" ] || continue
  [[ "$branch" == "$prefix"* ]] || continue
  grep -Fxq -- "$branch" <<< "$live" && continue
  if [ -n "${DRY_RUN:-}" ]; then
    echo "Would cancel run $id: $branch no longer exists."
  elif gh run cancel "$id" --repo "$repo" > /dev/null 2>&1; then
    echo "Cancelled run $id: $branch no longer exists."
  else
    echo "Run $id had ended or could not be cancelled."
  fi
done <<< "$runs"
exit 0
