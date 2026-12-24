/**
 * PDF sintéticos para las herramientas de «Convertir archivos» (ADR-257): con
 * páginas de distinto tamaño y giro, con formulario y firma, y cifrados. Se arman
 * con `@cantoo/pdf-lib` y datos inventados.
 */

import { PDFDocument, PDFString, degrees } from "@cantoo/pdf-lib";

export const PDF_PASSWORD = "clave-de-apertura";
export const PDF_OWNER_PASSWORD = "clave-de-permisos";

export interface PageSpec {
  readonly size: readonly [number, number];
  readonly rotation?: number;
}

export interface PdfSpec {
  readonly pages?: ReadonlyArray<PageSpec>;
  /** Un campo de texto y una firma firmada, con su sello. */
  readonly signature?: boolean;
  readonly encrypt?: {
    readonly userPassword: string;
    /** `false`: restringe la edición. */
    readonly modifying: boolean;
  };
}

function toBuffer(bytes: Uint8Array): ArrayBuffer {
  return bytes.slice().buffer;
}

function addSignedForm(doc: PDFDocument): void {
  const page = doc.getPage(0);
  const form = doc.getForm();
  const field = form.createTextField("nombre");
  field.setText("Persona Inventada");
  field.addToPage(page, { x: 10, y: 10, width: 180, height: 24 });

  const { context } = doc;
  const seal = context.register(
    context.flateStream("0 0 1 rg 0 0 50 20 re f", {
      Type: "XObject",
      Subtype: "Form",
      BBox: [0, 0, 50, 20],
    }),
  );
  const signature = context.register(
    context.obj({ Type: "Sig", Filter: "Adobe.PPKLite", Contents: PDFString.of("firma") }),
  );
  const widget = context.register(
    context.obj({
      Type: "Annot",
      Subtype: "Widget",
      FT: "Sig",
      T: PDFString.of("firma"),
      Rect: [100, 100, 150, 120],
      V: signature,
      AP: { N: seal },
      P: page.ref,
    }),
  );
  page.node.addAnnot(widget);
  form.acroForm.addField(widget);
}

export async function buildPdf(spec: PdfSpec = {}): Promise<ArrayBuffer> {
  const doc = await PDFDocument.create();
  for (const { size, rotation } of spec.pages ?? [{ size: [200, 300] as const }]) {
    const page = doc.addPage([size[0], size[1]]);
    if (rotation !== undefined) page.setRotation(degrees(rotation));
  }
  if (spec.signature === true) addSignedForm(doc);
  if (spec.encrypt !== undefined) {
    doc.encrypt({
      userPassword: spec.encrypt.userPassword,
      ownerPassword: PDF_OWNER_PASSWORD,
      permissions: { modifying: spec.encrypt.modifying },
    });
  }
  return toBuffer(await doc.save());
}
