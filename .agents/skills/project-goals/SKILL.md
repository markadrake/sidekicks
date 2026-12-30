---
name: project-goals
description: What this project is for, how success is measured for the project and each of its parts, and what must be shown before a change counts as done. Read when choosing what to work on and when judging whether a result is good enough.
---

# Project goals

`sidekicks` is a set of web-based tools that support the user's workflow through the day, or what the user's agents do for them. It is built as a real implementation of Lauren Tan's workflow.

## A good result

When the user comes back to finished work:

1. It built what was asked for and nothing more.
2. The user can tell what it did without reading the code.
3. The tool works when the user tries it, in each interface, without the user fixing anything.

## Every tool

- Is its own app with its own responsibilities.
- Has a UI for humans, and an API or MCP interface for agents that never touches the page. Both are first class.
- Ships with both interfaces by default. An agent may propose skipping one; the user approves.

## Parts

Each tool is a part of the project. Its own goals are written when the tool is started.

## Done means

- Each interface the tool has was run and shown working.
