<!-- BEGIN:nextjs-agent-rules -->
# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` before writing any code. Heed deprecation notices.
<!-- END:nextjs-agent-rules -->

# Supabase migrations

Several sessions add migrations in parallel, so migration dates collide unless generated.

- Create every migration with `npm run migration:new -- <snake_case_name>`; it dates the file after both now and the newest migration on `origin/staging`.
- After merging staging into your branch, and again right before pushing or opening a PR, run `npm run migration:redate` and commit any renames.
- CI (`supabase-migrations.yml`) blocks duplicate or out-of-order dates; `npm run migration:check` runs the same check locally.
