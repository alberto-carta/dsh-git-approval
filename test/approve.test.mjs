import assert from "node:assert/strict";
import { test } from "node:test";

import {
  ACTIONS,
  ACTION_DEFAULTS,
  approvalCopy,
  approvalReason,
  apply as applyFake,
  createPolicyStore,
  defaultPolicy,
  describeCommand,
  normalizePolicy,
  messageWasShownToUser,
  policyDecision,
} from "../index.js";

test("read-only git and non-git commands pass through", () => {
  for (const command of [
    "git status",
    "git log --oneline -5",
    "git diff HEAD~1",
    "git -C /tmp/repo show HEAD",
    "git --no-pager log",
    "echo git commit",
    "ls -la",
    "npm test",
    "git --version",
  ]) {
    assert.equal(approvalReason(command), null, command);
  }
});

test("writing git commands ask for approval", () => {
  for (const [command, subject] of [
    ["git commit -m 'x'", "git commit"],
    ["git push origin main", "git push"],
    ["git add -A && git commit -m x", "git add"],
    ["cd repo && git rebase -i HEAD~2", "git rebase"],
    ["sudo git checkout main", "git checkout"],
    ["GIT_DIR=.git git reset --hard", "git reset"],
    ["bash -c 'git commit -am x'", "git commit"],
    ["git -c user.name=x commit -m y", "git commit"],
  ]) {
    assert.equal(approvalReason(command), subject, command);
  }
});

test("gh write commands ask, gh status does not", () => {
  assert.equal(approvalReason("gh pr create --fill"), "gh pr");
  assert.equal(approvalReason("gh status"), null);
});

test("describes a compound command for the approval card", () => {
  const plan = describeCommand("cd /home/x/paper-studio && git add -A && git commit -m '1.3.0 editor fixes' && git push");
  assert.ok(plan);
  assert.equal(plan.repository, "paper-studio");
  assert.match(plan.phrases[0], /stage/);
  assert.match(plan.phrases[1], /commit/);
  assert.match(plan.phrases[1], /1\.3\.0/);
  assert.match(plan.phrases[2], /push/);
  assert.equal(plan.risky, false);
  assert.equal(plan.message, "1.3.0 editor fixes");
});

test("flags destructive commands and read-only calls", () => {
  assert.equal(describeCommand("git reset --hard origin/main").risky, true);
  assert.equal(describeCommand("git push --force origin main").risky, true);
  assert.match(describeCommand("git push --force").phrases[0], /force/);
  assert.equal(describeCommand("git status"), null);
  assert.equal(describeCommand("git --version"), null);
});

test("approval card copy is concrete, not a wall of text", () => {
  const copy = approvalCopy("cd /home/x/paper-studio && git add -A && git commit -m '1.3.0 editor fixes' && git push");
  assert.equal(copy.title, "Git add + commit + push — paper-studio");
  assert.match(copy.reason, /stage changes, then create a commit/);
  assert.match(copy.reason, /1\.3\.0 editor fixes/);
  assert.match(copy.reason, /Repository: paper-studio/);
  assert.doesNotMatch(copy.reason, /Commit message:/);
  assert.equal(copy.risky, false);
  assert.equal(approvalCopy("git status"), null);
});

test("git words inside data heredocs are not commands", () => {
  assert.equal(approvalReason("cd /x && python3 - <<'PY'\nprint('git add -A')\nPY"), null);
  assert.equal(approvalReason("cat > notes.txt <<'EOF'\ngit commit -m x\nEOF"), null);
  assert.equal(approvalReason("bash <<'EOF'\ngit commit -m x\nEOF"), "git commit");
});

test("the plugin edit script that prompted this fix asks for nothing", () => {
  const script = [
    "cd /home/acarta/Documents/Papers/dsh-git-approval && python3 - <<'PY'",
    "import pathlib",
    "s = 'git add -A && git commit -m x && git push'",
    "print(s)",
    "PY",
  ].join("\n");
  assert.equal(approvalReason(script), null);
});

