import { orderRecipes, recipeDependencies } from "./recipe-order";
import { componentPropertyGroups } from "./component-properties.mjs";
import {
  authoredInstanceSlots,
  contentContainer,
  ensureContentSlot,
  instanceSlot,
} from "./slots";
import { installCompositions } from "./install-compositions";
import { installStories } from "./install-stories";
import { storySourcePage } from "./story-presentation";
import {
  applyApprovedImageMigration,
  imageMigrationProblems,
  validateImageMigrationOwnership,
} from "./image-migrations";
import { validatedImageBytes } from "./images";
import type { Bundle, Layer, Recipe, Token } from "./schema";
import {
  canonical,
  decide,
  type Action,
  type Entry,
  type RecordEntry,
} from "./plan";
import { snapshot, normalizeSavedSnapshot } from "./snapshot";
import {
  bundleProblems,
  migrationProblems,
  compositionRemovedChildren,
  allowsCompositionUpgrade,
} from "./preflight";
import { read, write } from "./metadata";
import { inspectPartialRecipe, partialRecipeProblems } from "./recovery";
import { organizeSections } from "./sections";
import { syncColorsPage } from "./colors";
import {
  pendingOverviewPreviews,
  planCuratedGalleries,
  refreshGalleryPreviews,
  reflowSourcePages,
  syncCuratedGalleries,
} from "./galleries";
import { uniqueSentences } from "./documentation";
import { exampleDestination } from "./examples-presentation";
import {
  managedPageKey,
  managedPageName,
  syncManagedPageNames,
  syncDocumentationPanels,
} from "./presentation";
type Index = {
  schema: 1 | 2;
  fontWarnings?: string[];
  pendingCollections?: string[];
  warnings?: string[];
  lastErrors?: string[];
  release?: string;
  fingerprint?: string;
  imageHashes?: Record<string, string>;
  assets: Record<string, { id: string; kind: Entry["kind"] }>;
  collections: Record<string, string>;
  pages: Record<string, string>;
  sections?: Record<string, string>;
  sectionGuides?: Record<string, string>;
  desktopOnlyExamples?: boolean;
  presentationNodes?: Record<string, string>;
  presentationInstances?: Record<string, string>;
  responsiveSupport?: Record<string, string>;
  galleryMoveAudits?: {
    release: string;
    moves: {
      assetKey: string;
      nodeId: string;
      fromParentId: string | null;
      toPageId: string;
    }[];
  }[];
};
export type SyncProgress = (
  message: string,
  details?: { phase: string; completed: number; total: number },
) => void;
class FontServiceError extends Error {}
export type Report = {
  release: string;
  fingerprint: string;
  actions: Action[];
  warnings: string[];
  errors: string[];
  counts: Record<string, number>;
  complete: boolean;
};
export class SyncEngine {
  async installCompositions(progress?: (message: string) => void) {
    return installCompositions(this, progress);
  }
  async installStories(progress?: (message: string) => void) {
    return installStories(this, progress);
  }
  fontTimeoutMs = 15000;
  async fontRequest<T>(request: Promise<T>): Promise<T> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        request,
        new Promise<never>((_, reject) => {
          timer = setTimeout(
            () =>
              reject(
                new FontServiceError(
                  "Figma's font service did not respond. Check the font service and reconnect, then retry Update library.",
                ),
              ),
            this.fontTimeoutMs,
          );
        }),
      ]);
    } finally {
      if (timer !== undefined) clearTimeout(timer);
    }
  }
  api: PluginAPI;
  bundle: Bundle;
  index: Index;
  warnings: string[] = [];
  font: FontName = { family: "Diatype", style: "Regular" };
  fonts = new Map<string, Promise<FontName>>();
  availableFonts?: Promise<Font[]>;
  tokenCache = new Map<string, Variable>();
  imageCache = new Map<string, string>();
  iconMains = new Map<string, Promise<any>>();
  componentPropertyLabels = new Map<string, Map<string, string>>();
  appliedPropertyDefaults = new Set<string>();
  compositionReplacements = new Set<string>();
  compositionRemovals = new Map<string, Set<string>>();
  useResponsiveSupport = false;
  lastSavedIndex: string | undefined;
  shardPayloads = new Map<number, string>();
  shardFor(id: string) {
    let hash = 2166136261;
    for (let i = 0; i < id.length; i++)
      hash = Math.imul(hash ^ id.charCodeAt(i), 16777619);
    return (hash >>> 0) % 16;
  }
  constructor(api: PluginAPI, bundle: Bundle) {
    this.api = api;
    this.bundle = bundle;
    const stored = read(api.root, "index");
    this.index = stored
      ? JSON.parse(stored)
      : { schema: 2, assets: {}, collections: {}, pages: {} };
    if ((this.index as any).assetShards === 16) {
      this.index.assets = {};
      for (let i = 0; i < 16; i++) {
        const data = read(api.root, "index_assets_" + i);
        if (!data) throw Error("Missing managed index shard " + i);
        this.shardPayloads.set(i, data);
        Object.assign(this.index.assets, JSON.parse(data));
      }
    }
    if (stored) this.lastSavedIndex = JSON.stringify(this.index);
    this.warnings = [...(this.index.warnings ?? this.index.fontWarnings ?? [])];
    if (this.index.schema !== 1 && this.index.schema !== 2)
      throw Error("Unsupported sync ledger. Use a compatible plugin version.");
  }
  save() {
    this.index.schema = 2;
    const serialized = JSON.stringify(this.index);
    if (serialized === this.lastSavedIndex) return;
    const shards: Array<Record<string, { id: string; kind: Entry["kind"] }>> =
      Array.from({ length: 16 }, () => ({}));
    for (const [key, ref] of Object.entries(this.index.assets))
      shards[this.shardFor(key)][key] = ref;
    for (let i = 0; i < 16; i++) {
      const payload = JSON.stringify(shards[i]);
      if (this.shardPayloads.get(i) !== payload) {
        write(this.api.root, "index_assets_" + i, payload);
        this.shardPayloads.set(i, payload);
      }
    }
    const { assets, ...header } = this.index;
    write(
      this.api.root,
      "index",
      JSON.stringify({ ...header, assetShards: 16 }),
    );
    this.lastSavedIndex = serialized;
  }
  entries(): { entry: Entry; value: any }[] {
    return (
      [
        ["token", this.bundle.tokens],
        ["style", this.bundle.styles],
        ["icon", this.bundle.icons],
        ["recipe", this.bundle.recipes],
        ["example", this.bundle.examples ?? []],
        [
          "guide",
          this.bundle.recipes
            .filter((recipe) => !recipe.story)
            .map((r) => ({
              id: r.id,
              name: r.name,
              documentation: r.documentation,
              release: this.bundle.release,
              limitations: r.limitations,
            })),
        ],
      ] as const
    ).flatMap(([kind, list]) =>
      list.map((value) => ({
        entry: {
          id: kind + ":" + value.id,
          kind,
          definition: canonical({
            ...value,
            ...(this.bundle.provenance.rendererRevision
              ? { rendererRevision: this.bundle.provenance.rendererRevision }
              : {}),
          }),
        },
        value,
      })),
    );
  }
  async resolve(id: string, kind: Entry["kind"]): Promise<any> {
    return kind === "token"
      ? this.api.variables.getVariableByIdAsync(id)
      : kind === "style"
        ? this.api.getStyleByIdAsync(id)
        : this.api.getNodeByIdAsync(id);
  }
  async inspect(
    progress?: SyncProgress,
    phase = "Comparing library",
  ): Promise<Report> {
    const actions: Action[] = [];
    const entries = this.entries();
    for (const { entry } of entries) {
      progress?.("Comparing managed assets: " + entry.id, {
        phase,
        completed: actions.length,
        total: entries.length,
      });
      if (progress && actions.length % 25 === 0)
        await new Promise((resolve) => setTimeout(resolve, 0));
      const ref = this.index.assets[entry.id];
      const asset = ref ? await this.resolve(ref.id, ref.kind) : null;
      let baseline: RecordEntry | undefined;
      if (asset) {
        const raw = read(asset, "applied");
        if (raw) {
          baseline = JSON.parse(raw);
          baseline!.snapshot = normalizeSavedSnapshot(baseline!.snapshot);
        }
      }
      if (ref && !baseline)
        actions.push({
          ...entry,
          action: asset ? "conflict" : "missing",
          reason:
            "Ledger refers to an absent asset or missing baseline; manual recovery required.",
        });
      else {
        let action = decide(
          entry,
          baseline,
          asset ? await snapshot(asset) : null,
        );
        if (asset && action.action === "update") {
          try {
            const next = JSON.parse(entry.definition);
            const old = baseline ? JSON.parse(baseline.definition) : null;
            if (entry.kind === "recipe") this.checkMigration(asset, next);
            if (entry.kind === "example") {
              const problems = migrationProblems("example", old, next);
              if (problems.length)
                throw Error(problems.map((p) => p.message).join(" "));
            }
            if (
              entry.kind === "icon" &&
              (old?.svg !== next.svg ||
                canonical(old?.sizes ?? []) !== canonical(next.sizes ?? []))
            )
              throw Error(
                "SVG changes require an explicit migration to preserve vector identities.",
              );
            if (
              entry.kind === "token" &&
              old &&
              (old.type !== next.type || old.collection !== next.collection)
            )
              throw Error(
                "Variable type or collection change requires an explicit migration.",
              );
            if (entry.kind === "style" && old && old.type !== next.type)
              throw Error("Style type change requires an explicit migration.");
          } catch (error) {
            action = { ...action, action: "conflict", reason: String(error) };
          }
        }
        actions.push(action);
      }
    }
    progress?.("Checking the managed asset ledger…", {
      phase,
      completed: entries.length,
      total: entries.length,
    });
    for (const [name, id] of Object.entries(this.index.collections)) {
      const collection =
        await this.api.variables.getVariableCollectionByIdAsync(id);
      const names = name === "Semantic" ? ["Light", "Dark"] : ["Value"];
      if (
        !collection ||
        (canonical(collection.modes.map((m) => m.name).sort()) !==
          canonical(names.sort()) &&
          !this.index.pendingCollections?.includes(name))
      )
        actions.push({
          id: "collection:" + name,
          kind: "token",
          definition: "",
          action: collection ? "conflict" : "missing",
          reason:
            "Managed collection modes changed or collection removed. Restore mode identities before updating.",
        });
    }
    const active = new Set(actions.map((a) => a.id));
    const archivedExamples = new Set(
      (this.bundle.archivedExampleIds ?? []).map((id) => `example:${id}`),
    );
    const archivePageId =
      this.index.pages[managedPageKey(this.index, "Examples archive")];
    for (const [id, ref] of Object.entries(this.index.assets))
      if (!active.has(id)) {
        // A known alternate viewport is intentionally out of generation only when
        // its exact owned section is safely retained on the archive page.
        if (
          archivePageId &&
          ref.kind === "example" &&
          archivedExamples.has(id)
        ) {
          const exampleId = id.slice("example:".length);
          const node = await this.api.getNodeByIdAsync(ref.id);
          const section = node?.parent;
          if (
            section?.type === "SECTION" &&
            section.id === this.index.sections?.[exampleId] &&
            section.parent?.id === archivePageId &&
            read(section, "section-group") === exampleId
          ) {
            actions.push({
              id,
              kind: ref.kind,
              definition: "",
              action: "archived",
              reason:
                "Alternate viewport preserved in Examples archive; no longer generated.",
            });
            continue;
          }
        }
        actions.push({
          id,
          kind: ref.kind,
          definition: "",
          action: "retained",
          reason:
            "Removed upstream; retained for published instances. Review an explicit migration.",
        });
      }
    const counts: Record<string, number> = {};
    for (const action of actions)
      counts[action.action] = (counts[action.action] || 0) + 1;
    const pendingPreviews =
      this.bundle.provenance.consumerPresentation === 1
        ? pendingOverviewPreviews(this.bundle, this.index)
        : 0;
    if (pendingPreviews) counts.overviewPending = pendingPreviews;
    return {
      release: this.bundle.release,
      fingerprint: this.bundle.fingerprint,
      actions,
      warnings: [...this.warnings],
      errors: [],
      counts,
      complete:
        !pendingPreviews &&
        !actions.some((a) =>
          ["conflict", "missing", "retained", "create", "update"].includes(
            a.action,
          ),
        ),
    };
  }
  async page(key: string): Promise<PageNode> {
    key = managedPageKey(this.index, key);
    const ref = this.index.pages[key];
    let page = ref ? await this.api.getNodeByIdAsync(ref) : null;
    if (ref && (!page || page.type !== "PAGE"))
      throw Error("Managed page identity changed");
    if (!page) {
      page = this.api.createPage();
      page.name = managedPageName(key);
      this.index.pages[key] = page.id;
      this.save();
    }
    if (page.name !== managedPageName(key)) page.name = managedPageName(key);
    if ("loadAsync" in page) await (page as PageNode).loadAsync();
    return page as PageNode;
  }
  async collection(name: string): Promise<VariableCollection> {
    const id = this.index.collections[name];
    let collection = id
      ? await this.api.variables.getVariableCollectionByIdAsync(id)
      : null;
    if (id && !collection)
      throw Error(
        "Managed collection missing: " +
          name +
          ". Restore collection before continuing.",
      );
    if (!collection) {
      collection = this.api.variables.createVariableCollection(
        "Fondue / " + name,
      );
      this.index.collections[name] = collection.id;
      this.index.pendingCollections = [
        ...(this.index.pendingCollections ?? []),
        name,
      ];
      this.save();
    }
    const names = name === "Semantic" ? ["Light", "Dark"] : ["Value"];
    if (
      collection.modes.length === 1 &&
      (collection.modes[0].name === "Mode 1" ||
        this.index.pendingCollections?.includes(name))
    )
      collection.renameMode(collection.defaultModeId, names[0]);
    for (const label of names)
      if (!collection.modes.some((m) => m.name === label))
        collection.addMode(label);
    this.index.pendingCollections = (
      this.index.pendingCollections ?? []
    ).filter((n) => n !== name);
    this.save();
    return collection;
  }
  async token(id: string) {
    const cached = this.tokenCache.get(id);
    if (cached) return cached;
    const ref = this.index.assets["token:" + id];
    if (!ref) throw Error("Missing token binding " + id);
    const variable = await this.api.variables.getVariableByIdAsync(ref.id);
    if (!variable) throw Error("Missing variable " + id);
    this.tokenCache.set(id, variable);
    return variable;
  }
  async createTokenShell(token: Token) {
    const collection = await this.collection(token.collection);
    const variable = this.api.variables.createVariable(
      token.name,
      collection,
      token.type,
    );
    this.index.assets["token:" + token.id] = { id: variable.id, kind: "token" };
    this.save();
    // A pending record prevents a failed initial import from being mistaken for an untracked local edit.
    await this.checkpoint(
      {
        id: "token:" + token.id,
        kind: "token",
        definition: canonical({ ...token, pending: true }),
      },
      variable,
    );
    write(variable, "pending", "true");
    return variable;
  }
  async applyToken(token: Token, variable: Variable) {
    if (variable.resolvedType !== token.type)
      throw Error("Variable type migration required for " + token.id);
    const collection = await this.collection(token.collection);
    for (const [mode, sourceValue] of Object.entries(token.values)) {
      const value = token.nativeFontFamily
        ? (
            await this.fontFor(
              token.nativeFontFamily.sourceFamily,
              token.nativeFontFamily.style,
            )
          ).family
        : sourceValue;
      const modeId = collection.modes.find((m) => m.name === mode)?.modeId;
      if (!modeId) throw Error("Missing mode " + mode);
      variable.setValueForMode(
        modeId,
        value && typeof value === "object" && "alias" in value
          ? this.api.variables.createVariableAlias(
              await this.token(value.alias),
            )
          : value,
      );
    }
    const origin = token.provenance
      ? `Source-derived native constant; ${token.provenance.kind ?? token.provenance.origin ?? "reviewed source literal"}. Source: ${JSON.stringify(token.provenance.source ?? token.provenance.sources ?? token.provenance.sourceFiles ?? "source-controlled recipe definitions")}. Role: ${token.provenance.role ?? "reviewed geometry"}. This is not an additional exported CSS token.`
      : "Released committed token output.";
    variable.description = `Fondue ${this.bundle.release}. ${origin} ${token.css}. ${token.collection}; modes: ${Object.keys(token.values).join(", ")}. Numeric CSS rem values use the release root size 16px.`;
    variable.name = token.name;
    variable.setVariableCodeSyntax("WEB", token.css);
    variable.scopes = (token.scopes ??
      (token.collection === "Primitives"
        ? []
        : token.type === "COLOR"
          ? ["FRAME_FILL", "SHAPE_FILL", "TEXT_FILL", "STROKE_COLOR"]
          : token.type === "FLOAT"
            ? ["GAP", "WIDTH_HEIGHT", "CORNER_RADIUS"]
            : ["FONT_FAMILY"])) as VariableScope[];
  }
  async fontFor(family: string, style: string): Promise<FontName> {
    const key = family + ":" + style;
    let pending = this.fonts.get(key);
    if (!pending) {
      pending = this.loadFont(family, style);
      this.fonts.set(key, pending);
    }
    return pending;
  }
  async loadFont(family: string, style: string): Promise<FontName> {
    const normalized = style.replace("SemiBold", "Semi Bold");
    const requested = { family, style: normalized };
    // Resolve the reviewed installed alias before asking Figma to load a missing
    // family. Native Figma can leave that missing-family request pending.
    const knownAlias = family === "Diatype" ? "ABC Diatype" : undefined;
    let candidates: FontName[] = [requested];
    if (knownAlias && typeof this.api.listAvailableFontsAsync === "function") {
      try {
        this.availableFonts ??= this.fontRequest(
          this.api.listAvailableFontsAsync(),
        );
        const available = await this.availableFonts;
        candidates = [family, knownAlias].flatMap((candidate) => {
          const exact = available.find(
            ({ fontName }) =>
              fontName.family === candidate && fontName.style === normalized,
          )?.fontName;
          return exact ? [exact] : [];
        });
      } catch (error) {
        if (error instanceof FontServiceError) throw error;
        // If discovery itself fails, try the requested source family exactly.
      }
    }
    for (const candidate of candidates) {
      try {
        await this.fontRequest(this.api.loadFontAsync(candidate));
        this.warnings = this.warnings.filter(
          (warning) =>
            !warning.startsWith(`Font ${family} ${style} unavailable;`),
        );
        return candidate;
      } catch (error) {
        if (error instanceof FontServiceError) throw error;
        // Only the confirmed exact product alias is eligible as another candidate.
      }
    }
    throw Error(
      `Required Fondue source font is unavailable: ${family} ${normalized}.` +
        (knownAlias
          ? ` Confirmed installed alias ${knownAlias} ${normalized} is also unavailable.`
          : "") +
        " Install the required source font before importing or updating the library. No substitute font is applied.",
    );
  }

  async preflightFonts(progress?: SyncProgress): Promise<string[]> {
    const requirements = new Map<string, FontName>();
    const add = (family: string, style: string) =>
      requirements.set(family + ":" + style, { family, style });
    for (const style of this.bundle.styles)
      if (style.type === "TEXT")
        add(style.fontFamily, style.fontStyle ?? "Regular");
    const visit = (node: Layer) => {
      if (node.kind === "text")
        add(
          node.fontFamily ?? "Diatype",
          (
            {
              300: "Light",
              400: "Regular",
              500: "Medium",
              600: "Semi Bold",
              700: "Bold",
            } as Record<number, string>
          )[node.fontWeight ?? 400] ?? "Regular",
        );
      for (const child of node.children ?? []) visit(child);
      for (const contents of Object.values(node.slotContents ?? {}))
        contents.forEach(visit);
    };
    for (const recipe of this.bundle.recipes)
      for (const variant of recipe.variants) visit(variant.root);
    for (const example of this.bundle.examples ?? []) visit(example.root);
    // Generated documentation uses the released primary family as well.
    if (this.bundle.recipes.length) add("Diatype", "Regular");
    const errors: string[] = [];
    for (const [index, font] of [...requirements.values()].entries())
      try {
        progress?.("Checking source font: " + font.family + " " + font.style, {
          phase: "Checking fonts",
          completed: index,
          total: requirements.size,
        });
        await this.fontFor(font.family, font.style);
      } catch (error) {
        errors.push(String(error));
        if (error instanceof FontServiceError) return errors;
      }
    return errors;
  }
  async applyStyle(def: any, style: any) {
    style.name = def.name;
    style.description = `Fondue ${this.bundle.release}. Released ${def.type === "TEXT" ? "typography" : "composite shadow"} style ${def.id}. Source: ${def.source ?? "committed token CSS"}. Required source fonts must resolve before library mutation.`;
    if (def.type === "TEXT") {
      style.fontName = await this.fontFor(
        def.fontFamily,
        def.fontStyle || "Regular",
      );
      style.fontSize = def.fontSize;
      style.lineHeight =
        typeof def.lineHeight === "number"
          ? { unit: "PIXELS", value: def.lineHeight }
          : def.lineHeight;
      style.letterSpacing =
        typeof def.letterSpacing === "number"
          ? { unit: "PIXELS", value: def.letterSpacing }
          : def.letterSpacing;
      if (def.textCase) style.textCase = def.textCase;
      style.textDecoration = def.textDecoration ?? "NONE";
      for (const [key, id] of Object.entries(def.bindings ?? {}))
        if (key !== "fontStyle")
          style.setBoundVariable(key, await this.token(id as string));
    } else {
      style.effects = await Promise.all(
        def.effects.map(async (effect: any, index: number) => {
          let result = effect;
          const fields =
            def.effectBindings?.[index] ??
            (def.colorToken ? { color: def.colorToken } : {});
          for (const [field, id] of Object.entries(fields))
            result = this.api.variables.setBoundVariableForEffect(
              result,
              field as VariableBindableEffectField,
              await this.token(id as string),
            );
          return result;
        }),
      );
    }
  }
  paint(hex: string): SolidPaint {
    const clean = hex.replace("#", "");
    if (!/^[\da-f]{6}(?:[\da-f]{2})?$/i.test(clean))
      throw Error("Unsupported recipe paint " + hex);
    return {
      type: "SOLID",
      ...(clean.length === 8
        ? { opacity: parseInt(clean.slice(6), 16) / 255 }
        : {}),
      color: {
        r: parseInt(clean.slice(0, 2), 16) / 255,
        g: parseInt(clean.slice(2, 4), 16) / 255,
        b: parseInt(clean.slice(4, 6), 16) / 255,
      },
    };
  }
  /** Bind native SVG paints in place, preserving source vectors and optical IDs. */
  async applySvgPaints(
    node: any,
    def: Pick<Layer, "svgFillNone" | "svgPaintBindings" | "clearSvgRootFills">,
    defaultColorToken?: string,
  ) {
    if ((def.clearSvgRootFills || defaultColorToken) && node.type === "FRAME")
      node.fills = [];
    const rules = await Promise.all(
      (def.svgPaintBindings ?? []).map(async (rule) => ({
        rule,
        color: this.paint(
          rule.color.length === 4
            ? "#" + [...rule.color.slice(1)].map((c) => c + c).join("")
            : rule.color,
        ).color,
        variable: await this.token(rule.tokenId),
      })),
    );
    const defaultVariable = defaultColorToken
      ? await this.token(defaultColorToken)
      : null;
    const visit = (child: any) => {
      if (def.svgFillNone && "fills" in child && Array.isArray(child.fills))
        child.fills = [];
      for (const field of ["fills", "strokes"])
        if (field in child && Array.isArray(child[field]))
          child[field] = child[field].map((paint: Paint) => {
            if (paint.type !== "SOLID") return paint;
            const match = rules.find(
              ({ rule, color }) =>
                (rule.paint === "fill" ? "fills" : "strokes") === field &&
                ["r", "g", "b"].every(
                  (channel) =>
                    Math.abs(
                      (paint.color as any)[channel] - (color as any)[channel],
                    ) < 0.000001,
                ),
            );
            const variable = match?.variable ?? defaultVariable;
            return variable
              ? this.api.variables.setBoundVariableForPaint(
                  paint,
                  "color",
                  variable,
                )
              : paint;
          });
      for (const childNode of child.children ?? []) visit(childNode);
    };
    visit(node);
  }
  async applyTextTypography(node: any, def: Layer) {
    // Applying an exact shared style is authoritative. Do not overwrite its metrics
    // afterward with recipe literals; the augmentation has reconciled those values.
    if (def.textStyle) {
      const ref = this.index.assets["style:" + def.textStyle];
      if (!ref) throw Error("Missing text style " + def.textStyle);
      const nativeStyle = (await this.api.getStyleByIdAsync(
        ref.id,
      )) as TextStyle | null;
      if (!nativeStyle)
        throw Error("Missing native text style " + def.textStyle);
      await this.fontFor(
        nativeStyle.fontName.family,
        nativeStyle.fontName.style,
      );
      await node.setTextStyleIdAsync(ref.id);
    } else {
      node.fontName = await this.fontFor(
        def.fontFamily ?? "Diatype",
        (
          {
            300: "Light",
            400: "Regular",
            500: "Medium",
            600: "Semi Bold",
            700: "Bold",
          } as Record<number, string>
        )[def.fontWeight ?? 400] ?? "Regular",
      );
      node.fontSize = def.fontSize ?? 14;
      if (def.lineHeight !== undefined)
        node.lineHeight = { unit: "PIXELS", value: def.lineHeight };
      if (def.letterSpacing !== undefined)
        node.letterSpacing = { unit: "PIXELS", value: def.letterSpacing };
      if (def.textCase) node.textCase = def.textCase;
    }
  }
  /** Native image resources are reused by content SHA; source definitions contain no native hashes. */
  imageHash(id: string, digest: string | undefined): string {
    const asset = this.bundle.imageAssets?.find((image) => image.id === id);
    if (!asset || !digest || digest !== asset.sha256)
      throw Error("Missing or mismatched offline image: " + id);
    const cached =
      this.imageCache.get(digest) ?? this.index.imageHashes?.[digest];
    if (cached && this.api.getImageByHash(cached)) {
      this.imageCache.set(digest, cached);
      return cached;
    }
    const bytes = validatedImageBytes(asset);
    const image = this.api.createImage(bytes);
    if (!image?.hash) throw Error("Native image creation failed: " + id);
    this.imageCache.set(digest, image.hash);
    (this.index.imageHashes ??= {})[digest] = image.hash;
    return image.hash;
  }
  async iconMain(def: Layer): Promise<any> {
    const cacheKey = JSON.stringify([def.iconId, def.width ?? 24]);
    let pending = this.iconMains.get(cacheKey);
    if (!pending) {
      pending = (async () => {
        const ref = this.index.assets["icon:" + def.iconId];
        const icon = ref ? await this.api.getNodeByIdAsync(ref.id) : null;
        let main: any = icon;
        if (icon?.type === "COMPONENT_SET") {
          main = icon.children.find(
            (c) => read(c, "optical-size") === String(def.width ?? 24),
          );
          if (!main) {
            main = icon.children.find((c) => read(c, "optical-size") === "24");
            const warning = `${def.iconId} has no exact ${def.width}px optical source; using the released24px path scaled to requested size.`;
            if (!this.warnings.includes(warning)) this.warnings.push(warning);
          }
        }
        if (!main || main.type !== "COMPONENT")
          throw Error("Missing native icon " + def.iconId);
        return main;
      })();
      this.iconMains.set(cacheKey, pending);
    }
    return pending;
  }
  propertyLabel(owner: any, prefix: string, path: string, value: string) {
    return (
      this.componentPropertyLabels
        .get(owner.id)
        ?.get(JSON.stringify([prefix, path, value])) ?? prefix + " / " + path
    );
  }
  async prepareComponentProperties(recipe: Recipe, owner: any) {
    if (recipe.story?.format === "native") return;
    const icons = new Map<string, string>();
    const collect = async (layer: Layer): Promise<void> => {
      if (layer.kind === "instance")
        icons.set(
          JSON.stringify([layer.iconId, layer.width ?? 24]),
          (await this.iconMain(layer)).id,
        );
      for (const child of layer.children ?? []) await collect(child);
    };
    for (const variant of recipe.variants) await collect(variant.root);
    const groups = componentPropertyGroups(recipe, (layer) =>
      icons.get(JSON.stringify([layer.iconId, layer.width ?? 24]))!,
    );
    const labels = new Map(
      groups.map((group) => [
        JSON.stringify([group.prefix, group.path, group.value]),
        group.label,
      ]),
    );
    this.componentPropertyLabels.set(owner.id, labels);
    const keys = new Map(
      Object.keys(owner.componentPropertyDefinitions).map((key) => [
        key.split("#")[0],
        key,
      ]),
    );
    for (const group of groups)
      if (!keys.has(group.label))
        keys.set(
          group.label,
          owner.addComponentProperty(group.label, group.type, group.value),
        );
    // Rebind ALL existing mains before editing any shared default. A prior shared
    // default must not temporarily force another variant back to its old content.
    const bind = async (
      node: any,
      definition: Layer,
      parent = "",
    ): Promise<void> => {
      const path = parent + "/" + definition.id;
      if (definition.kind === "text" && node.type === "TEXT") {
        if (node.fontName && typeof node.fontName === "object")
          await this.fontFor(node.fontName.family, node.fontName.style);
        const key = keys.get(
          this.propertyLabel(owner, "Text", path, definition.text ?? ""),
        );
        node.componentPropertyReferences = {
          ...node.componentPropertyReferences,
          characters: key,
        };
      } else if (definition.kind === "instance" && node.type === "INSTANCE") {
        const key = keys.get(
          this.propertyLabel(
            owner,
            "Icon",
            path,
            (await this.iconMain(definition)).id,
          ),
        );
        node.componentPropertyReferences = {
          ...node.componentPropertyReferences,
          mainComponent: key,
        };
      }
      if (definition.contentSlot) return;
      for (const child of definition.children ?? []) {
        const existing = node.children?.find(
          (item: any) => read(item, "identity") === child.id,
        );
        if (existing) await bind(existing, child, path);
      }
    };
    for (const variant of recipe.variants) {
      const native = owner.children.find(
        (node: any) => read(node, "variant") === variant.id,
      );
      if (native) await bind(native, variant.root);
    }
  }
  async layer(
    def: Layer,
    parent: any,
    existing?: any,
    owner?: any,
    path = "",
  ): Promise<any> {
    // Validate/resolve before allocating or changing this layer; missing images never degrade to placeholders.
    if (
      def.imageAssetId &&
      (!["frame", "rectangle"].includes(def.kind) ||
        def.fill ||
        def.bindings?.fills)
    )
      throw Error(
        "Offline image requires an exclusive editable frame/rectangle fill: " +
          def.id,
      );
    const imageHash = def.imageAssetId
      ? this.imageHash(def.imageAssetId, def.imageAssetSha256)
      : undefined;
    if (
      existing &&
      ["FRAME", "TEXT", "RECTANGLE", "ELLIPSE"].includes(existing.type) &&
      def.kind === "componentInstance"
    ) {
      if (!this.compositionReplacements.has(existing.id))
        throw Error(
          "Unapproved native composition replacement: " + existing.id,
        );
      // Build the linked replacement completely before removing its exact owned predecessor.
      // A failure leaves the baseline in conflict for review, never silently adopts drift.
      const index = parent.children.indexOf(existing);
      const replacement = await this.layer(def, parent, undefined, owner, path);
      parent.insertChild(index, replacement);
      existing.remove();
      this.compositionReplacements.delete(existing.id);
      return replacement;
    }
    const creatingLayer = !existing;
    let node = existing;
    const identityPath = path + "/" + def.id;
    if (def.kind === "componentInstance") {
      const candidates = this.bundle.recipes.filter((r) =>
        def.recipeId
          ? r.id === def.recipeId
          : r.name.split("/")[0] === def.componentName,
      );
      const choices = candidates
        .flatMap((r) => r.variants.map((v) => ({ recipe: r, variant: v })))
        .filter(({ variant: v }) =>
          Object.entries(def.variantProps ?? {}).every(
            ([k, value]) => v.props[k] === value,
          ),
        );
      if (!choices.length)
        throw Error(
          "No native component/variant matches " +
            (def.recipeId ?? def.componentName) +
            " " +
            JSON.stringify(def.variantProps),
        );
      const choice = choices[0];
      const ref = this.index.assets["recipe:" + choice.recipe.id];
      const set = ref ? await this.api.getNodeByIdAsync(ref.id) : null;
      if (!set || set.type !== "COMPONENT_SET")
        throw Error(
          "Native component dependency not yet synchronized: " +
            choice.recipe.id,
        );
      let main = set.children.find(
        (c) => read(c, "variant") === choice.variant.id,
      );
      const supportKey = choice.recipe.id + "::" + choice.variant.id;
      const supportId = this.index.responsiveSupport?.[supportKey];
      if (
        supportId &&
        ((!existing && this.useResponsiveSupport) ||
          (existing &&
            read(
              await existing.getMainComponentAsync(),
              "responsive-support-key",
            ) === supportKey))
      ) {
        main = (await this.api.getNodeByIdAsync(supportId)) as
          ComponentNode | undefined;
        if (!main || read(main, "responsive-support-key") !== supportKey)
          throw Error(
            "Responsive source support identity changed: " + supportKey,
          );
        if (
          !this.useResponsiveSupport &&
          read(main, "responsive-support-source") !== canonical(choice.variant)
        )
          throw Error("Responsive support needs source review: " + supportKey);
      }
      if (!main || main.type !== "COMPONENT")
        throw Error("Variant identity missing: " + choice.variant.id);
      if (!node) {
        node = main.createInstance();
        parent.appendChild(node);
        write(node, "identity", def.id);
      } else if ((await node.getMainComponentAsync()).id !== main.id)
        node.swapComponent(main);

      if (owner) node.isExposedInstance = true;
      const definitions = node.componentProperties;
      const activeText: { key: string; path: string }[] = [];
      const collectText = (native: any, source: Layer, parent = "") => {
        const path = parent + "/" + source.id;
        const key = native.componentPropertyReferences?.characters;
        if (source.kind === "text" && key && definitions[key]?.type === "TEXT")
          activeText.push({ key, path });
        for (const child of source.children ?? []) {
          const actual = native.children?.find(
            (node: any) => read(node, "identity") === child.id,
          );
          if (actual) collectText(actual, child, path);
        }
      };
      collectText(main, choice.variant.root);
      const textKeys = [...new Set(activeText.map((item) => item.key))];
      if (def.text !== undefined) {
        if (!textKeys.length)
          throw Error("No exposed text property on " + choice.recipe.name);
        node.setProperties({ [textKeys[0]]: def.text });
      }
      for (const [key, value] of Object.entries(def.textOverrides ?? {})) {
        const matches = [
          ...new Set(
            activeText
              .filter(
                (item) =>
                  item.key === key ||
                  item.path === key ||
                  item.path.endsWith("/" + key),
              )
              .map((item) => item.key),
          ),
        ];
        const property = matches.length === 1 ? matches[0] : undefined;
        if (!property)
          throw Error(
            "No stable text property " + key + " on " + choice.recipe.name,
          );
        node.setProperties({ [property]: value });
      }
      const previousDefinition = existing ? read(node, "layer-definition") : "";
      const previousOverrides = previousDefinition
        ? (JSON.parse(previousDefinition).instanceOverrides ?? {})
        : {};
      const overridePaths = new Set([
        ...Object.keys(previousOverrides),
        ...Object.keys(def.instanceOverrides ?? {}),
      ]);
      const anatomy: { path: string; source: Layer; native: any }[] = [];
      const collectAnatomy = (source: Layer, native: any, parent = "") => {
        const path = parent + "/" + source.id;
        anatomy.push({ path, source, native });
        for (const child of source.children ?? []) {
          const actual = native.children?.find(
            (candidate: any) => read(candidate, "identity") === child.id,
          );
          if (actual) collectAnatomy(child, actual, path);
        }
      };
      for (const key of overridePaths) {
        // Instance swaps can rebase sibling descendant IDs in native Figma.
        // Resolve the live anatomy again after every awaited override.
        anatomy.length = 0;
        collectAnatomy(choice.variant.root, node);
        const matches =
          key === "__root__"
            ? [anatomy[0]]
            : anatomy.filter(
                (item) => item.path === key || item.path.endsWith("/" + key),
              );
        if (!matches.length && def.instanceOverrides?.[key]?.visible === false)
          continue;
        if (matches.length !== 1)
          throw Error(
            "No unique native anatomy override " +
              key +
              " on " +
              choice.recipe.name,
          );
        const { source, native } = matches[0];
        const override = def.instanceOverrides?.[key] ?? {};
        if (
          [
            "id",
            "kind",
            "name",
            "children",
            "componentName",
            "recipeId",
            "variantProps",
            "instanceOverrides",
          ].some((field) => field in override)
        )
          throw Error(
            "Instance override cannot change source structure: " + key,
          );
        const fields = new Set([
          ...Object.keys(override),
          ...Object.keys(previousOverrides[key] ?? {}),
        ]);
        if (fields.size === 1 && fields.has("visible")) {
          native.visible = override.visible ?? source.visible ?? true;
          continue;
        }
        const identity = read(native, "identity");
        const name = native.name;
        // Merge with the actual source anatomy so removed overrides restore canonical defaults.
        await this.layer(
          {
            ...source,
            ...(source.kind === "text" &&
            override.text === undefined &&
            (previousOverrides[key]?.text === undefined ||
              def.text !== undefined ||
              Object.keys(def.textOverrides ?? {}).length)
              ? { text: native.characters }
              : {}),
            ...override,
            id: identity || source.id,
            name,
            children: [],
            contentSlot: undefined,
          },
          native.parent,
          native,
        );
      }
      write(
        node,
        "component-binding",
        JSON.stringify({
          recipeId: choice.recipe.id,
          variantId: choice.variant.id,
          properties: def.variantProps ?? {},
        }),
      );
    }
    if (def.kind === "instance") {
      const main = await this.iconMain(def);
      if (!node) {
        node = main.createInstance();
        parent.appendChild(node);
        write(node, "identity", def.id);
      } else if ((await node.getMainComponentAsync()).id !== main.id)
        node.swapComponent(main);
      // resize() changes only the instance bounds. For an optical fallback the
      // glyph itself must scale, including strokes and nested vector geometry.
      // Normalize using Figma's scaleFactor so repeated updates never compound
      // the scale, and legacy wrapper-only resizes are repaired without resetOverrides().
      const targetWidth = def.width ?? main.width;
      const targetScale = targetWidth / main.width;
      const currentScale = node.scaleFactor ?? 1;
      if (
        Number.isFinite(targetScale) &&
        targetScale > 0 &&
        Number.isFinite(currentScale) &&
        currentScale > 0 &&
        Math.abs(targetScale - currentScale) > 1e-8
      )
        node.rescale(targetScale / currentScale);
    }
    if (!node) {
      node =
        def.kind === "text"
          ? this.api.createText()
          : def.kind === "ellipse"
            ? this.api.createEllipse()
            : def.kind === "rectangle"
              ? this.api.createRectangle()
              : def.kind === "svg"
                ? this.api.createNodeFromSvg(def.svg!)
                : this.api.createFrame();
      parent.appendChild(node);
    }
    // Figma copies/inherits main-component shared data into fresh instances. It is
    // not this instance's previous authored layer definition and must not clear
    // the main's padding/gap/effect/style bindings as if they were removed overrides.
    const previousLayer = creatingLayer ? "" : read(node, "layer-definition");
    const previous = previousLayer ? JSON.parse(previousLayer) : null;
    if (def.kind === "instance" && previous?.iconColor && !def.iconColor)
      node.resetOverrides();
    write(node, "identity", def.id);
    if (node.type === "INSTANCE")
      write(
        node,
        "instance-identity",
        JSON.stringify({ id: def.id, parentId: parent.id }),
      );
    if (node.type !== "COMPONENT") node.name = def.name;
    write(
      node,
      "data-binding",
      def.dataBinding ? JSON.stringify(def.dataBinding) : "",
    );
    for (const field of Object.keys(previous?.bindings ?? {}))
      if (
        !(field in (def.bindings ?? {})) &&
        field !== "fills" &&
        field !== "strokes"
      )
        node.setBoundVariable(field, null);
    if (previous?.textStyle && !def.textStyle && node.type === "TEXT") {
      await this.fontFor(node.fontName.family, node.fontName.style);
      await node.setTextStyleIdAsync("");
    }
    if (previous?.effectStyle && !def.effectStyle)
      await node.setEffectStyleIdAsync("");
    if (def.rotation !== undefined || previous?.rotation !== undefined)
      node.rotation = def.rotation ?? 0;
    if (def.visible !== undefined || previous?.visible !== undefined)
      node.visible = def.visible ?? true;
    if (def.opacity !== undefined || previous?.opacity !== undefined)
      node.opacity = def.opacity ?? 1;
    if (def.layoutPositioning || previous?.layoutPositioning)
      node.layoutPositioning = def.layoutPositioning ?? "AUTO";
    if (def.x !== undefined) node.x = def.x;
    if (def.y !== undefined) node.y = def.y;
    if (
      def.strokeWidth !== undefined ||
      def.strokeWeight !== undefined ||
      previous?.strokeWidth !== undefined ||
      previous?.strokeWeight !== undefined
    )
      node.strokeWeight = def.strokeWidth ?? def.strokeWeight ?? 1;
    if (def.arcData || previous?.arcData)
      node.arcData = def.arcData ?? {
        startingAngle: 0,
        endingAngle: Math.PI * 2,
        innerRadius: 0,
      };
    if (def.effects) node.effects = def.effects;
    else if ((previous?.effects || previous?.focusRing) && !def.focusRing)
      node.effects = [];
    if (def.focusRing) {
      const ring = def.focusRing;
      node.effects = await Promise.all(
        [
          [ring.inner, ring.innerSpread ?? 2],
          [ring.outer, ring.outerSpread ?? 6],
        ].map(async ([id, spread]) =>
          this.api.variables.setBoundVariableForEffect(
            {
              type: "DROP_SHADOW",
              color: { r: 0, g: 0, b: 0, a: 1 },
              offset: { x: 0, y: 0 },
              radius: 0,
              spread: Number(spread),
              visible: true,
              blendMode: "NORMAL",
            },
            "color",
            await this.token(String(id)),
          ),
        ),
      );
    }
    if (def.kind === "text") {
      await this.applyTextTypography(node, def);
      node.textAlignHorizontal = def.textAlignHorizontal ?? "LEFT";
      node.characters = def.text ?? "";
      node.textAutoResize = "WIDTH_AND_HEIGHT";
      if (!def.textStyle && (def.textDecoration || previous?.textDecoration))
        node.textDecoration = def.textDecoration ?? "NONE";
      if (owner && def.exposeText !== false) {
        const label = this.propertyLabel(
          owner,
          "Text",
          identityPath,
          def.text ?? "",
        );
        const definitions = owner.componentPropertyDefinitions;
        let key = Object.keys(definitions).find(
          (k) => k.split("#")[0] === label,
        );
        if (!key)
          key = owner.addComponentProperty(label, "TEXT", node.characters);
        if (!key) throw Error("Could not create native text property " + label);
        const propertyIdentity = owner.id + ":" + key;
        if (!this.appliedPropertyDefaults.has(propertyIdentity)) {
          if (
            owner.componentPropertyDefinitions[key]?.defaultValue !==
            node.characters
          )
            owner.editComponentProperty(key, { defaultValue: node.characters });
          this.appliedPropertyDefaults.add(propertyIdentity);
        }
        node.componentPropertyReferences = {
          ...node.componentPropertyReferences,
          characters: key,
        };
      }
    }
    if (def.kind === "instance" && owner) {
      const definitions = owner.componentPropertyDefinitions;
      const ensure = (
        name: string,
        type: "INSTANCE_SWAP" | "BOOLEAN",
        value: string | boolean,
      ) => {
        const key =
          Object.keys(definitions).find((k) => k.split("#")[0] === name) ??
          owner.addComponentProperty(name, type, value);
        const identity = owner.id + ":" + key;
        if (!this.appliedPropertyDefaults.has(identity)) {
          if (owner.componentPropertyDefinitions[key]?.defaultValue !== value)
            owner.editComponentProperty(key, { defaultValue: value });
          this.appliedPropertyDefaults.add(identity);
        }
        return key;
      };
      node.componentPropertyReferences = {
        ...node.componentPropertyReferences,
        mainComponent: ensure(
          this.propertyLabel(
            owner,
            "Icon",
            identityPath,
            (await this.iconMain(def)).id,
          ),
          "INSTANCE_SWAP",
          (await this.iconMain(def)).id,
        ),
        visible: ensure(
          "Show / " + identityPath,
          "BOOLEAN",
          def.visible ?? true,
        ),
      };
    }
    if (def.effectStyle) {
      const ref = this.index.assets["style:" + def.effectStyle];
      if (!ref) throw Error("Missing effect style " + def.effectStyle);
      await node.setEffectStyleIdAsync(ref.id);
    }
    if (def.kind === "frame") node.layoutMode = def.layout ?? "VERTICAL";
    if (def.kind === "frame" && def.layout !== "NONE") {
      node.primaryAxisSizingMode = "AUTO";
      node.counterAxisSizingMode = "AUTO";
      node.itemSpacing = def.gap ?? 0;
      const crossAlign =
        def.counterAlign ?? def.counterAxisAlignItems ?? "CENTER";
      node.counterAxisAlignItems =
        crossAlign === "BASELINE" && node.layoutMode === "VERTICAL"
          ? "MIN"
          : crossAlign;
      node.primaryAxisAlignItems =
        def.primaryAlign ?? def.primaryAxisAlignItems ?? "MIN";
      node.paddingTop =
        node.paddingBottom =
        node.paddingLeft =
        node.paddingRight =
          def.padding ?? 0;
      for (const key of [
        "paddingLeft",
        "paddingRight",
        "paddingTop",
        "paddingBottom",
      ] as const)
        if (def[key] !== undefined) node[key] = def[key];
    }
    if (def.kind === "frame") node.clipsContent = def.clipContent ?? false;
    if (def.kind === "componentInstance") {
      if (def.layout !== undefined) node.layoutMode = def.layout;
      for (const [field, target] of Object.entries({
        gap: "itemSpacing",
        primaryAlign: "primaryAxisAlignItems",
        counterAlign: "counterAxisAlignItems",
        paddingLeft: "paddingLeft",
        paddingRight: "paddingRight",
        paddingTop: "paddingTop",
        paddingBottom: "paddingBottom",
        clipContent: "clipsContent",
        radius: "cornerRadius",
      })) {
        const value = (def as any)[field];
        if (value !== undefined) node[target] = value;
      }
      if (def.padding !== undefined)
        node.paddingTop =
          node.paddingRight =
          node.paddingBottom =
          node.paddingLeft =
            def.padding;
    }
    if (
      def.kind !== "svg" &&
      def.kind !== "instance" &&
      def.kind !== "componentInstance"
    ) {
      node.fills = imageHash
        ? [
            {
              type: "IMAGE",
              imageHash,
              scaleMode: def.imageScaleMode ?? "FILL",
              ...(def.imageTransform
                ? { imageTransform: def.imageTransform }
                : {}),
              ...(def.imageScalingFactor !== undefined
                ? { scalingFactor: def.imageScalingFactor }
                : {}),
            },
          ]
        : def.fill
          ? [this.paint(def.fill)]
          : [];
      node.strokes = def.stroke ? [this.paint(def.stroke)] : [];
      if (
        ["FRAME", "COMPONENT", "RECTANGLE"].includes(node.type) &&
        (def.radius !== undefined || previous?.radius !== undefined)
      )
        node.cornerRadius = def.radius ?? 0;
    }
    if (def.width !== undefined && def.kind === "text")
      node.textAutoResize = "HEIGHT";
    if (def.width !== undefined || def.height !== undefined) {
      node.resize(def.width ?? node.width, def.height ?? node.height);
      if (def.kind === "frame" && def.layout !== "NONE") {
        const horizontal = node.layoutMode === "HORIZONTAL";
        node.primaryAxisSizingMode =
          (horizontal ? def.width : def.height) !== undefined
            ? "FIXED"
            : "AUTO";
        node.counterAxisSizingMode =
          (horizontal ? def.height : def.width) !== undefined
            ? "FIXED"
            : "AUTO";
      }
    }

    if (
      def.kind === "text" &&
      (def.maxLines !== undefined || previous?.maxLines !== undefined)
    ) {
      if (def.maxLines === undefined) {
        node.textTruncation = "DISABLED";
        node.maxLines = null;
      } else {
        node.textTruncation = "ENDING";
        node.maxLines = def.maxLines;
      }
    }

    if (def.kind === "svg")
      await this.applySvgPaints(node, { ...def, clearSvgRootFills: true });
    if (def.iconColor && (def.kind === "instance" || def.kind === "svg")) {
      const color = await this.token(def.iconColor);
      const paint = (child: any) => {
        for (const key of ["fills", "strokes"])
          if (key in child && Array.isArray(child[key]))
            child[key] = child[key].map((p: Paint) =>
              p.type === "SOLID"
                ? this.api.variables.setBoundVariableForPaint(p, "color", color)
                : p,
            );
        if (child.children) child.children.forEach(paint);
      };
      paint(node);
    }
    for (const [field, id] of Object.entries(def.bindings ?? {})) {
      if (
        def.kind === "text" &&
        def.textStyle &&
        [
          "fontFamily",
          "fontStyle",
          "fontWeight",
          "fontSize",
          "lineHeight",
          "letterSpacing",
          "textCase",
        ].includes(field)
      )
        continue;
      const variable = await this.token(id);
      if (field === "fills" || field === "strokes") {
        // Figma can retain a supplied fallback on an unchanged binding. Seed the
        // exact consumer mode, including alpha, so repeat updates stay visible.
        const resolved = variable.resolveForConsumer(node).value as RGBA;
        node[field] = [
          this.api.variables.setBoundVariableForPaint(
            {
              type: "SOLID",
              color: { r: resolved.r, g: resolved.g, b: resolved.b },
              opacity: resolved.a ?? 1,
            },
            "color",
            variable,
          ),
        ];
      } else node.setBoundVariable(field, variable);
    }
    const childrenParent = await ensureContentSlot(this.api, node, def, owner);
    if (def.contentSlot && def.bindings?.itemSpacing)
      childrenParent.setBoundVariable(
        "itemSpacing",
        await this.token(def.bindings.itemSpacing),
      );
    for (const child of def.children ?? []) {
      const prior = childrenParent.children?.find(
        (n: any) => read(n, "identity") === child.id,
      );
      await this.layer(
        child,
        childrenParent,
        prior,
        def.contentSlot ? undefined : owner,
        identityPath,
      );
    }
    if (def.kind === "componentInstance" && def.slotContents) {
      const owned = new Set(authoredInstanceSlots(node));
      const ids = Object.keys(def.slotContents).sort();
      const slots = ids.map((id) => ({ id, slot: instanceSlot(node, id) }));
      for (const { id, slot } of slots) {
        const children = def.slotContents[id];
        if (owned.has(id)) {
          if (
            slot.children.some(
              (child) =>
                !children.some((d) => d.id === read(child, "identity")),
            )
          )
            throw Error(
              "Existing instance slot contents require review: " + id,
            );
        } else {
          // A newly authored slot replaces the core's sample content.
          for (const child of [...slot.children]) child.remove();
        }
        // Record ownership before child construction so partial retries can reuse the same slot.
        owned.add(id);
        write(
          node,
          "instance-slots",
          JSON.stringify({ nodeId: node.id, slots: [...owned].sort() }),
        );
        for (const [i, child] of children.entries()) {
          const prior = slot.children.find(
            (n) => read(n, "identity") === child.id,
          );
          const rendered = await this.layer(
            child,
            slot,
            prior,
            undefined,
            identityPath + "/$slot:" + id,
          );
          if (slot.children[i] !== rendered) slot.insertChild(i, rendered);
        }
      }
    }
    const removals = this.compositionRemovals.get(node.id);
    if (removals) {
      // Replacement controls are fully constructed before exact reviewed predecessor IDs retire.
      for (const id of removals) {
        const predecessor = node.children.find((child: any) => child.id === id);
        if (!predecessor)
          throw Error("Composition predecessor disappeared: " + id);
        predecessor.remove();
      }
      for (const [index, child] of (def.children ?? []).entries()) {
        const current = node.children.find(
          (item: any) => read(item, "identity") === child.id,
        );
        if (current) node.insertChild(index, current);
      }
      this.compositionRemovals.delete(node.id);
    }
    write(node, "layer-definition", canonical(def));
    if (def.layoutSizingHorizontal)
      node.layoutSizingHorizontal = def.layoutSizingHorizontal;
    if (def.layoutSizingVertical)
      node.layoutSizingVertical = def.layoutSizingVertical;
    // Never guess deletion of formerly managed children. A structural removal is a migration.
    return node;
  }
  /** Adopt only an exact saved failed-import prefix. This migration never uses display names. */
  async recoverPendingRecipe(set: any, recipe: Recipe) {
    const raw = read(set, "applied");
    if (!raw) return;
    const saved = JSON.parse(raw),
      previous = JSON.parse(saved.definition);
    if (previous.pending !== true) return;
    if (
      saved.nodeId !== set.id ||
      (await snapshot(set)) !== normalizeSavedSnapshot(saved.snapshot)
    )
      throw Error(
        "Pending native asset changed since the saved failure; preserve it for review.",
      );
    if (
      previous.id !== recipe.id ||
      previous.package !== recipe.package ||
      canonical(previous.source) !== canonical(recipe.source)
    )
      throw Error(
        "Pending source identity changed; explicit recovery review required.",
      );
    if (previous.variants?.length) {
      const problems = migrationProblems("recipe", previous, recipe);
      if (problems.length)
        throw Error(problems.map((p) => p.message).join(" "));
    }
    const adoption: Array<{ node: any; identity: string }> = [];
    const visit = async (
      node: any,
      def: Layer,
      root = false,
    ): Promise<void> => {
      let tag = read(node, "identity");
      if (
        node.type === "INSTANCE" &&
        !read(node, "instance-identity") &&
        !read(node, "component-binding")
      ) {
        const main = await node.getMainComponentAsync();
        if (main && tag === read(main, "identity")) tag = "";
      }
      if (tag && tag !== def.id)
        throw Error("Pending managed child identity differs: " + node.id);
      const expected = root
        ? "COMPONENT"
        : (
            {
              frame: "FRAME",
              text: "TEXT",
              rectangle: "RECTANGLE",
              ellipse: "ELLIPSE",
              componentInstance: "INSTANCE",
              instance: "INSTANCE",
              svg: "FRAME",
            } as const
          )[def.kind];
      if (node.type !== expected)
        throw Error("Pending native child type differs: " + node.id);
      if (!tag) {
        if (root) {
          adoption.push({ node, identity: def.id });
        } else if (def.kind === "componentInstance") {
          const selected = this.bundle.recipes
            .filter((r) =>
              def.recipeId
                ? r.id === def.recipeId
                : r.name.split("/")[0] === def.componentName,
            )
            .flatMap((r) => r.variants.map((v) => ({ r, v })))
            .find(({ v }) =>
              Object.entries(def.variantProps ?? {}).every(
                ([k, value]) => v.props[k] === value,
              ),
            );
          const ref = selected
            ? this.index.assets["recipe:" + selected.r.id]
            : null;
          const sourceSet = ref
            ? await this.api.getNodeByIdAsync(ref.id)
            : null;
          const main =
            sourceSet?.type === "COMPONENT_SET"
              ? sourceSet.children.find(
                  (n) => read(n, "variant") === selected!.v.id,
                )
              : null;
          if (!main || (await node.getMainComponentAsync())?.id !== main.id)
            throw Error(
              "Untagged failed-import instance does not match the exact saved source slot: " +
                node.id,
            );
          adoption.push({ node, identity: def.id });
        } else
          throw Error(
            "Unowned native child requires manual review: " + node.id,
          );
      }
      if (def.kind === "componentInstance" && def.slotContents) {
        for (const id of authoredInstanceSlots(node)) {
          const definition = def.slotContents[id];
          if (!definition) throw Error("Unexpected pending slot: " + id);
          const contents = instanceSlot(node, id).children;
          if (contents.length > definition.length)
            throw Error("Unexpected pending slot content: " + id);
          for (const [i, child] of contents.entries())
            await visit(child, definition[i]);
        }
      }
      if (
        def.kind === "componentInstance" ||
        def.kind === "instance" ||
        def.kind === "svg"
      )
        return;
      const children = def.children ?? [];
      const nativeChildren = contentContainer(node, def).children ?? [];
      if (nativeChildren.length > children.length)
        throw Error(
          "Unexpected extra native children in pending import: " + node.id,
        );
      for (let i = 0; i < nativeChildren.length; i++) {
        const child = nativeChildren[i],
          source = children[i];
        if (!source) throw Error("Pending source slot missing: " + child.id);
        await visit(child, source);
      }
    };
    for (const component of set.children) {
      const variantId = read(component, "variant");
      const variant = recipe.variants.find((v) => v.id === variantId);
      if (!variant)
        throw Error(
          "Unowned or unknown pending native variant: " + component.id,
        );
      await visit(component, variant.root, true);
    }
    const projected = inspectPartialRecipe(set);
    const ids = new Map(adoption.map((item) => [item.node.id, item.identity]));
    const project = (layer: any) => {
      if (ids.has(layer.nodeId)) layer.identity = ids.get(layer.nodeId);
      layer.children.forEach(project);
    };
    projected.variants.forEach((variant) => project(variant.root));
    const problems = partialRecipeProblems(projected, recipe);
    if (problems.length) throw Error(problems.join(" "));
    // Validation finishes before the first ownership-tag mutation.
    for (const item of adoption) write(item.node, "identity", item.identity);
    return adoption.map((item) => item.node.id);
  }
  async applyRecipe(recipe: Recipe, set: any, onValidated?: () => void) {
    await applyApprovedImageMigration(
      this.api,
      set,
      recipe,
      async (pending) => {
        await this.checkpoint(
          {
            id: "recipe:" + recipe.id,
            kind: "recipe",
            definition: canonical({
              ...pending,
              ...(this.bundle.provenance.rendererRevision
                ? { rendererRevision: this.bundle.provenance.rendererRevision }
                : {}),
            }),
          },
          set,
        );
      },
    );
    await this.recoverPendingRecipe(set, recipe);
    onValidated?.();
    set.clipsContent = false;
    set.name = recipe.assetName ?? recipe.name;
    let description =
      recipe.documentation?.description ??
      `Fondue ${this.bundle.release}. ${recipe.package}: ${recipe.name}. ${recipe.status}. ${recipe.limitations.join(" ")}\nSources: ${recipe.source.join(", ")}`;
    if (recipe.documentation?.links) {
      set.documentationLinks = recipe.documentation.links.slice(0, 1);
      const additional = recipe.documentation.links
        .slice(1)
        .map((link) => link.uri);
      if (additional.length)
        description += "\n\nAdditional documentation: " + additional.join("\n");
    }
    set.description = description;
    const nativeName = (props: Record<string, string>) =>
      Object.entries(props)
        .map(([k, v]) => `${k}=${v.trim() === "" ? "(empty)" : v}`)
        .join(", ") || "State=Default";
    for (const variant of recipe.variants) {
      let component = set.children.find(
        (n: any) => read(n, "variant") === variant.id,
      );
      if (!component) {
        component = this.api.createComponent();
        set.appendChild(component);
        write(component, "variant", variant.id);
      }
      component.name = nativeName(variant.props);
      write(component, "variant-props", JSON.stringify(variant.props));
    }
    await this.prepareComponentProperties(recipe, set);
    for (let i = 0; i < recipe.variants.length; i++) {
      const variant = recipe.variants[i];
      let component = set.children.find(
        (n: any) => read(n, "variant") === variant.id,
      );
      if (!component) {
        component = this.api.createComponent();
        set.appendChild(component);
        write(component, "variant", variant.id);
      }
      component.name = nativeName(variant.props);
      await this.layer(variant.root, set, component, set);
      component.name = nativeName(variant.props);
      component.description = description;
      if (recipe.documentation?.links)
        component.documentationLinks = recipe.documentation.links.slice(0, 1);
      component.x = 0;
      component.y = 0;
    }
    const cellWidth = Math.max(...set.children.map((n: any) => n.width)) + 32;
    const cellHeight = Math.max(...set.children.map((n: any) => n.height)) + 40;
    set.children.forEach((n: any, i: number) => {
      n.x = (i % 4) * cellWidth;
      n.y = Math.floor(i / 4) * cellHeight;
    });
    set.resize(
      Math.max(...set.children.map((n: any) => n.x + n.width)) + 32,
      Math.max(...set.children.map((n: any) => n.y + n.height)) + 32,
    );
    if (read(set, "image-migration-state"))
      write(set, "image-migration-state", "");
  }
  checkMigration(asset: any, next: Recipe) {
    const raw = read(asset, "applied");
    if (!raw) return;
    const previous = JSON.parse(JSON.parse(raw).definition);
    const problems = imageMigrationProblems(
      previous,
      next,
      migrationProblems("recipe", previous, next),
    );
    if (!problems.length)
      validateImageMigrationOwnership(asset, previous, next);
    if (problems.length) throw Error(problems.map((p) => p.message).join(" "));
    if (allowsCompositionUpgrade(next)) {
      const validateOwned = (native: any, source: Layer, root = false) => {
        const types: Record<string, string> = {
          frame: "FRAME",
          text: "TEXT",
          rectangle: "RECTANGLE",
          ellipse: "ELLIPSE",
          instance: "INSTANCE",
          componentInstance: "INSTANCE",
          svg: "FRAME",
        };
        if (
          !native ||
          read(native, "identity") !== source.id ||
          native.type !== (root ? "COMPONENT" : types[source.kind])
        )
          throw Error(
            "Composition predecessor identity/type differs: " + source.id,
          );
        if (["instance", "componentInstance", "svg"].includes(source.kind))
          return;
        const children = source.children ?? [];
        const container = contentContainer(native, source);
        if (
          source.contentSlot &&
          (container === native || container.type !== "SLOT")
        )
          throw Error("Missing managed composition slot: " + source.id);
        if ((container.children?.length ?? 0) !== children.length)
          throw Error(
            "Foreign or missing child inside composition predecessor: " +
              source.id,
          );
        for (const child of children) {
          const matches = container.children.filter(
            (n: any) => read(n, "identity") === child.id,
          );
          if (matches.length !== 1)
            throw Error("Ambiguous composition predecessor child: " + child.id);
          validateOwned(matches[0], child);
        }
      };
      const visit = (native: any, old: Layer, target: Layer, root = false) => {
        if (
          !root &&
          ["frame", "text", "rectangle", "ellipse", "instance"].includes(
            old.kind,
          ) &&
          target.kind === "componentInstance"
        ) {
          validateOwned(native, old);
          this.compositionReplacements.add(native.id);
          return;
        }
        const retired = compositionRemovedChildren(old, target, next);
        if (retired.length) {
          validateOwned(native, old, root);
          const ids = new Set<string>();
          for (const child of retired) {
            const matches =
              native.children?.filter(
                (node: any) => read(node, "identity") === child.id,
              ) ?? [];
            if (matches.length !== 1)
              throw Error("Ambiguous retired composition child: " + child.id);
            validateOwned(matches[0], child);
            ids.add(matches[0].id);
          }
          this.compositionRemovals.set(native.id, ids);
        }
        const container = contentContainer(native, old);
        for (const [id, children] of Object.entries(old.slotContents ?? {})) {
          if (!authoredInstanceSlots(native).includes(id))
            throw Error("Missing authored slot instance: " + id);
          const holder = instanceSlot(native, id);
          for (const child of children) {
            const nextChild = target.slotContents?.[id]?.find(
              (item) => item.id === child.id,
            );
            const current = holder.children.find(
              (item) => read(item, "identity") === child.id,
            );
            if (nextChild && current) visit(current, child, nextChild);
          }
        }
        for (const child of old.children ?? []) {
          const nextChild = target.children?.find((n) => n.id === child.id);
          if (!nextChild) continue;
          const matches =
            container.children?.filter(
              (n: any) => read(n, "identity") === child.id,
            ) ?? [];
          if (matches.length === 1) visit(matches[0], child, nextChild);
        }
      };
      for (const oldVariant of previous.variants ?? []) {
        const target = next.variants.find((v) => v.id === oldVariant.id);
        const native = asset.children.find(
          (n: any) => read(n, "variant") === oldVariant.id,
        );
        if (target && native) visit(native, oldVariant.root, target.root, true);
      }
    }
  }
  async checkpoint(entry: Entry, asset: any) {
    // Persist the allocated identity before awaiting its snapshot or writing a multi-entry baseline.
    this.index.assets[entry.id] = { id: asset.id, kind: entry.kind };
    this.save();
    write(
      asset,
      "applied",
      JSON.stringify({
        nodeId: asset.id,
        definition: entry.definition,
        snapshot: await snapshot(asset),
      }),
    );
    write(asset, "pending", "");
    write(
      asset,
      "mapping",
      JSON.stringify({
        id: entry.id,
        release: this.bundle.release,
        source: JSON.parse(entry.definition).source ?? null,
        importPath:
          entry.kind === "recipe" &&
          ["components", "charts", "rte"].includes(
            (JSON.parse(entry.definition).package ?? "").replace(
              "@frontify/fondue/",
              "",
            ),
          )
            ? "@frontify/fondue/" +
              JSON.parse(entry.definition).package.replace(
                "@frontify/fondue/",
                "",
              )
            : null,
        patternId: JSON.parse(entry.definition).package?.includes("fondue-sync")
          ? JSON.parse(entry.definition).id
          : null,
        codeConnectStatus: "not-registered",
      }),
    );
    this.index.assets[entry.id] = { id: asset.id, kind: entry.kind };
    this.save();
  }
  async arrangePages() {
    for (const key of [
      "Icons",
      "Components",
      "Charts",
      "Rich text",
      "Documentation",
      "Product patterns",
      "Examples",
    ]) {
      const id = this.index.pages[managedPageKey(this.index, key)];
      if (!id) continue;
      const page = await this.api.getNodeByIdAsync(id);
      if (!page || page.type !== "PAGE") continue;
      if ("loadAsync" in page) await page.loadAsync();
      const managed = new Set(
        Object.values(this.index.assets)
          .filter(
            (v) =>
              v.kind === "icon" ||
              v.kind === "recipe" ||
              v.kind === "guide" ||
              v.kind === "example",
          )
          .map((v) => v.id),
      );
      const nodes = page.children.filter((n) => managed.has(n.id));
      let y = 0;
      const columns = key === "Icons" ? 6 : 2;
      for (let offset = 0; offset < nodes.length; offset += columns) {
        const row = nodes.slice(offset, offset + columns);
        let x = 0;
        for (const node of row) {
          if (node.x !== x) node.x = x;
          if (node.y !== y) node.y = y;
          x += node.width + 120;
        }
        y += Math.max(...row.map((n) => n.height)) + 160;
      }
    }
  }
  async sync(
    progress?: SyncProgress,
    options: { preserveConflicts?: boolean } = {},
  ): Promise<Report> {
    this.appliedPropertyDefaults.clear();
    const fontErrors = await this.preflightFonts(progress);
    if (fontErrors.length) {
      return {
        release: this.bundle.release,
        fingerprint: this.bundle.fingerprint,
        actions: [],
        warnings: [...this.warnings],
        errors: fontErrors,
        counts: {},
        complete: false,
      };
    }
    const plan = await this.inspect(progress);
    const errors: string[] = [];
    const invalid = bundleProblems(this.bundle);
    if (invalid.length) {
      plan.errors = invalid.map((p) => p.message);
      plan.complete = false;
      return plan;
    }
    const conflicts = plan.actions.filter((a) => a.action === "conflict");
    const preserving = Boolean(options.preserveConflicts && conflicts.length);
    if (
      plan.actions.some(
        (a) =>
          a.action === "missing" ||
          (a.action === "conflict" &&
            (!options.preserveConflicts || a.id.startsWith("collection:"))),
      )
    ) {
      plan.errors.push(
        "Update stopped: resolve local drift or missing managed assets before applying this release.",
      );
      return plan;
    }
    try {
      // Ask native Figma to decode verified files before any variable/style/node allocation.
      for (const image of this.bundle.imageAssets ?? [])
        this.imageHash(image.id, image.sha256);
    } catch (error) {
      plan.errors.push(
        "Offline image setup stopped before canvas allocation: " +
          String(error),
      );
      plan.complete = false;
      return plan;
    }
    this.save(); // Initialize/migrate the empty ledger before allocating any canvas assets.
    const retryFonts = Boolean(this.index.fontWarnings?.length);
    this.warnings = (this.index.warnings ?? []).filter(
      (w) =>
        !w.startsWith("Font ") && !w.startsWith("Compatible update preserves "),
    );
    this.fonts.clear();
    if (retryFonts)
      for (const action of plan.actions)
        if (
          action.action === "unchanged" &&
          ["style", "recipe", "guide", "example"].includes(action.kind)
        ) {
          action.action = "update";
          action.reason = "Retrying source fonts after a previous fallback.";
        }
    const blockedRecipes = new Set(
      conflicts.filter((a) => a.kind === "recipe").map((a) => a.id.slice(7)),
    );
    const references = (node: any): string[] => [
      ...(node.recipeId ? [node.recipeId] : []),
      ...(node.componentName
        ? this.bundle.recipes
            .filter((r) => r.name.split("/")[0] === node.componentName)
            .map((r) => r.id)
        : []),
      ...(node.children ?? []).flatMap((child: any) => references(child)),
    ];
    if (preserving) {
      let changed = true;
      while (changed) {
        changed = false;
        for (const recipe of this.bundle.recipes)
          if (
            !blockedRecipes.has(recipe.id) &&
            recipe.variants.some((v) =>
              references(v.root).some((id) => blockedRecipes.has(id)),
            )
          ) {
            blockedRecipes.add(recipe.id);
            changed = true;
          }
      }
      this.warnings.push(
        `Compatible update preserves ${conflicts.length} locally edited assets and their recipe dependents. Existing examples and guide copy remain unchanged; missing overview previews are added when safe. Full release synchronization remains pending.`,
      );
    }
    const ranks = new Map(
      orderRecipes(this.bundle.recipes).map((recipe, i) => [
        "recipe:" + recipe.id,
        i,
      ]),
    );
    const dependencies = recipeDependencies(this.bundle.recipes);
    const recipes = new Map(
      this.bundle.recipes.map((recipe) => [recipe.id, recipe]),
    );
    const runnable = plan.actions.filter(
      (a) =>
        ["create", "update"].includes(a.action) &&
        (!preserving ||
          (!["guide", "example"].includes(a.kind) &&
            !(a.kind === "recipe" && blockedRecipes.has(a.id.slice(7))))),
    );
    const firstRecipe = runnable.findIndex((a) => a.kind === "recipe");
    if (firstRecipe !== -1) {
      const ordered = runnable
        .filter((a) => a.kind === "recipe")
        .sort((a, b) => ranks.get(a.id)! - ranks.get(b.id)!);
      runnable.splice(firstRecipe, ordered.length, ...ordered);
    }
    progress?.("Preparing variable collections…");
    try {
      for (const name of new Set(this.bundle.tokens.map((t) => t.collection)))
        await this.collection(name);
    } catch (error) {
      plan.errors.push(
        "Foundation setup stopped before variable creation. The file must support the required Light/Dark modes: " +
          String(error),
      );
      plan.complete = false;
      return plan;
    }
    // Shell pass makes alias resolution order-independent. Checkpoint each shell before its values are applied.
    for (const action of runnable.filter(
      (a) => a.kind === "token" && a.action === "create",
    )) {
      try {
        await this.createTokenShell(JSON.parse(action.definition));
      } catch (error) {
        errors.push(`${action.id}: ${String(error)}`);
      }
    }
    for (const [index, action] of runnable.entries()) {
      progress?.(`${action.action}: ${action.id}`, {
        phase: "Applying updates",
        completed: index,
        total: runnable.length,
      });
      if (action.kind === "recipe") {
        const recipe = recipes.get(action.id.slice(7))!;
        if (recipe.story && errors.length) {
          errors.push(
            action.id + ": Core or earlier story synchronization failed.",
          );
          continue;
        }
        if (
          [...dependencies(recipe)].some(
            (id) => !this.index.assets["recipe:" + id],
          )
        ) {
          errors.push(
            action.id + ": Native component dependency did not synchronize.",
          );
          continue;
        }
      }
      let asset: any = null;
      let previousSnapshot: string | null = null;
      let previousDefinition: string | null = null;
      try {
        const def = JSON.parse(action.definition);
        const ref = this.index.assets[action.id];
        asset = ref ? await this.resolve(ref.id, ref.kind) : null;
        if (asset) {
          previousSnapshot = await snapshot(asset);
          const previous = read(asset, "applied");
          if (previous) previousDefinition = JSON.parse(previous).definition;
        }
        if (asset && action.kind === "recipe") this.checkMigration(asset, def);
        if (action.kind === "token") {
          if (!asset) throw Error("Variable shell unavailable");
          await this.applyToken(def, asset);
        }
        if (action.kind === "style") {
          if (!asset) {
            asset =
              def.type === "TEXT"
                ? this.api.createTextStyle()
                : this.api.createEffectStyle();
            await this.checkpoint(
              { ...action, definition: canonical({ ...def, pending: true }) },
              asset,
            );
          }
          await this.applyStyle(def, asset);
        }
        if (action.kind === "icon") {
          const page = await this.page("Icons");
          if (!asset) {
            const seed = this.api.createComponent();
            page.appendChild(seed);
            if (def.sizes?.length) {
              seed.name = "Size=" + def.sizes[0].size;
              write(seed, "optical-size", String(def.sizes[0].size));
              asset = this.api.combineAsVariants([seed], page);
            } else asset = seed;
            await this.checkpoint(
              { ...action, definition: canonical({ ...def, pending: true }) },
              asset,
            );
          }
          asset.name = "Icon / " + def.name;
          asset.fills = [];
          const variants = def.sizes?.length
            ? def.sizes
            : [{ size: 24, svg: def.svg, source: def.source }];
          for (const optical of variants) {
            let component = asset;
            if (asset.type === "COMPONENT_SET") {
              component = asset.children.find(
                (c: any) => read(c, "optical-size") === String(optical.size),
              );
              if (!component) {
                component = this.api.createComponent();
                asset.appendChild(component);
                write(component, "optical-size", String(optical.size));
              }
              component.name = "Size=" + optical.size;
            }
            component.fills = [];
            if (!component.children.length) {
              const vector = this.api.createNodeFromSvg(optical.svg);
              component.appendChild(vector);
              vector.x = 0;
              vector.y = 0;
            }
            for (const vectorRoot of component.children)
              await this.applySvgPaints(
                vectorRoot,
                { clearSvgRootFills: true },
                def.defaultColorToken,
              );
            component.resize(optical.size, optical.size);
            component.description = `Fondue ${this.bundle.release}. ${def.name}; exact ${optical.size}px optical SVG from ${optical.source}.`;
            component.documentationLinks = [
              {
                uri: `https://github.com/Frontify/fondue/blob/${this.bundle.provenance.commit}/${optical.source}`,
              },
            ];
          }
          if (asset.type === "COMPONENT_SET") {
            let x = 16;
            asset.children.forEach((c: any) => {
              c.x = x;
              c.y = 16;
              x += c.width + 16;
            });
            asset.resize(x, 64);
          }
          asset.description = `Fondue ${this.bundle.release}. Native optical sizes: ${variants.map((v: any) => v.size).join(", ")}. Source: ${def.source}.`;
        }
        if (action.kind === "recipe") {
          const page = await this.page(
            def.story?.format === "native"
              ? storySourcePage(def)
              : def.package.includes("fondue-sync")
                ? "Product patterns"
                : def.package === "charts" ||
                    def.package === "@frontify/fondue/charts"
                  ? "Charts"
                  : def.package === "rte" ||
                      def.package === "@frontify/fondue/rte"
                    ? "Rich text"
                    : "Components",
          );
          if (!asset) {
            const seed = this.api.createComponent();
            page.appendChild(seed);
            seed.name = "State=Default";
            asset = this.api.combineAsVariants([seed], page);
            write(seed, "variant", def.variants[0].id);
            await this.checkpoint(
              {
                ...action,
                definition: canonical({ ...def, pending: true, variants: [] }),
              },
              asset,
            );
            const ordinal = Object.values(this.index.assets).filter(
              (v) => v.kind === "recipe",
            ).length;
            asset.x = (ordinal % 3) * 1600;
            asset.y = Math.floor(ordinal / 3) * 2400;
          }
          await this.applyRecipe(def, asset);
        }
        if (action.kind === "example") {
          const page = await this.page(
            exampleDestination(
              def,
              this.bundle.examples ?? [],
              this.index.desktopOnlyExamples,
            ),
          );
          if (!asset) {
            asset = this.api.createFrame();
            page.appendChild(asset);
            await this.checkpoint(
              { ...action, definition: canonical({ ...def, pending: true }) },
              asset,
            );
          }
          asset = await this.layer(def.root, page, asset);
          asset.name = def.name;
          write(
            asset,
            "example-binding",
            JSON.stringify({
              id: def.id,
              bindings: def.bindings ?? {},
              schemaVersion: 1,
            }),
          );
        }
        if (action.kind === "guide") {
          const page = await this.page("Documentation");
          const docs = def.documentation;
          const paragraphs = [
            ["Title", def.name, 24],
            ["Purpose", docs?.purpose ?? "", 16],
            ["Usage", docs?.usage ?? "", 14],
            ["Properties", docs?.properties ?? "", 13],
            ["Coverage", uniqueSentences(def.limitations).join("\n"), 12],
            ["Source", docs?.links.map((l: any) => l.uri).join("\n") ?? "", 12],
          ];
          if (!asset) {
            asset = this.api.createFrame();
            page.appendChild(asset);
            await this.checkpoint(
              { ...action, definition: canonical({ ...def, pending: true }) },
              asset,
            );
          }
          const guide: Layer = {
            id: "guide",
            kind: "frame",
            name: def.name + " / usage",
            layout: "VERTICAL",
            width: 700,
            padding: 24,
            gap: 16,
            counterAlign: "MIN",
            fill: "#ffffff",
            bindings: Object.fromEntries(
              Object.entries({
                fills: "color-surface-default",
                paddingTop: "spacing-large",
                paddingBottom: "spacing-large",
                paddingLeft: "spacing-large",
                paddingRight: "spacing-large",
                itemSpacing: "spacing-medium",
                cornerRadius: "component-constant-radius-0",
              }).filter(([, id]) => this.index.assets["token:" + id]),
            ),
            children: paragraphs.map(([name, text, size]) => {
              const ids: Record<string, string> = {
                Title: "text-display-medium-default",
                Purpose: "text-body-large-default",
                Usage: "text-body-medium-default",
                Properties: "text-body-small-default",
                Coverage: "text-body-x-small-default",
                Source: "text-body-x-small-default",
              };
              const styleId = ids[String(name)];
              const style = this.bundle.styles.find(
                (s) => s.id === styleId && s.type === "TEXT",
              );
              const linked = style && this.index.assets["style:" + styleId];
              return {
                id: String(name),
                name: String(name),
                kind: "text" as const,
                width: 650,
                text: String(text),
                ...(linked
                  ? { textStyle: styleId }
                  : { fontSize: Number(size) }),
                bindings: {
                  ...(this.index.assets["token:color-primary-default"]
                    ? { fills: "color-primary-default" }
                    : {}),
                  ...(linked ? style.bindings : {}),
                },
              };
            }),
          };
          asset = await this.layer(guide, page, asset);
          const ordinal = Object.values(this.index.assets).filter(
            (v) => v.kind === "guide",
          ).length;
          if (action.action === "create") {
            asset.x = (ordinal % 3) * 800;
            asset.y = Math.floor(ordinal / 3) * 1600;
          }
        }
        if (!asset) throw Error("Asset creation failed");
        await this.checkpoint(action, asset);
      } catch (error) {
        if (
          asset &&
          (previousSnapshot === null ||
            (await snapshot(asset)) !== previousSnapshot)
        )
          await this.checkpoint(
            {
              ...action,
              definition:
                previousDefinition ??
                canonical({ ...JSON.parse(action.definition), pending: true }),
            },
            asset,
          );
        errors.push(`${action.id}: ${String(error)}`);
        console.error(
          "Fondue Sync asset construction failed",
          action.id,
          error,
        );
      }
    }
    // Presentation runs only after successful asset construction. Failed or
    // conflicted source assets must not be moved into a seemingly complete library.
    if (errors.length === 0 && !preserving) {
      progress?.("Organizing library pages, sections and guides…");
      try {
        await syncManagedPageNames(this.api, this.index);
        const organization =
          this.bundle.provenance.consumerPresentation === 1
            ? await this.organizeConsumerLibrary()
            : await organizeSections(this.api, this.bundle, this.index, () =>
                this.save(),
              );
        await syncDocumentationPanels(this.api, this.index, () => this.save());
        for (const warning of organization.warnings) {
          if (!this.warnings.includes(warning)) this.warnings.push(warning);
        }
      } catch (error) {
        errors.push(`Library presentation incomplete: ${String(error)}`);
      }
    }
    if (
      errors.length === 0 &&
      preserving &&
      this.bundle.provenance.consumerPresentation === 1
    ) {
      try {
        progress?.("Refreshing component overview previews…");
        const gallery = await this.refreshOverviewPreviews(progress);
        this.warnings.push(
          ...gallery.warnings,
          `Overview refreshed: ${gallery.added} linked previews added across ${gallery.groups} families.`,
        );
      } catch (error) {
        errors.push(`Overview refresh incomplete: ${String(error)}`);
      }
    }
    this.index.lastErrors = [...errors];
    this.index.fontWarnings = this.warnings.filter((w) =>
      w.startsWith("Font "),
    );
    this.index.warnings = [...this.warnings];
    this.save();
    const result = await this.inspect(progress, "Verifying updated library");
    result.errors = errors;
    result.warnings = [...this.warnings];
    result.complete = result.complete && errors.length === 0;
    if (result.complete) {
      this.index.release = this.bundle.release;
      this.index.fingerprint = this.bundle.fingerprint;
      this.save();
    }
    return result;
  }

  async organizeConsumerLibrary() {
    await syncManagedPageNames(this.api, this.index);
    const audit = await planCuratedGalleries(this.api, this.bundle, this.index);
    if (audit.conflicts.length || audit.warnings.length) {
      throw Error(
        [
          ...audit.conflicts.map((item) => `${item.key}: ${item.reason}`),
          ...audit.warnings,
        ].join("\n"),
      );
    }
    const colors = await syncColorsPage(this.api, this.bundle, this.index, () =>
      this.save(),
    );
    const galleries = await syncCuratedGalleries(
      this.api,
      this.bundle,
      this.index,
      () => this.save(),
    );
    if (!galleries.complete) {
      throw Error(
        [
          ...galleries.plan.conflicts.map(
            (item) => `${item.key}: ${item.reason}`,
          ),
          ...galleries.warnings,
        ].join("\n"),
      );
    }
    // Example scenes keep full-size screen sections; the curated organizer owns
    // reusable assets exclusively, so no sync reparents masters twice.
    const examples = await organizeSections(
      this.api,
      { ...this.bundle, recipes: [], icons: [] },
      this.index,
      () => this.save(),
    );
    await syncDocumentationPanels(this.api, this.index, () => this.save());
    return {
      warnings: [
        ...colors.warnings,
        ...galleries.warnings,
        ...examples.warnings,
      ],
    };
  }

  async refreshOverviewPreviews(progress?: SyncProgress) {
    const sourceLayout = await reflowSourcePages(
      this.api,
      this.index,
      progress,
    );
    const gallery = await refreshGalleryPreviews(
      this.api,
      this.bundle,
      this.index,
      () => this.save(),
      progress,
    );
    return { ...gallery, sourceLayout };
  }
}
