/**
 * Tests de seguridad de @anonly/export-engine (Export_Engine.md §14,
 * 08_Security_Model.md §4/§5, ADR-004, ADR-009).
 *
 * A diferencia de src/__tests__/*.test.ts (que mockean la frontera de
 * pdf-lib, Code_Standards.md §10 / ADR-021 §5), estos tests usan pdf-lib
 * REAL: validan el artefacto binario producido, no la lógica interna del
 * motor. `pnpm test:security` corre `--dir tests/security` (07_Performance_Strategy.md §11.4).
 *
 * Export no lee nunca el PDF original: recibe un `Document` ya parseado
 * (solo usa `pages[i].width/height` para dimensiones) y un
 * `RenderPageProvider` que entrega imágenes ya renderizadas. Estos tests
 * inyectan valores "sensibles" conocidos (nombre/DNI del contenido documentado
 * de `tests/fixtures/text-10p.pdf`, ver `tests/fixtures/README.md`) en el
 * `Document`/`EntityGroup[]` de entrada y verifican que ninguno sobrevive en
 * el artefacto final — la garantía estructural es que Export jamás copia
 * texto/metadata del original, sin importar qué contengan.
 */
import {
  ExportEngine,
  type EncodedPageImage,
  type ExportEngineInput,
  type RenderPageProvider,
} from "@anonly/export-engine";
import { alignDocx, cleanDocx, encodeAlignment, readZip, writeZip } from "@anonly/ooxml";
import {
  DEFAULT_DETECTION_CONFIG,
  DetectionSource,
  EntityType,
  ReplacementMode,
  type Document,
  type EngineConfig,
  type EngineContext,
  type EntityGroup,
  type ExportOptions,
} from "@anonly/shared";
import { PDFDict, PDFDocument, PDFName, PDFRawStream } from "pdf-lib";
import { beforeAll, describe, expect, it } from "vitest";

// 1x1 PNG transparente, constante conocida — la única "imagen" que ve pdf-lib.
// No se deriva de ningún texto original: prueba que Export no tiene forma de
// filtrar contenido sensible a través de la imagen (nunca lo recibe).
const MINIMAL_PNG_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";

function base64ToArrayBuffer(base64: string): ArrayBuffer {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes.buffer;
}

// Contenido sensible conocido de tests/fixtures/text-10p.pdf (README §"Contenido
// conocido"): usado acá solo como texto de entrada sintético (Export no parsea
// PDFs), no se lee el archivo real.
const SENSITIVE_NAME = "Juan Perez";
const SENSITIVE_DNI = "34.567.891";
const ORIGINAL_TITLE = "Documento Original Confidencial de Juan Perez";

function buildSensitiveDocument(): Document {
  return {
    id: "doc-security",
    name: "text-10p.pdf",
    pageCount: 2,
    pages: [
      {
        index: 0,
        width: 200,
        height: 200,
        words: [],
        text: `${SENSITIVE_NAME} vive en Belgrano 1234, DNI ${SENSITIVE_DNI}.`,
        requiresOCR: false,
        ocrCompleted: false,
      },
      {
        index: 1,
        width: 200,
        height: 200,
        words: [],
        text: "Pagina sin datos sensibles.",
        requiresOCR: false,
        ocrCompleted: false,
      },
    ],
    metadata: {
      title: ORIGINAL_TITLE,
      producer: "Acrobat Distiller (original)",
      pdfVersion: "1.7",
      encrypted: false,
      hasForms: false,
    },
    sourceKind: "text",
    sourceFormat: "pdf",
    importedAt: Date.now(),
  };
}

