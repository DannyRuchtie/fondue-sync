import type { Bundle, Recipe } from "./schema";
import { read as readMetadata, write as writeMetadata } from "./metadata";
import { managedPageName, managedPageKey } from "./presentation";
import { exampleDestination } from "./examples-presentation";

/** Presentation ledger. Asset IDs and applied snapshots remain owned by SyncEngine. */
export type SectionIndex = {
  assets: Record<string, { id: string; kind: string }>;
  pages: Record<string, string>;
  sections?: Record<string, string>;
  sectionGuides?: Record<string, string>;
  desktopOnlyExamples?: boolean;
};
export type SectionReport = {
  sections: {
    key: string;
    id: string;
    pageId: string;
    assetIds: string[];
    guideIds: string[];
    width: number;
    height: number;
  }[];
  warnings: string[];
};
type Metadata = {
  read: (node: any, key: string) => string;
  write: (node: any, key: string, value: string) => void;
};
type Pair = { asset: SceneNode; guide?: SceneNode };
type Group = {
  key: string;
  name: string;
  page: string;
  pairs: Pair[];
  icons?: boolean;
  example?: NonNullable<Bundle["examples"]>[number];
};
const INSET = 64,
  PAIR_GAP = 96,
  ROW_GAP = 96,
  SECTION_GAP = 160,
  PAGE_WIDTH = 14000;

