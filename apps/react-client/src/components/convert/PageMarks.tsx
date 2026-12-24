/**
 * El número o la marca de agua sobre una hoja de la grilla, como van a salir: el
 * lugar lo dan las mismas cuentas que usa el motor (ADR-272 §6). En puntos.
 */

import {
  numberOrigin,
  watermarkPlacements,
  type PageNumber,
  type PdfNumbering,
  type PdfPageSize,
  type PdfWatermark,
} from "@anonly/anonymization-core";
import type { ReactNode } from "react";

import { FONT_CSS } from "./drawStyle.js";

const ANCHOR = { left: "start", center: "middle", right: "end" } as const;
/** La mitad del alto de las mayúsculas de Helvetica, como parte del cuerpo (Convert_Engine.md §6.11). */
const HALF_CAPS = 0.36;

function Overlay({
  size,
  below = false,
  children,
}: {
  readonly size: PdfPageSize;
  readonly below?: boolean;
  readonly children: ReactNode;
}) {
  return (
    <svg
      aria-hidden
      data-page-mark
      viewBox={`0 0 ${size.width} ${size.height}`}
      preserveAspectRatio="none"
      // Debajo, lo oscuro de la página se sigue viendo entero.
      className={`absolute inset-0 h-full w-full ${below ? "mix-blend-multiply" : ""}`}
    >
      {children}
    </svg>
  );
}

export function NumberMark({
  size,
  number,
  numbering,
}: {
  readonly size: PdfPageSize;
  readonly number: PageNumber;
  readonly numbering: PdfNumbering;
}) {
  // Con ancho cero, `x` es el borde o el centro, y de ahí sale el texto.
  const { x, y } = numberOrigin(size, 0, number.horizontal, numbering);
  const { font, fontSize, color } = numbering.style;
  return (
    <Overlay size={size}>
      <text
        x={x}
        y={y}
        textAnchor={ANCHOR[number.horizontal]}
        fontSize={fontSize}
        fontFamily={FONT_CSS[font]}
        fill={color}
      >
        {number.label}
      </text>
    </Overlay>
  );
}

let measuring: CanvasRenderingContext2D | null = null;
/** El ancho de un texto en negrita, como parte de su cuerpo. */
function boldWidth(text: string): number {
  measuring ??= document.createElement("canvas").getContext("2d");
  if (measuring === null) return text.length * 0.65;
  measuring.font = `bold 100px ${FONT_CSS.helvetica}`;
  return measuring.measureText(text).width / 100;
}

export function WatermarkMark({
  size,
  watermark,
  imageUrl,
}: {
  readonly size: PdfPageSize;
  readonly watermark: PdfWatermark;
  readonly imageUrl: string | null;
}) {
  const { content } = watermark;
  const aspect =
    content.kind === "text"
      ? boldWidth(content.text)
      : content.image.widthPx / content.image.heightPx;
  return (
    <Overlay size={size} below={watermark.layer === "below"}>
      {watermarkPlacements(size, aspect, watermark).map(({ x, y, width, height, angle }) => (
        <g
          key={`${x} ${y}`}
          transform={`translate(${x} ${y}) rotate(${-angle})`}
          opacity={watermark.opacity}
        >
          {content.kind === "text" ? (
            <text
              y={height * HALF_CAPS}
              textAnchor="middle"
              fontSize={height}
              fontWeight={700}
              fontFamily={FONT_CSS.helvetica}
              fill={content.color}
              // Como el PDF, sin juntar los espacios seguidos.
              style={{ whiteSpace: "pre" }}
            >
              {content.text}
            </text>
          ) : (
            <image
              href={imageUrl ?? undefined}
              x={-width / 2}
              y={-height / 2}
              width={width}
              height={height}
            />
          )}
        </g>
      ))}
    </Overlay>
  );
}