function buildSensitiveGroups(): ReadonlyArray<EntityGroup> {
  return [
    {
      id: "group-dni",
      type: EntityType.DNI,
      canonicalValue: SENSITIVE_DNI,
      members: [
        {
          occurrenceId: "occ-dni",
          value: "valor",
          pageIndex: 0,
          bbox: { x: 10, y: 10, width: 80, height: 14 },
          source: DetectionSource.Regex,
        },
      ],
      replacementMode: ReplacementMode.Placeholder,
      replacementValue: "[DNI 01]",
      indexInType: 1,
      enabled: true,
      aliases: [],
      replacementValueUserSet: false,
      needsReview: false,
      // ADR-170 §1: requerido en EntityGroup; coherente con replacementValue.
      replacementPreviews: {
        placeholder: "[DNI 01]",
        mask: "",
        synthetic: "",
        initials: "",
        placeholderLadder: ["[DNI 01]"],
      },
      createdAt: Date.now(),
      updatedAt: Date.now(),
    },
    {
      id: "group-person",
      type: EntityType.Person,
      canonicalValue: SENSITIVE_NAME,
      members: [
        {
          occurrenceId: "occ-person",
          value: "valor",
          pageIndex: 0,
          bbox: { x: 10, y: 30, width: 80, height: 14 },
          source: DetectionSource.NER,
        },
      ],
      replacementMode: ReplacementMode.Placeholder,
      replacementValue: "[PERSON 01]",
      indexInType: 1,
      enabled: true,
      aliases: [],
      replacementValueUserSet: false,
      needsReview: false,
      // ADR-170 §1: requerido en EntityGroup; coherente con replacementValue.
      replacementPreviews: {
        placeholder: "[PERSON 01]",
        mask: "",
        synthetic: "",
        initials: "",
        placeholderLadder: ["[PERSON 01]"],
      },
      createdAt: Date.now(),
      updatedAt: Date.now(),
    },
  ];
}

function createRealRenderPageProvider(): RenderPageProvider {
  return {
    renderFull(_pageIndex, _replacements, _abortSignal): Promise<EncodedPageImage> {
      return Promise.resolve({
        bytes: base64ToArrayBuffer(MINIMAL_PNG_BASE64),
        format: "png",
        widthPx: 1,
        heightPx: 1,
      });
    },
    // ADR-243 §9: este archivo no exporta un Word; si alguien lo pidiera, falla.
    coverImagePart(): Promise<never> {
      return Promise.reject(new Error("sin Word en este archivo"));
    },
    // ADR-244: el PDF con texto tiene su propio archivo (`pdf-text.test.ts`).
    renderFullWithText(): Promise<never> {
      return Promise.reject(new Error("sin PDF con texto en este archivo"));
    },
    // ADR-059 §5: misma imagen mínima conocida — el objetivo de este archivo
    // es probar que ningún valor original sobrevive en el ARTEFACTO final,
    // no la rasterización de la leyenda (responsabilidad de render-engine).
    renderLegend(_rows, _abortSignal): Promise<ReadonlyArray<EncodedPageImage>> {
      return Promise.resolve([
        {
          bytes: base64ToArrayBuffer(MINIMAL_PNG_BASE64),
          format: "png",
          widthPx: 1,
          heightPx: 1,
        },
      ]);
    },
  };
}

function createEngineConfig(): EngineConfig {
  return {
    workerPool: {
      pdfPoolSize: 1,
      ocrPoolSize: 1,
      nerPoolSize: 1,
      renderPoolSize: 1,
      maxQueuePerPool: { pdf: 32, ocr: 8, ner: 8, render: 32 },
      timeouts: {
        "pdf-parse": 30000,
        "ocr-page": 60000,
        "ocr-orient": 60000,
        "ner-page": 20000,
        "render-page": 10000,
        "export-page": 30000,
        "convert-image": 30000,
        "convert-office": 120000,
        "decrypt-office": 60000,
        "align-docx": 60000,
        "office-to-pdf": 120000,
        "pdf-tool": 120000,
        "pdf-layout": 30000,
        "layout-to-file": 120000,
        "recode-image": 30000,
        "compare-files": 120000,
      },
      maxRetries: {
        "pdf-parse": 1,
        "ocr-page": 2,
        "ocr-orient": 0,
        "ner-page": 1,
        "render-page": 1,
        "export-page": 1,
        "convert-image": 0,
        "convert-office": 0,
        "decrypt-office": 0,
        "align-docx": 0,
        "office-to-pdf": 0,
        "pdf-tool": 0,
        "pdf-layout": 0,
        "layout-to-file": 0,
        "recode-image": 0,
        "compare-files": 0,
      },
      baseRetryDelayMs: 250,
      maxRetryDelayMs: 2000,
      cancelSlaMs: 200,
      idleDisposeMs: 60000,
      nerIdleDisposeMs: 15000,
    },
    pdf: { maxPageCount: 10000 },
    ner: {
      modelId: "test",
      quantization: "q8",
      confidenceThreshold: 0.7,
      batchSize: 1,
      enabled: false,
    },
    ocr: {
      languages: ["spa"],
      dpi: 300,
      maxLiveImageBytes: 128 * 1024 * 1024,
      readHiddenLayer: false,
    },
    grouping: { similarityThreshold: 0.88, minAliasFrequency: 1 },
    render: { previewScale: 1, fullScale: 2.08, jpegQuality: 0.85, cachePages: 16 },
    export: { defaultDpi: 150, defaultImageFormat: "jpeg", defaultJpegQuality: 0.85 },
    detection: DEFAULT_DETECTION_CONFIG,
    convert: {
      maxImagePixels: 50_000_000,
      maxImageSide: 16_384,
      docxCloseWorkerChars: 0,
      docxMaxChars: 4_000_000,
    },
  };
}

