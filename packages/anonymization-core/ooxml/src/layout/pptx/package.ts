/** Las partes fijas del `.pptx`: el mínimo que abre PowerPoint (§6.9.5). Sin autor ni fecha. */

import type { ZipEntry } from "../../zip.js";
import { entry } from "../docx/package.js";
import { XML_HEADER } from "../docx/xml.js";

const DML = "http://schemas.openxmlformats.org/drawingml/2006/main";
const RELS = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const PML = "http://schemas.openxmlformats.org/presentationml/2006/main";
const PRESENTATION = "application/vnd.openxmlformats-officedocument.presentationml";

export const NAMESPACES = `xmlns:a="${DML}" xmlns:r="${RELS}" xmlns:p="${PML}"`;

export const CONTENT_TYPE = {
  presentation: `${PRESENTATION}.presentation.main+xml`,
  slideMaster: `${PRESENTATION}.slideMaster+xml`,
  slideLayout: `${PRESENTATION}.slideLayout+xml`,
  slide: `${PRESENTATION}.slide+xml`,
  theme: "application/vnd.openxmlformats-officedocument.theme+xml",
} as const;

export const MASTER = "ppt/slideMasters/slideMaster1.xml";
export const LAYOUT = "ppt/slideLayouts/slideLayout1.xml";
export const THEME = "ppt/theme/theme1.xml";

function relationships(name: string, items: ReadonlyArray<readonly [string, string]>): ZipEntry {
  const xml = items
    .map(
      ([type, target], i) =>
        `<Relationship Id="rId${i + 1}" Type="${RELS}/${type}" Target="${target}"/>`,
    )
    .join("");
  return entry(
    name,
    `${XML_HEADER}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${xml}</Relationships>`,
  );
}

export const EMPTY_TREE =
  '<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>';

/** La presentación, con las diapositivas en orden. `width` y `height`, en unidades del dibujo. */
export function presentation(slides: number, width: number, height: number): ZipEntry[] {
  const ids = Array.from(
    { length: slides },
    (_, i) => `<p:sldId id="${256 + i}" r:id="rId${i + 3}"/>`,
  ).join("");
  return [
    entry(
      "ppt/presentation.xml",
      `${XML_HEADER}<p:presentation ${NAMESPACES}>` +
        '<p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst>' +
        `<p:sldIdLst>${ids}</p:sldIdLst>` +
        `<p:sldSz cx="${width}" cy="${height}"/><p:notesSz cx="6858000" cy="9144000"/></p:presentation>`,
    ),
    relationships("ppt/_rels/presentation.xml.rels", [
      ["slideMaster", "slideMasters/slideMaster1.xml"],
      ["theme", "theme/theme1.xml"],
      ...Array.from({ length: slides }, (_, i) => ["slide", `slides/slide${i + 1}.xml`] as const),
    ]),
  ];
}

function master(): ZipEntry[] {
  const map = [
    'bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2"',
    'accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4"',
    'accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"',
  ].join(" ");
  return [
    entry(
      MASTER,
      `${XML_HEADER}<p:sldMaster ${NAMESPACES}><p:cSld>` +
        '<p:bg><p:bgRef idx="1001"><a:schemeClr val="bg1"/></p:bgRef></p:bg>' +
        `<p:spTree>${EMPTY_TREE}</p:spTree></p:cSld><p:clrMap ${map}/>` +
        '<p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst></p:sldMaster>',
    ),
    relationships("ppt/slideMasters/_rels/slideMaster1.xml.rels", [
      ["slideLayout", "../slideLayouts/slideLayout1.xml"],
      ["theme", "../theme/theme1.xml"],
    ]),
  ];
}

function blankLayout(): ZipEntry[] {
  return [
    entry(
      LAYOUT,
      `${XML_HEADER}<p:sldLayout ${NAMESPACES} type="blank" preserve="1">` +
        `<p:cSld name="En blanco"><p:spTree>${EMPTY_TREE}</p:spTree></p:cSld>` +
        "<p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>",
    ),
    relationships("ppt/slideLayouts/_rels/slideLayout1.xml.rels", [
      ["slideMaster", "../slideMasters/slideMaster1.xml"],
    ]),
  ];
}

const COLORS: ReadonlyArray<readonly [string, string]> = [
  ["dk1", "000000"],
  ["lt1", "FFFFFF"],
  ["dk2", "44546A"],
  ["lt2", "E7E6E6"],
  ["accent1", "4472C4"],
  ["accent2", "ED7D31"],
  ["accent3", "A5A5A5"],
  ["accent4", "FFC000"],
  ["accent5", "5B9BD5"],
  ["accent6", "70AD47"],
  ["hlink", "0563C1"],
  ["folHlink", "954F72"],
];

/** Un tema con Arial; las tres listas de estilos son obligatorias. */
function theme(): ZipEntry {
  const colors = COLORS.map(
    ([name, value]) => `<a:${name}><a:srgbClr val="${value}"/></a:${name}>`,
  ).join("");
  const font = '<a:latin typeface="Arial"/><a:ea typeface=""/><a:cs typeface=""/>';
  const solid = '<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>';
  const line = `<a:ln w="6350">${solid}</a:ln>`;
  const effect = "<a:effectStyle><a:effectLst/></a:effectStyle>";
  return entry(
    THEME,
    `${XML_HEADER}<a:theme xmlns:a="${DML}" name="Anonly"><a:themeElements>` +
      `<a:clrScheme name="Anonly">${colors}</a:clrScheme>` +
      `<a:fontScheme name="Anonly"><a:majorFont>${font}</a:majorFont><a:minorFont>${font}</a:minorFont></a:fontScheme>` +
      `<a:fmtScheme name="Anonly"><a:fillStyleLst>${solid.repeat(3)}</a:fillStyleLst>` +
      `<a:lnStyleLst>${line.repeat(3)}</a:lnStyleLst>` +
      `<a:effectStyleLst>${effect.repeat(3)}</a:effectStyleLst>` +
      `<a:bgFillStyleLst>${solid.repeat(3)}</a:bgFillStyleLst></a:fmtScheme>` +
      "</a:themeElements></a:theme>",
  );
}

export function fixedParts(): ZipEntry[] {
  return [...master(), ...blankLayout(), theme()];
}
