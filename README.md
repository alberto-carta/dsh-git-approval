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

## Sidebar panel

The plugin adds a **git** action at the sidebar foot (beside Settings). It opens
a small dialog with one allow/ask switch per action, **Allow all** / **Ask all**
at the top, **Restore defaults** at the bottom, and a switch for requiring an
explicit commit message.

Non-destructive actions are allowed by default; actions that change history ask:

| Action | Default | | Action | Default |
|---|---|---|---|---|
| update | allow | | push | ask |
| fetch | allow | | commit | ask |
| pull | allow | | rebase | ask |
| diff | allow | | merge | ask |

Other writing commands that are not in that list (for example `git reset`,
`git add`, `git checkout`, `gh pr create`) keep asking, and read-only queries
still pass without a prompt.

**Require an explicit commit message** makes a commit without `-m`/`--message`/
`-F` fail with a denial that asks the model to get the message from you first;
a commit that names a message still asks, so you confirm the exact wording. It
overrides an `allow` setting on `commit`.

The policy is stored in `$DSH_HOME/git-approval/policy.json` (re-read on every
command) and edited over an authenticated route, so changes apply immediately.
