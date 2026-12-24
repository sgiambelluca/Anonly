/** Paquetes OOXML sintéticos para probar el conversor real, sin una instalación de Office. */
import { writeZip, type ZipEntry } from "../../packages/anonymization-core/ooxml/src/index.js";

const NS = "http://schemas.openxmlformats.org";
const R = NS + "/officeDocument/2006/relationships";
const MIME = "application/vnd.openxmlformats-officedocument.";
const enc = new TextEncoder();

export const officeMime = {
  docx: MIME + "wordprocessingml.document",
  xlsx: MIME + "spreadsheetml.sheet",
  pptx: MIME + "presentationml.presentation",
};
export const DNI = "34.567.891";
export const LINE = "Registro de prueba DNI " + DNI;

function xml(name: string, text: string): ZipEntry {
  return { name, data: enc.encode('<?xml version="1.0" encoding="UTF-8"?>' + text) };
}

function relationships(name: string, links: ReadonlyArray<readonly [string, string]>): ZipEntry {
  return xml(
    name,
    `<Relationships xmlns="${NS}/package/2006/relationships">${links
      .map(
        ([kind, target], i) =>
          `<Relationship Id="rId${i + 1}" Type="${R}/${kind}" Target="${target}"/>`,
      )
      .join("")}</Relationships>`,
  );
}

function pack(
  kind: keyof typeof officeMime,
  main: ZipEntry,
  parts: readonly ZipEntry[],
  extra = "",
): Promise<ArrayBuffer> {
  return writeZip([
    xml(
      "[Content_Types].xml",
      `<Types xmlns="${NS}/package/2006/content-types">
    <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
    <Default Extension="xml" ContentType="application/xml"/>
    <Override PartName="/${main.name}" ContentType="${officeMime[kind]}.main+xml"/>${extra}</Types>`,
    ),
    relationships("_rels/.rels", [["officeDocument", main.name]]),
    main,
    ...parts,
  ]);
}

/** Solo texto sintético sin caracteres reservados de XML. Un salto explícito por página. */
export function wordFile(
  paragraphs: readonly string[] = [LINE],
  images: readonly Uint8Array[] = [],
): Promise<ArrayBuffer> {
  const body = paragraphs
    .map((text, i) => {
      const picture =
        images[i] === undefined
          ? ""
          : `<w:drawing><wp:inline>
    <wp:extent cx="4572000" cy="3048000"/><wp:docPr id="${i + 1}" name="Figura"/>
    <a:graphic><a:graphicData uri="${NS}/drawingml/2006/picture">
    <pic:pic><pic:nvPicPr><pic:cNvPr id="${i + 1}" name="Figura"/><pic:cNvPicPr/></pic:nvPicPr>
    <pic:blipFill><a:blip r:embed="rId${i + 1}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>
    <pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="4572000" cy="3048000"/></a:xfrm>
    <a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic>
    </a:graphicData></a:graphic></wp:inline></w:drawing>`;
      return `<w:p><w:pPr>${i === 0 ? "" : "<w:pageBreakBefore/>"}</w:pPr><w:r>
    <w:rPr><w:sz w:val="${paragraphs.length === 1 ? 32 : 18}"/></w:rPr><w:t>${text}</w:t>${picture}</w:r></w:p>`;
    })
    .join("");
  return pack(
    "docx",
    xml(
      "word/document.xml",
      `<w:document xmlns:w="${NS}/wordprocessingml/2006/main" xmlns:r="${R}"
    xmlns:wp="${NS}/drawingml/2006/wordprocessingDrawing" xmlns:pic="${NS}/drawingml/2006/picture" xmlns:a="${NS}/drawingml/2006/main">
    <w:body>${body}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/>
    <w:pgMar w:top="720" w:bottom="720" w:left="720" w:right="720"/></w:sectPr></w:body></w:document>`,
    ),
    [
      relationships(
        "word/_rels/document.xml.rels",
        images.map((_, i) => ["image", `media/${i}.jpg`]),
      ),
      ...images.map((data, i) => ({ name: `word/media/${i}.jpg`, data })),
    ],
    '<Default Extension="jpg" ContentType="image/jpeg"/>',
  );
}

/** Un Word con una foto a hoja completa detrás y dos marcas escritas encima, que la parten en tercios. */
export function stampedPhotoWordFile(photo: Uint8Array): Promise<ArrayBuffer> {
  const size = 'cx="7560310" cy="10692130"';
  const picture = `<w:drawing><wp:anchor behindDoc="1" distT="0" distB="0" distL="0" distR="0" simplePos="0"
    relativeHeight="1" locked="0" layoutInCell="1" allowOverlap="1"><wp:simplePos x="0" y="0"/>
    <wp:positionH relativeFrom="page"><wp:posOffset>0</wp:posOffset></wp:positionH>
    <wp:positionV relativeFrom="page"><wp:posOffset>0</wp:posOffset></wp:positionV>
    <wp:extent ${size}/><wp:wrapNone/><wp:docPr id="1" name="Foto"/>
    <a:graphic><a:graphicData uri="${NS}/drawingml/2006/picture">
    <pic:pic><pic:nvPicPr><pic:cNvPr id="1" name="Foto"/><pic:cNvPicPr/></pic:nvPicPr>
    <pic:blipFill><a:blip r:embed="rId1"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>
    <pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext ${size}/></a:xfrm>
    <a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic>
    </a:graphicData></a:graphic></wp:anchor></w:drawing>`;
  const mark = (drawing: string): string =>
    `<w:p><w:pPr><w:spacing w:before="4200"/><w:jc w:val="center"/></w:pPr><w:r>
    <w:rPr><w:color w:val="C0C0C0"/><w:sz w:val="144"/></w:rPr>${drawing}<w:t>BORRADOR</w:t></w:r></w:p>`;
  return pack(
    "docx",
    xml(
      "word/document.xml",
      `<w:document xmlns:w="${NS}/wordprocessingml/2006/main" xmlns:r="${R}"
    xmlns:wp="${NS}/drawingml/2006/wordprocessingDrawing" xmlns:pic="${NS}/drawingml/2006/picture" xmlns:a="${NS}/drawingml/2006/main">
    <w:body><w:p/>${mark(picture)}${mark("")}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/>
    <w:pgMar w:top="720" w:bottom="720" w:left="720" w:right="720"/></w:sectPr></w:body></w:document>`,
    ),
    [
      relationships("word/_rels/document.xml.rels", [["image", "media/0.jpg"]]),
      { name: "word/media/0.jpg", data: photo },
    ],
    '<Default Extension="jpg" ContentType="image/jpeg"/>',
  );
}

