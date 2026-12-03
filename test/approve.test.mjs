import assert from "node:assert/strict";
import { test } from "node:test";

import { approvalCopy, approvalReason, describeCommand } from "../index.js";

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
