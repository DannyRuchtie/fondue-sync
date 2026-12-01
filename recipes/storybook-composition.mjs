const buttonHooks = new Set([
  "fondue-button",
  "fondue-dialog-trigger",
  "fondue-flyout-trigger",
  "fondue-dropdown-trigger",
  "fondue-tooltip-trigger",
]);

const simpleParts = {
  "fondue-card-title": "Card.Title",
  "fondue-card-description": "Card.Description",
  "fondue-label": "Label",
  "fondue-heading": "Heading",
  "fondue-select-item": "Select.Item",
  "Header cell": "Table.HeaderCell",
  Cell: "Table.RowCell",
};

function color(hex) {
  const match = /^#([\da-f]{6})([\da-f]{2})?$/i.exec(hex ?? "");
  return match ? match[1].toLowerCase() + (match[2] ?? "ff").toLowerCase() : "";
}

function* descendants(layer, path = "") {
  const key = path ? path + "/" + layer.id : layer.id;
  yield [key, layer];
  for (const child of layer.children ?? []) {
    if (child.visible !== false) yield* descendants(child, key);
  }
}

function* leaves(layer, x = 0, y = 0) {
  for (const child of layer.children ?? []) {
    const left = x + (child.x ?? 0);
    const top = y + (child.y ?? 0);
    if (child.kind === "text" || child.kind === "svg")
      yield { ...child, x: left, y: top };
    else if (child.kind === "frame") yield* leaves(child, left, top);
  }
}

const tone = (value) => (["default", "idle", "none"].includes(value) ? 0 : 1);
const near = (a, b) => Math.abs(a - b) < 0.6;

/**
 * Compose named, observable Fondue controls with existing core variants.
 * Retain captured regions with custom content that the current core model cannot represent.
 */
