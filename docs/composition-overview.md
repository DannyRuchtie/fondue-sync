# Component composition overview

Generated from the pinned source inventory, authored recipes and `recipes/composition-policies.json`. Rebuild to discover new source families. Recommendations are not approval or live Figma verification.

| Component | Approach | Candidate regions | Generator status | Conditional / scope review |
|---|---|---|---|---|
| charts / AreaStackChart | data-driven | — | No slot planned | — |
| charts / BarChart | data-driven | — | No slot planned | — |
| charts / ChartHeading | data-driven | — | No slot planned | Rich title / icon: ChartHeading permits a ReactNode title and icon, plus a text description. Text properties and icon swaps cover ordinary headings; consider a content region only for confirmed rich-title compositions. Source: `packages/charts/src/components/ChartHeading/ChartHeading.tsx:7` |
| charts / Legend | data-driven | — | No slot planned | Repeated entries: Legend repeats names with corresponding series markers and colors. Prefer entries from the chart series data; consider linked repeatable items only for a manually composed specimen. Source: `packages/charts/src/components/common/components/Legend.tsx:9`, `packages/charts/src/components/common/components/Legend.tsx:18` |
| charts / LinearGauge | data-driven | — | No slot planned | — |
| charts / LineChart | data-driven | — | No slot planned | — |
| charts / PieChart | data-driven | — | No slot planned | — |
| charts / Tooltip | data-driven | — | No slot planned | Repeated value rows: Chart tooltip content repeats typed data entries with values and optional series metadata. Prefer chart/sample data; consider linked rows only for independently editable specimens, not unrestricted application content. Source: `packages/charts/src/components/common/components/Tooltip/TooltipContent.tsx:14`, `packages/charts/src/components/common/components/Tooltip/TooltipContent.tsx:49` |
| charts / Treemap | data-driven | — | No slot planned | — |
| components / Accordion | repeated | Items, Item content | Available | Header action: Accordion.Slot accepts a named action in the header; the current configured contracts cover repeated items and expanded content. Review the header action as an extension of the existing Accordion family; it is not an additional slot family. Source: `packages/components/src/components/Accordion/Accordion.tsx:414` |
| components / AssetInput | fixed | — | No slot planned | Preview parts, Metadata / actions: Preview accepts at most four image/icon parts; Metadata accepts React children. Preserve the four-part preview bound and source input anatomy; prefer media swaps and text properties before richer metadata/action composition. Source: `packages/components/src/components/AssetInput/AssetInputPreview.tsx:9`, `packages/components/src/components/AssetInput/AssetInputMetadata.tsx:7` |
| components / Badge | fixed | — | No slot planned | — |
| components / Box | layout | Children | Available | — |
| components / Button | fixed | — | No slot planned | — |
| components / Card | content | Body, Footer, Banner content | Available | — |
| components / Checkbox | fixed | — | No slot planned | — |
| components / ColorPicker | fixed | — | No slot planned | — |
| components / DatePicker | fixed | — | No slot planned | — |
| components / Dialog | content | Body, Footer actions | Available | — |
| components / Divider | fixed | — | No slot planned | — |
| components / Dropdown | repeated | Items, Groups | Available | — |
| components / EditableText | fixed | — | No slot planned | — |
| components / Flex | layout | Children | Available | — |
| components / Flyout | content | Surface content, Body, Footer actions | Available | — |
| components / Grid | structured | Cells | Available | — |
| components / Heading | fixed | — | No slot planned | — |
| components / Label | fixed | — | No slot planned | — |
| components / Link | fixed | — | No slot planned | — |
| components / LoadingBar | fixed | — | No slot planned | — |
| components / LoadingCircle | fixed | — | No slot planned | — |
| components / Notice | content | Body, Actions | Available | — |
| components / OrderableList | repeated | Items | Available | — |
| components / RadioList | repeated | Options | Available | — |
| components / RouterProvider | code-only | — | No slot planned | — |
| components / ScrollArea | layout | Children | Available | — |
| components / Section | layout | Children | Available | — |
| components / SegmentedControl | repeated | Segments | Available | — |
| components / Select | repeated | Items, Groups | Available | — |
| components / Slider | fixed | — | No slot planned | — |
| components / SplitButton | fixed | — | No slot planned | — |
| components / Switch | fixed | — | No slot planned | — |
| components / Table | structured | Rows, Cells, Cell content | Available | — |
| components / Tabs | repeated | Triggers, Panel content | Available | — |
| components / Tag | fixed | — | No slot planned | Secondary content, Hover content: Tag exposes ReactNode secondary and hover content; plain label editing is already a text property. Keep labels as TEXT and icon/dismiss properties; review richer secondary/hover content only. Source: `packages/components/src/components/Tag/Tag.tsx:59` |
| components / Text | fixed | — | No slot planned | — |
| components / Textarea | fixed | — | No slot planned | Actions / decorator: Textarea.Slot accepts React children in left/right decorator regions. Keep value, placeholder and state properties; review a bounded decorator/action region for confirmed compound use cases. Source: `packages/components/src/components/Textarea/Textarea.tsx:324` |
| components / TextInput | fixed | — | No slot planned | Left adornment, Right adornment: TextFieldSlot accepts arbitrary React children in named left/right regions. Keep text and icon properties for ordinary inputs; review named regions only for compound adornments that a swap cannot express. Source: `packages/components/src/components/TextInput/TextInput.tsx:187` |
| components / ThemeProvider | code-only | — | No slot planned | — |
| components / Tooltip | content | Content | Available | — |
| components / Tree | structured | Rows, Nested children | Available | — |
| rte / FloatingModalWrapper | content | Content | Available | — |
| rte / RichTextEditor | data-driven | — | No slot planned | — |
| rte / Toolbar | content | Actions | Available | — |
| rte / ToolbarButton | data-driven | — | No slot planned | — |

7 additional family candidates require a conditional composition review; 1 existing-family region requires a separate scope review. These are recommendations, not available or required slots. Current policy modes: 20 fixed, 11 data-driven and 2 code-only families.

21 of 21 required composition families have their configured slot contracts in every supported state. “Available” describes generator coverage; native verification and published-consumer acceptance are separate. Use Sync → Compose with slots to insert an editable family. Table, radio, tab, tree and grid actions assist with coordinated edits. Existing sample components retain their identities. See [designer requirements](designer-composition-requirements.md) and the [implementation checklist](slot-implementation-checklist.md).