test("defaults allow non-destructive actions and ask for history changes", () => {
  const policy = defaultPolicy();
  assert.deepEqual(policy.actions, ACTION_DEFAULTS);
  assert.equal(policy.requireCommitMessage, false);
  assert.deepEqual(ACTION_DEFAULTS, {
    update: "allow", fetch: "allow", pull: "allow", diff: "allow",
    push: "ask", commit: "ask", rebase: "ask", merge: "ask",
    branchCreate: "allow", branchSwitch: "ask", branchRename: "ask", branchDelete: "ask",
    tagCreate: "allow", tagDelete: "ask",
  });
  for (const command of ["git fetch origin", "git pull", "git diff HEAD", "git remote update", "git submodule update"]) {
    assert.equal(policyDecision(policy, command).kind, "pass", command);
  }
  for (const command of ["git push origin main", "git commit -m x", "git rebase main", "git merge topic", "git reset --hard"]) {
    assert.equal(policyDecision(policy, command).kind, "ask", command);
  }
  for (const command of ["git status", "git log --oneline", "echo git commit", "ls -la"]) {
    assert.equal(policyDecision(policy, command).kind, "pass", command);
  }
});

test("a custom policy changes only the actions it names", () => {
  const policy = defaultPolicy();
  policy.actions.push = "allow";
  policy.actions.diff = "ask";
  assert.equal(policyDecision(policy, "git push origin main").kind, "pass");
  assert.equal(policyDecision(policy, "git diff HEAD").kind, "ask");
  assert.equal(policyDecision(policy, "git fetch").kind, "pass");
  policy.actions.fetch = "ask";
  assert.equal(policyDecision(policy, "git fetch").kind, "ask");
});

test("a compound command asks when any action in it asks", () => {
  const policy = defaultPolicy();
  assert.equal(policyDecision(policy, "git fetch && git push").kind, "ask");
  assert.equal(policyDecision(policy, "git diff && git status").kind, "pass");
});

test("requiring a user-supplied message blocks commits the user has not seen", () => {
  const policy = defaultPolicy();
  policy.requireCommitMessage = true;
  for (const command of ["git commit", "git commit -m 'fix the parser'", "git commit -am fix", "git commit -F message.txt"]) {
    assert.equal(policyDecision(policy, command).kind, "deny", command);
  }
  const approved = policyDecision(policy, "git commit -m 'fix the parser'", {
    userTexts: ["fix the parser"],
  });
  assert.equal(approved.kind, "ask");
  const embedded = policyDecision(policy, "git commit -m 'fix the parser carefully'", {
    userTexts: ["Suggested message: fix the parser carefully"],
  });
  assert.equal(embedded.kind, "ask");
  assert.equal(policyDecision(policy, "git commit -m 'fix the parser'", {
    userTexts: ["a different sentence entirely"],
  }).kind, "deny");
  policy.actions.commit = "allow";
  assert.equal(policyDecision(policy, "git commit -m x").kind, "deny", "the requirement overrides allow");
});

test("messageWasShownToUser matches exact and embedded answers only", () => {
  assert.equal(messageWasShownToUser("add parser", ["add parser"]), true);
  assert.equal(messageWasShownToUser("add parser", ["Feat: add parser tests"]), true);
  assert.equal(messageWasShownToUser("add parser", ["Add parser tests"]), true);
  assert.equal(messageWasShownToUser("add parser", ["unrelated"]), false);
  assert.equal(messageWasShownToUser("", ["anything"]), false);
  assert.equal(messageWasShownToUser("www", ["the www site"]), false, "short messages require an exact match");
});

test("the gate remembers question text and answers, then accepts that message", async () => {
  const { mkdtemp, rm } = await import("node:fs/promises");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const root = await mkdtemp(join(tmpdir(), "git-approval-gate-"));
  const previous = process.env.DSH_HOME;
  process.env.DSH_HOME = root;
  try {
    const policy = defaultPolicy();
    policy.requireCommitMessage = true;
    await createPolicyStore({ DSH_HOME: root }).write(policy);

    const listeners = {};
    applyFake({
      on(name, fn) { listeners[name] = fn; },
      inject(services, callback) {
        callback({
          effect: (fn) => fn(),
          webServer: { register: () => () => {} },
          connection: { requestRejection: () => undefined },
        });
      },
    });
    const next = () => ({ kind: "next" });
    const gate = listeners["tools/pre-execute"];

    await gate({
      name: "ask_user_question",
      arguments: {
        questions: [{
          id: "message",
          question: "Commit message?",
          options: [{ label: "Suggest a message with AI" }, { label: "Update parser tests" }],
        }],
      },
    }, next);
    assert.equal((await gate({ name: "bash", arguments: { command: 'git commit -m "Update parser tests"' } }, next)).kind, "ask");
    assert.equal((await gate({ name: "bash", arguments: { command: 'git commit -m "something unrelated"' } }, next)).kind, "deny");

    listeners["tools/result"]({ name: "ask_user_question" }, {
      content: [{ type: "text", text: "fix the flaky parser test" }],
    });
    assert.equal((await gate({ name: "bash", arguments: { command: 'git commit -m "fix the flaky parser test"' } }, next)).kind, "ask");
  } finally {
    if (previous === undefined) delete process.env.DSH_HOME;
    else process.env.DSH_HOME = previous;
    await rm(root, { recursive: true, force: true });
  }
});

