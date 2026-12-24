/** Imágenes y cuadros de texto anclados a la página, detrás del texto. */

import type { PlacedImage, PlacedRule, PlacedText } from "../model.js";

import { emu } from "./xml.js";

interface Box {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

function anchor(id: number, box: Box, data: string, uri: string): string {
  const cx = Math.max(1, emu(box.width));
  const cy = Math.max(1, emu(box.height));
  return (
    `<w:r><w:drawing><wp:anchor distT="0" distB="0" distL="0" distR="0" simplePos="0" relativeHeight="${id}" behindDoc="1" locked="0" layoutInCell="1" allowOverlap="1">` +
    '<wp:simplePos x="0" y="0"/>' +
    `<wp:positionH relativeFrom="page"><wp:posOffset>${emu(box.x)}</wp:posOffset></wp:positionH>` +
    `<wp:positionV relativeFrom="page"><wp:posOffset>${emu(box.y)}</wp:posOffset></wp:positionV>` +
    `<wp:extent cx="${cx}" cy="${cy}"/><wp:wrapNone/><wp:docPr id="${id}" name="Objeto ${id}"/>` +
    `<a:graphic><a:graphicData uri="${uri}">${data}</a:graphicData></a:graphic>` +
    "</wp:anchor></w:drawing></w:r>"
  );
}

function transform(box: Box, rotation: number): string {
  const rot = rotation ? ` rot="${Math.round(rotation * 60000)}"` : "";
  return (
    `<a:xfrm${rot}><a:off x="0" y="0"/><a:ext cx="${Math.max(1, emu(box.width))}" cy="${Math.max(1, emu(box.height))}"/></a:xfrm>` +
    '<a:prstGeom prst="rect"><a:avLst/></a:prstGeom>'
  );
}

export function pictureXml(id: number, image: PlacedImage, relationId: string): string {
  // Con un cuarto de vuelta, la caja sin girar tiene los lados al revés.
  const turned = image.rotation % 180 !== 0;
  const width = turned ? image.height : image.width;
  const height = turned ? image.width : image.height;
  const box: Box = {
    x: image.x + (image.width - width) / 2,
    y: image.y + (image.height - height) / 2,
    width,
    height,
  };
  const picture =
    `<pic:pic><pic:nvPicPr><pic:cNvPr id="${id}" name="Objeto ${id}"/><pic:cNvPicPr/></pic:nvPicPr>` +
    `<pic:blipFill><a:blip r:embed="${relationId}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>` +
    `<pic:spPr>${transform(box, image.rotation)}</pic:spPr></pic:pic>`;
  return anchor(id, box, picture, "http://schemas.openxmlformats.org/drawingml/2006/picture");
}

const SHAPE = "http://schemas.microsoft.com/office/word/2010/wordprocessingShape";

export function ruleXml(id: number, rule: PlacedRule): string {
  const { x, y, length, horizontal, width, color } = rule;
  const [cx, cy] = horizontal ? [length, 0] : [0, length];
  const shape =
    "<wps:wsp><wps:cNvCnPr/><wps:spPr>" +
    `<a:xfrm><a:off x="0" y="0"/><a:ext cx="${emu(cx)}" cy="${emu(cy)}"/></a:xfrm>` +
    '<a:prstGeom prst="line"><a:avLst/></a:prstGeom>' +
    `<a:ln w="${emu(Math.max(0.25, width))}"><a:solidFill><a:srgbClr val="${color}"/></a:solidFill></a:ln>` +
    "</wps:spPr><wps:bodyPr/></wps:wsp>";
  return anchor(id, { x, y, width: cx, height: cy }, shape, SHAPE);
}

export function textBoxXml(id: number, text: PlacedText, content: string): string {
  // Un cuarto de vuelta va como texto vertical: LibreOffice no gira el de un cuadro girado.
  const vertical = [90, 270].find((angle) => Math.abs(text.angle - angle) < 3);
  const [width, height] = vertical ? [text.thickness, text.length] : [text.length, text.thickness];
  const box: Box = { x: text.centerX - width / 2, y: text.centerY - height / 2, width, height };
  const direction = vertical === undefined ? "" : ` vert="${vertical === 90 ? "vert" : "vert270"}"`;
  const shape =
    `<wps:wsp><wps:cNvSpPr txBox="1"/><wps:spPr>${transform(box, vertical === undefined ? text.angle : 0)}<a:noFill/></wps:spPr>` +
    `<wps:txbx><w:txbxContent><w:p>${content}</w:p></w:txbxContent></wps:txbx>` +
    `<wps:bodyPr${direction} wrap="none" lIns="0" tIns="0" rIns="0" bIns="0"/></wps:wsp>`;
  return anchor(id, box, shape, SHAPE);
}
