# Importing the backlog into Jira

There is no Jira API integration in this repo. Use [`docs/backlog.md`](backlog.md) as the source of truth.

## Manual (fastest)

1. Create epics in Jira matching the table at the bottom of `backlog.md` (`AUTH`, `RBAC`, `CART`, `FLAGS`, `OPS`).
2. For each `### ID — Title` section, create a Story/Task:
   - **Summary:** `ID — Title`
   - **Description:** paste Depends on + acceptance criteria
   - **Priority / estimate:** map P0–P3 and S/M/L/XL to your scheme
   - **Epic link:** matching epic
3. Link blockers using the **Depends on** lines.

## CSV import (Jira Cloud)

1. Build a CSV with columns such as:
   `Summary,Issue Type,Epic Name,Priority,Description,Labels`
2. One row per story/task from `backlog.md`.
3. Jira → **Filters** → **Advanced issue search** → **…** → **Import issues from CSV** (or use the external CSV importer for your plan).
4. Map columns, then import.

## GitHub Issues alternative

If you prefer GitHub:

```bash
# Example — requires gh CLI and repo access
gh issue create --title "AUTH-1 — Refresh tokens & session revocation" --body-file - <<'EOF'
Priority: P1
Size: L
See docs/backlog.md
EOF
```

Repeat per story, or script a loop over a parsed export of `backlog.md`.
