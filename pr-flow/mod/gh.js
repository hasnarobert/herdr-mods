// Every call here only reads, with two exceptions you start yourself: `comment`, when you send a
// comment on a diff line, and `merge`, when the `merge` prop is set and you press the button twice.
// (Local: `merge` also runs from the merge button's Confirm, with `--admin` only when you ticked
// "bypass rules".)
// `exec` is the app's: (command, args, options) => Promise<{code, stdout, stderr}>.
const PR_FIELDS = [
  'number', 'title', 'body', 'url', 'state', 'isDraft', 'headRefName', 'headRefOid', 'baseRefName',
  'statusCheckRollup', 'reviewDecision', 'latestReviews', 'mergeStateStatus', 'mergeable',
  'additions', 'deletions', 'changedFiles', 'files', 'createdAt', 'mergedAt', 'closedAt', 'updatedAt', 'mergeCommit',
].join(',');

const THREADS_QUERY = `query($owner:String!,$name:String!,$number:Int!){repository(owner:$owner,name:$name){mergeCommitAllowed squashMergeAllowed rebaseMergeAllowed viewerDefaultMergeMethod pullRequest(number:$number){
  viewerCanUpdateBranch viewerCanMergeAsAdmin
  reviewThreads(first:100){nodes{isResolved isOutdated path line diffSide comments(first:20){nodes{author{login} body}}}}
  commits(last:1){totalCount nodes{commit{committedDate}}}
  closingIssuesReferences(first:10){nodes{number title state stateReason url repository{nameWithOwner}}}
  latestReviews(first:20){nodes{author{login} commit{oid} submittedAt}}
  reviewRequests(first:20){nodes{requestedReviewer{__typename ... on Bot{login} ... on User{login} ... on Team{slug}}}}
}}}`;

export const MERGE_METHODS = ['squash', 'merge', 'rebase'];
// Rule types that never stop a pull request from merging (canBypass needn't ask about them).
const NON_BLOCKING_RULES = new Set(['creation', 'deletion', 'non_fast_forward', 'copilot_code_review']);

export function parsePrUrl(url) {
  const m = /^https:\/\/github\.com\/([^/\s]+)\/([^/\s]+)\/pull\/(\d+)/.exec(String(url));
  return m ? { owner: m[1], name: m[2], repo: `${m[1]}/${m[2]}`, number: Number(m[3]), url: `https://github.com/${m[1]}/${m[2]}/pull/${m[3]}` } : null;
}

export function parseRemote(remote) {
  const m = /github\.com[:/]([^/\s]+)\/([^/\s]+?)(?:\.git)?\/?$/.exec(String(remote).trim());
  return m ? `${m[1]}/${m[2]}` : null;
}