test("normalizePolicy keeps only known actions and boolean flags", () => {
  const policy = normalizePolicy({
    actions: { push: "allow", merge: "maybe", nonsense: "allow" },
    requireCommitMessage: "yes",
    extra: 1,
  });
  assert.equal(policy.actions.push, "allow");
  assert.equal(policy.actions.merge, "ask");
  assert.equal("nonsense" in policy.actions, false);
  assert.equal(policy.requireCommitMessage, false);
  assert.deepEqual(normalizePolicy(null), defaultPolicy());
  assert.deepEqual(normalizePolicy({ actions: {}, requireCommitMessage: true }).actions, ACTION_DEFAULTS);
  assert.equal(ACTIONS.length, 14);
});

test("the policy store persists and tolerates a broken file", async () => {
  const { mkdtemp, readFile, rm, writeFile, mkdir } = await import("node:fs/promises");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const root = await mkdtemp(join(tmpdir(), "git-approval-"));
  try {
    const store = createPolicyStore({ DSH_HOME: root });
    assert.equal(store.path, join(root, "git-approval", "policy.json"));
    assert.deepEqual(await store.read(), defaultPolicy());
    const next = defaultPolicy();
    next.actions.push = "allow";
    next.requireCommitMessage = true;
    await store.write(next);
    assert.deepEqual(await createPolicyStore({ DSH_HOME: root }).read(), next);
    const saved = JSON.parse(await readFile(store.path, "utf8"));
    assert.equal(saved.actions.push, "allow");
    await mkdir(join(root, "git-approval"), { recursive: true });
    await writeFile(store.path, "{ not json");
    assert.deepEqual(await store.read(), defaultPolicy());
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("disabled protections pass everything, including unmapped commands", () => {
  const policy = defaultPolicy();
  assert.equal(policy.enabled, true);
  policy.enabled = false;
  for (const command of [
    "git commit -m x",
    "git push --force",
    "git reset --hard",
    "git clean -fdx",
    "gh pr create --fill",
    "git rebase -i HEAD~3",
  ]) {
    assert.equal(policyDecision(policy, command).kind, "pass", command);
  }
  assert.equal(policyDecision(policy, "echo git commit").kind, "pass");
  assert.equal(normalizePolicy({ enabled: false }).enabled, false);
  assert.equal(normalizePolicy({}).enabled, true);
  assert.equal(normalizePolicy(null).enabled, true);
});

test("allow-all style policies bypass the commit-message requirement", () => {
  const policy = defaultPolicy();
  policy.enabled = false;
  policy.requireCommitMessage = true;
  assert.equal(policyDecision(policy, "git commit -m model text").kind, "pass");
  assert.equal(policyDecision(policy, "git commit").kind, "pass");
});

test("branch and tag actions follow the non-destructive/ask split", () => {
  const policy = defaultPolicy();
  for (const command of [
    "git branch feature",
    "git branch --list feature",
    "git branch",
    "git branch -a",
    "git switch -c feature",
    "git checkout -b feature",
    "git tag v1.0.0",
    "git tag",
    "git tag -l",
  ]) {
    assert.equal(policyDecision(policy, command).kind, "pass", command);
  }
  for (const command of [
    "git branch -d feature",
    "git branch -D feature",
    "git branch -m old new",
    "git branch -f feature HEAD~1",
    "git switch main",
    "git checkout main",
    "git checkout -- src/file.ts",
    "git checkout .",
    "git tag -d v1.0.0",
    "git tag -f v1.0.0",
  ]) {
    assert.equal(policyDecision(policy, command).kind, "ask", command);
  }
});

test("branch switches can be allowed or disabled like any action", () => {
  const policy = defaultPolicy();
  policy.actions.branchSwitch = "allow";
  assert.equal(policyDecision(policy, "git switch main").kind, "pass");
  policy.actions.branchDelete = "allow";
  assert.equal(policyDecision(policy, "git branch -d old").kind, "pass");
  policy.enabled = false;
  assert.equal(policyDecision(policy, "git branch -D old").kind, "pass");
});
