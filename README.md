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

**Allow all** sets every listed action to Allow but keeps the protections on:
commands with no slider (`git add`, `reset`, `clean`, `checkout -- <file>`,
`gh pr create`, …) still ask, and the commit-message requirement still applies.

**godmode** is a separate on/off button. When it is on, the plugin stops
enforcing anything for this profile: every `git`/`gh` command — including the
ones without a slider and the commit-message requirement — runs automatically.
The panel shows a warning banner, the switches display Allow and are disabled,
and the status line shows godmode: on. Clicking godmode again restores the
switches exactly as they were, so business is usual immediately.

Non-destructive actions are allowed by default; actions that change history ask:

| Action | Default | | Action | Default |
|---|---|---|---|---|
| update | allow | | push | ask |
| fetch | allow | | commit | ask |
| pull | allow | | rebase | ask |
| diff | allow | | merge | ask |
| create branch | allow | | switch branch | ask |
| rename branch | ask | | delete branch | ask |
| create tag | allow | | delete tag | ask |

Reading branches or tags (`git branch`, `git branch -a`, `git tag`, `git tag -l`)
passes without a prompt. `git branch <name>`, `git switch -c`, `git checkout -b`
and `git tag <name>` are creations (allow by default). Deleting or renaming a
branch, deleting a tag, switching branches, `git checkout -- <path>`, and
force-creating a branch or tag ask. `git checkout -b` counts as creating a
branch; `git checkout .` and `git checkout -- <file>` stay file operations and
ask.

Other writing commands that are not in that list (for example `git reset`,
`git add`, `git checkout`, `gh pr create`) keep asking, and read-only queries
still pass without a prompt.

**Require an explicit commit message** (off by default) pauses every commit.
The first commit attempt is denied with an instruction to ask you through the
harness's question card: one question with **Suggest with AI** and **Cancel**
options plus a free-text answer. If you pick Suggest, the assistant drafts a
one-line message from `git diff --cached` and asks again so you can edit the
draft in the free-text field. The commit then runs with the text you answered,
and the plugin only accepts a commit message you have actually seen in a
question or answer (for 30 minutes); anything else is blocked again. Setting it
overrides an `allow` on `commit`.

The policy is stored in `$DSH_HOME/git-approval/policy.json` (re-read on every
command) and edited over an authenticated route, so changes apply immediately.
