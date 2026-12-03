# dsh-git-approval

A tiny Host-only DSH plugin: git and `gh` commands that can write, publish or
rewrite history require an approval before they run. Read-only queries
(`git status`, `log`, `diff`, `show`, …) pass straight through.

## How it works

It listens on the harness's `tools/pre-execute` waterfall and returns
`{ kind: 'ask', reason }` for matching bash commands. The harness then asks the
user; an approved command executes normally, a rejected one never runs. If the
session has no approval support, the harness turns `ask` into a denial.

Matched: `git add/commit/push/pull/fetch/merge/rebase/reset/checkout/switch/
restore/clean/rm/mv/tag/branch/remote/config/stash/submodule/worktree/…`,
`gh` subcommands other than `status`/`help`, including through `sudo`, `env`,
`&&` chains and `bash -c`.

Not matched: read-only git queries, or the word "git" inside a quoted string
(`echo "git commit"`).

## What the approval card says

The card is plain English, not a raw command dump. It names the repository
(parsed from `cd` or `git -C`), lists each git action in order, quotes the
commit message, and warns when an action is destructive:

```
Git add + commit + push — paper-studio
This will stage changes, then create a commit (“1.3.0: editor fixes”),
then push to the remote. Repository: paper-studio.
Approving runs the command once; rejecting changes nothing.
```

Risky actions (`reset --hard`, `clean`, `push --force`) add
“This can discard work and cannot be undone.” Read-only `git`/`gh` calls never
ask. The underlying command is still shown by the harness below the summary.

## Install

```sh
# Plugins page → Add → this folder, or:
# plugin_manager install_bundle /path/to/dsh-git-approval
```

Restart the Harness afterwards (Host plugins are cached for the process).

## Tests

```sh
npm test
```
