---
name: setup
description: Fill out or adjust this project's three judgment skills (design-principles, project-goals, empirical-research) in conversation with the user. Use when the user asks to set up the project's skills, when one of the three is missing, or when the user corrects an agent or settles a decision that should be recorded.
---

# Setup

The three skills hold the user's judgment so that agents can decide without asking. This skill fills them out with the user and keeps them current.

The answers are the user's. You ask, record and propose. You do not decide.

| Skill | Holds | File |
|---|---|---|
| `project-goals` | What the project is for, how success is measured, what "done" requires | `.agents/skills/project-goals/SKILL.md` |
| `design-principles` | Hard invariants, tradeoffs in priority order, defaults | `.agents/skills/design-principles/SKILL.md` |
| `empirical-research` | How a new ask or idea is checked with evidence before work starts | `.agents/skills/empirical-research/SKILL.md` |

## Rules

- Hold a conversation, not a questionnaire. Start from what the project already shows and what the user has said. Follow up where an answer is vague, surprising, or in conflict with an earlier one.
- Say what you think, and where you disagree. The user decides.
- Ask one question per message.
- `questions/<skill>.md` lists topics to cover. It is a reference, not a script: the order and the wording are yours.
- Record what the user decided in their words, shortened only. You may propose an entry; it goes in only if the user agrees.
- If the user does not know yet, leave the entry out. Do not fill it with a default of your own.
- Show the full text of a file before writing it, and write only after the user approves.
- Leave out any entry that would not change what an agent does.
- Anything code can decide (a type, a lint rule, a test) does not go in a skill. Say that it belongs in `.checks/`.

## Fill out

Use this when one or more of the three files is missing.

1. List which of the three files exist. Tell the user which you will fill out.
2. Work in this order: `project-goals`, then `design-principles`, then `empirical-research`. Goals come first because principles are choices between goals.
3. For each skill:
   1. Read the project first: its files, its description, and what the user has already said. Read `questions/<skill>.md` for the topics.
   2. Open with what you observed and one question. Talk it through from there.
   3. When the user says they have enough, check the topic list and name what has not come up. The user chooses whether to cover it.
   4. Put what was decided into `templates/<skill>.md`. Delete any section left empty.
   5. Show the result. Change it until the user approves.
   6. Write it to the file named in the table above.
4. If the user points to the same skill in another project, start from that copy and ask only what differs here.

## Adjust

Use this when the user corrects an agent, settles a question the skills did not cover, changes a goal, or says an entry is wrong.

Follow `adjust.md`.
