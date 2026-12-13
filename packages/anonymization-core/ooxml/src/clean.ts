/**
 * `cleanDocx` (`core/OOXML.md` §6.2, ADR-243 §1): arma el paquete limpio con
 * una lista cerrada de partes. Lo que no está en «queda» no entra.
 */

import {
  acceptChanges,
  cleanAttributes,
  cleanHyperlinks,
  dropHiddenData,
  dropHiddenRuns,
  freezeFields,
  hasFigureText,
  hiddenStyles,
  noteReferences,
  pruneHeaderFooterRefs,
  pruneNotes,
  renameBookmarks,
  usedHeaderFooters,
  type HiddenStyles,
} from "./clean-tree.js";
import { OoxmlError } from "./errors.js";
import {
  detectMedia,
  isRasterKind,
  mimeOfKind,
  stripEmfMeta,
  stripRasterMeta,
  stripSvgMeta,
} from "./media.js";
import {
  parseRels,
  relKind,
  relsNameFor,
  relativeTarget,
  resolveTarget,
  serializeRels,
  type Rel,
} from "./rels.js";
import { readTextModel } from "./text-model.js";
import { child, getAttr, parseXml, serializeXml, walk, type XEl } from "./xml.js";
import { readZip, writeZip, type ZipEntry } from "./zip.js";

export interface ImageRecoder {
  recode(input: {
    readonly bytes: Uint8Array;
    readonly mime: string;
    readonly crop?: {
      readonly l: number;
      readonly t: number;
      readonly r: number;
      readonly b: number;
    };
  }): Promise<{ readonly bytes: Uint8Array; readonly mime: "image/png" | "image/jpeg" }>;
}

export interface CleanDocxResult {
  readonly package: ArrayBuffer;
  readonly textLength: number;
  readonly figureText: boolean;
}

/** Los tipos de relación que siempre quedan si su parte existe. */
const ALWAYS_KEEP = new Set([
  "styles",
  "numbering",
  "theme",
  "fontTable",
  "settings",
  "footnotes",
  "endnotes",
  "diagramDrawing",
  "themeOverride",
  "chartUserShapes",
  "chartStyle",
  "chartColorStyle",
  "userShapes",
]);

/** Los que quedan solo si un atributo `r:*` los referencia. */
const BY_REFERENCE = new Set([
  "header",
  "footer",
  "image",
  "chart",
  "diagramData",
  "diagramLayout",
  "diagramQuickStyle",
  "diagramColors",
]);

const SETTINGS_KEEP = new Set([
  "w:zoom",
  "w:mirrorMargins",
  "w:evenAndOddHeaders",
  "w:defaultTabStop",
  "w:autoHyphenation",
  "w:hyphenationZone",
  "w:doNotHyphenateCaps",
  "w:consecutiveHyphenLimit",
  "w:characterSpacingControl",
  "w:footnotePr",
  "w:endnotePr",
  "w:compat",
  "w:themeFontLang",
  "w:clrSchemeMapping",
  "w:decimalSymbol",
  "w:listSeparator",
  "w:defaultTableStyle",
  "w:displayBackgroundShape",
  "w:bordersDoNotSurroundHeader",
  "w:bordersDoNotSurroundFooter",
  "w:gutterAtTop",
  "w:noPunctuationKerning",
  "w:adjustLineHeightInTable",
  "w:doNotShadeFormData",
  "w:shapeDefaults",
  "w:hdrShapeDefaults",
  "w:drawingGridHorizontalSpacing",
  "w:drawingGridVerticalSpacing",
  "w:displayHorizontalDrawingGridEvery",
  "w:displayVerticalDrawingGridEvery",
  "w:doNotUseMarginsForDrawingGridOrigin",
  "w:noLineBreaksAfter",
  "w:noLineBreaksBefore",
  "w:alignBordersAndEdges",
  "w:bookFoldPrinting",
]);

const MEDIA_EXTENSION: Readonly<Record<string, string>> = {
  png: "png",
  jpeg: "jpeg",
  emf: "emf",
  wmf: "wmf",
  svg: "svg",
};