function destination(recipe: Recipe): { namespace: string; page: string } {
  const pkg = recipe.package
    .replace(/^@frontify\/fondue\//, "")
    .replace(/^@frontify\/fondue-/, "");
  if (pkg === "charts") return { namespace: "charts", page: "Charts" };
  if (pkg === "rte") return { namespace: "rte", page: "Rich text" };
  if (pkg.includes("patterns") || recipe.id.startsWith("patterns/"))
    return { namespace: "patterns", page: "Product patterns" };
  return { namespace: "components", page: "Components" };
}
function finite(value: number, fallback = 1) {
  return Number.isFinite(value) ? Math.max(value, fallback) : fallback;
}
function height(node: SceneNode) {
  return finite(node.height);
}
function width(node: SceneNode) {
  return finite(node.width);
}
function bottom(node: SceneNode) {
  return finite(node.y, 0) + height(node);
}
function captionText(example: NonNullable<Bundle["examples"]>[number]) {
  const docs = example.documentation;
  return [
    example.name,
    docs?.purpose,
    docs?.usage,
    docs?.properties,
    docs?.origin,
  ]
    .filter(
      (value, index, values) =>
        typeof value === "string" &&
        value.trim() &&
        values.indexOf(value) === index,
    )
    .join("\n\n");
}

// Only a trailing viewport suffix is structural; other slashes belong to the scenario.
// Legacy/custom examples without it remain standalone scenarios with their full name.
function exampleLayout(name: string) {
  const match = /^(.*?)\s*\/\s*([1-9]\d*)px\s*$/.exec(name);
  return match && match[1].trim()
    ? { scenario: match[1].trim(), viewport: Number(match[2]) }
    : { scenario: name, viewport: 0 };
}

/** Group existing native assets by type and put each existing usage guide beside its set.
 * Appending changes parent only: main component, variant, child, guide and instance IDs survive.
 * Sections are adopted exclusively through the ledger, never by a matching displayed name.
 */
export async function organizeSections(
  api: PluginAPI,
  bundle: Bundle,
  index: SectionIndex,
  save: () => void,
  metadata: Metadata = { read: readMetadata, write: writeMetadata },
): Promise<SectionReport> {
  const report: SectionReport = { sections: [], warnings: [] };
  const groups = new Map<string, Group>();
  const nodeCache = new Map<string, BaseNode | null>();
  const resolve = async (id: string) => {
    if (!nodeCache.has(id)) nodeCache.set(id, await api.getNodeByIdAsync(id));
    return nodeCache.get(id)!;
  };
  const scene = async (assetKey: string): Promise<SceneNode | undefined> => {
    const ref = index.assets[assetKey];
    if (!ref) {
      report.warnings.push(
        `Section layout skipped absent managed reference ${assetKey}.`,
      );
      return;
    }
    const node = await resolve(ref.id);
    if (!node || node.type === "DOCUMENT" || node.type === "PAGE") {
      report.warnings.push(
        `Section layout skipped missing canvas asset ${assetKey} (${ref.id}).`,
      );
      return;
    }
    return node;
  };
  for (const recipe of bundle.recipes) {
    const asset = await scene("recipe:" + recipe.id);
    if (!asset) continue;
    const target = destination(recipe),
      family = recipe.name.split("/")[0];
    const key = `${target.namespace}/${family}`;
    let group = groups.get(key);
    if (!group) {
      group = {
        key,
        name: recipe.libraryCategory
          ? `${recipe.libraryCategory} / ${family}`
          : family,
        page: target.page,
        pairs: [],
      };
      groups.set(key, group);
    }
    const guide = index.assets["guide:" + recipe.id]
      ? await scene("guide:" + recipe.id)
      : undefined;
    group.pairs.push({ asset, guide });
  }
  if (bundle.icons.length) {
    const pairs: Pair[] = [];
    for (const icon of bundle.icons) {
      const asset = await scene("icon:" + icon.id);
      if (asset) pairs.push({ asset });
    }
    if (pairs.length)
      groups.set("icons", {
        key: "icons",
        name: "Icons",
        page: "Icons",
        pairs,
        icons: true,
      });
  }
  for (const example of bundle.examples ?? []) {
    const asset = await scene("example:" + example.id);
    if (asset)
      groups.set(example.id, {
        key: example.id,
        name: example.name.replace(/^Example\s*\/\s*/, ""),
        page: exampleDestination(
          example,
          bundle.examples ?? [],
          index.desktopOnlyExamples,
        ),
        pairs: [{ asset }],
        example,
      });
  }
  // Read every existing section/page/caption before making changes. Wrong ledger types are
  // recovery errors; a similarly named user section is never a substitute.
  const sections = new Map<string, SectionNode>(),
    pages = new Map<string, PageNode>(),
    captions = new Map<string, TextNode>();
  for (const group of groups.values()) {
    const sectionId = index.sections?.[group.key];
    if (sectionId) {
      const node = await resolve(sectionId);
      if (node && node.type !== "SECTION")
        throw Error(
          `Managed section identity changed: ${group.key} (${sectionId}).`,
        );
      if (node) {
        const owner = metadata.read(node, "section-group");
        if (owner && owner !== group.key)
          throw Error(
            `Managed section ownership differs: ${group.key} (${sectionId}).`,
          );
        sections.set(group.key, node as SectionNode);
      }
    }
    const key = managedPageKey(index, group.page),
      pageId = index.pages[key];
    if (pageId && !pages.has(key)) {
      const node = await resolve(pageId);
      if (!node || node.type !== "PAGE")
        throw Error(`Managed page missing or changed: ${key} (${pageId}).`);
      if ("loadAsync" in node) await node.loadAsync();
      pages.set(key, node as PageNode);
    }
    const captionId = index.sectionGuides?.[group.key];
    if (captionId && group.example) {
      const node = await resolve(captionId);
      if (node && node.type !== "TEXT")
        throw Error(
          `Managed example caption identity changed: ${group.key} (${captionId}).`,
        );
      if (node) captions.set(group.key, node as TextNode);
    }
  }
  // Captions inherit the released body style; they must never introduce a substitute font.
  let captionStyle: TextStyle | null = null;
  let captionFont: FontName = { family: "Diatype", style: "Regular" };
  if ([...groups.values()].some((group) => group.example)) {
    const ref = index.assets["style:text-body-medium-default"];
    if (ref) {
      const style = await api.getStyleByIdAsync(ref.id);
      if (!style || style.type !== "TEXT")
        throw Error("Required body text style missing for example captions.");
      captionStyle = style;
      captionFont = style.fontName;
      if (!["Diatype", "ABC Diatype"].includes(captionFont.family))
        throw Error(
          "Example captions require the resolved source Diatype body style.",
        );
    }
    try {
      await api.loadFontAsync(captionFont);
    } catch (error) {
      if (
        captionFont.family !== "Diatype" ||
        typeof api.listAvailableFontsAsync !== "function"
      )
        throw error;
      const alias = (await api.listAvailableFontsAsync()).find(
        (f) =>
          f.fontName.family === "ABC Diatype" && f.fontName.style === "Regular",
      );
      if (!alias)
        throw Error(
          "Required source font missing: Diatype Regular (ABC Diatype).",
        );
      captionFont = alias.fontName;
      await api.loadFontAsync(captionFont);
    }
  }
  // Resolve shared semantic colors before allocating any new sections/captions.
  // Binding keeps the presentation readable in the same Light/Dark mode as its assets.
  const paintFor = async (
    tokenId: string,
    fallback: RGB,
  ): Promise<SolidPaint | undefined> => {
    const ref = index.assets["token:" + tokenId];
    if (!ref) return undefined;
    const variable = await api.variables.getVariableByIdAsync(ref.id);
    if (!variable || variable.resolvedType !== "COLOR") {
      report.warnings.push(
        `Section presentation could not resolve semantic color ${tokenId}.`,
      );
      return undefined;
    }
    return api.variables.setBoundVariableForPaint(
      { type: "SOLID", color: fallback },
      "color",
      variable,
    );
  };
  const sectionPaint = await paintFor("color-surface-default", {
    r: 1,
    g: 1,
    b: 1,
  });
  const captionPaint = await paintFor("color-primary-default", {
    r: 0,
    g: 0,
    b: 0,
  });
  index.sections ??= {};
  index.sectionGuides ??= {};
  const sorted = [...groups.values()].sort((a, b) => {
    const pageOrder = a.page.localeCompare(b.page, "en");
    if (pageOrder) return pageOrder;
    if (a.example && b.example) {
      const left = exampleLayout(a.name),
        right = exampleLayout(b.name);
      return (
        left.scenario.localeCompare(right.scenario, "en") ||
        right.viewport - left.viewport ||
        a.name.localeCompare(b.name, "en")
      );
    }
    return a.name.localeCompare(b.name, "en");
  });
  const recognized = new Set(
    sorted.flatMap((group) =>
      group.pairs.flatMap((pair) => [
        pair.asset.id,
        ...(pair.guide ? [pair.guide.id] : []),
      ]),
    ),
  );
  for (const id of Object.values(index.sections)) recognized.add(id);
  for (const id of Object.values(index.sectionGuides)) recognized.add(id);
  for (const group of sorted) {
    const key = managedPageKey(index, group.page);
    let page = pages.get(key);
    if (!page) {
      page = api.createPage();
      page.name = managedPageName(group.page);
      index.pages[key] = page.id;
      pages.set(key, page);
      save();
    }
    if (page.name !== managedPageName(group.page))
      page.name = managedPageName(group.page);
    let section = sections.get(group.key);
    if (!section) {
      section = api.createSection();
      page.appendChild(section);
      index.sections[group.key] = section.id;
      sections.set(group.key, section);
      recognized.add(section.id);
      save(); // Persist the newly allocated identity before any further await.
      metadata.write(section, "section-group", group.key);
    } else if (section.parent?.id !== page.id) page.appendChild(section);
    section.name = group.name;
    if (sectionPaint) section.fills = [sectionPaint];
    if (metadata.read(section, "section-group") !== group.key)
      metadata.write(section, "section-group", group.key);
    if (group.example) {
      let caption = captions.get(group.key);
      const text = captionText(group.example);
      if (!caption) {
        caption = api.createText();
        section.appendChild(caption);
        index.sectionGuides[group.key] = caption.id;
        captions.set(group.key, caption);
        recognized.add(caption.id);
        save();
        caption.fontName = captionFont;
        if (captionStyle) await caption.setTextStyleIdAsync(captionStyle.id);
        else {
          caption.fontSize = 14;
          caption.lineHeight = { unit: "PIXELS", value: 18 };
        }
        if (captionPaint) caption.fills = [captionPaint];
        caption.textAutoResize = "HEIGHT";
        caption.resize(650, 1);
        caption.characters = text;
        metadata.write(caption, "section-caption-source", text);
      } else {
        const baseline = metadata.read(caption, "section-caption-source");
        if (baseline && caption.characters !== baseline)
          report.warnings.push(
            `Preserved locally edited example caption ${group.key}.`,
          );
        else if (caption.characters !== text) {
          caption.characters = text;
          metadata.write(caption, "section-caption-source", text);
        }
      }
      caption.name = group.name + " / usage";
      group.pairs[0].guide = caption;
    }
    // User children in a managed section keep their local coordinates. Managed rows start
    // beneath them so reorganizing does not place the library catalog over local notes.
    const unknown = section.children.filter(
      (child) => !recognized.has(child.id),
    );
    let y = unknown.length
      ? Math.max(INSET, ...unknown.map(bottom)) + ROW_GAP
      : INSET;
    let extent = unknown.length
      ? Math.max(INSET, ...unknown.map((child) => child.x + width(child)))
      : 0;
    if (group.icons) {
      let x = INSET,
        rowHeight = 0,
        count = 0;
      for (const { asset } of group.pairs) {
        if (count && (count >= 6 || x + width(asset) + INSET > PAGE_WIDTH)) {
          y += rowHeight + ROW_GAP;
          x = INSET;
          rowHeight = 0;
          count = 0;
        }
        if (asset.parent?.id !== section.id) section.appendChild(asset);
        asset.x = x;
        asset.y = y;
        x += width(asset) + PAIR_GAP;
        rowHeight = Math.max(rowHeight, height(asset));
        count++;
        extent = Math.max(extent, asset.x + width(asset));
      }
      y += rowHeight;
    } else {
      for (const pair of group.pairs) {
        const { asset, guide } = pair;
        if (asset.parent?.id !== section.id) section.appendChild(asset);
        asset.x = INSET;
        asset.y = y;
        let rowWidth = width(asset),
          rowHeight = height(asset);
        if (guide) {
          if (guide.parent?.id !== section.id) section.appendChild(guide);
          guide.x = INSET + width(asset) + PAIR_GAP;
          guide.y = y;
          rowWidth += PAIR_GAP + width(guide);
          rowHeight = Math.max(rowHeight, height(guide));
        }
        extent = Math.max(extent, INSET + rowWidth);
        y += rowHeight + ROW_GAP;
      }
      y = Math.max(INSET, y - ROW_GAP);
    }
    // SectionNode supports resizeWithoutConstraints, not Auto Layout. Never resize its children.
    section.resizeWithoutConstraints(
      Math.max(2 * INSET, extent + INSET),
      Math.max(2 * INSET, y + INSET),
    );
    report.sections.push({
      key: group.key,
      id: section.id,
      pageId: page.id,
      assetIds: group.pairs.map((pair) => pair.asset.id),
      guideIds: group.pairs.flatMap((pair) =>
        pair.guide ? [pair.guide.id] : [],
      ),
      width: section.width,
      height: section.height,
    });
  }
  // Examples keep each scenario together, widest viewport first, with a fresh row per
  // scenario. Other pages retain two-column packing. All rows respect the page width;
  // oversized sections get their own row. Unrelated page nodes stay in place.
  for (const page of pages.values()) {
    const owned = report.sections.filter(
      (section) => section.pageId === page.id,
    );
    let y = 0,
      x = 0,
      rowHeight = 0,
      columns = 0;
    let previousScenario: string | undefined;
    for (const item of owned) {
      const section = sections.get(item.key)!;
      const group = groups.get(item.key)!,
        scenario = group.example
          ? exampleLayout(group.name).scenario
          : undefined;
      if (
        columns &&
        ((group.example ? scenario !== previousScenario : columns >= 2) ||
          x + item.width > PAGE_WIDTH)
      ) {
        y += rowHeight + SECTION_GAP;
        x = 0;
        rowHeight = 0;
        columns = 0;
      }
      section.x = x;
      section.y = y;
      x += item.width + SECTION_GAP;
      rowHeight = Math.max(rowHeight, item.height);
      columns++;
      previousScenario = scenario;
      if (item.width > PAGE_WIDTH) {
        y += rowHeight + SECTION_GAP;
        x = 0;
        rowHeight = 0;
        columns = 0;
      }
    }
    const examplePage =
      owned.length > 0 && owned.every((item) => groups.get(item.key)!.example);
    const right = Math.max(
      0,
      ...owned.map((item) => sections.get(item.key)!.x + item.width),
    );
    const outsiders = page.children.filter(
      (node) =>
        !recognized.has(node.id) &&
        (!examplePage || (node.x < right && node.x + width(node) > 0)),
    );
    // Reserve space only for local content crossing the example rows' horizontal area.
    // A separate demo column to the right keeps its position without shifting production.
    const offset = outsiders.length
      ? Math.max(0, ...outsiders.map(bottom)) + SECTION_GAP
      : 0;
    for (const item of owned) sections.get(item.key)!.y += offset;
  }
  save();
  return report;
}
