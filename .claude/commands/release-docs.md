Generate release documentation by analyzing changes since the last release, then open a pull request.

**Important:** This command must be run from the `staging` branch. Verify the current branch is `staging` before proceeding. If not on `staging`, stop and tell the user.

Follow these steps:

1. Determine today's date in ISO format: `date +%Y-%m-%d`. This is `{date}`.

2. Determine the release version from the version state instead of hand-computing it:

   - Read the current version: `node -p "require('./packages/web/package.json').version"`.
   - Run `npx changeset status --output /tmp/changeset-status.json` and read the
     `newVersion` of the `web` release from that file (delete the file afterwards).
     This is the version the release flow will produce, taking pending changesets
     and pre-release mode into account. If the command errors (no pending
     changeset files) or `releases` is empty, fall back to the package.json
     version from the first bullet.
   - If that version ends in a pre-release suffix (`-rc.N`), strip the suffix to
     get the stable release version (e.g. `0.2.1-rc.3` → `0.2.1`).
   - Use this as the release version below. Do not derive versions by counting
     changeset bump types against an initial version by hand.

   If a release git tag already exists for this version (`git tag -l "v<version>"`),
   stop and tell the user the release was already versioned.

3. Run `git log <last-release-hash>..HEAD --oneline` to get all commits since the last release, where `<last-release-hash>` is the most recent `v*` git tag:
   ```
   git tag -l "v*" --sort=-version:refname | head -5
   ```

4. Run `git diff <last-release-hash>..HEAD --name-only` to get all changed files.

5. Read each pending changeset file in `.changeset/` (ignore `pre.json` and `config.json`) to understand which packages are being bumped and what kind of changes they contain. If there are no changeset files locally, read the pending ones from `origin/develop` instead (`git ls-tree --name-only origin/develop .changeset/`, then `git show origin/develop:<file>`).

6. For each meaningfully changed source file (ignore `CHANGELOG.md`, `package.json` version fields, lockfiles, and changeset files), run `git diff <last-release-hash>..HEAD -- <file>` to understand the actual code changes. Focus on:
   - New exports, functions, types, or modules added
   - Breaking changes (removed or renamed exports, changed signatures)
   - Bug fixes
   - Dependency changes

7. Create the directory `docs/releases/` if it doesn't exist.

8. Write a file at `docs/releases/{date}.md` with the following structure:

```markdown
# Release {date}

## Packages

| Package | Version |
| ------- | ------- |
| `web`   | `{version from step 2}` |

<!-- List the package version for this release.
     Use the version derived from packages/web/package.json / changeset status
     in step 2, not a hand-computed one. -->

## Highlights

<!-- 2-3 sentence summary of the most important changes -->

## Changes

### New Features

<!-- List new features with brief descriptions. Reference the relevant source files. -->

### Bug Fixes

<!-- List bug fixes. Omit this section if there are none. -->

### Breaking Changes

<!-- List breaking changes with migration instructions. Omit this section if there are none. -->

### Dependencies

<!-- Note any dependency additions, removals, or version bumps. Omit if none. -->
```

9. Omit any section that has no entries rather than leaving it empty.

10. Keep descriptions concise but informative. Reference specific files/modules when relevant.

11. Create a new branch named `release/{date}` from the current branch and push it:

    ```
    git checkout -b release/{date}
    git add docs/releases/{date}.md
    git commit -m "docs: add release notes for {date}"
    git push -u origin release/{date}
    ```

12. Read the content of `docs/releases/{date}.md` and create a pull request using the `gh` CLI with:
    - Title: `Release {date}`
    - Base branch: `main`
    - Body: the full content of the release notes file

    ```
    gh pr create --title "Release {date}" --base main --body "$(cat docs/releases/{date}.md)"
    ```

13. Return the PR URL to the user.