const FALLBACK_TYPE: Readonly<Record<string, string>> = {
  "w:document": "application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml",
  "w:hdr": "application/vnd.openxmlformats-officedocument.wordprocessingml.header+xml",
  "w:ftr": "application/vnd.openxmlformats-officedocument.wordprocessingml.footer+xml",
  "w:footnotes": "application/vnd.openxmlformats-officedocument.wordprocessingml.footnotes+xml",
  "w:endnotes": "application/vnd.openxmlformats-officedocument.wordprocessingml.endnotes+xml",
  "w:styles": "application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml",
  "w:numbering": "application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml",
  "w:settings": "application/vnd.openxmlformats-officedocument.wordprocessingml.settings+xml",
  "w:fontTable": "application/vnd.openxmlformats-officedocument.wordprocessingml.fontTable+xml",
};

const BODY_ROOTS = new Set(["w:document", "w:hdr", "w:ftr", "w:footnotes", "w:endnotes"]);

interface PartState {
  readonly name: string;
  readonly root: XEl;
  readonly sourceRels: ReadonlyArray<Rel>;
  readonly outRels: Rel[];
  readonly relIds: Map<string, string>;
  nextRel: number;
}

class Cleaner {
  private readonly files: Map<string, Uint8Array>;
  private readonly overrides = new Map<string, string>();
  private readonly defaults = new Map<string, string>();
  private readonly parts = new Map<string, PartState>();
  private readonly order: string[] = [];
  private readonly media = new Map<string, string | null>();
  private readonly mediaBytes = new Map<string, Uint8Array>();
  private mediaNext = 0;
  private readonly objectCounter = { value: 0 };
  private hidden: HiddenStyles = { char: new Set(), para: new Set() };
  private evenAndOdd = false;
  private readonly dead = new Set<XEl>();

  constructor(
    entries: ReadonlyArray<ZipEntry>,
    private readonly recoder: ImageRecoder,
  ) {
    this.files = new Map(entries.map((entry) => [entry.name, entry.data]));
  }

  async run(): Promise<{ entries: ZipEntry[]; trees: Map<string, XEl> }> {
    const contentTypes = this.files.get("[Content_Types].xml");
    if (contentTypes === undefined) throw new OoxmlError("structure", "falta [Content_Types].xml");
    this.readContentTypes(parseXml(contentTypes));
    const rootRels = this.files.get("_rels/.rels");
    if (rootRels === undefined) throw new OoxmlError("structure", "falta _rels/.rels");
    const mainRel = parseRels(rootRels).find(
      (rel) => relKind(rel.type) === "officeDocument" && !rel.external,
    );
    if (mainRel === undefined) throw new OoxmlError("structure", "falta la parte principal");
    const mainName = resolveTarget("", mainRel.target);
    if (!this.files.has(mainName)) throw new OoxmlError("structure", "falta word/document.xml");

    const main = this.load(mainName);
    if (main.root.name !== "w:document")
      throw new OoxmlError("structure", "la parte principal no es un documento de Word");
    // Los ajustes y los estilos antes que el cuerpo: dicen qué se usa y qué se oculta.
    for (const kind of ["settings", "styles"] as const) {
      const rel = main.sourceRels.find((r) => relKind(r.type) === kind && !r.external);
      if (rel !== undefined) this.load(resolveTarget(mainName, rel.target));
    }
    const settingsRoot = this.rootOfKind(main, "settings");
    this.evenAndOdd =
      settingsRoot !== undefined && child(settingsRoot, "w:evenAndOddHeaders") !== undefined;
    this.hidden = hiddenStyles(this.rootOfKind(main, "styles"));
    this.transformPart(main);
    for (const name of [...this.order]) {
      const state = this.parts.get(name);
      if (state !== undefined && state.root.name !== "w:document") this.transformPart(state);
    }

    // Encabezados y pies: solo los que alguna sección usa.
    const { used } = usedHeaderFooters(main.root, this.evenAndOdd);
    pruneHeaderFooterRefs(main.root, used);
    const loaded: PartState[] = [main];
    for (const rel of main.sourceRels) {
      const kind = relKind(rel.type);
      if (rel.external) continue;
      if ((kind === "header" || kind === "footer") && !used.has(rel.id)) continue;
      if (kind === "header" || kind === "footer" || kind === "footnotes" || kind === "endnotes") {
        const name = resolveTarget(mainName, rel.target);
        if (!this.files.has(name)) continue;
        const state = this.load(name);
        this.transformPart(state);
        loaded.push(state);
      }
    }
    const bodies = loaded.filter((state) => BODY_ROOTS.has(state.root.name));
    const refs = noteReferences(bodies.map((state) => state.root));
    for (const state of bodies) {
      if (state.root.name === "w:footnotes") pruneNotes(state.root, "w:footnote", refs.footnotes);
      if (state.root.name === "w:endnotes") pruneNotes(state.root, "w:endnote", refs.endnotes);
    }
    renameBookmarks(bodies.map((state) => state.root));

    // Relaciones e imágenes, y las partes que se descubren al seguirlas.
    for (let i = 0; i < this.order.length; i += 1) {
      const state = this.parts.get(this.order[i] ?? "");
      if (state === undefined) continue;
      await this.remap(state, used, mainName);
    }
    const trees = new Map<string, XEl>();
    for (const [name, state] of this.parts) trees.set(name, state.root);
    return { entries: this.output(mainName), trees };
  }

