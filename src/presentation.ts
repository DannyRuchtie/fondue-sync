import { read, write } from "./metadata";
/** Visible page labels are presentation only; ledger ownership stays keyed by role. */
const PAGE_NAMES: Record<string, string> = {
  Examples: "🖼️ Library / Examples",
  "Examples archive": "📦 Library / Examples archive",
  Thumbnail: "🔎 Thumbnail",
  "How it works": "📖 How it works",
  Foundations: "🧱 Library / Foundations",
  Animations: "🎞️ Library / Animations",
  Icons: "🔣 Library / Icons",
  Charts: "📊 Library / Charts",
  Components: "🧩 Library / Components",
  Storybook: "📖 Library / Storybook",
  "Rich text": "✍️ Library / Rich text",
  Colors: "🎨 Library / Colors",
  "Product patterns": "🗂️ Library / Product patterns",
  Documentation: "📚 Library / Documentation",
  "-------": "⬜ -------",
  "Library masters - Charts": "📈 Source components / Charts",
  "Library masters - Components": "🔧 Source components / Components",
  "Library masters - Icons": "🔤 Source components / Icons",
  "Library masters - Rich text": "📝 Source components / Rich text",
  "Library masters - Product patterns":
    "🏗️ Source components / Product patterns",
  "------": "⬛ ------",
};
const normalizePageKey = (value: string) =>
  value.toLowerCase().replace(/\s/g, "");

