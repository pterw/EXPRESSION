# Issue tracker

Use GitHub Issues in [`pterw/EXPRESSION`](https://github.com/pterw/EXPRESSION/issues). Pass `--repo pterw/EXPRESSION` to `gh` commands, especially writes.

## Conventions

- Read a ticket with `gh issue view <number> --repo pterw/EXPRESSION --json number,title,body,state,labels,comments`.
- List tickets with `gh issue list --repo pterw/EXPRESSION` and appropriate `--label` and `--state` filters.
- When asked to publish to the issue tracker, use `gh issue create --repo pterw/EXPRESSION --title "<title>" --body-file <path>`. Follow the repository's [issue templates](../../.github/ISSUE_TEMPLATE) for bug reports and feature requests.
- Use native GitHub sub-issues and blocking relationships when a feature has multiple tickets. Add a child with `gh issue edit <parent> --repo pterw/EXPRESSION --add-sub-issue <child>` and a blocker with `gh issue edit <child> --repo pterw/EXPRESSION --add-blocked-by <blocker>`. A ticket is unblocked when all its blockers are closed.
- Use `gh issue edit <number> --repo pterw/EXPRESSION` with `--add-label` or `--remove-label` and the names in [triage labels](triage-labels.md).

## Pull requests as a triage surface

**PRs as a request surface: no.**
