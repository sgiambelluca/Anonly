/**
 * Medición de memoria del Word limpio (ADR-243 §11, `Plan_1.2.md` §8): el pico
 * de la alineación y del paquete limpio con el PDF intermedio, para confirmar o
 * bajar `docxCloseWorkerChars` y `docxMaxChars`.
 *
 * Corre en Node, sin LibreOffice y sin Electron (no hay PDF real): las palabras
 * de las páginas se arman del propio texto del paquete, y el PDF intermedio se
 * reserva como un buffer del tamaño que ocuparía (las imágenes del paquete más
 * unos 20 KB por página). Es una cota del trabajo de `@anonly/ooxml`, no del
 * Worker completo: a esto se le suman los ~600 MB de LibreOffice mientras viva
 * (ADR-243 §3), que `docxCloseWorkerChars` evita.
 *
 * Cada escenario corre en su propio proceso, porque el RSS máximo es monótono.
 *
 *   tsx tests/perf/docx-memory.ts --all            sintéticos (texto y muchas imágenes)
 *   tsx tests/perf/docx-memory.ts --scenario text --chars 4000000
 *   tsx tests/perf/docx-memory.ts --scenario images --images 400
 *   ANONLY_REAL_DOC_1=<ruta> tsx tests/perf/docx-memory.ts --real
 *
 * Los documentos reales entran SOLO por variables de entorno
 * `ANONLY_REAL_DOC_*`. El informe lleva solo IDs neutros, el hash corto del
 * contenido y agregados: nunca rutas, nombres ni texto.
 */

import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import {
  alignDocx,
  cleanDocx,
  planDocxReplacements,
  verifyCleanDocx,
  writeCleanDocx,
  writeZip,
  readZip,
  type ImageRecoder,
} from "../../packages/anonymization-core/ooxml/src/index.js";

const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const W =
  'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"';
const enc = new TextEncoder();
const MB = 1024 * 1024;

function rssMb(): number {
  return process.resourceUsage().maxRSS / 1024;
}

