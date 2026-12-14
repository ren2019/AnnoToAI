---
name: dogfood-annotoai
description: Publish, inspect, install, verify or roll back local AnnoToAI builds for Ren’s daily Ego Lite profile.
disable-model-invocation: true
---

Run delivery only when the user explicitly invokes `$dogfood-annotoai`. Only installation commands authorize updating and reloading the existing AnnoToAI unpacked extension, verifying it, using the guarded rollback, and applying the backup retention below. A preview is read-only on the target. Obtain separate authorization for a Git push, a first-time install or profile/path change, restarting Ego, and any public release.

- `$dogfood-annotoai` builds the current GitHub `main`.
- `$dogfood-annotoai <branch>` builds the exact remote branch. Validate the name with `git check-ref-format --branch`.
- `$dogfood-annotoai --tag <tag>` builds the exact existing GitHub release tag from source. Supports tags with the extension About page (starting at `v0.1.0`). Use the full tag name and validate with `git check-ref-format "refs/tags/$tag"`. A missing ref is `BLOCKED`. Report that an older branch or tag may change the app's behavior for existing drafts and settings, and require explicit downgrade authorization when its numeric version is lower.
- `--preview` shows a read-only plan. `--reinstall` explicitly requests a same-identity reload and reinstall. Default delivery skips a healthy matching installation.

## Commands and scope

From the invoking repository root set `S="$PWD/.agents/skills/dogfood-annotoai"; runner="$S/target.py"; umask 077`. Default, branch and tag delivery run sections 1–4. Reserved branch names can use a full `refs/heads/...` argument (strip the prefix once).

- `publish [branch]` or `publish --tag TAG` stops after section 2. No Ego access or install history writes. `list` runs `python3 -B "$S/releases.py" list` only.
- `install [FULL_SHA]` runs `python3 -B "$S/releases.py" resolve "$commit"` (omit the argument for last locally published main). Use its path, source, commit and artifact_sha256 for sections 3–4. Check the requested changes against this exact build. Apply the same version and downgrade rules as combined delivery. No fetch, rebuild or fallback. Offline installation still requires Ego verification.
- `rollback` uses `python3 -B "$S/releases.py" resolve previous` and the same installation flow with `--rollback` on deploy only. This explicitly selects the previous distinct verified identity, including a lower main version. Explain losses before switching. Stop on incompatible storage. Never restore historical user data. Old histories without previous or missing releases are BLOCKED.
- `doctor` and `--preview` are read-only. Compare remote via ls-remote, local releases and main pointer, section 3 inspect and existing history.json directly. Report drift, missing evidence and planned action. No fetch, builds, publication, locks, smoke, reload or state writes. Preview respects the selected command's scope, including publish without Ego.
- Stop on any failed prerequisite. Never automatically change browser, profile, extension path or ID.

## 1. Resolve the source

- Verify `origin` is GitHub `ren2019/AnnoToAI` and inspect `git worktree list --porcelain`. Run `git --no-optional-locks status --short --branch --untracked-files=all` in the invoking checkout, the selected branch worktree, and any worktree holding requested changes. Separate staged, unstaged, untracked and unpublished commits. Use `gh api 'repos/ren2019/AnnoToAI/pulls?state=open'` for relevant PRs and distinguish merged squash PRs from unmerged local branches. State unavailable checks.
- Fetch only from `origin`. For a branch use `git fetch --no-tags origin "refs/heads/$branch"`, then `git rev-parse 'FETCH_HEAD^{commit}'` and confirm against `git ls-remote --exit-code origin "refs/heads/$branch"`. For a tag use `git fetch --no-tags origin "refs/tags/$tag"`, peel `FETCH_HEAD^{commit}` and compare tag object and peeled commit against `git ls-remote --exit-code origin "refs/tags/$tag" "refs/tags/$tag^{}"`. Check the exact tag with `gh release view "$tag" -R ren2019/AnnoToAI --json tagName,isDraft,url`. Pin the full commit and full source ref. If the ref advances later, report it and keep the verified selection.
- Compare the matching local branch and the remote commit with `git rev-list --left-right --count "$branch...$commit"` when the local branch exists. A behind checkout can build the remote revision. Stop if the branch diverged, or if an ahead branch contains intended work that cannot be synchronized. Report unrelated local work and continue. If the user separately authorized a push, limit it to the selected branch's already committed normal fast-forward. Confirm the SHA on GitHub and resolve it again. Tags never move as part of delivery.
- Before any push or target inspection, prove that the locked commit includes the work requested in this run. Use commit ancestry, merged PR association and the relevant diff or tree to account for squash merges. If any requested change exists only locally or in a different revision, return `BLOCKED` with the missing work. A preview can list omissions and continue. Preserve local edits, checkouts, and refs.

