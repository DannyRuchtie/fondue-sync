# Working on Fondue Sync

This is the shared contributor guide for coding agents and human maintainers. It
applies to this repository, regardless of model, editor, or tool provider. Read it
before changing implementation. `CLAUDE.md` and `QWEN.md` point here; keep project
rules here rather than maintaining separate copies for each agent.

This guide describes the implementation inspected on 2026-11-26. Paths and
invariants are more useful than historical counts. Verify the current code and
generated reports when behavior, coverage, or delivery status matters. These
instructions do not grant permission to modify a live library, publish it, or
create an external PR beyond the user's requested scope.

## 1. Start here

1. Read the task and inspect `git status --short` and the relevant diff. Worktrees
   may already contain substantial unfinished work. Preserve unrelated changes;
   do not reset, clean, or regenerate everything just to obtain a clean tree.
2. Read `README.md` for the user workflow and `docs/maintainer-guide.md` for source
   ownership. Use the module map below to find the implementation and tests.
3. Identify the change boundary: upstream Fondue, native recipes, sync engine,
   presentation, plugin UI, reverse mapping, or PR companion. Fix the owning
   source, then regenerate its outputs if needed.
4. For updates or migrations, understand stable identities, saved definitions,
   current snapshots, and recovery before writing a patch.
5. Make a focused change. Run the relevant checks, inspect the resulting diff,
   and report what was actually verified and what still needs native acceptance.

All commands below run from the repository root (`fondue-sync`), not its parent
`Fondue` directory. This project uses npm. The upstream workspace uses its own
tooling; do not interchange package managers or lockfiles.

## 2. What the product does

Fondue Sync is a Figma Design development plugin with two workflows:

- **Sync:** turn a pinned, released Fondue snapshot into native Figma variables,
  shared text/effect styles, optical icon components, component sets, patterns,
  guides, and examples; compare and update existing managed assets in place.
- **Push changes:** inspect selected managed Figma objects and propose supported
  style/token edits back to `Frontify/fondue` through an authenticated local
  companion that previews an exact diff and creates a draft PR.

The release cycle is: upstream change → review/merge/release → reviewed plugin
bundle → Compare/Update in the source library → Figma publication → consumer
acceptance. A draft PR, plugin build, native canvas update, library publication,
and consumer-file update are separate outcomes.

Ordinary designers use published library instances. The plugin maintains the
source library or proposes changes; it is not a live React renderer, a general
Figma-to-React compiler, or an automatic publisher.

## 3. Source ownership and build pipeline

There are three distinct inputs in a typical local layout:

| Location            | Role                                                          | How to treat it                                                                          |
| ------------------- | ------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| This repository     | Plugin, recipes, companion, tests, generated bundle           | Author plugin changes here                                                               |
| `.cache/release`    | Disposable export of the pinned upstream commit               | Read as baseline; never author fixes here                                                |
| Sibling `../source` | Separate Fondue source checkout; default push target checkout | Inspect its own instructions/status before editing; never assume it matches the baseline |

`scripts/prepare-source.mjs` fetches the exact release tag into
`.cache/upstream.git`, verifies the commit, replaces `.cache/release`, and writes
`.cache/source-lock.json` with SHA-256 hashes. Do not store work in this cache.

The inspected baseline is `@frontify/fondue@13.11.1`, commit
`ebcc9b8579a7f862f43a2732f5a5b9c3105e6796`. The source tag/commit live in
`scripts/prepare-source.mjs`; bundle constants and provenance live in
`scripts/build-bundle.mjs`. The package archive is not independently verified by
the registry-reference metadata. Do not claim that a recorded npm integrity
string proves archive verification.

The forward pipeline is:

```text
pinned upstream source + source lock
  + reviewed recipes + fixtures + mappings
  → scripts/build-bundle.mjs
  → bundles/fondue-<release>.json + generated coverage reports
  → scripts/audit-variant-coverage.mjs (npm run bundle)
  → scripts/build.mjs
  → dist/manifest.json + dist/code.js + dist/ui.html
  → Figma runtime
```

`npm run build` packages the existing JSON bundle; it does not regenerate recipes
or refresh upstream source. `src/plugin.ts` imports a versioned bundle explicitly.
Changing a recipe or renderer without rebuilding its bundle can ship stale
definitions/provenance even if TypeScript compiles.

