# Abstract v4 — Agent & Token Optimization Rules

## Token-Saving Workflow
1. **Use Graphify first for architecture/relationship questions:** Once `graphify-out/graph.json` exists, run `graphify query "<question>" --budget 1500` (or `graphify path` / `graphify explain`) instead of scanning multiple files.
2. **Keep the graph fresh cheaply:** Run `graphify . --update` (incremental AST update) after adding/renaming modules or directories.
3. **Prefer targeted reads:** Use `grep` / symbol search and bounded line ranges instead of reading entire large files or lockfiles.
4. **Never read generated/vendor files:** Skip `node_modules/`, `dist/`, `package-lock.json`, and binary assets.
5. **Keep files modular:** Aim for focused, small files (<300 lines) with clear names so future edits touch minimal context.

## Secrets & Deployment
- Never commit `.env` or `.env.local`.
- Use `/compact` when a conversation grows long to keep context lean.
