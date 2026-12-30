# CI: getting changes into `main`

```mermaid
flowchart TD
    agent["Agent finishes a change"] --> review["Reviewers that did not write it<br/>block only on a problem they reproduced"]
    review --> list["Waiting list"]
    list --> take["Queue takes the next 1 to 3 changes"]
    take --> candidate["Candidate commit<br/>main with those changes on top"]
    candidate --> checks{"Every check passes?"}
    checks -- yes --> land["main moves to that exact commit"]
    checks -- no --> find["Find the bad change"]
    find -- "the bad change" --> back["Sent back to its agent"]
    find -- "the others" --> take
    back --> agent
```

Continuous integration (CI) is everything between "an agent finished a change" and "that change is on `main`".

This page covers two things:

- **Her queue.** The approach in Lauren Tan's new project: a merge queue in place of pull requests. The diagram above is her queue. Source: [`resources/posts/2026-12-29_new-project-stats-and-three-skills.md`](resources/posts/2026-12-29_new-project-stats-and-three-skills.md).
- **This repo's queue.** The [`merge-queue`](.github/workflows/merge-queue.yml) workflow, a smaller version of the same idea. It is described in the next section.

## In this repo: the `merge-queue` workflow

```mermaid
flowchart TD
    label["A pull request gets the label CI: Queue"] --> start["Workflow starts<br/>only one run at a time"]
    start --> next{"Any pull request<br/>with the label?"}
    next -- no --> done["Run ends"]
    next -- "yes: take the oldest" --> same{"Branch still at the commit<br/>the queue listed?"}
    same -- yes --> rebase{"Rebases onto main<br/>without conflicts?"}
    rebase -- yes --> checks{"Check command passes<br/>on the rebased commit?"}
    checks -- yes --> fixes["Any fixes the check command made<br/>are saved as one commit"]
    fixes --> push{"main and the branch<br/>unchanged during the checks?"}
    push -- yes --> land["main moves to the tested commit<br/>label removed, comment with the commit ID"]
    same -- no --> reject["Label removed<br/>comment with the reason"]
    rebase -- no --> reject
    checks -- no --> reject
    push -- no --> reject
    land --> next
    reject --> next
```

### What triggers it

- Adding the label `CI: Queue` to a pull request: `gh pr edit <number> --add-label "CI: Queue"`.
- Starting the workflow by hand from the Actions tab.

A second run waits for the first to finish, so two runs never touch `main` at once.

### What one run does

1. List the open pull requests against `main` that carry the label, and take the oldest. Pull requests from forks are skipped.
2. Rebase that pull request onto the latest `main`. A conflict rejects it.
3. Run the check command on the rebased commit. It runs the fixers first (strip comments, format with tabs), then the checks. A failure rejects it, and the comment carries the last 40 lines of output.
4. If the fixers changed any file, save that as one commit named "Apply automatic fixes". Nothing is rejected for a problem a fixer can repair.
5. Push the rebased commit to the pull request's branch, then move `main` to that same commit. `main` is never force-pushed, so if `main` moved during the checks the push fails and the pull request is rejected.
6. Remove the label, comment with the commit ID, and take the next pull request. The run ends when none are left, or fails after 50 pull requests with some still queued.

A rejected pull request stays open. Fix it and add the label again.

### Settings

At the top of the workflow file:

| Setting | Value | Meaning |
|---|---|---|
| `QUEUE_LABEL` | `CI: Queue` | The label that puts a pull request in the queue |
| `BASE_BRANCH` | `main` | The branch the queue lands on |
| `CHECK_COMMAND` | `npm ci && npm run check` | The one command that decides pass or fail. If it is empty, the run fails and nothing lands. |

### How it differs from her queue

| | Her queue | This workflow |
|---|---|---|
| Waiting list | Not shown on her slides | Pull requests with the label |
| Changes tested together | Up to 3 | 1 |
| Finding a bad change | Bisect the batch | Not needed: one at a time |
| Operating systems | Linux, macOS, Windows | Linux |
| Sole writer to `main` | Yes | Not enforced: nothing stops a direct push |

### Not in place yet

- The workflow has not been pushed, so it has never run on GitHub. It passes 10 local test cases against throwaway git repos.
- The repo holds no tool yet, so `npm run check` tests only the skeleton.
- `main` has no rule restricting who can push to it.

The rest of this page is about her queue and merge queues in general.

## Ordinary CI and a merge queue

| | Ordinary CI | Merge queue |
|---|---|---|
| What is tested | Each change by itself | `main` with the change applied on top |
| Who updates `main` | Whoever merges the pull request | Only the queue |
| Can `main` break | Yes: two changes can each pass alone and fail together | No: `main` only moves to a commit that passed |

## What the queue is

Three things:

- **A waiting list of finished changes.** Each one is a commit that an agent pushed somewhere other than `main`.
- **A program that works through the list** in arrival order. It runs checks; it makes no judgment calls.
- **A permission rule.** Only that program may update `main`.

## What the queue does

1. Take the next one to three changes from the list.
2. Build a candidate commit: current `main` with those changes applied on top.
3. Run every check on the candidate.
4. If it passes, move `main` to that exact commit. If it fails, find the bad change, send it back to the agent that wrote it, and land the others.

## Before the queue

Judgment happens before a change joins the list:

- Each task goes to two builders, and two reviewers that did not write the change.
- A reviewer may block only on a problem it reproduced by running the code.
- Review stops after one or two rounds.

## Terms on her slides

| Term | Meaning |
|---|---|
| Sole writer | Only the queue updates `main`. No pull requests, no merge commits. |
| Exact-SHA | The commit that was tested is the commit that lands, not a later re-merge. |
| 3-OS gate | The checks run on Linux, macOS and Windows. |
| Fail-closed | If the checks cannot run or give no answer, nothing lands. |
| Bisect | A failed batch is split in halves to find the bad change. |
| Batches of 3 or fewer | The most changes tested together. |
| Core solo | Read here as: changes to core code are tested alone. |
| Zero-work guard | Read here as: a check that fails when a test run did nothing, such as zero tests running. |
| Benchmark gate | A change that is slower or uses more memory fails before it lands. |

## Results she reports

Her own figures, over seven days: 4,654 commits on `main`, 1 revert, 227 defects blocked before `main`.

## Not known

Her slides give no code, no prompt and no tool name. They do not say:

- whether the queue is a script or a hosted service, or what it is written in
- where a change waits before it joins the list
- how a rejected change gets back to its agent
