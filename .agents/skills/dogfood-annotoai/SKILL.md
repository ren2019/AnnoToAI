---
name: dogfood-annotoai
description: Install and verify an exact AnnoToAI revision in Ren’s daily Ego Lite profile.
disable-model-invocation: true
---

Run delivery only when the user explicitly invokes `$dogfood-annotoai`. The invocation authorizes updating and reloading the existing AnnoToAI unpacked extension, verifying it, using the guarded rollback, and applying the backup retention below. A preview is read-only on the target. Obtain separate authorization for a Git push, a first-time install or profile/path change, restarting Ego, and any public release.

- `$dogfood-annotoai` builds the current GitHub `main`.
- `$dogfood-annotoai <branch>` builds the exact remote branch. Validate the name with `git check-ref-format --branch`.
- `$dogfood-annotoai --tag <tag>` builds the exact existing GitHub release tag from source. Supports tags with the extension About page (starting at `v0.1.0`). Use the full tag name and validate with `git check-ref-format "refs/tags/$tag"`. A missing ref is `BLOCKED`. Report that an older branch or tag may change the app's behavior for existing drafts and settings, and require explicit downgrade authorization when its numeric version is lower.
- `--preview` appends safe preparation and readback without installing. `--reinstall` explicitly requests a same-identity reload and reinstall. Default delivery skips a healthy matching installation.

## 1. Resolve the source

- Verify `origin` is GitHub `ren2019/AnnoToAI` and inspect `git worktree list --porcelain`. Run `git --no-optional-locks status --short --branch --untracked-files=all` in the invoking checkout, the selected branch worktree, and any worktree holding requested changes. Separate staged, unstaged, untracked and unpublished commits. Use `gh api 'repos/ren2019/AnnoToAI/pulls?state=open'` for relevant PRs and distinguish merged squash PRs from unmerged local branches. State unavailable checks.
- Fetch only from `origin`. For a branch use `git fetch --no-tags origin "refs/heads/$branch"`, then `git rev-parse 'FETCH_HEAD^{commit}'` and confirm against `git ls-remote --exit-code origin "refs/heads/$branch"`. For a tag use `git fetch --no-tags origin "refs/tags/$tag"`, peel `FETCH_HEAD^{commit}` and compare tag object and peeled commit against `git ls-remote --exit-code origin "refs/tags/$tag" "refs/tags/$tag^{}"`. Check the exact tag with `gh release view "$tag" -R ren2019/AnnoToAI --json tagName,isDraft,url`. Pin the full commit and full source ref. If the ref advances later, report it and keep the verified selection.
- Compare the matching local branch and the remote commit with `git rev-list --left-right --count "$branch...$commit"` when the local branch exists. A behind checkout can build the remote revision. Stop if the branch diverged, or if an ahead branch contains intended work that cannot be synchronized. Report unrelated local work and continue. If the user separately authorized a push, limit it to the selected branch's already committed normal fast-forward. Confirm the SHA on GitHub and resolve it again. Tags never move as part of delivery.
- Before any push or target inspection, prove that the locked commit includes the work requested in this run. Use commit ancestry, merged PR association and the relevant diff or tree to account for squash merges. If any requested change exists only locally or in a different revision, return `BLOCKED` with the missing work. A preview can list omissions and continue. Preserve local edits, checkouts, and refs.

## 2. Build and lock the artifact

- Confirm that the latest applicable `Check` workflow run with `head_sha=$commit` in `gh api "repos/ren2019/AnnoToAI/actions/runs?head_sha=$commit"` succeeded. This also applies to historical release tags. A fail, pending result or unavailable check blocks delivery. Preview can still run isolated local checks and report the outstanding gate.
- In the invoking repository set `runner="$PWD/.agents/skills/dogfood-annotoai/target.py"`. Create `run=$(mktemp -d "${TMPDIR%/}/annotoai-dogfood.XXXXXX")` and `git worktree add --detach "$run/source" "$commit"`. Run the build only in `"$run/source"`. The main checkout's ignored `dist/` is the live Ego extension and the build script replaces it.
- Use the selected checkout’s `.node-version` and `package.json` package manager pin. With the current pin, use:

  ```sh
  cd "$run/source"
  npx --yes --package node@24.12.0 -c 'node --version && corepack pnpm --version && corepack pnpm install --frozen-lockfile && corepack pnpm build && corepack pnpm test && corepack pnpm exec playwright install chromium'
  python3 -B "$runner" prepare "$run/source" "$ref" "$commit"
  ANNOTOAI_EVIDENCE="$run/browser" npx --yes --package node@24.12.0 -c 'corepack pnpm verify:browser'
  ```

