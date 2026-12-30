---
name: build
description: Build what was agreed in this conversation and hand it off for review. Use only when the user calls it, after the plan is settled.
---

# Build

Do these in order.

1. Read the `design-principles` and `project-goals` skills in full. They are the rules for this work.
2. Run `npm run start-work <type>/<name>`, where the type is `feature`, `fix`, `chore` or `docs` and the name is lowercase words joined by hyphens. Work only in the folder it prints.
3. Build what was agreed in this conversation, and nothing else.
4. Run `npm run check` until it passes.
5. Commit, push the branch, and open a pull request against `main` that says what was built and how it was shown to work. Add the label `CI: Review`. Then stop.