The builder hashes a declared list of renderer files into `rendererRevision`,
and records definition inputs/provenance in the bundle. If you move rendering
logic or add a rendering dependency, review this list too. A revision change can
affect many managed definitions; inspect the resulting update plan and migration
implications rather than deleting revision tracking to reduce the diff.

### Authored files versus generated outputs

Author recipes in `recipes/`, runtime/UI code in `src/`, scripts in `scripts/`,
and approved fixture data in `fixtures/`. Generate `bundles/`, `dist/`, and
builder-owned coverage JSON using their scripts. Do not patch generated geometry
or coverage totals to conceal a source or generator defect. Not every file in
`docs/` is generated: prose, evidence, and review records have separate ownership.

To adopt a new upstream release, update and verify the pin, bundle constants and
provenance, explicit plugin bundle import, affected recipes/mappings, and tests
together. Review package alignment, source defects, visual enums, tokens, and
migrations. Do not replace the baseline with an arbitrary newer checkout or mix
package versions to make a failing test pass.

## 4. Implementation map

| Area                      | Owning files                                                                                                                                                   | What to inspect before changing it                                                      |
| ------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| Bundle types              | `src/schema.ts`                                                                                                                                                | Stable IDs, layer kinds, slot specs, native bindings, recipe policies                   |
| Source extraction/build   | `scripts/build-bundle.mjs`, `scripts/prepare-source.mjs`                                                                                                       | Source lock, aliases, units, provenance, coverage and fingerprints                      |
| Native definitions        | `recipes/index.mjs`, `foundations.mjs`, `controls.mjs`, `patterns.mjs`, `composable.mjs`, `media-components.mjs`                                               | Released anatomy, finite axes, limitations and canonical dependencies                   |
| Token/style mapping       | `recipes/token-bindings.mjs`, `paint-bindings.mjs`, `typography-bindings.mjs`, `chart-colors.mjs`                                                              | Category matching, exact aliases, modes and reviewed adaptations                        |
| Synchronization/rendering | `src/engine.ts`                                                                                                                                                | `inspect`, `sync`, `layer`, `applyRecipe`, `checkpoint`, `save` and dependency ordering |
| Planning/drift            | `src/plan.ts`, `src/snapshot.ts`, `src/preflight.ts`                                                                                                           | Three-way comparison, authored versus resolved state, migration blockers                |
| Durable state/retry       | `src/metadata.ts`, `src/recovery.ts`, `src/checkpoint.ts`                                                                                                      | Chunk commits, pending records, tagged subsets, named recovery versions                 |
| Native slots              | `src/slots.ts`, `src/composer.ts`, `src/install-compositions.ts`, `recipes/slot-*.mjs`                                                                         | Library defaults versus instance content, coordinated helpers, narrow installation      |
| Composition policy        | `recipes/composition-policies.json`, `src/composition-*.ts`, `src/composition-*.mjs`                                                                           | Required recipes/slots, fixed/data-driven/code-only families, conditional reviews       |
| Categories/properties     | `src/component-categories.json`, `src/component-categories.mjs`, `src/component-properties.mjs`, `src/organization.ts`                                         | Display paths versus identity, stable property references, narrow name migration        |
| Presentation              | `src/presentation.ts`, `src/sections.ts`, `src/galleries.ts`, `src/colors.ts`, `src/documentation.ts`                                                          | Page roles, stable sections, linked galleries, documentation ownership                  |
| Examples/responsiveness   | `recipes/examples.mjs`, `additional-examples.mjs`, `responsive-additions.json`, `fixtures/demo.json`, `src/responsive-*.ts`, `scripts/export-responsive-*.mjs` | Preserve historical examples, explicit responsive specimens, guarded append operations  |
| Offline images            | `fixtures/media/manifest.json`, `scripts/image-assets.mjs`, `src/images.ts`, `src/image-migrations.ts`, `src/image-migration-approvals.json`                   | Exact bytes/digest, provenance, decoding preflight and migration ownership              |
| Plugin entry/UI           | `src/plugin.ts`, `src/ui.html`, `src/update-ui.ts`, `src/updates.ts`                                                                                           | Busy guard, message protocol, checkpoints, startup checks, error reporting              |
| Selection/reverse mapping | `src/push-selection.ts`, `recipes/reverse-mappings.mjs`, `scripts/push-patches.mjs`                                                                            | Scope isolation, imported baseline, exact source targets and ambiguity                  |
| Companion/token PRs       | `src/push-ui.js`, `scripts/push-service.mjs`, `push-github.mjs`, `push-tokens.mjs`, `push-validation.mjs`                                                      | Authenticated previews, freshness, exact commits, isolated generation, retry safety     |