function createEngineContext(): EngineContext {
  return {
    bus: {
      on: () => () => undefined,
      once: () => () => undefined,
      off: () => undefined,
      emit: () => undefined,
      emitAsync: () => Promise.resolve(),
    },
    logger: {
      debug: () => undefined,
      info: () => undefined,
      warn: () => undefined,
      error: () => undefined,
    },
    cache: {
      get: () => undefined,
      set: () => undefined,
      delete: () => undefined,
      clear: () => undefined,
      size: 0,
      bytes: 0,
    },
    abortSignal: new AbortController().signal,
    config: createEngineConfig(),
  };
}

describe("export-engine — security", () => {
  let exportBuffer: ArrayBuffer;
  let reloaded: PDFDocument;

  beforeAll(async () => {
    const engine = new ExportEngine();
    const ctx = createEngineContext();
    await engine.init(ctx);

    const options: ExportOptions = {
      imageFormat: "png",
      jpegQuality: 0.85,
      dpi: 150,
      includeOriginalMetadata: false,
      filename: "anonimizado.pdf",
      includeMarkerLegend: false,
      output: "pdf-image",
      pdfA: false,
    };

    const input: ExportEngineInput = {
      documentId: "doc-security",
      document: buildSensitiveDocument(),
      groups: buildSensitiveGroups(),
      rules: [],
      options,
      renderPageProvider: createRealRenderPageProvider(),
      userTypes: [],
    };

    const result = await engine.export(input, ctx);
    exportBuffer = result.buffer;
    // updateMetadata: false — evita que la propia carga pise producer/creator
    // con los defaults de pdf-lib (pdf-lib resetea Producer/ModificationDate
    // en el constructor de PDFDocument.load/create salvo que se lo desactive).
    reloaded = await PDFDocument.load(exportBuffer, { updateMetadata: false });
  });

  it("no original text recoverable in export", async () => {
    // Recarga y reserializa SIN compresión de object streams: la salida real
    // de Export usa useObjectStreams:true (spec §12), lo que comprime la
    // mayoría de los objetos y haría un grep binario directo poco confiable
    // (falsos negativos). Reserializar sin comprimir expone el texto plano
    // de cualquier string embebida para una búsqueda honesta.
    const uncompressed = await reloaded.save({ useObjectStreams: false });
    const asText = Buffer.from(uncompressed).toString("latin1");

    expect(asText).not.toContain(SENSITIVE_NAME);
    expect(asText).not.toContain(SENSITIVE_DNI);
    expect(asText).not.toContain(ORIGINAL_TITLE);
  });

  it("export metadata has no author/creator/title from original", () => {
    expect(reloaded.getTitle()).toBeUndefined();
    expect(reloaded.getAuthor()).toBeUndefined();
    expect(reloaded.getTitle()).not.toBe(ORIGINAL_TITLE);
    expect(reloaded.getProducer()).toBe("Anonly");
    expect(reloaded.getCreator()).toBe("Anonly");
  });

  it("export has no XMP from original", () => {
    const metadataEntry = reloaded.catalog.lookup(PDFName.of("Metadata"));
    expect(metadataEntry).toBeUndefined();
  });

  it("export has no text layer", () => {
    const pages = reloaded.getPages();
    expect(pages.length).toBeGreaterThan(0);
    for (const page of pages) {
      const resources = page.node.Resources();
      const fontEntry = resources?.lookup(PDFName.of("Font"));
      const fontDict = fontEntry instanceof PDFDict ? fontEntry : undefined;
      // O no hay dict de Font, o está vacío (pdf-lib crea uno vacío como
      // efecto colateral de normalizedEntries() al dibujar la imagen). Ninguno
      // de los dos casos permite extraer texto: sin una entrada de fuente
      // real, no hay operador Tj/TJ válido posible.
      expect(fontDict === undefined || fontDict.keys().length === 0).toBe(true);
    }
  });
});

