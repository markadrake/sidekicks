# Adjust

Run this when the user corrects an agent, settles a question the skills did not cover, changes a goal, or says an entry is wrong.

1. **State what was learned** in one sentence, in the user's words. Confirm it with the user.
2. **Decide where it belongs.** Take the first that fits:

   | What was learned | Where it goes |
   |---|---|
   | Something code can decide: a type, a lint rule, a test | `.checks/`, not a skill. Say so, propose the check, and stop here. |
   | What success means, how it is measured, or what "done" requires | `project-goals` |
   | A tradeoff, a default, or something that must never happen | `design-principles` |
   | How an idea or claim is checked | `empirical-research` |
   | Something that applies to this one task only | Nowhere. Say so and stop here. |

3. **Read the skill.** Look for an entry this changes or contradicts. Edit that entry instead of adding a second one.
4. **Show the change:** the text before, the text after, and its position if the section is in priority order.
5. **Write it only after the user approves.**
6. **Test it if the project allows.** If there is a past task that can be run again, run it once with the edit and once without, and report the difference. If there is none, tell the user the edit is untested.
7. **Remove what does not help.** If an entry is obsolete, or a test showed it changes nothing, propose deleting it.