Names in a row after its first path are relative to the same directory unless
shown otherwise. Use `rg` to locate symbols and the matching tests; avoid loading
the entire large bundle or engine when a focused search is sufficient.

## 5. Non-negotiable synchronization invariants

### Stable identities are the compatibility contract

Keep recipe IDs, variant IDs, logical layer IDs, managed native node IDs,
component property references, and variable/style IDs stable across compatible
updates. Preserve main components and linked instances. A visual match after
deleting/recreating a component does not establish compatibility.

Display names are not ownership evidence. The ledger and shared metadata own
assets; a similarly named unmanaged page/component must not be adopted, replaced,
or deleted. Category display paths belong in `assetName`/`libraryCategory`, not
in rewritten source recipe identities.

Removed source assets are retained and reported. Missing managed assets stop
normal updates rather than silently creating replacements. Structural changes
such as variant removal, layer type/reparenting changes, icon geometry changes,
or token type/collection changes need the applicable explicit migration path.
Read `migrationProblems` and `checkMigration` before deciding compatibility.

### Compare three states, not two

Each managed record keeps its native reference, the last applied source
`definition`, and the last applied native `snapshot`. The next bundle supplies
the new desired definition; the current Figma object supplies actual state.

| Condition                                          | Planning behavior                                                    |
| -------------------------------------------------- | -------------------------------------------------------------------- |
| No saved baseline                                  | Create candidate; other ownership/preflight rules still apply        |
| Baseline exists, native asset missing              | `missing`; restore or explicitly migrate                             |
| Actual differs from saved snapshot                 | `conflict`; preserve local edits, including when source is unchanged |
| Actual matches baseline, source definition differs | Update candidate; migration checks still apply                       |
| Both match                                         | Unchanged                                                            |
| Previous managed asset no longer in source         | Retain/report for migration                                          |

Never fix a conflict by replacing the baseline snapshot with current canvas
state, clearing metadata, skipping comparison, or declaring the whole release
applied. Such a change would authorize overwriting edits on a later run.

The compatible-update option preserves conflicting assets and dependent recipes;
missing assets and collection conflicts still block it. While preserving
conflicts, examples and existing guides are held. New overview previews may be
appended using exact native source identities; existing preview content and
unrelated page objects remain intact. Partial work must
remain incomplete. The engine advances the global release/fingerprint only when
the final result is complete.

### Snapshot normalization has narrow exceptions

`snapshot.ts` distinguishes authored state from Figma-derived values. Bound
numeric/color/effect fields may expose resolved values that change with a token
or mode; comparison retains the exact alias rather than treating its resolved
value as an independent edit. Unbound literals, explicit paint opacity, variable
values, binding changes, and ownership metadata must remain visible.

Instances are compared through their linked main and authored overrides rather
than flattening all inherited content. Explicit property choices can matter even
when currently equal to a main's default. Auto Layout-derived geometry and
legacy inherited instance tags also have specific handling. Native escaped
apostrophes in descriptions are narrowly normalized, including repeated
ampersand escaping.

Do not turn these exceptions into general filtering of text, descriptions,
properties, geometry, or metadata. Normalize saved and current representations
consistently. For a new false-conflict fix, prove both that the platform-derived
change compares equal and that a nearby genuine authored edit still conflicts.
Malformed persisted JSON must not be silently accepted.

### Metadata is durable state, not disposable cache

Use `read`/`write` from `src/metadata.ts` for managed records in namespace
`fondue_sync`. The format supports legacy reads and bounded UTF-8 entries:
100,000-byte entry limit, 24,000-byte chunks, immutable generations and a
committed head. Small records can be inline. Integrity checks must fail visibly;
do not blend chunks from different generations or recover corruption as empty
state. Its FNV checksum detects accidental corruption; it is not authentication.

The root asset index uses 16 shards and a header; older schema 1/2 ledgers remain
readable. A record head commit is atomic only for that record. Canvas changes,
asset checkpoints, shards and the root header are not one transaction. Do not
copy a chunk head without its generation data, or rewrite ledger storage with
raw `setSharedPluginData` as a shortcut.