/** Accept historical display labels as lookup aliases without ever adopting a page by name. */
export function canonicalManagedPageKey(value: string) {
  // Existing role names use Latin letters; keep hyphens so the two divider roles stay distinct.
  let key = value.trim().replace(/^[^A-Za-z0-9-]+/, "");
  key = key.replace(/^Fondue\s*\/\s*/i, "");
  key = key.replace(/^Source components\s*\/\s*/i, "Library masters - ");
  key = key.replace(/^Library\s*\/\s*/i, "");
  if (normalizePageKey(key) === "animation") key = "Animations";
  return (
    Object.keys(PAGE_NAMES).find(
      (candidate) => normalizePageKey(candidate) === normalizePageKey(key),
    ) ?? key
  );
}
export function managedPageKey(
  index: { pages: Record<string, string> },
  wanted: string,
) {
  const canonical = canonicalManagedPageKey(wanted);
  const matches = Object.keys(index.pages).filter(
    (key) =>
      normalizePageKey(canonicalManagedPageKey(key)) ===
      normalizePageKey(canonical),
  );
  if (new Set(matches.map((key) => index.pages[key])).size > 1)
    throw Error("Ambiguous managed page identities: " + canonical);
  return matches.includes(canonical) ? canonical : (matches[0] ?? canonical);
}
export function managedPageName(key: string) {
  const canonical = canonicalManagedPageKey(key);
  const master = canonical.match(/^Library masters - (.+)$/);
  return (
    PAGE_NAMES[canonical] ??
    (master
      ? `🛠️ Source components / ${master[1]}`
      : `📚 Library / ${canonical}`)
  );
}
export async function syncManagedPageNames(
  api: PluginAPI,
  index: { pages: Record<string, string> },
) {
  const knownKey = (key: string) =>
    key in PAGE_NAMES || key.startsWith("Library masters - ");
  const planned = new Map<string, { page: PageNode; keys: string[] }>();
  // Resolve every ledger reference before renaming or changing key aliases.
  for (const [key, id] of Object.entries(index.pages)) {
    const canonical = canonicalManagedPageKey(key);
    if (!knownKey(canonical)) continue;
    const owner = planned.get(canonical);
    if (owner && owner.page.id !== id)
      throw Error("Ambiguous managed page identities: " + canonical);
    const page = await api.getNodeByIdAsync(id);
    if (!page || page.type !== "PAGE")
      throw Error("Managed page identity missing/changed: " + key);
    if (owner) owner.keys.push(key);
    else planned.set(canonical, { page, keys: [key] });
  }
  // Intro/divider pages may predate the managed ledger. Rename only these exact known
  // visible roles; they are never adopted as managed content or asset destinations.
  const special = new Set([
    "Thumbnail",
    "How it works",
    "-------",
    "------",
    "Animations",
  ]);
  for (const page of api.root.children) {
    const canonical = canonicalManagedPageKey(page.name);
    if (special.has(canonical) && !planned.has(canonical))
      planned.set(canonical, { page, keys: [] });
  }
  const mutatedNodeIds = new Set<string>();
  for (const [key, { page, keys }] of planned) {
    if (keys.length) {
      index.pages[key] = page.id;
      for (const alias of keys) if (alias !== key) delete index.pages[alias];
    }
    const name = managedPageName(key);
    if (page.name !== name) {
      page.name = name;
      mutatedNodeIds.add(page.id);
    }
  }
  const examples = planned.get("Examples")?.page;
  if (examples && api.root.children[0]?.id !== examples.id) {
    api.root.insertChild(0, examples);
    mutatedNodeIds.add(examples.id);
  }
  return { mutatedNodeIds: [...mutatedNodeIds] };
}
export type PresentationIndex = {
  assets: Record<string, { id: string; kind: string }>;
  pages: Record<string, string>;
  presentationNodes?: Record<string, string>;
  presentationInstances?: Record<string, string>;
};
type NativePresentationNodes = {
  FRAME: FrameNode;
  TEXT: TextNode;
  RECTANGLE: RectangleNode;
};
export class Presentation {
  api: PluginAPI;
  index: PresentationIndex;
  save: () => void;
  warnings: string[] = [];
  variables = new Map<string, Variable>();
  styles = new Map<string, TextStyle>();
  private localTextStyles?: Promise<TextStyle[]>;
  nodes = new Map<string, SceneNode>();
  mutated = new Set<string>();
  created = new Set<string>();
  constructor(api: PluginAPI, index: PresentationIndex, save: () => void) {
    this.api = api;
    this.index = index;
    this.save = save;
  }
  async variable(id: string, type: VariableResolvedDataType) {
    if (this.variables.has(id)) return this.variables.get(id)!;
    const ref = this.index.assets["token:" + id];
    if (!ref || ref.kind !== "token")
      throw Error("Missing exact presentation token " + id);
    const variable = await this.api.variables.getVariableByIdAsync(ref.id);
    if (!variable || variable.resolvedType !== type)
      throw Error("Wrong/missing presentation variable " + id);
    this.variables.set(id, variable);
    return variable;
  }
  async style(id: string) {
    if (this.styles.has(id)) return this.styles.get(id)!;
    const ref = this.index.assets["style:" + id];
    if (!ref || ref.kind !== "style")
      throw Error("Missing exact presentation style " + id);
    let style = await this.api.getStyleByIdAsync(ref.id);
    if (!style && typeof this.api.getLocalTextStylesAsync === "function") {
      // A Figma file duplicate can assign new IDs to existing managed styles.
      // Use a unique copied style with the same recorded identity.
      this.localTextStyles ??= this.api.getLocalTextStylesAsync();
      const matches = (await this.localTextStyles).filter((candidate) => {
        const mapping = read(candidate, "mapping");
        return mapping && JSON.parse(mapping).id === "style:" + id;
      });
      if (matches.length > 1)
        throw Error("Multiple local copies of presentation style " + id);
      style = matches[0] ?? null;
    }
    if (!style || style.type !== "TEXT")
      throw Error("Wrong/missing native presentation style " + id);
    if (!["Diatype", "ABC Diatype", "Cranny"].includes(style.fontName.family))
      throw Error(
        "Required presentation font is not ready: " +
          id +
          " / " +
          style.fontName.family,
      );
    await this.api.loadFontAsync(style.fontName);
    this.styles.set(id, style);
    return style;
  }
  number(id: string) {
    const variable = this.variables.get(id);
    if (!variable) throw Error("Presentation number not preflighted " + id);
    const value = Object.values(variable.valuesByMode).find(
      (v) => typeof v === "number",
    );
    if (typeof value !== "number") throw Error("Expected source scalar " + id);
    return value;
  }
  async preflight() {
    await Promise.all(
      [
        "color-surface-default",
        "color-surface-dim",
        "color-primary-default",
        "color-secondary-default",
        "color-line-subtle",
      ].map((id) => this.variable(id, "COLOR")),
    );
    await Promise.all(
      [
        "spacing-xx-small",
        "spacing-x-small",
        "spacing-small",
        "spacing-medium",
        "spacing-large",
        "spacing-x-large",
        "spacing-xx-large",
        "border-radius-medium",
        "border-radius-large",
        "border-radius-x-large",
        "border-width-default",
        "border-width-large",
        "component-constant-spacing-0",
      ].map((id) => this.variable(id, "FLOAT")),
    );
    for (const id of [
      "text-heading-xx-large-default",
      "text-heading-x-large-default",
      "text-body-medium-default",
      "text-body-medium-strong",
      "text-body-small-default",
      "text-body-x-small-default",
      "text-body-x-small-strong",
    ])
      await this.style(id);
  }
  async page(key: string) {
    key = managedPageKey(this.index, key);
    const ref = this.index.pages[key];
    let page = ref ? await this.api.getNodeByIdAsync(ref) : null;
    if (ref && (!page || page.type !== "PAGE"))
      throw Error("Presentation page identity missing/changed " + key);
    if (!page) {
      page = this.api.createPage();
      page.name = managedPageName(key);
      this.index.pages[key] = page.id;
      this.save();
      this.created.add(page.id);
      this.mutated.add(page.id);
    }
    if (page.name !== managedPageName(key)) page.name = managedPageName(key);
    if ("loadAsync" in page) await page.loadAsync();
    return page as PageNode;
  }
  async node<T extends keyof NativePresentationNodes>(
    key: string,
    type: T,
    parent: ChildrenMixin & BaseNode,
  ): Promise<NativePresentationNodes[T]> {
    this.index.presentationNodes ??= {};
    const ref = this.index.presentationNodes[key];
    let node = ref ? await this.api.getNodeByIdAsync(ref) : null;
    if (ref && (!node || node.type !== type))
      throw Error(
        "Presentation identity missing/changed " + key + " (" + ref + ")",
      );
    if (!node) {
      node =
        type === "FRAME"
          ? this.api.createFrame()
          : type === "TEXT"
            ? this.api.createText()
            : this.api.createRectangle();
      parent.appendChild(node as SceneNode);
      this.index.presentationNodes[key] = node.id;
      this.save();
      this.created.add(node.id);
      write(node, "presentation-key", key);
      write(node, "presentation-type", type);
    } else if (node.parent?.id !== parent.id)
      parent.appendChild(node as SceneNode);
    this.nodes.set(key, node as SceneNode);
    this.mutated.add(node.id);
    return node as NativePresentationNodes[T];
  }
  paint(node: any, field: "fills" | "strokes", id: string) {
    const v = this.variables.get(id);
    if (!v) throw Error("Paint not preflighted " + id);
    // Rebinding the same alias can retain the supplied literal in native Figma.
    // Seed it with this exact variable resolved in the consumer's explicit mode.
    const resolved = v.resolveForConsumer(node);
    if (resolved.resolvedType !== "COLOR")
      throw Error("Presentation paint did not resolve to COLOR " + id);
    const color = resolved.value as RGB | RGBA;
    node[field] = [
      this.api.variables.setBoundVariableForPaint(
        {
          type: "SOLID",
          color: { r: color.r, g: color.g, b: color.b },
          opacity: "a" in color ? color.a : 1,
        },
        "color",
        v,
      ),
    ];
  }
  bind(node: any, field: string, id: string) {
    const v = this.variables.get(id);
    if (!v) throw Error("Scalar not preflighted " + id);
    node.setBoundVariable(field, v);
  }
  auto(
    node: FrameNode,
    direction: "HORIZONTAL" | "VERTICAL",
    padding = "component-constant-spacing-0",
    gap = "spacing-medium",
  ) {
    node.layoutMode = direction;
    node.layoutWrap = "NO_WRAP";
    node.primaryAxisSizingMode = "AUTO";
    node.counterAxisSizingMode = "AUTO";
    node.counterAxisAlignItems = "MIN";
    node.primaryAxisAlignItems = "MIN";
    for (const field of [
      "paddingTop",
      "paddingRight",
      "paddingBottom",
      "paddingLeft",
    ])
      this.bind(node, field, padding);
    this.bind(node, "itemSpacing", gap);
  }
  wrap(node: FrameNode, width: number, gap = "spacing-large") {
    this.auto(node, "HORIZONTAL", "component-constant-spacing-0", gap);
    node.layoutWrap = "WRAP";
    this.bind(node, "counterAxisSpacing", gap);
    node.counterAxisAlignContent = "AUTO";
    // Native Figma keeps a HUG primary axis at its content width during resize.
    // Fix the horizontal axis first so wrapping receives the requested width.
    node.primaryAxisSizingMode = "FIXED";
    node.resizeWithoutConstraints(width, Math.max(1, node.height));
    node.primaryAxisSizingMode = "FIXED";
    node.counterAxisSizingMode = "AUTO";
  }
  async frame(
    key: string,
    parent: ChildrenMixin & BaseNode,
    name = "",
    theme: "surface" | "card" | "none" = "none",
  ) {
    const node = await this.node(key, "FRAME", parent);
    node.name = name;
    node.layoutMode = "NONE";
    node.clipsContent = false;
    node.fills = [];
    node.strokes = [];
    if (theme !== "none")
      this.paint(
        node,
        "fills",
        theme === "card" ? "color-surface-dim" : "color-surface-default",
      );
    if (theme === "card") {
      this.paint(node, "strokes", "color-line-subtle");
      this.bind(node, "strokeWeight", "border-width-default");
      this.bind(node, "cornerRadius", "border-radius-large");
    }
    return node as FrameNode;
  }
  /** Shared documentation treatment; source components and specimen tiles keep their own styles. */
  styleDocumentationPanel(node: FrameNode, outerWidth = node.width) {
    this.auto(node, "VERTICAL", "spacing-large", "spacing-medium");
    this.paint(node, "fills", "color-surface-dim");
    node.strokes = [];
    this.bind(node, "cornerRadius", "border-radius-x-large");
    node.clipsContent = false;
    node.minHeight = null;
    node.maxHeight = null;
    node.counterAxisSizingMode = "FIXED";
    node.resizeWithoutConstraints(outerWidth, 1);
    node.primaryAxisSizingMode = "AUTO";
    write(node, "documentation-panel", "1");
    this.mutated.add(node.id);
  }
  async documentationPanel(
    key: string,
    parent: ChildrenMixin & BaseNode,
    contentWidth: number,
  ) {
    const node = await this.frame(key, parent);
    this.styleDocumentationPanel(
      node,
      contentWidth + 2 * this.number("spacing-large"),
    );
    return node;
  }
  async loadTextFonts(node: TextNode) {
    const fonts =
      typeof node.fontName === "object"
        ? [node.fontName]
        : node.getRangeAllFontNames(0, node.characters.length);
    for (const font of fonts) await this.api.loadFontAsync(font);
  }
  growDocumentationText(node: TextNode, width: number) {
    node.minHeight = null;
    node.maxHeight = null;
    node.textAutoResize = "HEIGHT";
    node.resize(width, 1);
    node.textAutoResize = "HEIGHT";
    if (
      node.parent &&
      "layoutMode" in node.parent &&
      node.parent.layoutMode !== "NONE"
    ) {
      node.layoutSizingHorizontal = "FILL";
      node.layoutSizingVertical = "HUG";
    }
    this.mutated.add(node.id);
  }
  async text(
    key: string,
    parent: ChildrenMixin & BaseNode,
    content: string,
    styleId: string,
    color = "color-primary-default",
    width = 400,
  ) {
    const style = await this.style(styleId);
    const node = await this.node(key, "TEXT", parent);
    node.name = "";
    const baseline = read(node, "presentation-text");
    if (baseline && node.characters !== baseline) {
      this.warnings.push("Preserved local presentation text " + key);
      await this.loadTextFonts(node);
    } else {
      await node.setTextStyleIdAsync(style.id);
      node.characters = content;
      write(node, "presentation-text", content);
    }
    // No literal font/size/line-height setter after the shared style assignment.
    if (read(parent, "documentation-panel") === "1")
      this.growDocumentationText(node, width);
    else {
      node.textAutoResize = "HEIGHT";
      node.resize(width, 1);
      node.textAutoResize = "HEIGHT";
    }
    this.paint(node, "fills", color);
    return node as TextNode;
  }
  async instance(
    key: string,
    parent: ChildrenMixin & BaseNode,
    main: ComponentNode,
  ) {
    this.index.presentationInstances ??= {};
    const ref = this.index.presentationInstances[key];
    let node = ref ? await this.api.getNodeByIdAsync(ref) : null;
    if (ref && (!node || node.type !== "INSTANCE"))
      throw Error("Presentation instance identity missing/changed " + key);
    if (!node) {
      node = main.createInstance();
      parent.appendChild(node as InstanceNode);
      this.index.presentationInstances[key] = node.id;
      this.save();
      const collect = (child: SceneNode) => {
        this.created.add(child.id);
        if ("children" in child)
          for (const nested of child.children) collect(nested);
      };
      collect(node as SceneNode);
      write(node, "presentation-source-main", main.id);
    } else if (node.parent?.id !== parent.id)
      parent.appendChild(node as InstanceNode);
    node.name = "";
    this.mutated.add(node.id);
    return node as InstanceNode;
  }
  position(node: SceneNode, x: number, y: number) {
    node.x = x;
    node.y = y;
    this.mutated.add(node.id);
  }
  size(node: SceneNode, width: number, height: number) {
    if ("resizeWithoutConstraints" in node)
      node.resizeWithoutConstraints(width, height);
    else if ("resize" in node) node.resize(width, height);
    this.mutated.add(node.id);
  }
}