// ADR-059 (Hito 10.5, PR 8) — mismo criterio y mismo dataset que arriba,
// corridos específicamente sobre el camino CON leyenda activa
// (`includeMarkerLegend: true`). `buildSensitiveGroups()` ya son `enabled` +
// `placeholder` (DNI y Person), así que producen dos filas de leyenda.
describe("export-engine — security (leyenda de marcadores, ADR-059)", () => {
  let legendExportBuffer: ArrayBuffer;
  let legendReloaded: PDFDocument;

  beforeAll(async () => {
    const engine = new ExportEngine();
    const ctx = createEngineContext();
    await engine.init(ctx);

    const options: ExportOptions = {
      imageFormat: "png",
      jpegQuality: 0.85,
      dpi: 150,
      includeOriginalMetadata: false,
      filename: "anonimizado.pdf",
      includeMarkerLegend: true,
      output: "pdf-image",
      pdfA: false,
    };

    const input: ExportEngineInput = {
      documentId: "doc-security-legend",
      document: buildSensitiveDocument(),
      groups: buildSensitiveGroups(),
      rules: [],
      options,
      renderPageProvider: createRealRenderPageProvider(),
      userTypes: [],
    };

    const result = await engine.export(input, ctx);
    legendExportBuffer = result.buffer;
    legendReloaded = await PDFDocument.load(legendExportBuffer, { updateMetadata: false });
  });

  it("has document.pageCount + 1 pages (ADR-059 §6)", () => {
    expect(legendReloaded.getPageCount()).toBe(buildSensitiveDocument().pageCount + 1);
  });

  it("export buffer with legend contains no canonicalValue nor originalValue", async () => {
    // Mismo criterio que "no original text recoverable in export": reserializa
    // sin useObjectStreams para exponer el texto plano de cualquier string
    // embebida, esta vez sobre el buffer que incluye la página de leyenda.
    const uncompressed = await legendReloaded.save({ useObjectStreams: false });
    const asText = Buffer.from(uncompressed).toString("latin1");

    expect(asText).not.toContain(SENSITIVE_NAME);
    expect(asText).not.toContain(SENSITIVE_DNI);
    expect(asText).not.toContain(ORIGINAL_TITLE);
  });

  it("no page of the export contains text objects", () => {
    // ADR-059 §4: la leyenda se rasteriza como cualquier otra página -- "el
    // export es 100% imagen" deja de ser una convención y pasa a ser esta
    // aserción de CI, incluida la página de leyenda.
    const pages = legendReloaded.getPages();
    expect(pages.length).toBeGreaterThan(0);
    for (const page of pages) {
      const resources = page.node.Resources();
      const fontEntry = resources?.lookup(PDFName.of("Font"));
      const fontDict = fontEntry instanceof PDFDict ? fontEntry : undefined;
      expect(fontDict === undefined || fontDict.keys().length === 0).toBe(true);
    }
  });
});