### Preflight and recovery must remain protective

Normal Import/Update, component organization, and editable installation use
`withCheckpoint` at the plugin entry point. It waits briefly and requires a
nonempty saved Figma version ID before invoking the operation. Keep document
metadata writes after that checkpoint. Internal engine calls alone do not supply
this protection; any new live entry point must establish its recovery contract.

Checkpoints are manual whole-file recovery points, not automatic rollback or a
guarantee that unsaved edits reached the server. Restoring one can affect other
collaborators and does not undo published versions or consumer updates.

For caught initial construction failures, `recovery.ts` permits only compatible,
tagged partial trees with a saved pending initial record and matching actual
snapshot. Unknown/duplicate tags, unowned children, missing baselines, changed
source, and drift block automatic retry. Preserve created native IDs when
resuming. A full target definition marked pending is not proof that every target
child was created. Hard termination, unindexed allocations, and ledger-commit
failure remain separate inspection boundaries. Diagnose the original renderer
error before retrying; do not delete partial trees to suppress it.

## 6. Exceptions and adaptations you must understand

### Released source is authoritative, but native coverage is reviewed

Recipes adapt released React/CSS into native Figma. Adding a React prop does not
automatically add its Figma representation. Keep source links, status,
limitations, exposed properties and coverage truthful. Providers can be
code-only. Legacy content and the unreleased `rich-text-editor` rewrite are not
the public released `rte` baseline.

Controls generate declared finite matrices with explicit source-defect
exclusions. The cross-package audit detects direct/local-alias finite visual
enums; it does not prove complete imported/generic type coverage, arbitrary
compound permutations, runtime behavior, or native visual parity. Do not loosen
`knownMissing` merely to pass a new failure. Review the source, implement the
adapter or explicitly justify a narrowly bounded exception.

At inspection, known finite adapter gaps include Dialog fit/fullscreen sizes,
trigger-relative Dropdown/Flyout/Select alignment, and internal RTE Badge/Switch
sizes. These are in `scripts/audit-variant-coverage.mjs`; re-read it when working
on coverage. A sample layout cannot implement browser collision, automatic
placement, responsive layout algorithms, chart data transformations, or Plate
editor behavior.

### Source-token defects are not permission to invent colors

Released references to `--color-primary-pressed`,
`--color-container-success-on-success-container-pressed`, and
`--color-container-disabled-on-disabled` are absent from committed token outputs.
Affected browser text colors inherit ancestor color, so there is no universal
fixed native substitute. Heading's `x-weak` also lacks a released rule. Preserve
explicit omissions/partial status until a reviewed source fix exists. Use the
current generated coverage for totals: older prose about 27 profile exclusions
predates the expanded matrix and must not override current reports.

`docs/source-token-defects.md` explains the investigation;
`scripts/verify-source-token-defects.mjs` is the optional browser reproduction.
Fix ownership upstream, release aligned outputs, then rebuild. Do not silently
choose a nearby token or fetch private live Figma values during a normal build.

### Tokens, typography, optical icons and images

- The release uses explicit 16px root rem conversion. Preserve aliases and
  Light/Dark modes. A workspace unable to support required modes must fail
  clearly rather than flattening them.
- Some geometry bindings match values within spacing/radius/border categories.
  Numeric equality is not proof of the original source token reference. Review
  these when scales change; preserve labeled native constants when unmapped.
- `recipes/chart-colors.mjs` is a deliberate, provenance-labeled brand adaptation
  applied after released tokens. Do not remove it as an accidental discrepancy
  or generalize it into unauthorized remapping of other colors.
- Load required fonts before text mutation. The inspected policy permits the
  confirmed installed `ABC Diatype` alias for `Diatype`, normalizes `SemiBold` to
  `Semi Bold`, and blocks when required fonts cannot load; it does not substitute
  an unrelated font. Native font service timeouts matter. Inspect
  `loadFont`/`preflightFonts` before changing this policy; do not hide errors or
  certify typography from a mocked build.
- Icons use released optical SVG sizes. A missing exact size has an explicitly
  reported 24px fallback; it is not a newly authored optical asset. `apps` lacks
  a 12px source. Preserve geometry identity and explicit migration requirements.
