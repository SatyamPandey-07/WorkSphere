# WorkSphere Agent Workflow

## PR 24-Hour Window Check

Before creating any PR, verify the 24h window has passed since the last PR:

```powershell
# Check current UTC time
Get-Date -Format "yyyy-MM-dd HH:mm:ss UTC"

# Get last PR creation time
$lastPr = gh pr list --author Prathvikmehra --state merged --limit 1 --json createdAt --jq '.[0].createdAt'
Write-Output "Last PR: $lastPr"
```

If `current time < last PR time + 24h`, DO NOT create PRs. Wait until the window opens.

## Issue Creation Flow

1. Create issue with `gh issue create`
2. Immediately comment `/claim` to auto-assign
3. Verify assignment: `gh issue view <number> --json assignees`

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