## 2. Build and lock the artifact

- Confirm that the latest applicable `Check` workflow run with `head_sha=$commit` in `gh api "repos/ren2019/AnnoToAI/actions/runs?head_sha=$commit"` succeeded. This also applies to historical release tags. A fail, pending result or unavailable check blocks delivery. Preview reports the outstanding gate.
- Only for combined publication and installation, once the source and `Check` have been verified, start the read-only Ego preflight in section 3 alongside the isolated build.
- In the invoking repository set `runner="$PWD/.agents/skills/dogfood-annotoai/target.py"`. Create `run=$(mktemp -d "${TMPDIR%/}/annotoai-dogfood.XXXXXX")` and `git worktree add --detach "$run/source" "$commit"`. Run the build only in `"$run/source"`. The main checkout's ignored `dist/` is the live Ego extension and the build script replaces it.
- Use the selected checkout’s `.node-version` and `package.json` package manager pin. With the current pin, use:

  ```sh
  cd "$run/source"
  npx --yes --package node@24.12.0 -c 'node --version && corepack pnpm --version && corepack pnpm install --frozen-lockfile && corepack pnpm build && corepack pnpm test && corepack pnpm exec playwright install chromium'
  python3 -B "$runner" prepare "$run/source" "$ref" "$commit"
  ANNOTOAI_EVIDENCE="$run/browser" npx --yes --package node@24.12.0 -c 'corepack pnpm verify:browser'
  ```

- `prepare` checks the source version and writes a seven-character SHA in `version_name` and the full SHA in `build.json` for the About page and runtime verification. Legacy builds with the full SHA in `version_name` remain readable. Keep the JSON version and artifact SHA-256 it prints. The hash covers the relative paths and bytes of the delivered files. Lock that hash and the commit for delivery. Browser tests use isolated Chromium and the stamped artifact.
- Follow the [extension versioning policy](../../../docs/versioning.md). Deliver the reviewed source version. For `main`, require a higher numeric version if the packaged payload differs from the installed copy and reject a lower version. A branch or tag override may select a different artifact at the same numeric version after showing the version and source.

After all checks pass, run `python3 -B "$S/releases.py" publish "$run/source/dist" "$ref" "$commit" "$artifact_sha256"`. Preserve the returned path as `candidate`, keeping the requested ref even when the original publication source differs. Releases under `~/.local/share/annotoai/releases/<commit>` are immutable. Only publishing main updates main.json. Explicit SHA selection uses the original publication ref. Never prune releases as rollback backups. Report PUBLISHED separately from installation. Remove only the clean temporary worktree after publication, retaining evidence and the locked identity.

## 3. Install and verify Ego

Read `ego-browser skill` and the installed `ego-browser-use` instructions. Target configuration lives in [target.py](target.py). It is pinned to the existing daily Profile 1 and its known enabled unpacked AnnoToAI extension, with the exact install path and ID checked against Ego. Preserve the extension ID and browser storage for drafts, history and settings.

- Inspect with `python3 -B "$runner" inspect`. Report the observed manifest version and file digest. A legacy install without the runtime stamp has unknown commit identity unless independent historical evidence establishes it. For `doctor` or `--preview`, report the read-only findings and stop before any smoke or installation.
- For an expected reload, check for open annotation sessions in the inspected profile. Use the extension's [per-tab toolbar state](../../../src/toolbar.ts) to find candidate tabs and verify that their overlays are still open. Report any part of the check that could not be verified.
- If sessions are open, tell the user how many will be interrupted and ask whether to reload now or let them exit annotation mode first. Continue isolated checks while waiting. Proceed after explicit reload confirmation or after verifying that the user exited the open sessions. If the session check preceded a wait and there is no explicit reload confirmation, refresh it before deploying.
- If coordination spans turns, retain the published path, full ref, commit, version, digest and verification evidence. Recheck the saved identity before deployment. Missing or changed published bytes are BLOCKED. Never silently replace the candidate.

