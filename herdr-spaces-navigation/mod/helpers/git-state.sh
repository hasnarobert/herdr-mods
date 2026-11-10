#!/bin/sh
# Prints the git state of a folder for an agent card (cards/git.js parseGitState reads it), and
# exits. Reads only: no fetch, no optional locks (an index refresh would wake the sidebar's watch).
#
#   git status --porcelain=v2 --branch
#   @top <work tree>            @common <git common dir>    (they differ in a worktree)
#   @op <rebase|merge|cherry-pick|revert> [branch being rebased]
#   @remote <origin url>        @default <branch origin/HEAD points at>
#   @merged                     the upstream is gone and HEAD is in the default branch
#
# Usage: git-state.sh <folder>. Run as `sh -c "$(cat git-state.sh)" sh <folder>` on another machine.
# Exit: 0 = printed, 1 = not a git repository (or no such folder).

cd "$1" 2>/dev/null || exit 1
git --no-optional-locks -c core.fsmonitor=false status --porcelain=v2 --branch 2>/dev/null || exit 1
top=$(git rev-parse --show-toplevel 2>/dev/null)
common=$(git rev-parse --path-format=absolute --git-common-dir 2>/dev/null)
dir=$(git rev-parse --path-format=absolute --git-dir 2>/dev/null)
echo "@top $top"
echo "@common $common"

branch_of() { sed 's#^refs/heads/##' "$1" 2>/dev/null; }
if [ -d "$dir/rebase-merge" ]; then echo "@op rebase $(branch_of "$dir/rebase-merge/head-name")"
elif [ -d "$dir/rebase-apply" ]; then echo "@op rebase $(branch_of "$dir/rebase-apply/head-name")"
elif [ -f "$dir/MERGE_HEAD" ]; then echo "@op merge"
elif [ -f "$dir/CHERRY_PICK_HEAD" ]; then echo "@op cherry-pick"
elif [ -f "$dir/REVERT_HEAD" ]; then echo "@op revert"
fi

remote=$(git config --get remote.origin.url 2>/dev/null) && echo "@remote $remote"
default=$(git symbolic-ref --quiet --short refs/remotes/origin/HEAD 2>/dev/null) && default=${default#origin/} && echo "@default $default"

# Merged: the branch had an upstream, it's gone now (deleted after the merge), and HEAD is in
# the default branch. A branch that never had an upstream is never called merged here.
branch=$(git symbolic-ref --quiet --short HEAD 2>/dev/null)
if [ -n "$branch" ] && [ -n "$default" ] && [ "$branch" != "$default" ] \
  && git config --get "branch.$branch.merge" >/dev/null 2>&1 \
  && ! git rev-parse --verify --quiet '@{upstream}' >/dev/null 2>&1 \
  && git merge-base --is-ancestor HEAD "refs/remotes/origin/$default" 2>/dev/null; then
  echo "@merged"
fi
exit 0
