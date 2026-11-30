# Native sections and adjacent documentation

**Library / …** browsing pages group each component family in a native Figma Section. Components, Charts, Rich text and Product patterns keep their own pages. Each Section contains real native instance previews, friendly profile labels and one concise family guide. The guide explains purpose, usage and represented controls without repeating the same coverage paragraph for every profile.

A preview starts with the exact first represented source configuration. Additional native previews cover every represented property value per source profile, including each size, using the closest available source configuration rather than every Cartesian combination. Existing preview identities remain stable. The representative labels do not assert React defaults. Supported native properties remain editable. Icons use the exact 24px optical source. Source geometry and typography are not rescaled to fit a gallery tile. Normal updates refresh the galleries; compatible updates append missing previews safely while preserving existing cards and guide copy.

Detailed main sets and their full profile guides live on corresponding **Source components / …** pages. Main component, variant, child and guide IDs are preserved. Every sync arranges managed source sets beside their usage guides in category-grouped, wrapping shelves instead of a single long column. Figma descriptions and source links remain on the native definitions. Moving masters removes their editor outlines and long variant names from the consumer browsing pages without detaching previews.

Documentation panels use the shared dim surface, 12px radius, 24px padding on every side and 16px gaps through the corresponding library variables. Their width stays fixed while text fills the inner width and grows in height; panels and surrounding layouts reflow instead of clipping the last line. Gallery guides retain their 360px text width inside a 408px panel. Color usage guidance uses the same treatment and retains its existing text identities. Local descriptions and their actual fonts remain intact.

Existing Foundations and Animations documentation is maintained only through explicit `presentationNodes` ledger registrations under `documentation/…`, with matching `presentation-key` and `presentation-type=FRAME` metadata. The registered Foundations roles are spacing, borders, radius and shadows; the Animations roles are choose-motion and implementation. Maintenance preserves each existing outer width and child ID, grows containing frames/sections, and moves following content only where it intersects the growing panel horizontally. It does not adopt frames by displayed name or edit source components.

The **Colors** page groups semantic roles by purpose, with usage guidance and exact Light/Dark mode previews. Primitive ramps are grouped by hue and ordered numerically, including shade 100 after 95. Effect implementation colors are separate. Every sample uses the source variable; presentation typography uses shared styles. Auto Layout padding, gaps, borders and radii bind to exact source variables or explicitly documented source-derived constants.

Examples retain full-size screen Sections with adjacent source-backed captions. Scenarios start on separate canvas rows, with viewport widths ordered from widest to smallest within each scenario. Rows wrap only when their measured Sections exceed the canvas packing width. Names without a trailing `/ Npx` viewport suffix remain standalone scenarios. They remain editable compositions with connected native instances.

## Identity and recovery

Ownership comes from stable ledger keys, never a matching displayed name. The ledger records Sections, presentation nodes and preview instances. A missing or changed managed identity stops generation rather than creating a duplicate. A preview swapped to an unrelated source is preserved and reported as a conflict. A changed first source variant requires an explicit migration.

Before reparenting any main or detailed guide, the organizer records an exact-ID move audit. Repeated generation reuses existing nodes. It does not detach instances, rename source variants or overwrite variant overrides. Source assets continue to use the engine's applied-snapshot drift checks.

Sections position the gallery and guide. Their inner content uses Auto Layout and measures actual source bounds. Unrelated page nodes stay in place; generated sections start below them. On Examples, only unrelated nodes intersecting the managed rows' horizontal area reserve space above those rows; a separate demo column to the right does not push production examples down. Local documentation edits are preserved and reported. The automated organizer does not delete empty previous pages.

## Verification

`tests/galleries.test.ts`, `tests/colors.test.ts` and `tests/documentation.test.ts` cover grouping, numeric shade order, native modes and aliases, exact optical selection, concise copy, identity preservation, drift rejection, fresh installation, exact-ID move audits, token-responsive layout and repeated generation. `tests/sections.test.ts` covers the screen Section organizer. The full released-bundle API model checks initial import and a repeat with zero additional writes.

These tests establish model behavior. Actual native migration and visual evidence are recorded separately in [native runtime evidence](native-runtime-evidence.md).