  private readonly transformed = new Set<string>();

  private readContentTypes(root: XEl): void {
    for (const kid of root.kids) {
      if (typeof kid === "string") continue;
      const type = getAttr(kid, "ContentType");
      if (type === undefined) continue;
      if (kid.name === "Override") this.overrides.set(getAttr(kid, "PartName") ?? "", type);
      else if (kid.name === "Default")
        this.defaults.set((getAttr(kid, "Extension") ?? "").toLowerCase(), type);
    }
  }

  private load(name: string): PartState {
    const existing = this.parts.get(name);
    if (existing !== undefined) return existing;
    const bytes = this.files.get(name);
    if (bytes === undefined) throw new OoxmlError("structure", "falta una parte referenciada");
    const root = parseXml(bytes);
    const relsBytes = this.files.get(relsNameFor(name));
    const state: PartState = {
      name,
      root,
      sourceRels: relsBytes === undefined ? [] : parseRels(relsBytes),
      outRels: [],
      relIds: new Map(),
      nextRel: 1,
    };
    this.parts.set(name, state);
    this.order.push(name);
    return state;
  }

  private rootOfKind(main: PartState, kind: string): XEl | undefined {
    const rel = main.sourceRels.find((r) => relKind(r.type) === kind && !r.external);
    return rel === undefined
      ? undefined
      : this.parts.get(resolveTarget(main.name, rel.target))?.root;
  }

  private transformPart(state: PartState): void {
    if (this.transformed.has(state.name)) return;
    this.transformed.add(state.name);
    const { root } = state;
    if (root.name === "w:settings") {
      root.kids = root.kids.filter((kid) => typeof kid === "string" || SETTINGS_KEEP.has(kid.name));
    }
    if (root.name.startsWith("w:") || root.name === "w:document") {
      acceptChanges(root);
      dropHiddenData(root);
      if (BODY_ROOTS.has(root.name)) {
        dropHiddenRuns(root, this.hidden);
        freezeFields(root);
        cleanHyperlinks(root);
      }
    } else {
      dropHiddenData(root);
    }
    cleanAttributes(root, this.objectCounter);
  }

