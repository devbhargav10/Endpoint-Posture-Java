# Daily Contribution Workflow

Use this checklist to make small, reviewable improvements to the Endpoint Posture & Compliance Platform without destabilizing the integration branch.

## 1. Choose a bounded task

- Start with an existing issue, TODO, test gap, or documentation mismatch.
- Keep the change within one subsystem or one user-facing flow.
- Avoid changing enforcement behavior, credentials, or deployment defaults as part of an unrelated cleanup.

## 2. Establish a baseline

- Confirm the current branch and working tree before editing.
- Read the relevant implementation, tests, and project guide.
- Run the narrowest existing test suite that covers the area and record the baseline result.

## 3. Implement and verify

- Prefer a regression test that demonstrates the intended behavior.
- Keep API contracts, database migrations, and frontend types aligned when a change crosses layers.
- Run targeted tests, then broader checks when practical.
- Review the diff for accidental files, secrets, generated artifacts, and unrelated formatting.

## 4. Record the outcome

- Write a commit message that describes the behavior or documentation change.
- Summarize what changed, checks run, and any remaining limitation.
- Push only to the agreed feature branch; do not merge or open a pull request unless explicitly requested.

## Quick checklist

- [ ] Task is small and scoped
- [ ] Baseline and relevant code/docs reviewed
- [ ] Test or verification added/run
- [ ] Diff checked for unrelated changes and secrets
- [ ] Commit message explains the change
- [ ] Branch and push target confirmed
- [ ] Remaining risks or follow-up work documented
