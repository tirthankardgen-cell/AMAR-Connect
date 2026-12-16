<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

## AMAR project plan

When this repository is inside the full AMAR workspace, read
`../docs/planning/AMAR_MASTER_PROJECT_DOCUMENT_v2.md` as the main project plan and follow
the parent `AGENTS.md`. The document in `docs/PROJECT_UPGRADE_PLAN.md` is a dated
website implementation snapshot. Keep this folder as the standalone website
Git/Vercel root; its dependencies, local environment, and deployment state belong
here. Shared project resources and captured evidence are indexed by the parent
README and `docs/development/PROJECT_STRUCTURE.md`.

## Mandatory development log

Read `docs/development.md` before changing this repository. Append an entry in
that file in the same commit as every code, documentation, configuration, test,
move, deletion or deployment change. Include the actual date, time and timezone
(Asia/Calcutta, UTC+05:30), author, changed paths, what changed, why it was needed,
why the decision was chosen, checks/targets/results/evidence, limitations and
rollback information. Preserve past entries and append corrections. Do not log
credentials or patient data. In the complete workspace, also record this work
in `../docs/development/development.md` so the owner has one project-wide history.