/** Restyle only explicitly registered legacy documentation frames; never adopt by name.
 * Existing text, styles and source baselines remain untouched. Plain ancestor bounds and
 * following siblings reflow only where the growing documentation intersects horizontally.
 */
export async function syncDocumentationPanels(
  api: PluginAPI,
  index: PresentationIndex,
  save: () => void,
) {
  const panels: { key: string; node: FrameNode }[] = [];
  for (const [key, id] of Object.entries(index.presentationNodes ?? {})) {
    if (!key.startsWith("documentation/")) continue;
    const node = await api.getNodeByIdAsync(id);
    if (!node || node.type !== "FRAME")
      throw Error("Documentation panel identity missing/changed: " + key);
    const owner = read(node, "presentation-key");
    if (owner && owner !== key)
      throw Error("Documentation panel ownership differs: " + key);
    for (let parent = node.parent; parent; parent = parent.parent)
      if (
        parent.type === "COMPONENT" ||
        parent.type === "COMPONENT_SET" ||
        parent.type === "INSTANCE"
      )
        throw Error(
          "Documentation maintenance cannot edit source components: " + key,
        );
    panels.push({ key, node });
  }
  if (!panels.length) return { mutatedNodeIds: [] as string[] };
  const ctx = new Presentation(api, index, save);
  await ctx.variable("color-surface-dim", "COLOR");
  for (const id of ["spacing-large", "spacing-medium", "border-radius-x-large"])
    await ctx.variable(id, "FLOAT");
  const textNodes = (node: SceneNode): TextNode[] =>
    node.type === "TEXT"
      ? [node]
      : node.type === "FRAME"
        ? node.children.flatMap(textNodes)
        : [];
  // Resolve actual installed fonts before resizing any existing text or changing panel styles.
  const fonts = new Map<string, FontName>();
  for (const { node } of panels)
    for (const text of textNodes(node)) {
      const names =
        typeof text.fontName === "object"
          ? [text.fontName]
          : text.getRangeAllFontNames(0, text.characters.length);
      for (const font of names) fonts.set(JSON.stringify(font), font);
    }
  for (const font of fonts.values()) await api.loadFontAsync(font);
  for (const { key, node } of panels) {
    const before = new Map<
      string,
      { x: number; y: number; width: number; height: number }
    >();
    for (
      let ancestor: BaseNode | null = node;
      ancestor && ancestor.type !== "DOCUMENT" && ancestor.type !== "PAGE";
      ancestor = ancestor.parent
    ) {
      const scene = ancestor as SceneNode;
      before.set(scene.id, {
        x: scene.x,
        y: scene.y,
        width: scene.width,
        height: scene.height,
      });
    }
    ctx.styleDocumentationPanel(node);
    write(node, "presentation-key", key);
    write(node, "presentation-type", "FRAME");
    const reflow = (frame: FrameNode, outerWidth: number) => {
      const pad =
        frame === node ? ctx.number("spacing-large") : frame.paddingLeft;
      const right =
        frame === node ? ctx.number("spacing-large") : frame.paddingRight;
      for (const child of frame.children) {
        if (child.type === "TEXT")
          ctx.growDocumentationText(
            child,
            Math.max(1, outerWidth - pad - right),
          );
        else if (child.type === "FRAME") {
          if (child.layoutMode === "VERTICAL")
            child.primaryAxisSizingMode = "AUTO";
          else if (child.layoutMode === "HORIZONTAL")
            child.counterAxisSizingMode = "AUTO";
          child.clipsContent = false;
          reflow(child, child.width);
        }
      }
    };
    reflow(node, node.width);
    for (
      let current: SceneNode = node;
      current.parent && current.parent.type !== "DOCUMENT";
    ) {
      const parent: BaseNode = current.parent;
      const old = before.get(current.id);
      const delta = old
        ? Math.max(0, current.y + current.height - old.y - old.height)
        : 0;
      if (
        old &&
        delta &&
        "children" in parent &&
        !("layoutMode" in parent && parent.layoutMode !== "NONE")
      )
        for (const sibling of parent.children as readonly SceneNode[])
          if (
            sibling.id !== current.id &&
            sibling.y >= old.y + old.height &&
            sibling.x < current.x + current.width &&
            sibling.x + sibling.width > current.x
          ) {
            sibling.y += delta;
            ctx.mutated.add(sibling.id);
          }
      if (parent.type === "PAGE") break;
      if (parent.type === "FRAME") {
        parent.clipsContent = false;
        parent.minHeight = null;
        parent.maxHeight = null;
        if (parent.layoutMode === "VERTICAL")
          parent.primaryAxisSizingMode = "AUTO";
        else if (parent.layoutMode === "HORIZONTAL")
          parent.counterAxisSizingMode = "AUTO";
        else
          parent.resizeWithoutConstraints(
            Math.max(
              parent.width,
              ...parent.children.map(
                (child) => child.x + child.width + parent.paddingRight,
              ),
            ),
            Math.max(
              parent.height,
              ...parent.children.map(
                (child) => child.y + child.height + parent.paddingBottom,
              ),
            ),
          );
      } else if (parent.type === "SECTION")
        parent.resizeWithoutConstraints(
          Math.max(
            parent.width,
            ...parent.children.map(
              (child) => child.x + child.width + ctx.number("spacing-large"),
            ),
          ),
          Math.max(
            parent.height,
            ...parent.children.map(
              (child) => child.y + child.height + ctx.number("spacing-large"),
            ),
          ),
        );
      ctx.mutated.add(parent.id);
      current = parent as SceneNode;
    }
  }
  save();
  return { mutatedNodeIds: [...ctx.mutated] };
}
