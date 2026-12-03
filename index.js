/**
 * Git approval — ask the user before any git (or gh) command that can write,
 * publish, or rewrite history.
 *
 * The bash tool deliberately has no built-in policy; the harness exposes the
 * `tools/pre-execute` waterfall for exactly this. Returning `{ kind: 'ask' }`
 * routes the call through the approval UI before dispatch, so an approved
 * command runs normally and a rejected one never executes.
 *
 * Read-only queries (status, log, diff, show, ...) pass straight through.
 */
export const name = "git-approval";

const GIT_READ_ONLY = new Set([
  "status", "diff", "log", "show", "blame", "grep", "rev-parse", "ls-files",
  "ls-tree", "show-ref", "describe", "shortlog", "whatchanged", "cat-file",
  "merge-base", "check-ignore", "help",
]);

/** `gh` mixes read and write subcommands; only the harmless ones are exempt. */
const GH_READ_ONLY = new Set(["status", "help"]);

/** Prefixes that run the command after them, so `sudo git commit` is still git. */
const WRAPPERS = new Set(["sudo", "env", "command", "nice", "time", "nohup"]);

/** Commands that consume the next token as their argument. */
const GIT_ARG_OPTIONS = new Set(["-C", "-c", "--git-dir", "--work-tree", "--namespace", "-R"]);

/**
 * Drop heredoc bodies that are data (python3, cat, tee, ...) and inline the
 * bodies of shell heredocs (bash/sh <<EOF), which really do execute.
 */
