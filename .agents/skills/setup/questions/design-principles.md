# Questions: design-principles

Topics to cover in conversation. This is a reference, not a script: the order and the wording are yours. Check it at the end for what has not come up. Read `project-goals` first if it exists.

1. What must never happen in this project, whatever the task?
2. Which mistakes have you corrected agents on more than once? For each one, check first whether code could catch it. If code can, it belongs in `.checks/`, not here.
3. When these pull against each other, which do you pick? Ask only the pairs that apply to this project, then ask for pairs of the user's own.
   - Simple now, or flexible for later
   - Ship sooner, or check more thoroughly
   - Add a dependency, or write it here
   - Match the existing code, or use a better approach
   - Small change, or fix the root cause
4. When a task leaves something unspecified, what should an agent do by default? Examples: language and tools, naming, where files go.
5. When two of these principles conflict, which wins? Put them in order.
6. In which cases must an agent stop and ask you instead of deciding?
