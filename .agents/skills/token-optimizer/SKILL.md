---
name: token-optimizer
description: Enforces low-token, high-signal workflows for Abstract v4. Use on every coding or exploration task in this repository to minimize context bloat and tool calls.
---

# Token Optimization Protocol (Abstract v4)

1. **Graphify first:** If `graphify-out/graph.json` exists, answer architecture or cross-file questions with `graphify query "<question>" --budget 1500` before reading files.
2. **Bounded reads only:** Never read whole large files; use `grep` to find line numbers and read only the needed line range.
3. **Skip generated/vendor paths:** Never read `node_modules/`, `dist/`, `package-lock.json`, or binary assets.
4. **Parallelize independent calls:** Batch independent reads, edits, and searches in a single turn.
5. **Keep modules small:** Split components and styles into focused files under 250 lines.
6. **Concise replies:** Keep summaries short and direct; avoid repeating code already written to files.