function pngWithPayload(bytes: number, seed: number): Uint8Array {
  const chunk = (type: string, body: Uint8Array): Uint8Array => {
    const out = new Uint8Array(12 + body.length);
    new DataView(out.buffer).setUint32(0, body.length);
    out.set(enc.encode(type), 4);
    out.set(body, 8);
    return out;
  };
  const ihdr = new Uint8Array(13);
  new DataView(ihdr.buffer).setUint32(0, 400);
  new DataView(ihdr.buffer).setUint32(4, 300);
  ihdr.set([8, 2, 0, 0, 0], 8);
  const payload = new Uint8Array(bytes);
  let x = seed + 1;
  for (let i = 0; i < bytes; i += 1) {
    x = (Math.imul(x, 1664525) + 1013904223) >>> 0;
    payload[i] = x >>> 24;
  }
  const parts = [
    Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", payload),
    chunk("IEND", new Uint8Array(0)),
  ];
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

const WORDS = [
  "contrato",
  "servicio",
  "cliente",
  "entrega",
  "pago",
  "factura",
  "plazo",
  "garantia",
  "producto",
  "oficina",
  "derecho",
  "acuerdo",
];

async function buildSynthetic(scenario: "text" | "images", size: number): Promise<ArrayBuffer> {
  const paragraphs: string[] = [];
  const media: { name: string; data: Uint8Array }[] = [];
  let rels = "";
  if (scenario === "text") {
    let chars = 0;
    let n = 0;
    while (chars < size) {
      const words: string[] = [];
      for (let i = 0; i < 40; i += 1)
        words.push(`${WORDS[(n + i * 7) % WORDS.length] ?? "x"}${(n * 31 + i) % 997}`);
      const text = words.join(" ");
      paragraphs.push(`<w:p><w:r><w:t xml:space="preserve">${text}</w:t></w:r></w:p>`);
      chars += text.length;
      n += 1;
    }
  } else {
    for (let i = 0; i < size; i += 1) {
      media.push({ name: `word/media/f${i}.png`, data: pngWithPayload(200_000, i) });
      rels += `<Relationship Id="rIdF${i}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/f${i}.png"/>`;
      paragraphs.push(
        `<w:p><w:r><w:t>Figura ${i} del informe de prueba</w:t></w:r><w:r><w:drawing><wp:inline><wp:docPr id="${i + 1}" name="f"/><a:graphic><a:graphicData><pic:pic><pic:blipFill><a:blip r:embed="rIdF${i}"/></pic:blipFill></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>`,
      );
    }
  }
  return writeZip([
    {
      name: "[Content_Types].xml",
      data: enc.encode(
        `${XML}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`,
      ),
    },
    {
      name: "_rels/.rels",
      data: enc.encode(
        `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`,
      ),
    },
    {
      name: "word/_rels/document.xml.rels",
      data: enc.encode(
        `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${rels}</Relationships>`,
      ),
    },
    {
      name: "word/document.xml",
      data: enc.encode(
        `${XML}<w:document ${W}><w:body>${paragraphs.join("")}</w:body></w:document>`,
      ),
    },
    ...media,
  ]);
}

/** Un recodificador que devuelve los mismos bytes: sin Chromium no se decodifica nada. */
const passthrough: ImageRecoder = {
  recode: (input) =>
    Promise.resolve({
      bytes: input.bytes,
      mime: input.mime === "image/jpeg" ? "image/jpeg" : "image/png",
    }),
};

interface Report {
  readonly id: string;
  readonly inputMb: number;
  readonly textChars: number;
  readonly cleanMs: number;
  readonly alignMs: number;
  readonly writeMs: number;
  readonly baselineRssMb: number;
  readonly rssAfterCleanMb: number;
  readonly rssAfterAlignMb: number;
  readonly rssAfterWriteMb: number;
  readonly alignPeakDeltaMb: number;
  readonly pdfReservedMb: number;
  readonly unseenPieces: number;
}

async function measure(id: string, original: ArrayBuffer): Promise<Report> {
  const baseline = rssMb();
  let t = performance.now();
  const cleaned = await cleanDocx(original, passthrough);
  const cleanMs = performance.now() - t;
  const rssClean = rssMb();
  // El PDF intermedio con sus imágenes sigue en memoria mientras se alinea.
  const entries = await readZip(cleaned.package);
  const imageBytes = entries
    .filter((e) => e.name.startsWith("word/media/"))
    .reduce((n, e) => n + e.data.length, 0);
  const pdfBytes = imageBytes + 20_000 * Math.max(1, Math.ceil(cleaned.textLength / 3000));
  const pdf = Buffer.alloc(pdfBytes, 1);
  const main = entries.find((e) => e.name === "word/document.xml");
  const text = Array.from(
    new TextDecoder().decode(main?.data).matchAll(/<w:t[^>]*>([^<]*)<\/w:t>/g),
    (m) => m[1] ?? "",
  ).join(" ");
  const tokens = text.split(/\s+/).filter((w) => w.length > 0);
  const pages: {
    text: string;
    bbox: { x: number; y: number; width: number; height: number };
    pageIndex: number;
    confidence: number;
    source: "pdf";
  }[][] = [];
  for (let i = 0; i < tokens.length; i += 500) {
    pages.push(
      tokens.slice(i, i + 500).map((w, k) => ({
        text: w,
        bbox: { x: 10 + (k % 40) * 12, y: 10 + Math.floor(k / 40) * 12, width: 11, height: 10 },
        pageIndex: pages.length,
        confidence: 1,
        source: "pdf" as const,
      })),
    );
  }
  t = performance.now();
  const aligned = await alignDocx(cleaned.package, pages);
  const alignMs = performance.now() - t;
  const rssAlign = rssMb();
  t = performance.now();
  const replacements = pages.slice(0, 50).map((words, p) => {
    const w = words[3];
    return {
      groupId: "g",
      occurrenceId: `o${p}`,
      pageIndex: p,
      bbox: w?.bbox ?? { x: 0, y: 0, width: 1, height: 1 },
      originalValue: w?.text ?? "x",
      replacementValue: "[X-01]",
      mode: "placeholder" as never,
    };
  });
  const plan = await planDocxReplacements({
    cleanPackage: cleaned.package,
    alignment: aligned.alignment,
    replacements,
    pages: pages.map((words, index) => ({
      index,
      width: 595,
      height: 842,
      words,
      text: "",
      requiresOCR: false,
      ocrCompleted: false,
    })),
  });
  const covered = new Map(
    plan.imageCovers.map((c) => [c.partName, { bytes: c.bytes, mime: "image/png" as const }]),
  );
  const docx =
    plan.unlocated.length === 0
      ? await writeCleanDocx({ cleanPackage: cleaned.package, plan, coveredImages: covered })
      : cleaned.package;
  await verifyCleanDocx(
    docx,
    replacements.map((r) => r.originalValue),
  );
  const writeMs = performance.now() - t;
  const rssWrite = rssMb();
  void pdf;
  return {
    id,
    inputMb: original.byteLength / MB,
    textChars: cleaned.textLength,
    cleanMs,
    alignMs,
    writeMs,
    baselineRssMb: baseline,
    rssAfterCleanMb: rssClean,
    rssAfterAlignMb: rssAlign,
    rssAfterWriteMb: rssWrite,
    alignPeakDeltaMb: rssAlign - rssClean,
    pdfReservedMb: pdfBytes / MB,
    unseenPieces: aligned.unseenPieces.length,
  };
}

function arg(name: string, fallback: number): number {
  const at = process.argv.indexOf(name);
  return at >= 0 ? Number(process.argv[at + 1]) : fallback;
}

async function main(): Promise<void> {
  const flag = (name: string): boolean => process.argv.includes(name);
  if (flag("--all")) {
    const self = fileURLToPath(import.meta.url);
    const runs: string[][] = [
      ["--scenario", "text", "--chars", "1000000"],
      ["--scenario", "text", "--chars", "4000000"],
      ["--scenario", "images", "--images", "400"],
    ];
    for (const extra of runs) {
      const child = spawnSync(process.execPath, ["--import", "tsx", self, ...extra], {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "inherit"],
      });
      process.stdout.write(child.stdout);
    }
    return;
  }
  if (flag("--real")) {
    const reports: Report[] = [];
    for (const [key, value] of Object.entries(process.env)) {
      if (!key.startsWith("ANONLY_REAL_DOC_") || value === undefined || value.length === 0)
        continue;
      const bytes = readFileSync(value);
      const original = bytes.buffer.slice(
        bytes.byteOffset,
        bytes.byteOffset + bytes.byteLength,
      ) as ArrayBuffer;
      const hash = createHash("sha256").update(bytes).digest("hex").slice(0, 12);
      reports.push(await measure(`REAL-${reports.length + 1}-${hash}`, original));
    }
    process.stdout.write(
      `${JSON.stringify({ kind: "real", count: reports.length, reports }, null, 2)}\n`,
    );
    return;
  }
  const scenario =
    process.argv[process.argv.indexOf("--scenario") + 1] === "images" ? "images" : "text";
  const size = scenario === "text" ? arg("--chars", 1_000_000) : arg("--images", 100);
  const original = await buildSynthetic(scenario, size);
  const report = await measure(`synthetic-${scenario}-${size}`, original);
  process.stdout.write(`${JSON.stringify(report)}\n`);
}

void main();