// `gh run view --log-failed` prefixes every line with job, step and timestamp.
export function cleanRunLog(log) {
  return String(log)
    .split('\n')
    .map((line) => line.replace(/^[^\t]*\t[^\t]*\t﻿?\d{4}-\d{2}-\d{2}T[\d:.]+Z ?/, ''))
    .filter((line) => !/^##\[(group|endgroup)\]/.test(line))
    .map((line) => line.replace(/^##\[[a-z]+\]/, ''))
    .join('\n');
}

export function runIdFromUrl(url) {
  const m = /\/actions\/runs\/(\d+)/.exec(url ?? '');
  return m ? m[1] : null;
}

export function createGh(exec) {
  const run = async (args) => {
    const r = await exec('gh', args);
    if (r.code !== 0) throw new Error(String(r.stderr).trim() || `gh ${args[0]} failed`);
    return String(r.stdout);
  };
  const json = async (args) => JSON.parse(await run(args));
  return {
    // Open PRs only: an agent sitting on `main` would otherwise pick up an old merged PR.
    discover: async (repo, branch) => (await json(['pr', 'list', '-R', repo, '--head', branch, '--state', 'open', '--limit', '1', '--json', 'url']))[0]?.url ?? null,
    // Every open PR you authored, for the `mine` prop.
    mine: async () => (await json(['search', 'prs', '--author', '@me', '--state', 'open', '--limit', '100', '--json', 'url'])).map((p) => p.url),
    // Local change: your open PRs in one repo, with their branches.
    mineIn: (repo) => json(['pr', 'list', '-R', repo, '--author', '@me', '--state', 'open', '--limit', '50', '--json', 'url,headRefName']),
    fetchPr: (url) => json(['pr', 'view', url, '--json', PR_FIELDS]),
    fetchThreads: async (url) => {
      const p = parsePrUrl(url);
      const data = await json(['api', 'graphql', '-f', `query=${THREADS_QUERY}`, '-F', `owner=${p.owner}`, '-F', `name=${p.name}`, '-F', `number=${p.number}`]);
      const pull = data.data.repository.pullRequest;
      return {
        threads: pull.reviewThreads.nodes, issues: pull.closingIssuesReferences?.nodes ?? [], headCommittedAt: pull.commits.nodes[0]?.commit.committedDate ?? null,
        // Local change: the commit each latest review was on, and pending review requests (bots too).
        reviewMeta: { reviews: pull.latestReviews?.nodes ?? [], requests: pull.reviewRequests?.nodes ?? [] },
        // Local change: the ways this repo allows merging, GitHub's default way for you, the commit count.
        repoMeta: (({ mergeCommitAllowed: merge, squashMergeAllowed: squash, rebaseMergeAllowed: rebase, viewerDefaultMergeMethod }) =>
          ({ merge, squash, rebase, default: viewerDefaultMergeMethod ?? null, commits: pull.commits.totalCount ?? null }))(data.data.repository),
        // Local change (2026-11-11): GitHub's own Update branch condition: the branch is behind its
        // base and you may update it. The merge state ("BEHIND") hides it while a check runs.
        canUpdateBranch: pull.viewerCanUpdateBranch ?? null,
        // Local change: GitHub's "you may bypass branch protection" (it doesn't count rulesets: canBypass).
        canMergeAsAdmin: pull.viewerCanMergeAsAdmin ?? null,
      };
    },
    fetchRuns: async (repo, sha) => (await json(['api', `repos/${repo}/actions/runs?head_sha=${sha}&per_page=50`])).workflow_runs.map((r) => ({
      id: r.id, name: r.name ?? r.display_title ?? 'workflow', status: r.status, conclusion: r.conclusion, url: r.html_url, updatedAt: r.updated_at,
    })),
    fetchJobs: async (repo, runId) => (await json(['api', `repos/${repo}/actions/runs/${runId}/jobs?per_page=50`])).jobs.map((j) => ({
      id: j.id, name: j.name, status: j.status, conclusion: j.conclusion, steps: (j.steps ?? []).map((x) => ({ number: x.number, name: x.name, status: x.status, conclusion: x.conclusion })),
    })),
    fetchIssue: (url) => json(['issue', 'view', url, '--json', 'number,title,state,stateReason,body,author,labels,comments,url,createdAt']),
    fetchDiff: (url) => run(['pr', 'diff', url, '--color', 'never']),
    fetchHead: async (url) => (await json(['pr', 'view', url, '--json', 'headRefOid'])).headRefOid,
    // A review comment on one line of the diff. -f keeps the text literal.
    comment: async (url, { commitId, path, line, side, body }) => {
      const p = parsePrUrl(url);
      await run(['api', '-X', 'POST', `repos/${p.repo}/pulls/${p.number}/comments`, '-f', `body=${body}`, '-f', `commit_id=${commitId}`, '-f', `path=${path}`, '-F', `line=${line}`, '-f', `side=${side}`]);
    },
    failedLog: async (repo, runId) => cleanRunLog(await run(['run', 'view', runId, '-R', repo, '--log-failed'])),
    // Merges exactly the commit that was shown: if something was pushed since, gh refuses.
    // `admin` (local change): bypass the rules that aren't met, as GitHub's "bypass rules" box does.
    merge: async (url, method, headSha, { admin = false } = {}) => {
      if (!MERGE_METHODS.includes(method)) throw new Error(`unknown merge method: ${method}`);
      await run(['pr', 'merge', url, `--${method}`, '--match-head-commit', headSha, ...(admin ? ['--admin'] : [])]);
    },
    // Local change (2026-11-11): whether you may merge into `base` without its requirements being
    // met, as GitHub's UI decides when it offers "Merge without waiting for requirements to be met
    // (bypass rules)": every ruleset with a rule that can block a merge lets you bypass it (always,
    // or on pull requests), and classic branch protection is absent or leaves admins out. GitHub's
    // viewerCanMergeAsAdmin stays false when the bypass comes from a ruleset, hence this.
    canBypass: async (repo, base) => {
      const rules = await json(['api', `repos/${repo}/rules/branches/${base}?per_page=100`]);
      const ids = [...new Set(rules.filter((r) => !NON_BLOCKING_RULES.has(r.type)).map((r) => r.ruleset_id))];
      for (const id of ids) {
        const ruleset = await json(['api', `repos/${repo}/rulesets/${id}`]);
        if (!['always', 'pull_requests_only'].includes(ruleset.current_user_can_bypass)) return false;
      }
      try {
        return (await json(['api', `repos/${repo}/branches/${base}/protection`])).enforce_admins?.enabled === false;
      } catch (error) {
        return /Branch not protected/i.test(error.message); // otherwise you can't read it: not an admin
      }
    },
    // Local change: ask Copilot to review again (or for the first time). Runs only when you press it.
    requestCopilot: (url) => run(['pr', 'edit', url, '--add-reviewer', '@copilot']),
    authOk: async () => (await exec('gh', ['auth', 'status'])).code === 0,
  };
}
