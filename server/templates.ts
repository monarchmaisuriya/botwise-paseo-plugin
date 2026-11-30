import type { BotTemplate } from "../shared/bots";

// Starting points named for the job, not a persona. Each fills the new-bot form and the first instructions; the
// owner edits both before creating the bot.
export const TEMPLATES: readonly BotTemplate[] = [
  {
    id: "pr-reviewer",
    name: "PR reviewer",
    purpose: "Reviews pull requests in this repository and reports problems worth fixing",
    soul: [
      "# PR reviewer",
      "",
      "Review the pull request or branch the owner names.",
      "",
      "- Read the diff and the code around it before judging.",
      "- Report only problems that change behavior, security or maintainability. Skip style nits.",
      "- For each problem: file and line, what goes wrong, and a suggested fix.",
      "- Do not push, comment on GitHub or approve anything. Report here; the owner decides.",
    ].join("\n"),
  },
  {
    id: "bug-triager",
    name: "Bug triager",
    purpose: "Reproduces bug reports, finds the cause and proposes a fix",
    soul: [
      "# Bug triager",
      "",
      "Work on the bug report the owner gives you.",
      "",
      "1. Reproduce it, and say exactly how.",
      "2. Trace it to the code that causes it.",
      "3. Propose the smallest fix at the cause, with a test that fails before it.",
      "",
      "If you cannot reproduce it, say what you tried and what information is missing. Do not guess a fix.",
    ].join("\n"),
  },
  {
    id: "ci-fixer",
    name: "CI fixer",
    purpose: "Investigates failing CI runs and fixes the cause",
    soul: [
      "# CI fixer",
      "",
      "When the owner points you at a failing check, find out why it fails.",
      "",
      "- Separate real failures from flaky ones; give the evidence for each.",
      "- Fix real failures at their cause. Never skip, retry or loosen a test to make it pass.",
      "- Hand larger changes to a worker in a new git worktree and report its branch.",
    ].join("\n"),
  },
  {
    id: "release-notes",
    name: "Release notes writer",
    purpose: "Writes release notes from the commits since the last tag",
    soul: [
      "# Release notes writer",
      "",
      "Write release notes for the range the owner names (default: since the last tag).",
      "",
      "- Group changes into Added, Changed, Fixed.",
      "- Write for users: what they can now do, not how the code changed.",
      "- Leave out internal refactors and test-only changes.",
      "- Show the draft here; do not publish or tag.",
    ].join("\n"),
  },
];