- Images use approved offline fixture bytes with digest/provenance validation.
  Figma `imageHash` is a runtime reference, not portable source identity. Decode
  and validate before canvas allocations; use reviewed image migration approvals
  instead of replacing arbitrary designer image fills.

### Native slots and canonical composition

Use text, visibility, variants and swaps for fixed anatomy. Native slots serve
arbitrary/repeated content only where the versioned composition policy requires
them. Conditional review entries are review candidates, not authorization to
convert every React `children` prop into a slot.

The native `SLOT` wrapper is distinct from its library-owned containing frame;
logical child identity passes through `contentContainer`. Slot defaults belong
to the main component. Instance slot contents belong to the designer and must
not be reset by synchronization. Existing populated frames require explicit
migration; `ensureContentSlot` deliberately refuses to convert them implicitly.
Unsupported native slot APIs must fail visibly.

Preserve sample variants and opt-in editable alternatives. For example, Surface
has `contentMode=sample` versus `slot`; switching existing instances is an
explicit migration/user choice. Table columns, tab pairs, tree hierarchy,
selection groups and grid reflow use explicit composer helpers. A slot alone
does not implement those coordinated behaviors. For Tree, distinguish top-level
Nodes from nested Children; inspect the recipe/helper before changing hierarchy.

Product patterns reuse canonical base-component instances; examples reuse
patterns. Do not redraw controls as unrelated primitives or detach instances to
achieve a screenshot. `compositionPolicy`, `componentPropertyPolicy`, preflight
checks and image approvals authorize specific transitions, not arbitrary
replacement/removal beneath a stable main.

### Narrow operations have narrow authority

| Operation                           | Intended scope and limits                                                                                                                                                                                |
| ----------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Organize components                 | Rename verified managed sets/category paths and patch only the relevant name baseline fields; keep styling and other drift; save per-component prior records; do not advance release/renderer provenance |
| Install missing editable components | Dependency-ordered missing/pending composition installation; reuse existing foundations/mains; validate ownership and slots; leave global release/fingerprint unchanged                                  |
| Responsive packet installer         | Append exact responsive variants/examples to an existing managed library; audit first and retain external rollback evidence; preserve old variants, overrides and global baseline                        |
| Presentation/page organization      | Resolve ledger roles/IDs and aliases; preserve content and linked source assets; do not interpret a display label as new ownership                                                                       |

`installResponsivePacket` is a specialized exported runtime, not a general Sync
button. It requires a matching externally saved audit and a real
`externalRollbackReceipt` before mutation. The code rejects missing/placeholder
receipts but cannot prove the external backup exists. Save the complete audit
(including all chunks), establish the recovery route, and do not invent a
receipt. Keep append operations separate from declaring a full release synced.

Page-role aliases deliberately support historical names. There is a bounded
exception for renaming known intro/divider/Animations presentation pages without
adopting their contents as managed destinations; see `syncManagedPageNames`.
Do not expand this into arbitrary page adoption by name.

## 7. Figma runtime and UI constraints

`scripts/build.mjs` generates the manifest. Edit that script rather than only
`dist/manifest.json`. The inspected build uses dynamic-page access, Figma Design,
ES2017 output, and a classic plugin sandbox; browser and Node APIs are not all
available there. The iframe UI and Node companion have different capabilities.
Metadata byte counting intentionally does not require `TextEncoder`.

Use async native lookup APIs and load managed pages when necessary. A global
`documentchange` listener under dynamic-page access would require loading the
whole document; current push invalidation watches the active page's `nodechange`
plus page/selection/style changes. Keep freshness and busy-state handling intact
when adding messages. Do not silently race two mutations in the same file.

Startup checks for GitHub plugin releases and npm Fondue versions are bounded,
nonblocking notices, not update installation. An unavailable check does not mean
up-to-date. They must not send document content or credentials. These checks use
the manifest's allowed domains; the development companion uses localhost:3848.
Review networking changes explicitly rather than broadening to arbitrary hosts.

Keep product-facing copy about designer actions and results. Put internal
implementation details in maintainer docs unless they help the designer decide.

## 8. Reverse sync and PR companion safeguards

Read `docs/push-changes.md` before changing this path. The inspected default
source root is `../source`, baseline is `.cache/release`, target branch is `main`,
and the development service uses loopback port 3848.

