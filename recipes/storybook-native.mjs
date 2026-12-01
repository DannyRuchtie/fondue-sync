import { variant } from "./composition-helpers.mjs";
import {
  componentAssetName,
  componentCategory,
} from "../src/component-categories.mjs";

const baseUrl = "https://fondue-components.frontify.com/";
const boxSize = (n) => Math.max(1, n);
function nativeStoryWeight(requested, fontFamily) {
  const weight = Math.min(
    700,
    Math.max(300, 100 * Math.round(requested / 100)),
  );
  // ABC Diatype has no 600 face. CSS weight matching above 500 tries
  // the next heavier face first, which is Bold for these Storybook requests.
  return fontFamily === "Diatype" && weight === 600 ? 700 : weight;
}
const family = (value) =>
  /cranny/i.test(value)
    ? "Cranny"
    : /diatype/i.test(value)
      ? "Diatype"
      : "Inter";
const paint = (hex) =>
  hex ? "#" + hex.replace(/^(......)ff$/, "$1") : undefined;

// The Card padding story uses an inline, single-path image. Keep that simple
// shape editable, while URL images continue through the ordinary asset registry.
export function inlineSvgImage(uri, width, height) {
  if (!uri?.startsWith("data:image/svg+xml,")) return undefined;
  try {
    const markup = decodeURIComponent(uri.slice("data:image/svg+xml,".length));
    const icon =
      /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" viewBox="([\d. -]+)" fill="(#[\da-fA-F]{6})"><path d="([\dA-Za-z., -]+)"\s*\/><\/svg>$/.exec(
        markup,
      );
    if (icon)
      return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="${icon[1]}" fill="${icon[2]}"><path d="${icon[3]}"/></svg>`;
  } catch {}
  return undefined;
}

export function buildNativeStory(entry, capture, imageId) {
  const id = "storybook/" + entry.id;
  const rowId = id + "/rows";
  const rows = [];
  const namespace = entry.title.split("/")[0];
  const component = entry.title.split("/").slice(1).join(" / ") || entry.title;
  const url = new URL("?path=/story/" + entry.id, baseUrl).href;
  const source = entry.importPath?.replace(/^\.\.\//, "") ?? "Storybook index";
  const packageName =
    namespace === "Charts"
      ? "@frontify/fondue/charts"
      : namespace === "Rich Text Editor"
        ? "@frontify/fondue/rte"
        : "@frontify/fondue/components";
  const limitations = [
    "Editable Figma interpretation of the deployed Storybook render. JavaScript behavior stays in Storybook.",
  ];
  for (const issue of new Set(capture.views.flatMap((view) => view.issues)))
    limitations.push(issue);
  const description = capture.description || "";
  const documentation = {
    origin: "storybook-story",
    purpose: description,
    usage:
      "Insert this component from Assets, or copy a linked preview from the overview. The original story includes live behavior and controls.",
    description: [description, ...limitations].filter(Boolean).join("\n\n"),
    properties: "",
    metadataSource: source,
    links: [{ uri: url }],
  };
  const recipe = {
    id,
    name: `${component}/Story · ${entry.name}`,
    package: packageName,
    source: [source],
    status: "partial",
    limitations,
    documentation,
    story: {
      id: entry.id,
      title: entry.title,
      name: entry.name,
      link: url,
      format: "native",
    },
  };
  const isColorPicker = /^components-colorpicker(?:-input)?--/.test(entry.id);
  if (isColorPicker) recipe.compositionPolicy = 1;
  recipe.assetName = componentAssetName(recipe);
  recipe.libraryCategory = componentCategory(recipe);
  let cardIndex = 0;
  let tableIndex = 0;
  const regionCounts = new Map();
  const contentRegions = {
    "fondue-accordion-slot": "Accordion content",
    "fondue-asset-input-preview-slot": "Preview content",
    "fondue-select-slot": "Trigger content",
  };
  function regionName(name) {
    const count = (regionCounts.get(name) ?? 0) + 1;
    regionCounts.set(name, count);
    return count === 1 ? name : name + " · " + count;
  }
  function slot(
    id,
    name,
    geometry,
    children,
    description,
    direction = "VERTICAL",
  ) {
    return {
      id,
      name,
      kind: "frame",
      layout: direction,
      ...geometry,
      gap: 0,
      counterAlign: "MIN",
      contentSlot: { id, name, description },
      children,
    };
  }
  function cardSlots(node, layers) {
    const suffix = ++cardIndex === 1 ? "" : " · Card " + cardIndex;
    const regions = [
      ["banner", "Banner content", /-banner$/],
      ["actions", "Actions", /-actions$/],
      [
        "body",
        "Card content",
        /-(?:title|description|thumbnail-icon|thumbnail-image)$/,
      ],
    ];
    const used = new Set();
    const replacements = new Map();
    for (const [id, name, pattern] of regions) {
      const indexes = node.children.flatMap((child, i) =>
        pattern.test(child.label) ? [i] : [],
      );
      if (!indexes.length) continue;
      const parts = indexes.map((i) => layers[i]);
      const x = Math.min(...parts.map((part) => part.x));
      const y = Math.min(...parts.map((part) => part.y));
      const width = Math.max(...parts.map((part) => part.x + part.width)) - x;
      const height = Math.max(...parts.map((part) => part.y + part.height)) - y;
      const representative = {
        id: "default",
        kind: "frame",
        name: name + " default",
        layout: "NONE",
        width,
        height,
        children: parts.map((part) => ({
          ...part,
          x: part.x - x,
          y: part.y - y,
        })),
      };
      replacements.set(
        indexes[0],
        slot(
          id,
          name + suffix,
          { x, y, width },
          [representative],
          "Replace the story content or add published Fondue components.",
        ),
      );
      indexes.forEach((i) => used.add(i));
    }
    return layers.flatMap(
      (item, i) => replacements.get(i) ?? (used.has(i) ? [] : [item]),
    );
  }
  function singleSpecimen(view) {
    if (
      !/^components-(?:card|table)--/.test(entry.id) ||
      view.regions.length !== 1
    )
      return null;
    let current = view.regions[0];
    while (
      current?.children?.length === 1 &&
      !current.media &&
      !current.border?.length &&
      !current.clip
    ) {
      if (current.tag === "table" || current.label === "fondue-card")
        return current;
      current = current.children[0];
    }
    return current?.tag === "table" || current?.label === "fondue-card"
      ? current
      : null;
  }
  function colorPicker(node, geometry, pickerPart) {
    if (!isColorPicker) return null;
    const find = (region, label) =>
      region.label === label
        ? region
        : region.children?.map((child) => find(child, label)).find(Boolean);
    const text = (region) =>
      region?.text ? [region.text] : (region?.children?.flatMap(text) ?? []);
    const linked = (part, variantProps, instanceOverrides) => ({
      ...geometry,
      name: part.replace(".", " / "),
      kind: "componentInstance",
      recipeId: "components/" + part,
      variantProps,
      instanceOverrides,
    });
    if (pickerPart === "gradient") {
      const [saturation, hue, alpha] = node.children[0]?.children ?? [];
      return linked(
        "ColorPicker",
        { currentFormat: "HEX" },
        {
          values: { visible: false },
          gradient: { layoutSizingHorizontal: "FILL", gap: 0 },
          "gradient/saturation": {
            layoutSizingHorizontal: "FILL",
            height: saturation?.box[3],
          },
          "gradient/hue": {
            layoutSizingHorizontal: "FILL",
            height: hue?.box[3],
          },
          "gradient/alpha": {
            layoutSizingHorizontal: "FILL",
            height: alpha?.box[3],
          },
          "alpha/track": {
            layoutSizingHorizontal: "FILL",
            height: alpha?.box[3],
          },
        },
      );
    }
    if (pickerPart === "values") {
      const currentFormat = text(node)[0] === "RGBA" ? "RGBA" : "HEX";
      const overrides = {};
      for (const [field, prefix] of Object.entries({
        ...(currentFormat === "RGBA"
          ? { red: "R", green: "G", blue: "B" }
          : { hex: "#" }),
        alpha: "A",
      })) {
        const fieldNode = find(node, "color-picker-value-input-" + field);
        if (!fieldNode) continue;
        const [value] = text(fieldNode);
        if (field !== "alpha")
          overrides["values/" + field] = { layoutSizingHorizontal: "FILL" };
        overrides["values/" + field + "/value"] = {
          text: prefix + " " + value + (field === "alpha" ? " %" : ""),
        };
      }
      return linked("ColorPicker.Values", { currentFormat }, overrides);
    }
    if (node.label !== "color-picker-input") return null;
    const trigger = node.children.find((child) => child.tag === "button");
    if (!trigger) return null;
    const [label] = text(trigger);
    return linked(
      "ColorPicker.Input",
      {
        disabled: String(entry.id === "components-colorpicker-input--disabled"),
        isOpen: String(entry.id === "components-colorpicker--in-flyout"),
        currentColor: label === "custom-color" ? "red" : "empty",
      },
      { "color-name": { text: label } },
    );
  }
  function layer(node, key, parent, view, editableRegions = true, pickerPart) {
    const [left, top, width, height] = node.box;
    const geometry = {
      id: key,
      name: node.label || node.tag,
      x: left - parent[0],
      y: top - parent[1],
      width: boxSize(width),
      height: boxSize(height),
    };
    if (node.tag === "#text") {
      const fontFamily = family(node.fontFamily);
      return {
        ...geometry,
        name: node.text.slice(0, 75),
        kind: "text",
        exposeText: false,
        text: node.text,
        width: node.maxLines
          ? geometry.width
          : node.lines > 1
            ? geometry.width + 2
            : undefined,
        maxLines: node.maxLines,
        height: undefined,
        y: geometry.y - Math.max(0, (node.lineHeight - height) / 2),
        fill: paint(node.fill) || "#000000",
        fontSize: node.fontSize,
        lineHeight: node.lineHeight,
        fontFamily,
        fontWeight: nativeStoryWeight(node.fontWeight, fontFamily),
        letterSpacing: node.letterSpacing,
        textDecoration: node.decoration.includes("underline")
          ? "UNDERLINE"
          : node.decoration.includes("line-through")
            ? "STRIKETHROUGH"
            : undefined,
      };
    }
    const linkedPicker = colorPicker(node, geometry, pickerPart);
    if (linkedPicker) return linkedPicker;
    const svg =
      node.svg ||
      inlineSvgImage(node.media?.url, geometry.width, geometry.height);
    if (svg) return { ...geometry, kind: "svg", svg };
    if (editableRegions && node.tag === "table") {
      const slot = table(node, key, geometry, view);
      if (slot) return slot;
    }
    const namedContent =
      editableRegions &&
      (contentRegions[node.label] ||
        (node.role === "dialog" ? "Panel content" : undefined));
    const itemList =
      editableRegions &&
      node.tag === "ul" &&
      node.children.some(
        (child) => child.label === "fondue-orderable-list-item",
      );
    const nested = node.children.map((child, i) =>
      layer(
        child,
        "layer-" + i,
        node.box,
        view,
        editableRegions &&
          !namedContent &&
          !itemList &&
          !(
            node.label === "fondue-card" &&
            /-(?:banner|actions|title|description|thumbnail-icon|thumbnail-image)$/.test(
              child.label,
            )
          ),
        isColorPicker && node.label === "color-picker-input"
          ? child.label === "color-picker-value-input"
            ? "values"
            : child.label === "color-picker-input"
              ? "gradient"
              : undefined
          : undefined,
      ),
    );
    let children =
      editableRegions && node.label === "fondue-card"
        ? cardSlots(node, nested)
        : nested;
    if (namedContent && nested.length) {
      const { width, height } = geometry;
      children = [
        slot(
          "content",
          regionName(namedContent),
          { width },
          [
            {
              id: "default",
              name: namedContent + " default",
              kind: "frame",
              layout: "NONE",
              width,
              height,
              children: nested,
            },
          ],
          "Replace the default content or add linked Fondue components.",
        ),
      ];
    }
    if (itemList && nested.length) {
      const gap =
        nested.length >= 2
          ? Math.max(0, nested[1].y - nested[0].y - nested[0].height)
          : 0;
      children = [
        {
          ...slot(
            "items",
            regionName("Items"),
            { x: nested[0].x, y: nested[0].y },
            nested.map((item) => ({ ...item, x: undefined, y: undefined })),
            "Add or rearrange list items.",
          ),
          gap,
        },
      ];
    }
    const background = {
      ...geometry,
      kind: "frame",
      layout: "NONE",
      radius: node.radius,
      clipContent: node.clip,
      fill: paint(node.cardDescriptionCover || node.fill),
      ...(node.cardDescriptionCover
        ? { bindings: { fills: "color-surface-dim" } }
        : {}),
      opacity: node.opacity,
      children,
    };
    const asset = node.media && imageId(node.media.url);
    if (asset) {
      background.fill = undefined;
      background.imageAssetId = asset;
      background.imageScaleMode = node.media.fit === "contain" ? "FIT" : "FILL";
    } else if (
      node.media &&
      !limitations.includes("Some source media could not be packaged.")
    ) {
      limitations.push("Some source media could not be packaged.");
    }
    for (const [side, border] of (node.border ?? []).entries()) {
      if (!(border.width && border.color)) continue;
      const w = border.width;
      const [x, y, bw, bh] = [
        [0, 0, geometry.width, w],
        [geometry.width - w, 0, w, geometry.height],
        [0, geometry.height - w, geometry.width, w],
        [0, 0, w, geometry.height],
      ][side];
      children.push({
        id: "border-" + side,
        name: "Border",
        kind: "rectangle",
        x,
        y,
        width: bw,
        height: bh,
        fill: paint(border.color),
      });
    }
    if (node.dialogDivider) {
      const { width, left, right, color, bottom } = node.dialogDivider;
      children.push({
        id: "dialog-divider",
        name: "Divider",
        kind: "rectangle",
        x: left,
        y: bottom ? geometry.height - width : 0,
        width: geometry.width - left - right,
        height: width,
        fill: paint(color),
        bindings: { fills: "color-line-subtle" },
      });
    }
    return background;
  }
  function table(node, key, geometry, view) {
    // Preserve header/body row order and put the actual story's cells inside linked row mains.
    const elements = node.children.flatMap((part) =>
      part.tag === "tr"
        ? [part]
        : ["thead", "tbody", "tfoot"].includes(part.tag)
          ? part.children.filter((child) => child.tag === "tr")
          : [],
    );
    if (
      !elements.length ||
      elements.some(
        (row) =>
          !row.children.some((cell) => cell.tag === "th" || cell.tag === "td"),
      )
    )
      return null;
    const tableNumber = ++tableIndex;
    const rowInstances = elements.map((row, index) => {
      const value = `${view} · Table ${tableNumber} · Row ${index + 1}`;
      const cells = row.children.filter(
        (cell) => cell.tag === "th" || cell.tag === "td",
      );
      rows.push(
        variant(
          { row: value },
          {
            id: "row",
            name: "Row",
            kind: "frame",
            layout: "HORIZONTAL",
            height: boxSize(row.box[3]),
            gap: 0,
            counterAlign: "MIN",
            fill: paint(row.fill),
            contentSlot: {
              id: "cells",
              name: "Cells",
              description: "Add, replace or rearrange cells in this row.",
            },
            children: cells.map((cell, i) => {
              const def = layer(cell, "cell-" + i, cell.box, view, false);
              return {
                ...def,
                name: cell.tag === "th" ? "Header cell" : "Cell",
              };
            }),
          },
        ),
      );
      return {
        id: "row-" + index,
        name: "Row " + (index + 1),
        kind: "componentInstance",
        recipeId: rowId,
        variantProps: { row: value },
      };
    });
    const caption = node.children.find((part) => part.tag === "caption");
    const firstRowY = elements[0].box[1] - node.box[1];
    return {
      ...geometry,
      kind: "frame",
      layout: "NONE",
      name: "Table",
      fill: paint(node.fill),
      children: [
        ...(caption ? [layer(caption, "caption", node.box, view, false)] : []),
        {
          id: "rows",
          name: "Rows",
          kind: "frame",
          layout: "VERTICAL",
          x: elements[0].box[0] - node.box[0],
          y: firstRowY,
          gap: 0,
          counterAlign: "MIN",
          contentSlot: {
            id: "rows",
            name: tableNumber === 1 ? "Rows" : "Rows · Table " + tableNumber,
            description:
              "Insert linked story rows or Table / Editable row components. Edit the cells through each row’s Cells slot.",
          },
          children: rowInstances,
        },
      ],
    };
  }
  recipe.variants = capture.views.map((view) => {
    cardIndex = 0;
    tableIndex = 0;
    regionCounts.clear();
    const specimen = singleSpecimen(view);
    const regions = specimen ? [specimen] : view.regions;
    // Portals can be descendants of a zero-height wrapper. Include their visible
    // extent in the story canvas so previews reserve room for the opened panel.
    const bottom = (region) => {
      const own = region.box[1] + region.box[3];
      return region.clip
        ? own
        : Math.max(own, ...(region.children ?? []).map(bottom));
    };
    const includesPortal =
      (entry.id.startsWith("components-dialog--") && view.name === "Open") ||
      entry.id === "components-colorpicker--in-flyout";
    const nativeHeight = Math.max(
      view.height,
      ...view.regions.map(
        (region) =>
          Math.ceil(
            includesPortal ? bottom(region) : region.box[1] + region.box[3],
          ) + 8,
      ),
    );
    const rootBox = specimen?.box ?? [0, 0, view.width, nativeHeight];
    const children = regions.map((region, i) =>
      layer(region, "region-" + i, rootBox, view.name),
    );
    // A single table specimen follows the row stack as users add rows.
    if (
      specimen?.tag === "table" &&
      children[0]?.children?.length === 1 &&
      children[0].children[0]?.id === "rows"
    ) {
      const tableFrame = children[0];
      const rowsFrame = tableFrame.children[0];
      return variant(
        { view: view.name },
        {
          ...rowsFrame,
          id: "story",
          name: entry.name,
          x: undefined,
          y: undefined,
          fill: tableFrame.fill,
        },
      );
    }
    return variant(
      { view: view.name },
      {
        id: "story",
        name: entry.name,
        kind: "frame",
        layout: "NONE",
        width: boxSize(rootBox[2]),
        height: boxSize(rootBox[3]),
        children,
      },
    );
  });
  documentation.description = [description, ...limitations]
    .filter(Boolean)
    .join("\n\n");
  return rows.length
    ? [
        {
          ...recipe,
          id: rowId,
          name: recipe.name + "/Rows",
          assetName: recipe.assetName + "/Rows",
          story: { ...recipe.story, supporting: true },
          variants: rows,
        },
        recipe,
      ]
    : [recipe];
}