/** Un Word con un cambio agregado, otro borrado y un comentario, los tres sin resolver. */
export function reviewedWordFile(): Promise<ArrayBuffer> {
  const ns = `xmlns:w="${NS}/wordprocessingml/2006/main"`;
  const by = 'w:author="Prueba" w:date="2026-01-01T00:00:00Z"';
  return pack(
    "docx",
    xml(
      "word/document.xml",
      `<w:document ${ns}><w:body><w:p>
    <w:commentRangeStart w:id="1"/><w:r><w:t xml:space="preserve">Texto fijo </w:t></w:r><w:commentRangeEnd w:id="1"/>
    <w:r><w:commentReference w:id="1"/></w:r>
    <w:ins w:id="2" ${by}><w:r><w:t xml:space="preserve">AGREGADO </w:t></w:r></w:ins>
    <w:del w:id="3" ${by}><w:r><w:delText>BORRADO</w:delText></w:r></w:del></w:p>
    <w:sectPr><w:pgSz w:w="11906" w:h="16838"/></w:sectPr></w:body></w:document>`,
    ),
    [
      relationships("word/_rels/document.xml.rels", [["comments", "comments.xml"]]),
      xml(
        "word/comments.xml",
        `<w:comments ${ns}><w:comment w:id="1" ${by}><w:p><w:r><w:t>COMENTARIO</w:t></w:r></w:p></w:comment></w:comments>`,
      ),
    ],
    `<Override PartName="/word/comments.xml" ContentType="${MIME}wordprocessingml.comments+xml"/>`,
  );
}

/** Con más de una columna, la hoja no entra en el ancho de una página. */
export function excelFile(columns = 1): Promise<ArrayBuffer> {
  const ns = NS + "/spreadsheetml/2006/main";
  return pack(
    "xlsx",
    xml(
      "xl/workbook.xml",
      `<workbook xmlns="${ns}" xmlns:r="${R}"><sheets><sheet name="Prueba" sheetId="1" r:id="rId1"/></sheets></workbook>`,
    ),
    [
      relationships("xl/_rels/workbook.xml.rels", [["worksheet", "worksheets/sheet1.xml"]]),
      xml(
        "xl/worksheets/sheet1.xml",
        `<worksheet xmlns="${ns}"><cols><col min="1" max="${columns}" width="52" customWidth="1"/></cols>
    <sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>${LINE}</t></is></c>${Array.from(
      { length: columns - 1 },
      (_, i) =>
        `<c r="${String.fromCharCode(66 + i)}1" t="inlineStr"><is><t>Columna ${i + 2}</t></is></c>`,
    ).join("")}</row></sheetData></worksheet>`,
      ),
    ],
    `<Override PartName="/xl/worksheets/sheet1.xml" ContentType="${MIME}spreadsheetml.worksheet+xml"/>`,
  );
}

export function powerPointFile(): Promise<ArrayBuffer> {
  const ns = NS + "/presentationml/2006/main";
  return pack(
    "pptx",
    xml(
      "ppt/presentation.xml",
      `<p:presentation xmlns:p="${ns}" xmlns:r="${R}">
    <p:sldIdLst><p:sldId id="256" r:id="rId1"/></p:sldIdLst><p:sldSz cx="9144000" cy="6858000"/>
    <p:notesSz cx="6858000" cy="9144000"/></p:presentation>`,
    ),
    [
      relationships("ppt/_rels/presentation.xml.rels", [["slide", "slides/slide1.xml"]]),
      xml(
        "ppt/slides/slide1.xml",
        `<p:sld xmlns:p="${ns}" xmlns:a="${NS}/drawingml/2006/main">
    <p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>
    <p:sp><p:nvSpPr><p:cNvPr id="2" name="Texto"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr>
    <p:spPr><a:xfrm><a:off x="640000" y="800000"/><a:ext cx="8000000" cy="1600000"/></a:xfrm>
    <a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr>
    <p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:rPr sz="2100"/><a:t>${LINE}</a:t></a:r></a:p></p:txBody>
    </p:sp></p:spTree></p:cSld></p:sld>`,
      ),
    ],
    `<Override PartName="/ppt/slides/slide1.xml" ContentType="${MIME}presentationml.slide+xml"/>`,
  );
}