  /** Sigue las relaciones de una parte: imágenes, gráficos, diagramas y lo que siempre queda. */
  private async remap(
    state: PartState,
    usedHeaderFooter: ReadonlySet<string>,
    mainName: string,
  ): Promise<void> {
    const byId = new Map(state.sourceRels.map((rel) => [rel.id, rel]));
    for (const rel of state.sourceRels) {
      if (rel.external || !ALWAYS_KEEP.has(relKind(rel.type))) continue;
      const target = resolveTarget(state.name, rel.target);
      if (!this.files.has(target)) continue;
      const loadedAlready = this.parts.has(target);
      const loaded = this.load(target);
      if (!loadedAlready) this.transformPart(loaded);
      this.addRel(state, rel.id, rel.type, target);
    }
    const rects = new Map<XEl, { readonly parent: XEl; readonly rect: XEl }>();
    walk(state.root, (node) => {
      const blip = node.kids.find(
        (kid): kid is XEl => typeof kid !== "string" && kid.name === "a:blip",
      );
      const rect = node.kids.find(
        (kid): kid is XEl => typeof kid !== "string" && kid.name === "a:srcRect",
      );
      if (blip !== undefined && rect !== undefined) rects.set(blip, { parent: node, rect });
      return undefined;
    });
    const handle = async (node: XEl): Promise<void> => {
      for (let i = 0; i + 1 < node.attrs.length; i += 2) {
        const key = node.attrs[i] ?? "";
        if (!key.startsWith("r:")) continue;
        const id = node.attrs[i + 1] ?? "";
        const rel = byId.get(id);
        const kind = rel === undefined ? "" : relKind(rel.type);
        if (
          rel === undefined ||
          rel.external ||
          !(BY_REFERENCE.has(kind) || ALWAYS_KEEP.has(kind))
        ) {
          this.dead.add(node);
          node.attrs.splice(i, 2);
          i -= 2;
          continue;
        }
        const target = resolveTarget(state.name, rel.target);
        if (kind === "header" || kind === "footer") {
          if (state.name !== mainName || !usedHeaderFooter.has(id)) continue;
          const loadedAlready = this.parts.has(target);
          const loaded = this.load(target);
          if (!loadedAlready) this.transformPart(loaded);
          this.addRel(state, id, rel.type, target);
        } else if (kind === "image") {
          const crop = node.name === "a:blip" ? this.cropOf(rects.get(node)?.rect) : undefined;
          const media = await this.mediaFor(target, crop);
          if (media === null) {
            this.dead.add(node);
            node.attrs.splice(i, 2);
            i -= 2;
            continue;
          }
          node.attrs[i + 1] = this.addRel(
            state,
            undefined,
            rel.type,
            media,
            `${id}|${crop?.key ?? ""}`,
          );
        } else {
          if (!this.files.has(target)) {
            this.dead.add(node);
            node.attrs.splice(i, 2);
            i -= 2;
            continue;
          }
          const loadedAlready = this.parts.has(target);
          const loaded = this.load(target);
          if (!loadedAlready) this.transformPart(loaded);
          this.addRel(state, id, rel.type, target);
        }
      }
    };
    const visit = async (node: XEl): Promise<void> => {
      await handle(node);
      for (const kid of [...node.kids]) if (typeof kid !== "string") await visit(kid);
    };
    await visit(state.root);
    this.pruneDead(state.root);
    for (const { parent, rect } of rects.values()) {
      parent.kids = parent.kids.filter((kid) => kid !== rect);
    }
  }

  private cropOf(rect: XEl | undefined):
    | {
        readonly key: string;
        readonly l: number;
        readonly t: number;
        readonly r: number;
        readonly b: number;
      }
    | undefined {
    if (rect === undefined) return undefined;
    const read = (name: string): number =>
      Math.min(1, Math.max(0, Number(getAttr(rect, name) ?? "0") / 100000));
    const l = read("l");
    const t = read("t");
    const r = read("r");
    const b = read("b");
    if (l === 0 && t === 0 && r === 0 && b === 0) return undefined;
    return { key: `${l},${t},${r},${b}`, l, t, r, b };
  }

  private addRel(
    state: PartState,
    keepId: string | undefined,
    type: string,
    target: string,
    key?: string,
  ): string {
    const mapKey = keepId ?? `new|${key ?? target}`;
    const existing = state.relIds.get(mapKey);
    if (existing !== undefined) return existing;
    let id = keepId;
    if (id === undefined) {
      id = `rIdA${state.nextRel}`;
      state.nextRel += 1;
    }
    state.relIds.set(mapKey, id);
    state.outRels.push({ id, type, target: relativeTarget(state.name, target), external: false });
    return id;
  }

  /** Quita el dibujo entero cuando una de sus imágenes no se puede conservar. */
  private pruneDead(root: XEl): void {
    if (this.dead.size === 0) return;
    const visit = (node: XEl): boolean => {
      let dead = this.dead.has(node);
      const out = [];
      for (const kid of node.kids) {
        if (typeof kid === "string") {
          out.push(kid);
          continue;
        }
        const kidDead = visit(kid);
        if (
          kidDead &&
          (kid.name === "w:drawing" || kid.name === "w:pict" || kid.name === "w:object")
        )
          continue;
        if (kidDead) dead = true;
        out.push(kid);
      }
      node.kids = out;
      return dead;
    };
    visit(root);
  }

