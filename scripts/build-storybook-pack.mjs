import fs from "node:fs/promises";
import path from "node:path";
import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import {
  buildNativeStory,
  inlineSvgImage,
} from "../recipes/storybook-native.mjs";
import { offlineImage } from "./image-assets.mjs";
import { extractStoryFile } from "./story-extract.mjs";

const [captureDir, outfile = "bundles/storybook-native.json"] =
  process.argv.slice(2);
if (!captureDir) throw Error("Provide the browser capture directory.");
const hash = (value) => createHash("sha256").update(value).digest("hex");
const indexBytes = await fs.readFile(path.join(captureDir, "index.json"));
const index = JSON.parse(indexBytes);
if (index.v !== 5 || !index.entries) throw Error("Unsupported Storybook index");
const catalog = Object.values(index.entries).filter(
  (entry) => entry.type === "story",
);
const observations = [];
const missing = [];
for (const entry of catalog) {
  if (!/^[a-z0-9_-]+$/.test(entry.id)) throw Error("Invalid Storybook id");
  try {
    const capture = JSON.parse(
      await fs.readFile(path.join(captureDir, entry.id + ".json"), "utf8"),
    );
    if (
      capture.id !== entry.id ||
      !capture.views.some((view) => view.name === "Default")
    )
      throw Error("Capture identity or default view differs");
    if (!capture.views.some((view) => view.regions.length))
      throw Error("No visible story content captured");
    observations.push({ entry, capture });
  } catch (error) {
    if (
      error.code !== "ENOENT" &&
      error.message !== "No visible story content captured"
    )
      throw error;
    missing.push({
      id: entry.id,
      reason:
        error.code === "ENOENT"
          ? "Preview could not be captured"
          : error.message,
    });
  }
}
if (missing.length && process.env.FONDUE_STORYBOOK_ALLOW_PARTIAL !== "1")
  throw Error(
    `${missing.length}/${catalog.length} native captures missing. Examples: ${missing
      .slice(0, 12)
      .map(({ id }) => id)
      .join(", ")}`,
  );
const allUrls = new Set();
function collect(region) {
  if (region.media?.url && !inlineSvgImage(region.media.url, 1, 1))
    allUrls.add(region.media.url);
  for (const child of region.children ?? []) collect(child);
}
for (const { capture } of observations)
  for (const view of capture.views) view.regions.forEach(collect);
const assets = new Map();
const urlToId = new Map();
const urls = [...allUrls].sort();
let cursor = 0;
const curl = promisify(execFile);
const mediaCache = path.join(captureDir, "media");
await fs.mkdir(mediaCache, { recursive: true });
await Promise.all(
  Array.from({ length: 4 }, async () => {
    for (let uri; (uri = urls[cursor++]);) {
      try {
        const data =
          /^data:image\/(?:png|jpeg|gif);base64,([A-Za-z0-9+/=]+)$/.exec(uri);
        let bytes;
        if (data) bytes = Buffer.from(data[1], "base64");
        else {
          const url = new URL(uri);
          if (url.protocol !== "https:" || url.username || url.password)
            continue;
          const cached = path.join(mediaCache, hash(url.href));
          bytes = await fs.readFile(cached).catch((error) => {
            if (error.code !== "ENOENT") throw error;
          });
          if (!bytes && process.env.FONDUE_STORYBOOK_DOWNLOAD_MEDIA !== "0") {
            const cdn = process.env.FONDUE_STORYBOOK_CDN_IP;
            const args = [
              "--fail",
              "--silent",
              "--show-error",
              "--location",
              "--proto",
              "=https",
              "--proto-redir",
              "=https",
              "--max-time",
              "8",
              "--max-filesize",
              "8388608",
              ...(cdn
                ? ["--resolve", `fondue-components.frontify.com:443:${cdn}`]
                : []),
              url.href,
            ];
            bytes = (
              await curl("curl", args, {
                encoding: "buffer",
                maxBuffer: 8 * 1024 * 1024,
              })
            ).stdout;
            // Validate before caching so a failed upstream response can be retried.
            offlineImage("cached-media", bytes);
            await fs.writeFile(cached, bytes);
          }
        }
        if (!bytes?.length) continue;
        const id = "storybook-media-" + hash(bytes);
        if (!assets.has(id)) assets.set(id, offlineImage(id, bytes));
        urlToId.set(uri, id);
      } catch {
        // Missing or unsupported media is surfaced on the affected story recipes.
      }
    }
  }),
);
const sourceRoot = process.env.FONDUE_STORYBOOK_SOURCE;
const examples = new Map();
for (const { entry } of observations) {
  if (!sourceRoot || typeof entry.importPath !== "string") continue;
  const rel = entry.importPath.replace(/^\.\.\//, "");
  if (!/^packages\/[\w/-]+\.stories\.tsx?$/.test(rel) || examples.has(rel))
    continue;
  try {
    const stat = await fs.stat(path.join(sourceRoot, rel));
    if (stat.isFile())
      examples.set(
        rel,
        extractStoryFile(path.join(sourceRoot, rel), sourceRoot).stories,
      );
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
}
const titleCounts = new Map();
const titleKey = ({ title, name }) => JSON.stringify([title, name]);
for (const entry of catalog) {
  const key = titleKey(entry);
  titleCounts.set(key, (titleCounts.get(key) ?? 0) + 1);
}
function displayEntry(entry) {
  if (titleCounts.get(titleKey(entry)) === 1) return entry;
  const qualifier = entry.id
    .split("--")
    .at(-1)
    .split("-")
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ");
  return { ...entry, name: entry.name + " (" + qualifier + ")" };
}
const recipes = observations.flatMap(({ entry, capture }) => {
  const fromSource = examples
    .get(entry.importPath?.replace(/^\.\.\//, ""))
    ?.find(({ id }) => entry.exportName === id)?.description;
  return buildNativeStory(
    displayEntry(entry),
    { ...capture, description: capture.description || fromSource || "" },
    (uri) => urlToId.get(uri),
  );
});
if (new Set(recipes.map((recipe) => recipe.assetName)).size !== recipes.length)
  throw Error("Storybook asset names must be distinct in Figma Assets");
const pack = {
  schema: 1,
  indexSha256: hash(indexBytes),
  count: catalog.length,
  stories: catalog.map(({ id, title, name }) => ({ id, title, name })),
  missing,
  recipes,
  images: [...assets.values()].sort((a, b) => a.id.localeCompare(b.id, "en")),
};
await fs.writeFile(outfile + ".tmp", JSON.stringify(pack) + "\n");
await fs.rename(outfile + ".tmp", outfile);
console.log(
  JSON.stringify({
    indexed: pack.count,
    captured: observations.length,
    missing: missing.length,
    viewCount: observations.reduce(
      (sum, { capture }) => sum + capture.views.length,
      0,
    ),
    imageAssets: assets.size,
    missingMedia: allUrls.size - urlToId.size,
    supportingSets: recipes.filter((recipe) => recipe.story.supporting).length,
  }),
);