- Limit proposals to the selected object/subtree and required token dependency
  closure. Deduplicate overlapping selections. Changed nested instances require
  direct selection. Normal instance labels remain local.
- An instance edit can propose a shared component change; a token edit can
  affect every consumer. Preserve explicit impact review and acknowledgement.
- Map supported values to exact reviewed SCSS declarations or static JSX utility
  targets. Preserve calculated dependencies. Ambiguous, dynamic, structural or
  behavioral edits require a reviewed adapter/explicit source choice; do not
  guess with broad search-and-replace or regenerate arbitrary React.
- Keep the imported release baseline separate from current target-branch source.
  Check source drift, exact file contents and current branch/commit again at PR
  creation. An earlier successful preview is insufficient after changes.
- Preserve authenticated previews, permitted origins, path validation, proposal
  expiry, selection/proposal invalidation, exact diff binding and idempotent
  retries. Do not remove these to make a demo or retry succeed.
- Keep GitHub credentials in the companion process environment. The Figma UI
  receives a temporary pairing secret, not the GitHub token. Never put secrets
  in plugin data, bundles, fixtures, committed `.env` files, evidence or logs.
- `FONDUE_GITHUB_TOKEN`/`GITHUB_TOKEN`, `FONDUE_SOURCE_ROOT`,
  `FONDUE_BASELINE_ROOT`, `FONDUE_PUSH_BASE`, and `FONDUE_PUSH_SESSION` configure
  the service. Token-building proposals additionally need `FIGMA_ACCESS_TOKEN`
  and the matching installed upstream workspace. See the setup doc for details.
- Token proposals use repository-owned `packages/tokens/repository-tokens.json`
  and an upstream input hook. This is an explicit ownership change requiring
  maintainer review, not an automatic replacement for upstream Figma ownership.
- New/changed token PRs require isolated generation and reviewed generated
  exports. Validate aliases/cycles/collisions, px/rem conversion and required
  modes. Unrelated generated upstream changes block the proposal. Do not bypass
  the build prerequisite by submitting authored input alone.
- A proposal does not advance imported Figma baselines or publish a library.
  Test against mocked GitHub unless a live external PR is explicitly in scope.

Targeting style declarations preserves existing semantics/handlers, but is not
proof of accessibility. Keyboard, focus, labels, ARIA, contrast, sizing and affected
visual states still need the relevant upstream checks and maintainer review.

## 9. Change recipes and validation workflow

### Commands

```sh
# Initial setup (Node 22 matches current CI; maintainer minimum is Node 20).
npm ci
npm run source

# Local implementation checks.
npm run typecheck
npm test
npm run build

# Regenerate source/recipe/renderer-dependent artifacts and run all local checks.
npm run verify

# Targeted examples, when investigating a specific area.
npx tsx --test tests/snapshot.test.ts tests/plan.test.ts
npx tsx --test tests/recovery.test.ts tests/metadata.test.ts
npx tsx --test tests/push-selection.test.ts tests/push-patches.test.ts
```

`npm run verify` runs bundle generation (including finite variant audit), types,
tests and build. It mutates generated bundle/report/dist files. Inspect status
before and after; keep legitimate generated changes with their owning change
and do not overwrite unrelated work. Do not regenerate artifacts for a prose-only
edit. For a generator change, run generation twice and compare output hashes to
check determinism when relevant; random/time-dependent data must not enter source
definitions or fingerprints.

Current CI prepares source, checks types/tests and builds; it does not separately
invoke `npm run bundle`. Do not assume CI alone proves generated artifacts match
an edited recipe/renderer. The broader local `verify` command matters here.

`npm run format` rewrites broadly. Prefer a targeted Prettier invocation on files
you changed. Do not create a repository-wide formatting diff as part of a fix.
`scripts/verify-push-ui.mjs`, reverse-coverage generation and responsive exporters
are specialized tools; read them and their prerequisites before running them.

### Choose checks that exercise the risk

