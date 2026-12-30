---
name: design-principles
description: The user's rules for making decisions in this project - things that must never happen, tradeoffs in priority order, and defaults. Read before making any choice the task does not specify.
---

# Design principles

## Rules

1. Do what was asked and nothing more. If the user asks what something means or how it could be done, explain it and do not build it.
2. No magic. Say what you will do, in terms the user can follow, before you do it.

## Defaults

- Prefer the cross-tool standard over a vendor-specific one, when the standard is common and accepted. Example: `AGENTS.md` and `.agents/` over `CLAUDE.md` and `.claude/`.
- Prefer standard libraries that come with the language over third-party libraries or packages. Example: Go's standard HTTP handlers over a third-party library.
- Spec first: write the tool's OpenAPI 3.0 spec, then generate the API, the types and the MCP tools from it. The web UI reaches the tool only through that API.
- Shared components are reserved for the smallest atomic elements of the design system: the design system itself (CSS variables) and the basic HTML elements built as web components, such as a button or common repeating UI. Everything else stays inside the tool that uses it.

## Front end

Front-end code is HTML, CSS and TypeScript.

- Build modular web components. Some come from the global design system; some are unique to one tool.
- Use semantic HTML elements.
- Web components protect a component's styles from the CSS cascade.
- CSS variables let the design system reach into components.
- Avoid `class` and `id` attributes on HTML elements. Style the DOM of the component instead.
- Write nested CSS. No Sass, SCSS or other flavors.
