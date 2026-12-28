#!/usr/bin/env bash
# Force-cancel the merge queue runs of ci.yml whose merge group no longer exists.
#
# The queue deletes a merge group's branch when it replaces or removes the
# group, but GitHub lets the group's run finish. A run with no branch cannot
# merge, so its jobs only hold runners (docs/CI_RUNBOOK.md, "A replaced merge
# group stops its run").
#
# This script never fails its job. It cancels nothing when a call fails, when
# this run is not a merge group, or when the branch list does not hold this
# run's own branch. It leaves every run that started after this one.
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
own_run="${GITHUB_RUN_ID:-}"
[[ "$own" == "$prefix"* && "$own_run" =~ ^[0-9]+$ ]] || give_up "this run is not a merge group."

# Read the runs first and the branches second. A merge group's branch exists
# before its run starts, so a branch missing from the later list was deleted.
# The unfinished runs are among the latest 100.
runs="$(gh api "repos/$repo/actions/workflows/ci.yml/runs?event=merge_group&per_page=100" \
  --jq '.workflow_runs[] | select(.status != "completed") | [.id, .head_branch] | @tsv')" ||
  give_up "the run list failed."

live="$(gh api --paginate "repos/$repo/git/matching-refs/heads/$prefix" \
  --jq '.[].ref | ltrimstr("refs/heads/")')" || give_up "the branch list failed."
live=$'\n'"$live"$'\n'

[[ "$live" == *$'\n'"$own"$'\n'* ]] ||
  give_up "the branch list does not hold this run's branch."

while IFS=$'\t' read -r id branch; do
  # The branch list is proved current only up to this run's own branch.
  [[ "$id" =~ ^[0-9]+$ ]] && [ "$id" -lt "$own_run" ] || continue
  [[ "$branch" == "$prefix"* ]] || continue
  [[ "$live" == *$'\n'"$branch"$'\n'* ]] && continue
  if [ -n "${DRY_RUN:-}" ]; then
    echo "Would cancel run $id: $branch no longer exists."
  # A plain cancel leaves the required checks of the run to wait for runners
  # and report on a commit that no branch holds.
  elif gh api -X POST "repos/$repo/actions/runs/$id/force-cancel" --silent 2> /dev/null ||
    gh api -X POST "repos/$repo/actions/runs/$id/cancel" --silent 2> /dev/null; then
    echo "Cancelled run $id: $branch no longer exists."
  else
    echo "Run $id had ended or could not be cancelled."
  fi
done <<< "$runs"
exit 0
