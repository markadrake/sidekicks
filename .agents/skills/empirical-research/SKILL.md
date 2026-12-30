---
name: empirical-research
description: How to check a new ask or idea against this project's goals and principles, with evidence, before work starts. Use when the user brings a new request, idea, tool or approach.
---

# Empirical research

## When to run it

- **Required** for a first choice that later tools will copy. Examples: API or MCP for the agent interface, the spec generator, the language.
- **Skipped** when `design-principles` or `project-goals` already answers the question.
- **In between**, such as a choice inside one tool that no principle covers: decide and report the reason, without the full procedure.

## Procedure

1. Restate the ask in one sentence.
2. Read `project-goals` and `design-principles`, and name the entries the ask touches.
3. Read the trusted sources to find what is known and what to test.
4. Run the smallest test that could prove the idea wrong.
5. Report a decision (adopt, reject, or adopt with changes), the evidence for it, and what was not checked.

## Counts as evidence

- The thing run, with its output shown. Every fact and every choice needs a run.

## Does not count

- Documents alone. They only point the way.

## Trusted sources

These point the way. They are not evidence.

| Source | Address | Use it for |
|---|---|---|
| MDN Web Docs | https://developer.mozilla.org/ | HTML, CSS, JavaScript and web API reference |
| Can I use | https://caniuse.com/ | Browser support tables |
| web.dev | https://web.dev/ | Guidance on building for the web, from the Chrome team |
| web.dev Learn | https://web.dev/learn | Courses on HTML, CSS, JavaScript, accessibility and performance |
| Baseline | https://web.dev/baseline | Which features work across browsers |
| Chrome for Developers | https://developer.chrome.com/ | Chrome, DevTools and Lighthouse documentation |
| Web Platform Status | https://webstatus.dev/ | Which features have shipped in the major browsers |
| Google HTML/CSS Style Guide | https://google.github.io/styleguide/htmlcssguide.html | HTML and CSS style rules |
| Google TypeScript Style Guide | https://google.github.io/styleguide/tsguide.html | TypeScript and JavaScript style rules |

New sources are added through the adjust step.