  private async mediaFor(
    target: string,
    crop:
      | {
          readonly key: string;
          readonly l: number;
          readonly t: number;
          readonly r: number;
          readonly b: number;
        }
      | undefined,
  ): Promise<string | null> {
    const key = `${target}|${crop?.key ?? ""}`;
    const known = this.media.get(key);
    if (known !== undefined) return known;
    const bytes = this.files.get(target);
    const kind = bytes === undefined ? undefined : detectMedia(bytes);
    let name: string | null = null;
    if (bytes !== undefined && kind !== undefined) {
      if (isRasterKind(kind)) {
        try {
          const recoded = await this.recoder.recode({
            bytes,
            mime: mimeOfKind(kind),
            ...(crop === undefined ? {} : { crop: { l: crop.l, t: crop.t, r: crop.r, b: crop.b } }),
          });
          const outKind = recoded.mime === "image/jpeg" ? "jpeg" : "png";
          this.mediaNext += 1;
          name = `word/media/image${this.mediaNext}.${MEDIA_EXTENSION[outKind] ?? outKind}`;
          this.mediaBytes.set(name, stripRasterMeta(recoded.bytes, outKind));
        } catch {
          name = null;
        }
      } else if (crop === undefined) {
        this.mediaNext += 1;
        name = `word/media/image${this.mediaNext}.${MEDIA_EXTENSION[kind] ?? kind}`;
        this.mediaBytes.set(
          name,
          kind === "emf" ? stripEmfMeta(bytes) : kind === "svg" ? stripSvgMeta(bytes) : bytes,
        );
      }
    }
    this.media.set(key, name);
    return name;
  }

  private output(mainName: string): ZipEntry[] {
    const encoder = new TextEncoder();
    const entries: ZipEntry[] = [];
    const extensions = new Set<string>();
    const overrides: string[] = [];
    for (const name of this.order) {
      const state = this.parts.get(name);
      if (state === undefined) continue;
      const type =
        this.overrides.get(`/${name}`) ??
        FALLBACK_TYPE[state.root.name] ??
        this.defaults.get(name.slice(name.lastIndexOf(".") + 1).toLowerCase()) ??
        "application/xml";
      overrides.push(`<Override PartName="/${name}" ContentType="${type}"/>`);
      entries.push({ name, data: serializeXml(state.root) });
      if (state.outRels.length > 0)
        entries.push({ name: relsNameFor(name), data: serializeRels(state.outRels) });
    }
    for (const [name, data] of this.mediaBytes) {
      extensions.add(name.slice(name.lastIndexOf(".") + 1));
      entries.push({ name, data });
    }
    const defaultTypes: Record<string, string> = {
      png: "image/png",
      jpeg: "image/jpeg",
      emf: "image/x-emf",
      wmf: "image/x-wmf",
      svg: "image/svg+xml",
    };
    const defaultsXml = [
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>',
      '<Default Extension="xml" ContentType="application/xml"/>',
      ...[...extensions]
        .sort()
        .map(
          (ext) =>
            `<Default Extension="${ext}" ContentType="${defaultTypes[ext] ?? "application/octet-stream"}"/>`,
        ),
    ].join("");
    const contentTypes = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">${defaultsXml}${overrides.join("")}</Types>`;
    const rootRels = serializeRels([
      {
        id: "rId1",
        type: "http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument",
        target: mainName,
        external: false,
      },
    ]);
    const rest = entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    return [
      { name: "[Content_Types].xml", data: encoder.encode(contentTypes) },
      { name: "_rels/.rels", data: rootRels },
      ...rest,
    ];
  }
}

export async function cleanDocx(
  original: ArrayBuffer,
  recoder: ImageRecoder,
): Promise<CleanDocxResult> {
  const entries = await readZip(original);
  const cleaner = new Cleaner(entries, recoder);
  const { entries: out, trees } = await cleaner.run();
  const pkg = await writeZip(out);
  const figureText = [...trees.values()].some(
    (root) =>
      (root.name === "w:document" || root.name === "w:hdr" || root.name === "w:ftr") &&
      hasFigureText(root),
  );
  const model = readTextModel({
    names: [...trees.keys()],
    xml: (name: string) => trees.get(name) ?? parseXml(new Uint8Array()),
  });
  return { package: pkg, textLength: model.rawLength, figureText };
}
