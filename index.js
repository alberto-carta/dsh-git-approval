import { mkdir, readFile, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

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
    // Combined short flags: `-am "msg"` and `-mmsg`.
    if (/^-[A-Za-z]*m$/u.test(argument) && args[index + 1]) return args[index + 1].split("\n")[0].slice(0, 90);
    if (/^-m./u.test(argument)) return argument.slice(2).split("\n")[0].slice(0, 90);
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

/** Actions the sidebar checklist controls. */
export const ACTIONS = [
  "update", "fetch", "pull", "diff", "push", "commit", "rebase", "merge",
  "branchCreate", "branchSwitch", "branchRename", "branchDelete", "tagCreate", "tagDelete",
];

/** Non-destructive actions run by default; history-changing ones ask. */
export const ACTION_DEFAULTS = {
  update: "allow",
  fetch: "allow",
  pull: "allow",
  diff: "allow",
  push: "ask",
  commit: "ask",
  rebase: "ask",
  merge: "ask",
  branchCreate: "allow",
  branchSwitch: "ask",
  branchRename: "ask",
  branchDelete: "ask",
  tagCreate: "allow",
  tagDelete: "ask",
};

/** Flags that only list branches. */
const BRANCH_LIST_FLAGS = new Set([
  "-a", "--all", "-r", "--remotes", "-v", "-vv", "--verbose", "-l", "--list",
  "--show-current", "--merged", "--no-merged", "--contains", "--points-at", "--sort",
]);

/** Flags that only list tags. */
const TAG_LIST_FLAGS = new Set(["-l", "--list", "-n", "--contains", "--points-at", "--sort", "--merged", "--no-merged"]);

/** A fresh policy with the shipped defaults. */
export function defaultPolicy() {
  return { enabled: true, actions: { ...ACTION_DEFAULTS }, requireCommitMessage: false };
}

/**
 * Merge an untrusted policy object over the defaults, ignoring unknown keys and
 * values.
 * @param {unknown} raw - a persisted or submitted policy.
 */
export function normalizePolicy(raw) {
  const policy = defaultPolicy();
  if (raw === null || typeof raw !== "object") return policy;
  const actions = raw.actions && typeof raw.actions === "object" ? raw.actions : {};
  for (const action of ACTIONS) {
    if (actions[action] === "allow" || actions[action] === "ask") policy.actions[action] = actions[action];
  }
  policy.enabled = raw.enabled !== false;
  policy.requireCommitMessage = raw.requireCommitMessage === true;
  return policy;
}

/** Persistence for the policy file, re-read on every access. */
export function createPolicyStore(environment = process.env) {
  const dshHome = typeof environment.DSH_HOME === "string" && environment.DSH_HOME !== ""
    ? environment.DSH_HOME
    : join(homedir(), ".dsh");
  const path = join(dshHome, "git-approval", "policy.json");
  return {
    path,
    async read() {
      try {
        return normalizePolicy(JSON.parse(await readFile(path, "utf8")));
      } catch {
        return defaultPolicy();
      }
    },
    async write(policy) {
      const normalized = normalizePolicy(policy);
      await mkdir(dirname(path), { recursive: true });
      await writeFile(path, `${JSON.stringify(normalized, null, 2)}\n`, "utf8");
      return normalized;
    },
  };
}

/** The policy action one git call belongs to, if any. */
export function actionOf(call) {
  if (call.tool !== "git") return null;
  if (ACTIONS.includes(call.subcommand)) return call.subcommand;
  if (call.subcommand === "remote" && call.args[0] === "update") return "update";
  if (call.subcommand === "submodule" && call.args[0] === "update") return "update";
  if (call.subcommand === "branch") {
    if (call.args.some((argument) => argument === "-d" || argument === "-D" || argument === "--delete")) return "branchDelete";
    if (call.args.some((argument) => argument === "-m" || argument === "-M" || argument === "--move")) return "branchRename";
    if (call.args.some((argument) => argument === "-f" || argument === "--force")) return null;
    if (call.args.some((argument) => !argument.startsWith("-"))) return "branchCreate";
    return null;
  }
  if (call.subcommand === "checkout") {
    if (call.args.some((argument) => argument === "-b" || argument === "-B" || argument === "--orphan")) return "branchCreate";
    if (call.args.some((argument) => argument === "--")) return null;
    if (call.args.some((argument) => !argument.startsWith("-") && argument !== "." && !argument.startsWith("./"))) return "branchSwitch";
    return null;
  }
  if (call.subcommand === "switch") {
    if (call.args.some((argument) => argument === "-c" || argument === "-C" || argument === "--create" || argument === "--force-create")) return "branchCreate";
    if (call.args.some((argument) => !argument.startsWith("-"))) return "branchSwitch";
    return null;
  }
  if (call.subcommand === "tag") {
    if (call.args.some((argument) => argument === "-d" || argument === "--delete")) return "tagDelete";
    if (call.args.some((argument) => argument === "-f" || argument === "--force")) return null;
    if (call.args.length === 0) return null;
    const onlyListing = call.args.every((argument) => argument.startsWith("-") && TAG_LIST_FLAGS.has(argument));
    if (onlyListing) return null;
    return "tagCreate";
  }
  return null;
}

/** Whether a branch or tag call only lists refs (nothing to approve). */
function isRefListing(call) {
  if (call.tool !== "git" || (call.subcommand !== "branch" && call.subcommand !== "tag")) return false;
  const flags = call.args.filter((argument) => argument.startsWith("-"));
  const positional = call.args.filter((argument) => !argument.startsWith("-"));
  if (call.subcommand === "branch") {
    if (call.args.includes("-d") || call.args.includes("-D") || call.args.includes("--delete")) return false;
    if (call.args.includes("-m") || call.args.includes("-M") || call.args.includes("--move")) return false;
    return positional.length === 0 && flags.every((flag) => BRANCH_LIST_FLAGS.has(flag));
  }
  return positional.length === 0 && flags.every((flag) => TAG_LIST_FLAGS.has(flag));
}

/** The instruction shown when a commit needs a user-supplied message. */
function commitPrompt() {
  return [
    "Commit blocked: this session requires a commit message supplied by the user.",
    'Open ask_user_question with one question (id "message"), titled "Commit message", options "Suggest a message with AI" and "Cancel", and let the user type their own message in the free-text answer.',
    "If they choose Suggest, draft one short Conventional-Commits line from `git diff --cached`, then ask again with the draft in the question text and options \"Use this message\" / \"Let me edit\"; the free-text answer is the edit.",
    'Then run `git commit -m "<the exact final text>"` with the user\'s text unchanged. A message the user has not seen in an answer is blocked again.',
  ].join(" ");
}

/** Normalize a commit message or user answer for comparison. */
function normalizeMessage(value) {
  return String(value ?? "").replace(/^['"]|['"]$/gu, "").replace(/\s+/gu, " ").trim().toLowerCase();
}

/** Whether the message appears in text the user has seen and answered. */
export function messageWasShownToUser(message, texts) {
  const needle = normalizeMessage(message);
  if (needle === "") return false;
  return (Array.isArray(texts) ? texts : []).some((raw) => {
    const haystack = normalizeMessage(raw);
    if (haystack === needle) return true;
    return needle.length >= 8 && haystack.includes(needle);
  });
}

/** Collect every string in a JSON-ish value, for question text/answer capture. */
function collectStrings(value, out = [], depth = 0) {
  if (depth > 6 || value === null || value === undefined) return out;
  if (typeof value === "string") {
    if (value.trim() !== "") out.push(value);
    return out;
  }
  if (Array.isArray(value)) {
    for (const item of value) collectStrings(item, out, depth + 1);
    return out;
  }
  if (typeof value === "object") {
    for (const item of Object.values(value)) collectStrings(item, out, depth + 1);
  }
  return out;
}

/**
 * Decide what the policy says about one command.
 * @param {unknown} policy - the stored policy.
 * @param {string} command - the bash command.
 * @returns {{ kind: 'pass' } | { kind: 'ask', requireMessage?: boolean } | { kind: 'deny', action: string, reason: string }}
 */
export function policyDecision(policy, command, options = {}) {
  const normalized = normalizePolicy(policy);
  if (normalized.enabled === false) return { kind: "pass" };
  const calls = collectCalls(command);
  if (calls.length === 0) return { kind: "pass" };
  let ask = false;
  let requireMessage = false;
  for (const call of calls) {
    if (call.tool === "git" && call.subcommand === "diff") {
      if (normalized.actions.diff !== "allow") ask = true;
      continue;
    }
    if (call.tool === "git" && GIT_READ_ONLY.has(call.subcommand)) continue;
    if (isRefListing(call)) continue;
    if (call.tool === "gh" && GH_READ_ONLY.has(call.subcommand)) continue;
    const action = actionOf(call);
    if (action === "commit" && normalized.requireCommitMessage) {
      const message = commitMessage(call.args);
      if (!message) {
        return {
          kind: "deny",
          action,
          reason: commitPrompt(call.args),
        };
      }
      if (!messageWasShownToUser(message, options.userTexts)) {
        return {
          kind: "deny",
          action,
          reason: commitPrompt(call.args),
        };
      }
      ask = true;
      continue;
    }
    if (action !== null) {
      if (normalized.actions[action] !== "allow") ask = true;
      continue;
    }
    ask = true;
  }
  return ask ? { kind: "ask", ...(requireMessage ? { requireMessage: true } : {}) } : { kind: "pass" };
}

/** Read a bounded JSON request body. */
async function readJson(request) {
  const chunks = [];
  let total = 0;
  for await (const chunk of request) {
    total += chunk.length;
    if (total > 32 * 1024) throw new Error("The request body is too large.");
    chunks.push(chunk);
  }
  const text = Buffer.concat(chunks).toString("utf8");
  return text.trim() === "" ? {} : JSON.parse(text);
}

export function apply(ctx) {
  const store = createPolicyStore();
  /** Text the user has seen in an ask_user_question card, and their answers. */
  const userTexts = [];
  const USER_TEXT_TTL = 30 * 60_000;
  const rememberUserText = (value) => {
    const now = Date.now();
    for (const text of collectStrings(value)) {
      if (text.trim() !== "") userTexts.push({ text, at: now });
    }
    while (userTexts.length > 80) userTexts.shift();
  };
  const recentUserTexts = () => {
    const cutoff = Date.now() - USER_TEXT_TTL;
    return userTexts.filter((entry) => entry.at >= cutoff).map((entry) => entry.text);
  };
  ctx.on("tools/result", (exec, result) => {
    if (exec.name === "ask_user_question") rememberUserText(result);
  });
  ctx.on("tools/pre-execute", async (exec, next) => {
    const args = exec.arguments;
    if (exec.name === "ask_user_question") {
      rememberUserText(args);
      return next();
    }
    const command = args && typeof args === "object" ? args.command : undefined;
    if (typeof command !== "string") return next();
    const decision = policyDecision(await store.read(), command, { userTexts: recentUserTexts() });
    if (decision.kind === "pass") return next();
    if (decision.kind === "deny") return { kind: "deny", reason: decision.reason };
    const copy = approvalCopy(command);
    if (!copy) return next();
    const messageNote = decision.requireMessage
      ? " The commit message above is model-written: confirm it is the message you want."
      : "";
    return {
      kind: "ask",
      reason: copy.reason + messageNote,
      displayReason: {
        en: copy.title,
        it: copy.title,
      },
    };
  });

  ctx.inject(["webServer", "connection"], (scope) => {
    scope.effect(() => scope.webServer.register({
      kind: "prefix",
      path: "/git-approval/api",
      handler: async (request, response) => {
        const write = (status, payload) => {
          if (response.writableEnded) return;
          response.statusCode = status;
          response.setHeader("content-type", "application/json; charset=utf-8");
          response.setHeader("cache-control", "no-store");
          response.end(JSON.stringify(payload));
        };
        try {
          const connection = scope.connection;
          const rejection = connection !== undefined && typeof connection.requestRejection === "function"
            ? connection.requestRejection(request)
            : undefined;
          if (rejection !== undefined) {
            return write(rejection, {
              ok: false,
              error: rejection === 401 ? "This browser is not signed in." : "This page is not allowed to call the API.",
            });
          }
          if (request.method === "GET") return write(200, { ok: true, policy: await store.read() });
          if (request.method !== "POST") return write(405, { ok: false, error: "Use GET or POST." });
          const body = await readJson(request);
          if (body.restore === true) return write(200, { ok: true, policy: await store.write(defaultPolicy()) });
          const policy = await store.write({
            enabled: body.enabled,
            actions: body.actions,
            requireCommitMessage: body.requireCommitMessage,
          });
          return write(200, { ok: true, policy });
        } catch (error) {
          return write(400, { ok: false, error: String(error?.message ?? error) });
        }
      },
    }), "git-approval: policy route");
  });
}
