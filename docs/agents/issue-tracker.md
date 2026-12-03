# Issue tracker

Issues and specs live in GitHub Issues for `github.com/ren2019/AnnoToAI`.

Before any CLI or API operation, read [issue-tracker.json](issue-tracker.json) and verify its version, tracker type, base URL, and repository match this document. Pass `--repo github.com/ren2019/AnnoToAI` to every `gh issue` or `gh pr` command. For API calls, use `gh api --hostname github.com` with the full `repos/ren2019/AnnoToAI/...` path.

Use `gh issue create` to publish a ticket, `gh issue view <number> --comments` to read one, and `gh issue list --state open` to find open work. Use `gh issue edit` to update labels and `gh issue close` to close tickets. Follow the [label rules](issue-labels.md) when creating or classifying issues.

## Pull requests as a triage surface

**PRs as a request surface: no.**
