import { read } from "./metadata";
import { managedPageKey, managedPageName } from "./presentation";
import type { Bundle } from "./schema";
import type { SectionIndex } from "./sections";

export const EXAMPLE_ARCHIVE = "Examples archive";
type Example = NonNullable<Bundle["examples"]>[number];
function viewport(name: string) {
  const match = /^(.*?)\s*\/\s*([1-9]\d*)px\s*$/.exec(name);
  return match ? { scenario: match[1].trim(), width: Number(match[2]) } : null;
}

/** Keep a single wide desktop screen per scenario; retain narrower screens in an archive. */
export function exampleDestination(
  example: Example,
  examples: Example[],
  desktopOnly?: boolean,
) {
  if (!desktopOnly) return "Examples";
  const current = viewport(example.name);
  if (!current) return "Examples";
  const widest = Math.max(
    1280,
    ...examples.map((candidate) => {
      const size = viewport(candidate.name);
      return size?.scenario === current.scenario ? size.width : 0;
    }),
  );
  return current.width === widest ? "Examples" : EXAMPLE_ARCHIVE;
}

/** Presentation-only migration: no rendering, component replacement, or baseline changes. */
export async function simplifyExamples(
  api: PluginAPI,
  bundle: Bundle,
  index: SectionIndex,
  save: () => void,
) {
  const pageId = index.pages[managedPageKey(index, "Examples")];
  const page = pageId ? await api.getNodeByIdAsync(pageId) : null;
  if (!page || page.type !== "PAGE")
    throw Error("Managed Examples page is missing.");
  await page.loadAsync();
  const archiveKey = managedPageKey(index, EXAMPLE_ARCHIVE);
  const archiveId = index.pages[archiveKey];
  let archive = archiveId ? await api.getNodeByIdAsync(archiveId) : null;
  if (archiveId && archive?.type !== "PAGE")
    throw Error("Managed example archive is missing.");
  if (archive?.type === "PAGE") await archive.loadAsync();
  const examples = bundle.examples ?? [];
  const move: SectionNode[] = [];
  for (const example of examples) {
    if (exampleDestination(example, examples, true) !== EXAMPLE_ARCHIVE)
      continue;
    const asset = index.assets[`example:${example.id}`];
    if (!asset) continue; // Not installed yet; future organization will archive it.
    const id = index.sections?.[example.id];
    const section = id ? await api.getNodeByIdAsync(id) : null;
    if (
      !section ||
      section.type !== "SECTION" ||
      read(section, "section-group") !== example.id ||
      !section.children.some((child) => child.id === asset.id)
    )
      throw Error(
        `Cannot safely identify the managed example section: ${example.id}`,
      );
    if (section.parent?.id === archiveId) continue;
    if (section.parent?.id !== page.id)
      throw Error(`Example section is outside its managed page: ${example.id}`);
    move.push(section);
  }
  if (move.length && !archive) {
    archive = api.createPage();
    archive.name = managedPageName(EXAMPLE_ARCHIVE);
    index.pages[archiveKey] = archive.id;
    save();
  }
  if (archive?.type === "PAGE") {
    let y = Math.max(
      0,
      ...archive.children.map((node) => node.y + node.height + 160),
    );
    let x = 0,
      rowHeight = 0,
      row: number | undefined;
    for (const section of move.sort((a, b) => a.y - b.y || a.x - b.x)) {
      const oldY = section.y;
      if (row !== undefined && row !== oldY) {
        y += rowHeight + 160;
        x = 0;
        rowHeight = 0;
      }
      row = oldY;
      archive.appendChild(section);
      section.x = x;
      section.y = y;
      x += section.width + 160;
      rowHeight = Math.max(rowHeight, section.height);
    }
  }
  index.desktopOnlyExamples = true;
  save();
  return { moved: move.length, archiveId: archive?.id ?? null };
}