function stripHeredocs(command) {
  const lines = String(command ?? "").split("\n");
  const output = [];
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    output.push(line);
    const match = /<<-?\s*(['"]?)([A-Za-z_][A-Za-z0-9_]*)\1/u.exec(line);
    if (!match) continue;
    const delimiter = match[2];
    const body = [];
    let cursor = index + 1;
    while (cursor < lines.length && lines[cursor].trim() !== delimiter) {
      body.push(lines[cursor]);
      cursor += 1;
    }
    const head = line.slice(0, match.index);
    const commandPart = head.split(/&&|\|\||[;|]/u).pop().trim();
    const words = commandPart.split(/\s+/u).filter(Boolean);
    const shellWord = words[0] === "sudo" ? (words[1] ?? "") : (words[0] ?? "");
    const shell = /(?:^|\/)(?:sh|bash|zsh|dash|ksh)$/u.test(shellWord);
    if (shell) output.push(...body);
    index = cursor;
  }
  return output.join("\n");
}

function segments(command) {
  return String(stripHeredocs(command))
    .split(/&&|\|\||[;|\n]/u)
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
}

/** Shell-ish tokenizer: quotes group, everything else splits on whitespace. */
function tokens(segment) {
  return (segment.match(/"[^"]*"|'[^']*'|\S+/gu) || []).map((token) => token.replace(/^['"]|['"]$/gu, ""));
}

function subcommandOf(parts) {
  let index = 0;
  while (index < parts.length) {
    const argument = parts[index];
    if (GIT_ARG_OPTIONS.has(argument)) {
      index += 2;
      continue;
    }
    if (argument.startsWith("-")) {
      index += 1;
      continue;
    }
    return argument;
  }
  return "";
}

/** Every git/gh invocation in the command, in order. */
function collectCalls(command) {
  const calls = [];
  for (const segment of segments(command)) {
    const parts = tokens(segment);
    let index = 0;
    while (index < parts.length && (/^[A-Za-z_][A-Za-z0-9_]*=/u.test(parts[index]) || WRAPPERS.has(parts[index]))) {
      index += 1;
    }
    const token = parts[index];
    if (!token) continue;
    const tool = /(?:^|\/)(git|gh)$/u.exec(token);
    if (tool) {
      let cursor = index + 1;
      while (cursor < parts.length) {
        const argument = parts[cursor];
        if (GIT_ARG_OPTIONS.has(argument)) {
          cursor += 2;
          continue;
        }
        if (argument.startsWith("-")) {
          cursor += 1;
          continue;
        }
        break;
      }
      calls.push({ tool: tool[1], subcommand: parts[cursor] ?? "", args: parts.slice(cursor + 1) });
      continue;
    }
    if (/(?:^|\/)(?:sh|bash|zsh|dash)$/u.test(token)) {
      const flag = parts.indexOf("-c", index);
      if (flag !== -1 && parts[flag + 1]) calls.push(...collectCalls(parts[flag + 1]));
    }
  }
  return calls;
}

function commandOfInterest(command) {
  const [first] = collectCalls(command);
  return first ? { tool: first.tool, subcommand: first.subcommand } : null;
}

/** Repository name from `cd <path>` or `git -C <path>`. */
function repositoryName(command) {
  for (const segment of segments(command)) {
    const parts = tokens(segment);
    for (let index = 0; index < parts.length; index += 1) {
      if (parts[index] === "cd" && parts[index + 1] && parts[index + 1] !== "-") {
        const target = parts[index + 1].replace(/\/+$/u, "");
        if (target.length > 0) return target.split("/").pop() || target;
      }
      if (parts[index] === "-C" && parts[index + 1]) {
        const target = parts[index + 1].replace(/\/+$/u, "");
        if (target.length > 0) return target.split("/").pop() || target;
      }
    }
  }
  return null;
}

function commitMessage(args) {
  for (let index = 0; index < args.length; index += 1) {
    const argument = args[index];
    if ((argument === "-m" || argument === "--message") && args[index + 1]) return args[index + 1].split("\n")[0].slice(0, 90);
    if (argument.startsWith("--message=")) return argument.slice("--message=".length).split("\n")[0].slice(0, 90);
  }
  return null;
}

const PHRASES = {
  add: "stage changes",
  commit: "create a commit",
  push: "push to the remote",
  pull: "pull from the remote",
  fetch: "fetch from the remote",
  reset: "reset the branch",
  checkout: "switch branches",
  switch: "switch branches",
  merge: "merge",
  rebase: "rebase",
  tag: "create a tag",
  branch: "change branches",
  remote: "change remotes",
  config: "change git configuration",
  stash: "stash changes",
  clean: "delete untracked files",
  rm: "remove files",
  mv: "move files",
  revert: "revert a commit",
  "cherry-pick": "cherry-pick a commit",
  am: "apply patches",
  apply: "apply a patch",
  submodule: "manage submodules",
  worktree: "manage worktrees",
  gc: "garbage-collect",
  prune: "prune",
  init: "initialize a repository",
  clone: "clone a repository",
};

const RISKY = new Set(["clean", "reset"]);
const FORCE_FLAGS = new Set(["--force", "-f", "--force-with-lease"]);

/** Human-readable plan for the approval card. */
export function approvalReason(command) {
  const call = commandOfInterest(command);
  if (!call || !call.subcommand) return null;
  if (call.tool === "git" && GIT_READ_ONLY.has(call.subcommand)) return null;
  if (call.tool === "gh" && GH_READ_ONLY.has(call.subcommand)) return null;
  return `${call.tool} ${call.subcommand}`;
}

export function describeCommand(command) {
  const calls = collectCalls(command).filter((call) => {
    if (!call.subcommand) return false;
    if (call.tool === "git" && GIT_READ_ONLY.has(call.subcommand)) return false;
    if (call.tool === "gh" && GH_READ_ONLY.has(call.subcommand)) return false;
    return true;
  });
  if (calls.length === 0) return null;
  const phrases = calls.map((call) => {
    if (call.tool === "gh") return `run gh ${call.subcommand}`;
    const phrase = PHRASES[call.subcommand] ?? `run git ${call.subcommand}`;
    const notes = [];
    if (call.subcommand === "commit") {
      const message = commitMessage(call.args);
      if (message) notes.push(`“${message}”`);
    }
    if (call.subcommand === "push" && call.args.some((argument) => FORCE_FLAGS.has(argument))) notes.push("force");
    if (call.subcommand === "reset" && call.args.includes("--hard")) notes.push("discard local changes");
    return notes.length > 0 ? `${phrase} (${notes.join(", ")})` : phrase;
  });
  const risky = calls.some((call) => RISKY.has(call.subcommand)
    || (call.subcommand === "push" && call.args.some((argument) => FORCE_FLAGS.has(argument))));
  return {
    calls,
    phrases,
    risky,
    repository: repositoryName(command),
    message: calls.map((call) => commitMessage(call.args)).find(Boolean) ?? null,
  };
}

/** Title and reason shown in the approval card. */
export function approvalCopy(command) {
  const plan = describeCommand(command);
  if (!plan) return null;
  const ghOnly = plan.calls.every((call) => call.tool === "gh");
  const actions = plan.calls
    .map((call) => (call.tool === "gh" ? `gh ${call.subcommand}` : call.subcommand))
    .filter(Boolean);
  const title = `${ghOnly ? "GitHub" : "Git"} ${actions.join(" + ")}${plan.repository ? ` — ${plan.repository}` : ""}`;
  const details = [`This will ${plan.phrases.join(", then ")}.`];
  if (plan.repository) details.push(`Repository: ${plan.repository}.`);
  if (plan.risky) details.push("This can discard work and cannot be undone.");
  details.push("Approving runs the command once; rejecting changes nothing.");
  return { title, reason: details.join(" "), risky: plan.risky };
}

export function apply(ctx) {
  ctx.on("tools/pre-execute", async (exec, next) => {
    const args = exec.arguments;
    const command = args && typeof args === "object" ? args.command : undefined;
    if (typeof command !== "string") return next();
    const copy = approvalCopy(command);
    if (!copy) return next();
    return {
      kind: "ask",
      reason: copy.reason,
      displayReason: {
        en: copy.title,
        it: copy.title,
      },
    };
  });
}