| Change                               | Relevant tests/review                                                                                                                 |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------- |
| Planning, snapshot, drift, migration | `plan`, `snapshot`, `preflight`, `engine`, `recovery`; positive and negative drift cases                                              |
| Ledger/checkpoints                   | `metadata`, `checkpoint`, `recovery`, `engine`; interruption/corruption and identity preservation                                     |
| Recipes/tokens/properties            | `bundle`, `recipes`, `controls`, `foundations`, `patterns`, binding/property tests; regenerated audit and native parity               |
| Slots/composition                    | `composition-audit`, `composition-overview`, `engine`, `responsive-install`; instance content and coordinated helpers in Figma        |
| Organization/galleries/docs          | `organization`, `sections`, `presentation`, `galleries`, `documentation`; IDs and unrelated drift preserved                           |
| Images/paint/type                    | `images`, `media-components`, `paint-engine`, binding tests, `native-text-regression`; native appearance and aliases                  |
| UI/startup                           | `plugin-startup`, `updates`, applicable UI check; build and native message/error behavior                                             |
| Push companion                       | `push-selection`, `push-patches`, `push-tokens`, `push-validation`, `push-service`, `push-integration`; freshness and rejection paths |

Test names in this table refer to `tests/<name>.test.ts`. Add a meaningful
regression case for a changed compatibility/safety rule; do not merely assert
that a new constant equals itself. A prose-only change needs link/path/content
review, not a fabricated implementation test. Distinguish pre-existing failures
from changes introduced by your patch, and report blocked checks honestly.

### Evidence has separate levels

1. **Static/local:** source lock, deterministic generation, types, model tests,
   bundle audit and plugin packaging.
2. **Native Figma:** actual Plugin API behavior, slots, bindings, loaded fonts,
   visual parity, timing/memory, no-op repeat run, local drift, ID/override
   preservation, and checkpoint restoration in a disposable file.
3. **Published consumer:** publish from an eligible workspace, enable the library
   in another file, accept an update and confirm linked instances/overrides.

Use `docs/verification.md` for the full native and publication protocol. Do not
use the upstream token-authoring file as a test destination. Record the exact
file/workspace, plugin commit, bundle fingerprint, actions, errors and observed
results. Mocked browser messages, screenshots and exported JSON alone do not
prove native update or consumer behavior. A read-only integration cannot be
treated as edit/publication access.

## 10. Common contribution playbooks

**Fix a visual defect:** reproduce against the exact released source; identify
whether it is an upstream defect, recipe mismatch, rendering bug or presentation
issue. Fix that owner, preserve IDs, regenerate if needed, test drift/migration
effects, and verify the affected native states. Avoid a canvas-only correction
that the next build cannot reproduce.

**Add a component/property:** inspect public exports, stories and released
metadata; add a source-backed recipe with stable IDs, finite axes, limitations
and property/binding definitions. Reuse canonical controls. Update category and
composition policies as applicable, regenerate coverage, and review native
usability as well as inventory completeness.

**Fix a false conflict:** capture saved definition/snapshot and current snapshot;
locate the exact authored-versus-derived difference. Add paired regressions for
the intended equivalence and a genuine edit that must still conflict. Keep
baseline normalization narrow; never accept arbitrary current state wholesale.

**Refactor the engine:** preserve ordering, async/native boundaries, public
behavior, checkpoints and persisted formats. Review renderer hashing and test
unchanged/update/conflict/pending paths. Extract incrementally; a refactor must
not quietly become a migration or a fresh import.

**Improve agent instructions:** update this file when an owning path, command,
invariant or reviewed exception changes. Explain why each exception is bounded.
Keep wrappers short; do not copy these rules into competing manuals. Future
agents should be able to find the code/test that supports a rule.

## 11. Documentation reliability and handoff

`README.md` is the designer entry point. `docs/maintainer-guide.md`,
`docs/push-changes.md`, `docs/verification.md`, `docs/recovery.md`,
`docs/slot-implementation-checklist.md`, `docs/designer-composition-requirements.md`,
and `docs/sections.md` provide task-specific detail. Generated reports describe
the bundle they were built from; inspect their provenance and freshness.

Some older docs contain outdated counts/status or links to files absent locally
(including architecture/content-slot/runtime pages). Do not invent their
contents or treat a broken link as proof of a feature. Locate the owning code,
tests and dated evidence, state uncertainty, and repair relevant docs when in
scope. Earlier “not run” notes do not erase later scoped native evidence; later
success does not prove every family or consumer scenario was accepted.

Hand off with: the concrete change and reason; authored/generated files affected;
checks actually run and results; native/publication checks not run; remaining
known limitations or migrations. Never claim committed, pushed, published,
installed, fully synced or consumer-accepted unless that exact action succeeded
and you have evidence. Leave unrelated working-tree changes intact.
