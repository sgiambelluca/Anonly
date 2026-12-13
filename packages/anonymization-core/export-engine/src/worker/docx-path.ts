/**
 * El camino del Word limpio dentro del ExportWorker (`core/Export_Engine.md`
 * §10.1, ADR-243 §5 y §6): dos operaciones bajo `jobType: "export-page"`, sin
 * `WorkerJobType` nuevo. `plan-docx` ubica los reemplazos y retiene el plan por
 * `documentId`, como el ensamblador retiene el `PDFDocument`; `write-docx`
 * escribe, verifica, devuelve el Word y limpia el estado.
 */

import {
  decodeAlignment,
  planDocxReplacements,
  verifyCleanDocx,
  writeCleanDocx,
  type DocxReplacementPlan,
} from "@anonly/ooxml";
import type {
  BoundingBox,
  MarkerLegendRow,
  Page,
  Replacement,
  ReplacementMode,
} from "@anonly/shared";

export interface DocxPlanPayload {
  readonly op: "plan-docx";
  readonly documentId: string;
  readonly cleanPackage: ArrayBuffer;
  readonly alignment: ArrayBuffer;
  readonly pages: ReadonlyArray<Page>;
  readonly replacements: ReadonlyArray<Replacement>;
  readonly coveredPages: ReadonlyArray<number>;
}

export interface DocxCoverRequest {
  readonly partName: string;
  readonly mime: string;
  readonly bytes: ArrayBuffer;
  readonly covers: ReadonlyArray<{
    readonly bbox: BoundingBox;
    readonly replacementValue: string;
    readonly mode: ReplacementMode;
  }>;
}

export interface DocxPlanResult {
  readonly unlocated: ReadonlyArray<{ readonly pageIndex: number; readonly bbox: BoundingBox }>;
  readonly imageCovers: ReadonlyArray<DocxCoverRequest>;
}

export interface DocxWritePayload {
  readonly op: "write-docx";
  readonly documentId: string;
  readonly coveredImages: ReadonlyArray<{
    readonly partName: string;
    readonly bytes: ArrayBuffer;
    readonly mime: "image/png" | "image/jpeg";
  }>;
  readonly legendRows: ReadonlyArray<MarkerLegendRow>;
}

export type DocxWriteResult =
  | { readonly ok: true; readonly buffer: ArrayBuffer }
  | { readonly ok: false; readonly check: "value" | "part" | "structure" };

interface Retained {
  readonly documentId: string;
  readonly cleanPackage: ArrayBuffer;
  readonly plan: DocxReplacementPlan;
}

let retained: Retained | undefined;

export function isDocxPayload(payload: unknown): payload is DocxPlanPayload | DocxWritePayload {
  if (typeof payload !== "object" || payload === null || !("op" in payload)) return false;
  const op = (payload as { readonly op: unknown }).op;
  return op === "plan-docx" || op === "write-docx";
}

export function discardDocxState(): void {
  retained = undefined;
}

function toBuffer(bytes: Uint8Array): ArrayBuffer {
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}

export async function planDocx(payload: DocxPlanPayload): Promise<DocxPlanResult> {
  const plan = await planDocxReplacements({
    cleanPackage: payload.cleanPackage,
    alignment: decodeAlignment(payload.alignment),
    pages: payload.pages,
    replacements: payload.replacements,
    coveredPages: payload.coveredPages,
  });
  retained = { documentId: payload.documentId, cleanPackage: payload.cleanPackage, plan };
  return {
    unlocated: plan.unlocated,
    imageCovers: plan.imageCovers.map((cover) => ({
      partName: cover.partName,
      mime: cover.mime,
      bytes: toBuffer(cover.bytes),
      covers: cover.covers,
    })),
  };
}

export async function writeDocx(payload: DocxWritePayload): Promise<DocxWriteResult> {
  const state = retained;
  retained = undefined;
  if (state === undefined || state.documentId !== payload.documentId) {
    throw new Error("No hay un plan del Word limpio para este documento.");
  }
  const coveredImages = new Map(
    payload.coveredImages.map((image) => [
      image.partName,
      { bytes: new Uint8Array(image.bytes), mime: image.mime },
    ]),
  );
  const docx = await writeCleanDocx({
    cleanPackage: state.cleanPackage,
    plan: state.plan,
    coveredImages,
    legendRows: payload.legendRows,
  });
  const originals = [...new Set(state.plan.textPlan.values.map((value) => value.original))];
  const verdict = await verifyCleanDocx(docx, originals);
  return verdict.ok ? { ok: true, buffer: docx } : { ok: false, check: verdict.check };
}