// ADR-243 §10.1, caso 52 de Export_Engine.md §13 — el mismo criterio que el PDF con leyenda,
// sobre la salida `docx`: ni el `canonicalValue` ni el `originalValue` de ningún grupo quedan en
// ninguna parte del .docx descomprimido, hoja de referencia incluida. Datos inventados.
describe("export-engine — security (Word limpio con hoja de referencia, ADR-243 §10.1)", () => {
  const XML_HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
  const W_NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
  const enc = new TextEncoder();
  const NAME = "Ximena Quiroga";
  const DNI = "12345678";
  const TEXT = `Ficha de ${NAME} con DNI ${DNI} y cierre`;

  async function buildCleanPackage(): Promise<{
    cleanPackage: ArrayBuffer;
    alignment: ArrayBuffer;
    words: Document["pages"][number]["words"];
  }> {
    const original = await writeZip([
      {
        name: "[Content_Types].xml",
        data: enc.encode(
          `${XML_HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`,
        ),
      },
      {
        name: "_rels/.rels",
        data: enc.encode(
          `${XML_HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`,
        ),
      },
      {
        name: "word/document.xml",
        data: enc.encode(
          `${XML_HEAD}<w:document ${W_NS}><w:body><w:p><w:r><w:t>${TEXT}</w:t></w:r></w:p><w:sectPr><w:pgSz w:w="11906" w:h="16838"/></w:sectPr></w:body></w:document>`,
        ),
      },
    ]);
    const cleaned = await cleanDocx(original, {
      recode: () => Promise.reject(new Error("sin imágenes")),
    });
    const words = TEXT.split(" ").map((text, i) => ({
      text,
      bbox: { x: 10 + i * 40, y: 10, width: 35, height: 10 },
      pageIndex: 0,
      confidence: 1,
      source: "pdf" as const,
    }));
    const aligned = await alignDocx(cleaned.package, [words]);
    return {
      cleanPackage: cleaned.package,
      alignment: encodeAlignment(aligned.alignment),
      words,
    };
  }

  function groupOf(
    id: string,
    type: EntityType,
    value: string,
    bbox: { x: number; y: number; width: number; height: number },
    replacementValue: string,
  ): EntityGroup {
    return {
      id,
      type,
      canonicalValue: value,
      members: [
        { occurrenceId: `${id}-o`, value, pageIndex: 0, bbox, source: DetectionSource.Regex },
      ],
      replacementMode: ReplacementMode.Placeholder,
      replacementValue,
      indexInType: 1,
      enabled: true,
      aliases: [],
      replacementValueUserSet: false,
      needsReview: false,
      replacementPreviews: {
        placeholder: replacementValue,
        mask: "",
        synthetic: "",
        initials: "",
        placeholderLadder: [replacementValue],
      },
      createdAt: 0,
      updatedAt: 0,
    };
  }

  it("clean Word with legend contains no canonicalValue nor originalValue", async () => {
    const word = await buildCleanPackage();
    const groups = [
      groupOf(
        "g-person",
        EntityType.Person,
        NAME,
        { x: 90, y: 10, width: 75, height: 10 },
        "[PERSONA-01]",
      ),
      groupOf("g-dni", EntityType.DNI, DNI, { x: 250, y: 10, width: 35, height: 10 }, "[DNI-01]"),
    ];
    const engine = new ExportEngine();
    const ctx = createEngineContext();
    await engine.init(ctx);
    const noImages = (): Promise<never> => Promise.reject(new Error("sin imágenes en este Word"));
    const result = await engine.export(
      {
        documentId: "doc-security-docx-legend",
        document: {
          id: "doc-security-docx-legend",
          name: "ficha.docx",
          pageCount: 1,
          pages: [
            {
              index: 0,
              width: 595,
              height: 842,
              words: word.words,
              text: TEXT,
              requiresOCR: false,
              ocrCompleted: false,
            },
          ],
          metadata: { encrypted: false, hasForms: false },
          sourceKind: "text",
          sourceFormat: "docx",
          importedAt: 0,
        },
        groups,
        rules: [],
        options: {
          imageFormat: "png",
          jpegQuality: 0.85,
          dpi: 150,
          includeOriginalMetadata: false,
          filename: "anonimizado.docx",
          includeMarkerLegend: true,
          output: "docx",
          pdfA: false,
        },
        renderPageProvider: {
          renderFull: noImages,
          renderLegend: noImages,
          coverImagePart: noImages,
          renderFullWithText: noImages,
        },
        userTypes: [],
        docx: { cleanPackage: word.cleanPackage, alignment: word.alignment },
      },
      ctx,
    );

    // Todas las partes del .docx descomprimido, no solo los bytes crudos del zip.
    const parts = await readZip(result.buffer);
    const decoded = parts.map((part) => ({
      name: part.name,
      body: new TextDecoder().decode(part.data),
    }));
    const document = decoded.find((part) => part.name === "word/document.xml")?.body ?? "";
    // La hoja de referencia está: sin ella el test no probaría el camino con leyenda.
    expect(document).toContain("Referencia de marcadores");
    expect(document).toContain("<w:tbl>");
    expect(document).toContain("[PERSONA-01]");
    expect(document).toContain("[DNI-01]");

    const forbidden = groups.flatMap((group) => [
      group.canonicalValue,
      ...group.members.map((member) => member.value),
    ]);
    for (const part of decoded) {
      for (const value of [...forbidden, "Quiroga", "Ximena"]) {
        expect(part.body, `${part.name} lleva un valor original`).not.toContain(value);
      }
    }
    expect(decoded.some((part) => part.name.startsWith("docProps/"))).toBe(false);
  });
});