Deploy with:

```sh
python3 -B "$runner" deploy "$candidate" "$ref" "$commit" "$artifact_sha256"
```

Pass `--reinstall` only when explicitly requested. Hold the target lock through installation and recording. The helper independently reads Ego's enabled entry, path, runtime manifest and the two JS resource digests and the build.json digest for short labels. A matching active commit and artifact plus an open/exit toolbar smoke on a temporary loopback page permit a skip. The smoke exercises the installed content script and overlay and closes its own tabs. Native toolbar button and keyboard shortcut are outside this smoke.

When replacing files, the helper atomically swaps sibling-volume directories while preserving the path and extension ID, then clicks only AnnoToAI's reload button. Verification requires the same active path and ID, matching runtime stamp and artifact SHA, and the loopback smoke. The browser stays running. If the installation is missing, disabled, duplicated, or points elsewhere, report `BLOCKED` and re-establish the intended target with the user. Avoid uninstalling the daily copy.

On a failure after swap, restore the pre-run bytes and reload only if the old runtime matched the backed-up files and both saved digests still match. Verify the restored copy and report the final actual state. Preserve unclear or failed recovery directories and the previous baseline. A crash may leave the disk build and loaded runtime out of sync. Read both before deciding recovery. Retain evidence separately under the run directory if it supports an open failure.

## 4. Report and retain recovery files

State lives at `~/.local/state/annotoai/ego-profile-1/history.json`. Keep its lock sidecar. The runner preserves the first observed starting identity, even when it is unknown, across interrupted first installs. On verified success it atomically records the baseline and new comparison receipt, preserving older pending receipts. Report the old verified identity and immediately preceding actual identity when they differ. Record the full selected source, version, SHA, final active identity, action and verification evidence. Never label an unknown prior range as newly delivered. A missing proof is `UNVERIFIED`; a contradictory check or failing smoke is `FAILED`; a blocked prerequisite is `BLOCKED`. A verified skip with a known empty comparison and no pending reports is `NO CHANGE`. Other verified outcomes are `VERIFIED`.

成功更新后，报告开头写 **What's New**，用 2–4 句自然中文说明与上次验证版本相比，用户在哪个操作中能感受到什么变化、少了什么麻烦、是否需要调整操作。同版本写「与上次更新相比」。例如，若净变化确实修复窄窗口遮挡，可写「与上次更新相比，窄窗口里也能看到标注工具栏的复制按钮。现在可以直接复制标注，无需先拉宽窗口。」提交号、PR 和验收证据另列。

用回执端点核对 `git log --left-right OLD...NEW`、`git diff OLD NEW` 和实际打包内容，区分撤销、同提交不同摘要、手工升级及历史差异。手工升级后跳过安装但有已验证差异也写摘要。回退或切分支写清恢复和失去的功能。仅内部变化如实说明。起点未知或证据不足时说明无法比较。无差异、仅发布、预览或未通过验收时省略摘要。旧回执独立标为重报，不计入本次变化。

Replay older receipts before the new receipt in the evidence section. Use each receipt's saved Git ranges and run `gh api "repos/ren2019/AnnoToAI/commits/$sha/pulls"` for included commits, including squash merges. Deduplicate and link only related merged PRs. Describe direct commits, incomplete associations, and any removed changes or reverts. If ancestry lookup fails, retain the endpoints and label comparison unavailable. Summarize user-visible changes in Chinese with the relevant PRs. Use `technical-writing` only if requested. Keep receipts pending in Codex chat because final-reply delivery confirmation is unavailable. Show their IDs for stable replay. Report cleanup failures independently.

The user approved retaining the most recent verified rollback backup and unresolved failure evidence. Under the lock, after a successful verified replacement, the runner retains the freshly verified rollback copy and reclaims only older managed backups with intact matching rollback receipts. If the pre-run copy fails rollback qualification, preserve the previous verified rollback and all unresolved directories. Cleanup is scoped to the helper’s state backup directory. Keep historical `.audit/`, unrelated files, browser profiles, and active files outside that scope.
