# Ways of working

A record of learning to work with AI agents in a more hands-off way.

The starting point is the public work of Lauren Tan (@poteto): her talks, podcasts and posts are collected in [`resources/`](resources/README.md), with a summary in [`resources/LEARNINGS.md`](resources/LEARNINGS.md).

## The idea

An agent can decide on your behalf once your decisions are written down.

- Anything a machine can check is enforced by code: types, lint rules, tests and one gate in front of `main`.
- What is left is judgment. That goes into three short skills.
- You stay involved at the start, while the principles and goals are being written. After that the agent reads them instead of asking you.

## The three skills

A skill is a folder holding a `SKILL.md` file: a name, a one-line description, and short instructions the agent loads when the description matches the task.

| Skill | The question it answers | What it holds |
|---|---|---|
| `design-principles` | How do I choose between options? | Tradeoffs, defaults and hard limits that outlast any single task |
| `project-goals` | What matters most here, and when is work done? | Goals in priority order, how success is measured for the project and each subsystem, and the bar a result must clear |
| `empirical-research` | Is this new ask or idea worth doing? | A procedure: check the idea against the principles and goals, read primary sources, and build a small prototype meant to disprove it |

**`design-principles`** is the stand-in for you. When the agent reaches a choice you have not made, it looks here first. A principle is useful when it settles a tradeoff, for example which of two good things wins when they conflict.

**`project-goals`** differs per project. It tells the agent what to optimize and what "done" means, so it can judge its own result without asking.

**`empirical-research`** is how a new idea gets in. The agent tests the idea against the other two skills and against evidence it gathered itself, then reports a decision with that evidence.

Her claim is that these three are enough for agents to work autonomously, provided each edit to a skill is tested with and without the change, and rules that change nothing are deleted. Source: [`resources/posts/2026-12-29_new-project-stats-and-three-skills.md`](resources/posts/2026-12-29_new-project-stats-and-three-skills.md).

None of the three is installed in this folder.

## Where they fit

```mermaid
flowchart TD
    ask["You: a new ask or idea"] --> er
    er["empirical-research<br/>Is this worth doing?"] --> work["Agent does the work"]
    work --> gate["Automated checks<br/>types, lint, tests, merge gate"]
    gate --> result["Result you read"]

    dp["design-principles<br/>How do I choose?"] -. consulted .-> er
    dp -. consulted .-> work
    pg["project-goals<br/>What matters most? When is it done?"] -. consulted .-> er
    pg -. consulted .-> work

    result -- "you answer a question" --> dp
    result -- "you correct a mistake" --> gate
```

The two arrows at the bottom are what make the process hands-off over time. A question you answer becomes a principle, so it is asked once. A mistake you correct becomes an automated check, so it is made once.