export function composeStorybook(recipes, { tokens, icons, coreRecipes }) {
  const tokenMap = new Map(tokens.map((token) => [token.id, token]));
  const iconIds = new Set(icons.map((icon) => icon.id));
  const resolve = (id, field, mode) => {
    const token = tokenMap.get(id);
    const value = token?.values[mode] ?? token?.values.Value;
    if (value?.alias) return resolve(value.alias, field, mode);
    if (field !== "color" || !value || typeof value !== "object") return value;
    return [value.r, value.g, value.b, value.a ?? 1]
      .map((v) =>
        Math.round(v * 255)
          .toString(16)
          .padStart(2, "0"),
      )
      .join("");
  };
  const paint = (node, field, mode) =>
    node.bindings?.[field]
      ? resolve(node.bindings[field], "color", mode)
      : color(node[field === "fills" ? "fill" : "stroke"]);
  const families = new Map();
  for (const recipe of coreRecipes) {
    if (!/^(components|charts)\//.test(recipe.id)) continue;
    const family = recipe.id.startsWith("charts/")
      ? recipe.id
      : recipe.id.split("/")[1];
    if (!families.has(family)) families.set(family, []);
    families.get(family).push(
      ...recipe.variants.map((variant) => {
        const anatomy = [...descendants(variant.root)];
        return {
          recipe,
          ...variant,
          anatomy,
          text: anatomy.filter(([, n]) => n.kind === "text"),
        };
      }),
    );
  }
  const exact = (family, test, score) => {
    let best;
    let rank = Infinity;
    for (const candidate of families.get(family) ?? []) {
      if (!test(candidate)) continue;
      const next = score(candidate);
      if (next < rank) {
        best = candidate;
        rank = next;
      }
    }
    return best;
  };
  const link = (node, match, instanceOverrides = {}, text) => {
    const { id, name, x, y, width, height, opacity } = node;
    return {
      id,
      name,
      kind: "componentInstance",
      x,
      y,
      width,
      height,
      opacity,
      recipeId: match.recipe.id,
      variantProps: match.props,
      ...(Object.keys(instanceOverrides).length ? { instanceOverrides } : {}),
      ...(text !== undefined
        ? { textOverrides: { [match.text[0][0]]: text } }
        : {}),
    };
  };
  const exactRecipe = (id, test) =>
    coreRecipes.find((recipe) => recipe.id === id)?.variants.find(test);
  const container = (node, id, variant, slotContents, instanceOverrides) => ({
    ...link(node, { recipe: { id }, props: variant.props }, instanceOverrides),
    slotContents,
  });
  const fontDistance = (observed, source) =>
    Math.abs(observed.fontSize - source.fontSize) +
    Math.abs(observed.fontWeight - source.fontWeight) / 100;
  const part = (node, mode, recipe) => {
    const outside = [...leaves(node)];
    const texts = outside.filter((n) => n.kind === "text");
    const vectors = outside.filter((n) => n.kind === "svg");
    const border = node.children?.find((n) => n.name === "Border");
    const background = color(node.fill);
    const heading = texts[0];

    if (
      buttonHooks.has(node.name) &&
      texts.length <= 1 &&
      vectors.length <= 2
    ) {
      // Trigger hooks are shared with arbitrary asChild content. The actual
      // Button dimensions, colors and native icon IDs must agree as well.
      const iconOverrides = {};
      for (const icon of vectors) {
        const name = icon.name.replace(/^fondue-icons-/, "");
        const id = "icon:" + name;
        const side =
          !heading || icon.x < heading.x ? "left-icon" : "right-icon";
        if (
          !icon.name.startsWith("fondue-icons-") ||
          !iconIds.has(id) ||
          iconOverrides[side]
        )
          return null;
        iconOverrides[side] = { iconId: id, visible: true };
      }
      if (!heading && !vectors.length) return null;
      const match = exact(
        "Button",
        (v) =>
          near(node.height, v.root.height) &&
          Boolean(v.root.radius > 10) === Boolean(node.radius > 10) &&
          paint(v.root, "fills", mode) === background &&
          Object.keys(iconOverrides).every((id) =>
            v.root.children?.some(
              (child) => child.id === id && child.kind === "instance",
            ),
          ) &&
          (heading === undefined
            ? v.text.length <= 1
            : v.text.length === 1 &&
              paint(v.text[0][1], "fills", mode) === color(heading.fill)),
        (v) =>
          tone(v.props.state) +
          (heading ? fontDistance(heading, v.text[0][1]) : 0) +
          Number((v.props.aspect === "square") !== !heading) * 2,
      );
      if (!match) return null;
      if (!heading && match.text.length)
        iconOverrides[match.text[0][0]] = { visible: false };
      return link(node, match, iconOverrides, heading?.text);
    }

    if (node.name === "fondue-checkbox" || node.name === "fondue-switch") {
      const checkbox = node.name === "fondue-checkbox";
      if (texts.length || vectors.length > 1) return null;
      const mark = vectors[0]?.name;
      const value = checkbox
        ? !mark
          ? "unchecked"
          : /minus|dash/.test(mark)
            ? "indeterminate"
            : /check/.test(mark)
              ? "checked"
              : null
        : String(
            (node.children?.find((n) => n.kind === "frame")?.x ?? 0) >
              node.width / 4,
          );
      if (!value) return null;
      const match = exact(
        checkbox ? "Checkbox" : "Switch",
        (v) =>
          v.props.value === value &&
          near(node.height, v.root.height) &&
          near(node.width, v.root.width) &&
          paint(v.root, "fills", mode) === background &&
          (!border || paint(v.root, "strokes", mode) === color(border.fill)),
        (v) =>
          tone(v.props.state) + tone(v.props.status) + tone(v.props.emphasis),
      );
      return match && link(node, match);
    }

    if (node.name === "badge" && texts.length === 1 && vectors.length <= 1) {
      const status = node.children.find(
        (child) => child.name === "badge-status",
      );
      const dismiss = node.children.some(
        (child) => child.name === "badge-dismiss",
      );
      if (vectors.length && !dismiss) return null;
      const match = exact(
        "Badge",
        (v) =>
          v.text.length === 1 &&
          v.text[0][1].exposeText !== false &&
          v.text[0][1].fontSize === heading.fontSize &&
          paint(v.root, "fills", mode) === background &&
          paint(v.text[0][1], "fills", mode) === color(heading.fill) &&
          (!status?.fill ||
            v.anatomy.some(
              ([key, p]) =>
                key.endsWith("/status") &&
                paint(p, "fills", mode) === color(status.fill),
            )),
        (v) => tone(v.props.state) + (v.props.size === "default" ? 0 : 1),
      );
      return (
        match &&
        link(
          node,
          match,
          {
            ...(!status ? { status: { visible: false } } : {}),
            ...(!dismiss ? { dismiss: { visible: false } } : {}),
          },
          heading.text,
        )
      );
    }

    if (
      node.name === "fondue-divider" &&
      node.children.length === 1 &&
      border
    ) {
      const direction = node.width >= node.height ? "horizontal" : "vertical";
      const long =
        direction === "horizontal"
          ? "layoutSizingHorizontal"
          : "layoutSizingVertical";
      const match = exact(
        "Divider",
        (v) =>
          v.props.direction === direction &&
          v.props.variant === "solid" &&
          v.props.padding === "none" &&
          paint(v.root.children[0], "fills", mode) === color(border.fill),
        () => 0,
      );
      return match && link(node, match, { line: { [long]: "FILL" } });
    }

    if (recipe.story.title === "Components/Tag") {
      const tag = node.children?.find((child) => child.name === "tag");
      const action = node.children?.find((child) =>
        ["Add", "Dismiss"].includes(child.name),
      );
      const specimen = tag && [...leaves(tag)];
      if (
        specimen &&
        background &&
        specimen.length >= 1 &&
        specimen.length <= 2 &&
        specimen.every((child) => child.kind === "text") &&
        node.children.length === (action ? 2 : 1)
      ) {
        const match = exact(
          "Tag",
          (v) =>
            v.props.content === "main" &&
            v.props.state === "default" &&
            v.text.length === 2 &&
            paint(v.root, "fills", mode) === background &&
            v.text[0][1].fontSize === specimen[0].fontSize &&
            paint(v.text[0][1], "fills", mode) === color(specimen[0].fill),
          () => 0,
        );
        if (match) {
          const linked = link(node, match, {
            ...(action?.name !== "Add"
              ? { "add-action": { visible: false } }
              : {}),
            ...(action?.name !== "Dismiss"
              ? { "dismiss-action": { visible: false } }
              : {}),
            ...(specimen.length === 1
              ? { "main-content/secondary": { visible: false } }
              : {}),
          });
          linked.textOverrides = Object.fromEntries(
            specimen.map((part, i) => [match.text[i][0], part.text]),
          );
          return linked;
        }
      }
    }

    if (
      recipe.story.id === "components-scroll-area--lazy-loading" &&
      node.name === "fondue-scroll-area-viewport" &&
      node.children.length === 1
    ) {
      const id = "components/ScrollArea/auto.Editable";
      const variant = exactRecipe(
        id,
        (v) => v.props.padding === "none" && v.props.showShadow === "false",
      );
      if (variant)
        return container(
          { ...node, width: node.width - 10, height: node.height - 10 },
          id,
          variant,
          { content: node.children },
          {
            viewport: {
              layoutSizingHorizontal: "FILL",
              layoutSizingVertical: "FILL",
            },
            "vertical-scrollbar": { visible: false },
          },
        );
    }

    if (
      node.name === "fondue-section" &&
      recipe.story.title === "Layout/Section"
    ) {
      const id = "components/Section.Editable";
      const variant = exactRecipe(id, (v) => v.props.display === "block");
      if (variant)
        return container(node, id, variant, { content: node.children });
    }

    if (node.name === "fondue-scroll-area" && node.children.length === 1) {
      const viewport = node.children[0];
      if (
        viewport.name !== "fondue-scroll-area-viewport" ||
        !viewport.children?.length
      )
        return null;
      const inset = viewport.children[0];
      const id =
        recipe.story.id === "components-scroll-area--with-stable-gutter"
          ? "components/ScrollArea/stable.Editable"
          : "components/ScrollArea/auto.Editable";
      const padding = {
        0: "none",
        8: "tight",
        16: "compact",
        24: "comfortable",
        40: "spacious",
      }[inset.x];
      const shadow = String(
        recipe.story.id === "components-scroll-area--with-shadow",
      );
      const variant = exactRecipe(
        id,
        (v) => v.props.padding === padding && v.props.showShadow === shadow,
      );
      if (variant) {
        const children = viewport.children.map((child) => ({
          ...child,
          x: child.x - inset.x,
          y: child.y - inset.y,
        }));
        return container(
          node,
          id,
          variant,
          { content: children },
          {
            viewport: {
              layoutSizingHorizontal: "FILL",
              layoutSizingVertical: "FILL",
            },
            "vertical-scrollbar": { visible: false },
          },
        );
      }
    }

    const panel = {
      "fondue-dialog-body": "components/Dialog.EditableBody",
      "fondue-flyout-body": "components/Flyout.EditableBody",
    }[node.name];
    if (panel && node.children.length && !node.clipContent && !node.fill) {
      const firstX = Math.min(...node.children.map((child) => child.x ?? 0));
      const variant = exactRecipe(panel, (v) =>
        near(firstX, v.root.paddingLeft),
      );
      if (variant) {
        const { paddingLeft, paddingRight, paddingTop, paddingBottom } =
          variant.root;
        const content = {
          id: "story-content",
          name: "Story content",
          kind: "frame",
          layout: "NONE",
          width: Math.max(1, node.width - paddingLeft - paddingRight),
          height: Math.max(1, node.height - paddingTop - paddingBottom),
          children: node.children.map((child) => ({
            ...child,
            x: (child.x ?? 0) - paddingLeft,
            y: (child.y ?? 0) - paddingTop,
          })),
        };
        return container(node, panel, variant, { body: [content] });
      }
    }

    if (
      recipe.story.title === "Charts/Chart Heading" &&
      node.name === "div" &&
      node.x === 32 &&
      node.y === 40 &&
      texts.length >= 1 &&
      texts.length <= 2 &&
      !vectors.length
    ) {
      const match = exact(
        "charts/ChartHeading",
        (v) => v.props.icon === "none" && v.text.length === texts.length,
        () => 0,
      );
      if (match) {
        const linked = link(node, match);
        // The observed wrapper starts below the core heading's 8px top margin.
        linked.y -= match.root.paddingTop ?? 0;
        linked.textOverrides = Object.fromEntries(
          match.text.map(([path], i) => [path, texts[i].text]),
        );
        return linked;
      }
    }

    const namedPart =
      simpleParts[node.name] ??
      (node.name === "text" && recipe.story.title === "Typography/Text"
        ? "Text"
        : undefined) ??
      (node.name === "a" && recipe.story.title === "Typography/Link"
        ? "Link"
        : undefined);
    if (!namedPart || texts.length !== 1 || vectors.length || heading.maxLines)
      return null;
    if (node.name === "fondue-card-title" && heading.width > node.width + 2)
      return null; // Keep existing long-title clipping until the core has equivalent truncation.
    const match = exact(
      namedPart,
      (v) =>
        v.text.length === 1 &&
        v.text[0][1].exposeText !== false &&
        v.text[0][1].fontSize === heading.fontSize &&
        paint(v.text[0][1], "fills", mode) === color(heading.fill) &&
        (!v.props.required || v.props.required === "false") &&
        (!v.props.sortDirection || v.props.sortDirection === "none") &&
        (!v.props.state || ["default", "idle"].includes(v.props.state)),
      (v) =>
        fontDistance(heading, v.text[0][1]) +
        Number(Boolean(v.props.align) && v.props.align !== "left"),
    );
    if (!match || fontDistance(heading, match.text[0][1]) > 1) return null;
    return link(node, match, {}, heading.text);
  };
  const lazyScrollPaints = {
    "fondue-scroll-area-vertical-scrollbar":
      "color-container-secondary-default",
    "fondue-scroll-area-horizontal-scrollbar":
      "color-container-secondary-default",
    "fondue-scroll-area-vertical-scrollbar-thumb":
      "color-container-secondary-on-secondary-container",
    "fondue-scroll-area-horizontal-scrollbar-thumb":
      "color-container-secondary-on-secondary-container",
    "fondue-scroll-area-corner": "color-container-secondary-hover",
  };
  function lazyScrollRow(layer) {
    if (
      layer.name !== "li" ||
      !layer.children?.some((part) => part.text === "Item #")
    )
      return layer;
    return {
      ...layer,
      layout: "HORIZONTAL",
      counterAlign: "CENTER",
      bindings: {
        ...layer.bindings,
        paddingLeft: "spacing-small",
        paddingRight: "spacing-small",
        paddingTop: "spacing-x-small",
        paddingBottom: "spacing-x-small",
      },
      children: layer.children.map((part) =>
        part.kind === "text"
          ? {
              ...part,
              x: undefined,
              y: undefined,
              lineHeight: 20,
              bindings: {
                ...part.bindings,
                fills: "color-primary-default",
                fontFamily: "native-font-family-diatype",
                fontSize: "text-body-large-default-font-size",
                fontWeight: "text-body-large-default-font-weight",
                lineHeight: "text-body-large-default-line-height",
                letterSpacing: "text-body-large-default-letter-spacing",
              },
            }
          : part.id === "border-2"
            ? {
                ...part,
                layoutPositioning: "ABSOLUTE",
                bindings: {
                  ...part.bindings,
                  fills: "color-line-subtle",
                  height: "border-width-default",
                },
              }
            : part,
      ),
    };
  }
  return recipes.map((recipe) => {
    let changed = false;
    const mode =
      recipe.story.id === "providers-themeprovider--dark-theme"
        ? "Dark"
        : "Light";
    const convert = (input, root = false) => {
      let layer = input;
      if (recipe.story.id === "components-scroll-area--lazy-loading") {
        const fill = lazyScrollPaints[input.name];
        layer =
          fill && input.fill
            ? { ...input, bindings: { ...input.bindings, fills: fill } }
            : lazyScrollRow(input);
        if (layer !== input) changed = true;
      }
      const replacement =
        !root &&
        layer.kind === "frame" &&
        !layer.contentSlot &&
        !layer.imageAssetId &&
        part(layer, mode, recipe);
      if (replacement) {
        changed = true;
        for (const [id, children] of Object.entries(
          replacement.slotContents ?? {},
        ))
          replacement.slotContents[id] = children.map((child) =>
            convert(child),
          );
        return replacement;
      }
      return layer.children
        ? {
            ...layer,
            children: layer.children.map((child) => convert(child)),
          }
        : layer;
    };
    const variants = recipe.variants.map((v) => ({
      ...v,
      root: convert(v.root, true),
    }));
    return changed ? { ...recipe, compositionPolicy: 1, variants } : recipe;
  });
}

export function storyCompositionCoverage(recipes) {
  const byId = new Map(recipes.map((recipe) => [recipe.id, recipe]));
  const references = (layer, linked = new Set()) => {
    if (layer.kind === "componentInstance") {
      const target = byId.get(layer.recipeId);
      if (target?.story?.supporting) {
        const variant = target.variants.find((candidate) =>
          Object.entries(layer.variantProps ?? {}).every(
            ([k, v]) => candidate.props[k] === v,
          ),
        );
        if (variant) references(variant.root, linked);
      } else if (target && !target.story) linked.add(target.id);
    }
    for (const child of layer.children ?? []) references(child, linked);
    for (const contents of Object.values(layer.slotContents ?? {}))
      for (const child of contents) references(child, linked);
    return linked;
  };
  return recipes
    .filter((recipe) => recipe.story && !recipe.story.supporting)
    .map((recipe) => ({
      id: recipe.story.id,
      views: recipe.variants.map((variant) => ({
        id: variant.id,
        components: [...references(variant.root)].sort(),
      })),
    }));
}
