# Changelog

All notable changes to `gsd-for-omp` are recorded here in [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) style. The canonical changelog filename is **CHANGELOG.md**. See the [README](README.md) for the current installation and usage documentation. Entries up to 1.0.25 were released as `gsd-omp` from [tchivs/gsd-omp](https://github.com/tchivs/gsd-omp).

## [Unreleased]

## [1.1.13] - 2026-12-30

- Maintenance release.

## [1.1.12] - 2026-12-18

### Fixed

- Native phase commands accept `--ws NAME`. Phase pickers follow the active workstream and recognize phase-prefixed context and research files (#14).

## [1.1.11] - 2026-12-18

### Fixed

- Restored installation and extension startup with GSD Core 1.25.0 (#17, #19).
- `/gsd-status` now reads the workstream selected by `GSD_WORKSTREAM` on GSD Core 1.25.0.

## [1.1.10] - 2026-12-08

### Fixed

- `/gsd:execute-phase` now aliases the native `/gsd-execute-phase` handler, including its task-isolation preflight, session-only default activation and parent-checkout guard, instead of falling through to a skill-only run.

## [1.1.9] - 2026-12-08

- Maintenance release.

## [1.1.8] - 2026-12-03

- Maintenance release.

## [1.1.7] - 2026-11-25

### Changed

- Updated the bundled `@opengsd/gsd-core` dependency to `^1.23.0`. Run `gsd-for-omp install` after updating to refresh the projected agents and skills.

### Security

- Refreshed the lockfile to clear moderate transitive `hono` and `@hono/node-server` advisories.

## [1.1.6] - 2026-11-19

### Fixed

- The GSD language picker no longer comes back for a project that was already set up. The language chosen in OMP (and an explicit interaction style) is remembered per project in `<runtime-root>/.gsd-for-omp-project-preferences.json`. When `.planning/config.json` loses `response_language`, for example because a `git checkout`, stash, pull or branch switch dropped the uncommitted edit, the next session writes it back and shows `Restored GSD language: <language>` instead of asking again.

## [1.1.5] - 2026-11-05

### Changed

- Updated the bundled `@opengsd/gsd-core` dependency to `^1.20.0`. Run `gsd-for-omp install` after updating to refresh the projected agents and skills.

## [1.1.4] - 2026-10-29

### Changed

- Updated the bundled `@opengsd/gsd-core` dependency to `^1.19.0`. Run `gsd-for-omp install` after updating to refresh the projected agents and skills.

### Security

- Refreshed transitive dependencies to clear open advisories: `body-parser` 2.4.0, `fast-uri` 3.1.9 and `zod` 4.6.7.

## [1.1.3] - 2026-10-26

### Added

- `/gsd-execute-phase` checks that OMP will offer isolated tasks before the run starts. Without `--interactive`, it stops with a message when `task.isolation.enabled` is off or plan mode hides the task `isolated` option, instead of failing at the first executor dispatch after state reads and config writes. When nothing configures `task.isolation.enabled` (no user, project, env or protocol-host value), it is turned on for the current session only and a notification says so; `config.yml` is not touched. OMP 17 does not expose tool schemas to extensions, so it starts the run unchecked as before. The generated `extensions/gsd-for-omp.ts` wrapper now passes OMP's settings registry to the extension, so run `gsd-for-omp install` after updating.

### Fixed

- The native phase execution guard no longer blocks writes that cannot touch the parent checkout: OMP settings and session URLs (`cfg://`, `local://`, `agent://`, `proc://`, `artifact://`, `skill://`, `omp://`, `history://`), `~/` paths, and files outside the Git checkout, such as `~/.omp/agent/config.yml` or another repository. Hashline, `apply_patch` and `sloppy` edits are now checked against the files named in their payload, including move destinations, so `.planning/` edits pass and any source target blocks the call; previously every edit without a `path` field was blocked. `write xd://<tool>` is checked as a call to `<tool>`, so `xd://gsd_invoke` passes and `xd://ast_edit` on source files still blocks. Unknown targets, unknown URL schemes, and outside paths that resolve into the checkout through a symlink stay blocked.
- The phase execution guard is released when the agent run ends with no native GSD task running and either no task was ever dispatched or the last `[checkpoint]` line reported `failed`. Before, a stale `status: executing` in `STATE.md` kept the guard on for the rest of the session after a run stopped early.
- Projected `gsd-executor` agents create a per-agent `agent-phase{PHASE}-plan{PLAN}` branch before their first commit when HEAD is detached. OMP isolated workspaces start with a detached HEAD, which made the executor's commit safety check refuse every task commit. OMP captures the commits from HEAD in both patch and branch merge modes, and the branch never leaves the isolated workspace.

## [1.1.2] - 2026-10-21

### Added

- In GSD projects, OMP now tells you when a newer `gsd-for-omp` is on npm: one notification per session (in the project's `response_language`) and a `⬆ <version>` marker in the GSD footer. The registry lookup (`npm view gsd-for-omp version`) runs in the background at most once a day, is cached in `~/.cache/gsd-for-omp/update-check.json` (or under `XDG_CACHE_HOME`), and fails silently. The same notice asks for `gsd-for-omp install` when the package was upgraded but the OMP files were not re-projected. The suggested command always carries a shell-quoted `--root` for the session's runtime root, so it also works for custom roots from a terminal without `PI_CODING_AGENT_DIR`. Set `GSD_FOR_OMP_NO_UPDATE_CHECK=1` or `NO_UPDATE_NOTIFIER=1` to turn it off; it is also off when `CI` is set.

## [1.1.1] - 2026-10-21

### Security

- Updated the bundled `@opengsd/gsd-core` dependency to `^1.18.0` and refreshed its transitive dependencies to clear all open advisories: `@modelcontextprotocol/sdk` 1.32.1, `hono` 4.13.13, `@hono/node-server` 2.1.5, `fast-uri` 3.1.8, `ip-address` 10.7.4, `proxy-addr` 2.0.8, and `qs` 6.16.1. The exact `ip-address` 10.3.1 override was removed: it held the package at a vulnerable version, and the normal range now resolves to a patched release.

## [1.1.0] - 2026-10-19

### Changed

- Published to npm as `gsd-for-omp` through GitHub Actions trusted publishing (OIDC, with provenance). Install with `npm install --global gsd-for-omp`, then `gsd-for-omp install`; GitHub release tarball URLs are no longer used.
- `gsd-for-omp update` now queries the npm registry (`npm view gsd-for-omp version`) and installs the newer version with `npm install --global gsd-for-omp@<version>` before re-projecting. It no longer calls the GitHub API, so `GITHUB_TOKEN`/`GH_TOKEN` are not used.
- The README and docs were reorganized: the README is a short project overview, the command catalog moved to Getting Started, and the EoS contract table and model-routing explanation moved to Architecture and Configuration. The documentation also no longer claims that GSD Core's model catalog ships an empty `omp` tier map.
- Release builds roll the `## [Unreleased]` entries of this changelog into a dated version section automatically.

### Fixed

- The documented and enforced GSD Core minimum is now 1.12.0, read from `engines.gsd` in `package.json`; it was incorrectly reported as 1.11.0.
- `npm run lint` now syntax-checks every `.cjs` file under `bin/`, `src/`, `scripts/`, and `test/`, not a fixed list.

## [1.0.27] - 2026-10-19

### Changed

- Updated the bundled `@opengsd/gsd-core` dependency to `^1.17.0` (from `^1.12.0`).

## [1.0.26] - 2026-10-19

### Changed

- Continued the project as `gsd-for-omp`, a fork of `tchivs/gsd-omp`. The npm package, CLI (`gsd-for-omp`), projected extension (`extensions/gsd-for-omp.ts`), ownership manifest (`.gsd-for-omp-manifest.json`), and locale override (`GSD_FOR_OMP_LOCALE`) are renamed accordingly. Remove an existing `gsd-omp` install (`gsd-omp uninstall && npm uninstall --global gsd-omp`) before installing `gsd-for-omp`: both register the same `/gsd-*` commands and agent names.
- Every `main` commit that passes CI is now released automatically.

### Added

- `/gsd-execute-phase` asks the orchestrator to track the run with OMP's native `todo` tool: one item per wave plus the post-wave gates. Contributed by Andrii Panasiuk ([tchivs/gsd-omp#73](https://github.com/tchivs/gsd-omp/pull/73)).

### Fixed

- The projected `gsd-execute-phase` skill carries the same OMP executor dispatch contract as the `/gsd-execute-phase` command, so a skill-driven run no longer stops on GSD Core's `runtime 'omp' declares no executor-isolation primitive` gate. Contributed by Andrii Panasiuk ([tchivs/gsd-omp#74](https://github.com/tchivs/gsd-omp/pull/74)).
- Stopped projecting GSD Core `agents/*.compact.md` variants into the OMP agents directory. Each variant shares its base agent's `name`, and OMP registered the compact file in place of the full agent, so most GSD subagents ran with the compact prompt even when `workflow.compact_content` was off. This matches GSD Core's own installer (`hostBehaviors.skipCompactAgents`). `gsd-for-omp update` removes previously projected compact files; with `workflow.compact_content` enabled, GSD Core falls back to the full agent prompt under OMP ([tchivs/gsd-omp#75](https://github.com/tchivs/gsd-omp/pull/75)).

## [1.0.20] - 2026-08-29

### Added

- Integrated OMP Goal Mode through the optional `goal_updated` event. When the host provides that event, the plugin mirrors the goal objective, status, and token budget in `/gsd-status`, the footer, the widget, and the live status overlay.
- Restored the latest Goal Mode state from the OMP session journal when a session starts or reloads.

### Changed

- Added a continuation guard: while an active Goal Mode objective is running, GSD continuation prompts remain pending so the Goal Mode and GSD continuation loops do not compete. Pause or drop the goal before running `/gsd-next`.
- Kept Goal Mode host-owned and optional. Hosts without `goal_updated`, including OMP 17, retain the rest of the GSD integration and simply omit this optional status surface.

Related: [PR #57](https://github.com/tchivs/gsd-omp/pull/57), [release PR #58](https://github.com/tchivs/gsd-omp/pull/58).

## [1.0.19] - 2026-08-29

### Added

- Deepened native OMP integration around `/gsd-status`, including native controls for context compaction, stopping the current turn, branching and navigating the session tree, switching sessions, and reloading runtime state.
- Added OMP argument completion and session naming where projected skills expose stable parameter contracts.

### Changed

- Unified native task execution, context usage, compaction, retry, and asynchronous job state under the `/gsd-status` status surface, widget, footer, and overlay while keeping native task tracking internal.

Related: [PR #55](https://github.com/tchivs/gsd-omp/pull/55), [release PR #56](https://github.com/tchivs/gsd-omp/pull/56).

## [1.0.18] - 2026-08-29

### Changed

- Refined the OMP status widget layout with visual progress bars and clearer blocker and concern indicators.

Related: [PR #53](https://github.com/tchivs/gsd-omp/pull/53), [release PR #54](https://github.com/tchivs/gsd-omp/pull/54).

## [1.0.17] - 2026-08-29

### Changed

- Kept native task execution internal to the extension and removed the public `/omp-native` command.
- Directed native execution status and continuation guidance to `/gsd-status`; host smoke coverage verifies that `/omp-native` is not exposed.

Related: [PR #51](https://github.com/tchivs/gsd-omp/pull/51), [release PR #52](https://github.com/tchivs/gsd-omp/pull/52).

[Unreleased]: https://github.com/GManzato/gsd-for-omp/compare/v1.1.13...HEAD
[1.1.13]: https://github.com/GManzato/gsd-for-omp/compare/v1.1.12...v1.1.13
[1.1.12]: https://github.com/GManzato/gsd-for-omp/compare/v1.1.11...v1.1.12
[1.1.11]: https://github.com/GManzato/gsd-for-omp/compare/v1.1.10...v1.1.11
[1.1.10]: https://github.com/GManzato/gsd-for-omp/compare/v1.1.9...v1.1.10
[1.1.9]: https://github.com/GManzato/gsd-for-omp/compare/v1.1.8...v1.1.9
[1.1.8]: https://github.com/GManzato/gsd-for-omp/compare/v1.1.7...v1.1.8
[1.1.7]: https://github.com/GManzato/gsd-for-omp/compare/v1.1.6...v1.1.7
[1.1.6]: https://github.com/GManzato/gsd-for-omp/compare/v1.1.5...v1.1.6
[1.1.5]: https://github.com/GManzato/gsd-for-omp/compare/v1.1.4...v1.1.5
[1.1.4]: https://github.com/GManzato/gsd-for-omp/compare/v1.1.3...v1.1.4
[1.1.3]: https://github.com/GManzato/gsd-for-omp/compare/v1.1.2...v1.1.3
[1.1.2]: https://github.com/GManzato/gsd-for-omp/compare/v1.1.1...v1.1.2
[1.1.1]: https://github.com/GManzato/gsd-for-omp/compare/v1.1.0...v1.1.1
[1.1.0]: https://github.com/GManzato/gsd-for-omp/compare/v1.0.27...v1.1.0
[1.0.27]: https://github.com/GManzato/gsd-for-omp/compare/v1.0.26...v1.0.27
[1.0.26]: https://github.com/GManzato/gsd-for-omp/compare/v1.0.25...v1.0.26
[1.0.20]: https://github.com/tchivs/gsd-omp/releases/tag/v1.0.20
[1.0.19]: https://github.com/tchivs/gsd-omp/releases/tag/v1.0.19
[1.0.18]: https://github.com/tchivs/gsd-omp/releases/tag/v1.0.18
[1.0.17]: https://github.com/tchivs/gsd-omp/releases/tag/v1.0.17