// ADR-246 §6 — el XMP de PDF/A se escribe de cero: solo campos de la app.
describe("export-engine — security (PDF/A, ADR-246)", () => {
  // Cadenas centinela en todo lo que el `Document` de entrada podría filtrar.
  const SENTINEL_TITLE = "CENTINELA-TITULO-7f3a";
  const SENTINEL_PRODUCER = "CENTINELA-PRODUCTOR-9c1d";
  const SENTINEL_NAME = "CENTINELA-NOMBRE-2b8e.pdf";

  it("el XMP de PDF/A tiene solo campos de la app", async () => {
    const document: Document = {
      ...buildSensitiveDocument(),
      name: SENTINEL_NAME,
      metadata: {
        title: SENTINEL_TITLE,
        producer: SENTINEL_PRODUCER,
        creationTool: SENTINEL_PRODUCER,
        pdfVersion: "1.7",
        encrypted: false,
        hasForms: false,
      },
    };
    const engine = new ExportEngine();
    const ctx = createEngineContext();
    await engine.init(ctx);
    const result = await engine.export(
      {
        documentId: "doc-security-pdfa",
        document,
        groups: buildSensitiveGroups(),
        rules: [],
        options: {
          imageFormat: "png",
          jpegQuality: 0.85,
          dpi: 150,
          includeOriginalMetadata: false,
          filename: "anonimizado.pdf",
          includeMarkerLegend: false,
          output: "pdf-image",
          pdfA: true,
        },
        renderPageProvider: createRealRenderPageProvider(),
        userTypes: [],
      },
      ctx,
    );

    const reloaded = await PDFDocument.load(result.buffer, { updateMetadata: false });
    const metadata = reloaded.catalog.lookup(PDFName.of("Metadata"));
    expect(metadata).toBeInstanceOf(PDFRawStream);
    const xmp = new TextDecoder("utf-8").decode((metadata as PDFRawStream).contents);

    // Solo los campos de ADR-246 §4: sin `dc:title` porque no llegó `options.title`.
    const fields = new Set(
      [...xmp.matchAll(/<((?:dc|xmp|pdf|pdfaid|xmpMM):[A-Za-z]+)[\s>]/g)].map((m) => m[1]),
    );
    const allowed = new Set([
      "dc:format",
      "xmp:CreatorTool",
      "xmp:CreateDate",
      "xmp:ModifyDate",
      "xmp:MetadataDate",
      "pdf:Producer",
      "pdfaid:part",
      "pdfaid:conformance",
    ]);
    for (const field of fields) expect(allowed.has(field ?? ""), String(field)).toBe(true);
    expect(fields.has("dc:title")).toBe(false);
    expect(xmp).toMatch(/pdfaid:part[^>]*>2</);
    expect(xmp).toMatch(/pdfaid:conformance[^>]*>B</);
    expect(xmp).toContain("Anonly");

    // Ninguna centinela, ni el texto sensible, aparece en el archivo entero (ya descomprimido).
    const uncompressed = Buffer.from(await reloaded.save({ useObjectStreams: false })).toString(
      "latin1",
    );
    for (const forbidden of [
      SENTINEL_TITLE,
      SENTINEL_PRODUCER,
      SENTINEL_NAME,
      SENSITIVE_NAME,
      SENSITIVE_DNI,
    ]) {
      expect(uncompressed).not.toContain(forbidden);
      expect(xmp).not.toContain(forbidden);
    }
  });
});