- `prepare` checks the source version and writes the full Git SHA into the isolated artifact's Chromium `version_name`. Keep the JSON version and artifact SHA-256 it prints. The hash covers the relative paths and bytes of the delivered files. Lock that hash and the commit for delivery. Browser tests use isolated Chromium and the stamped artifact.
- Version convention. Keep the same numeric `MAJOR.MINOR.PATCH` in `package.json` and `manifest.json` in the reviewed source. On the current 0.x series, use a minor bump for new functionality or an incompatible change and a patch bump for compatible fixes. Reserve 1.0.0 for an explicit stable milestone. Advance the version as part of source review when the packaged payload changes. Documentation-only revisions can reuse the version. The main delivery rejects payload changes under the installed version or a lower version. Branch and tag overrides can select a different artifact of the same version after showing the version and source. The skill never edits the numeric version.
- Public ZIP releases are a separate authorized action. Existing releases use tag `vMAJOR.MINOR.PATCH` and assets `AnnoToAI-MAJOR.MINOR.PATCH.zip` and `.zip.sha256`. Use the original clean build for that workflow, without Ego's local `version_name` stamp.

## 3. Install and verify Ego

Read `ego-browser skill` and the installed `ego-browser-use` instructions. Target configuration lives in [target.py](target.py). It is pinned to the existing daily Profile 1 and its known enabled unpacked AnnoToAI extension, with the exact install path and ID checked against Ego. Coordinate if an annotation session is in progress, since reload ends in-page sessions. Preserve the extension ID and browser storage for drafts, history and settings.

Inspect with `python3 -B "$runner" inspect`. Report the observed manifest version and file digest. A legacy install without the runtime stamp has unknown commit identity unless independent historical evidence establishes it. Use the built candidate and preview evidence as read-only preparation and stop here for `--preview`.

Deploy with:

```sh
python3 -B "$runner" deploy "$run/source/dist" "$ref" "$commit" "$artifact_sha256"
```

Pass `--reinstall` only when explicitly requested. Hold the target lock through installation and recording. The helper independently reads Ego's enabled entry, path, runtime manifest and the two JS resource digests. A matching active commit and artifact plus an open/exit toolbar smoke on a temporary loopback page permit a skip. The smoke exercises the installed content script and overlay and closes its own tabs. Native toolbar button and keyboard shortcut are outside this smoke.

When replacing files, the helper atomically swaps sibling-volume directories while preserving the path and extension ID, then clicks only AnnoToAI's reload button. Verification requires the same active path and ID, matching runtime stamp and artifact SHA, and the loopback smoke. The browser stays running. If the installation is missing, disabled, duplicated, or points elsewhere, report `BLOCKED` and re-establish the intended target with the user. Avoid uninstalling the daily copy.

On a failure after swap, restore the pre-run bytes and reload only if the old runtime matched the backed-up files and both saved digests still match. Verify the restored copy and report the final actual state. Preserve unclear or failed recovery directories and the previous baseline. A crash may leave the disk build and loaded runtime out of sync. Read both before deciding recovery. Keep the preview worktree and browser evidence until your checks finish, then remove only the temporary checkout with `git worktree remove "$run/source"`. Retain evidence separately under the run directory if it supports an open failure.

## 4. Report and retain recovery files

State lives at `~/.local/state/annotoai/ego-profile-1/history.json`. Keep its lock sidecar. The runner preserves the first observed starting identity, even when it is unknown, across interrupted first installs. On verified success it atomically records the baseline and new comparison receipt, preserving older pending receipts. Report the old verified identity and immediately preceding actual identity when they differ. Record the full selected source, version, SHA, final active identity, action and verification evidence. Never label an unknown prior range as newly delivered. A missing proof is `UNVERIFIED`; a contradictory check or failing smoke is `FAILED`; a blocked prerequisite is `BLOCKED`. A verified skip with a known empty comparison and no pending reports is `NO CHANGE`. Other verified outcomes are `VERIFIED`.

Replay older receipts before the new one. Use each receipt's saved Git ranges and run `gh api "repos/ren2019/AnnoToAI/commits/$sha/pulls"` for included commits, including squash merges. Deduplicate and link only related merged PRs. Describe direct commits, incomplete associations, and any removed changes or reverts. If ancestry lookup fails, retain the endpoints and label comparison unavailable. Summarize user-visible changes in Chinese with the relevant PRs. Use `technical-writing` only if requested. Keep receipts pending in Codex chat because final-reply delivery confirmation is unavailable. Show their IDs for stable replay. Report cleanup failures independently.

The user approved retaining the most recent verified rollback backup and unresolved failure evidence. Under the lock, after a successful verified replacement, the runner retains the freshly verified rollback copy and reclaims only older managed backups with intact matching rollback receipts. If the pre-run copy fails rollback qualification, preserve the previous verified rollback and all unresolved directories. Cleanup is scoped to the helper’s state backup directory. Keep historical `.audit/`, unrelated files, browser profiles, and active files outside that scope.
