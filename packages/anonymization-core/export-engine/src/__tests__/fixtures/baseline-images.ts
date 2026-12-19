/**
 * Las dos imágenes de página del test de no regresión de ADR-246 §6
 * (`pdf-image without pdfA exports exactly as before`): un JPEG de 24×16 y un
 * PNG RGBA de 16×12 con un canal alfa que no es todo opaco, para que el export
 * arme también el `/SMask`. Son sintéticas y deterministas.
 *
 * Las usan dos consumidores: el test, que las exporta con la librería de hoy, y
 * `tests/fixtures/generate.ts`, que arma con `pdf-lib` 1.17.1 el export de la
 * 1.1 contra el que se compara (`export-1.1-baseline.pdf`). Mientras no cambien
 * estos bytes, el archivo no se regenera.
 */
import { deflateSync } from "node:zlib";

/** JPEG de 24×16 (fondo blanco, dos rectángulos de color), calidad 85. */
export const BASELINE_JPEG_BASE64 =
  "/9j/4AAQSkZJRgABAQAAAQABAAD/4gHYSUNDX1BST0ZJTEUAAQEAAAHIAAAAAAQwAABtbnRyUkdCIFhZWiAH4AABAAEAAAAAAABhY3NwAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAQAA9tYAAQAAAADTLQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAlkZXNjAAAA8AAAACRyWFlaAAABFAAAABRnWFlaAAABKAAAABRiWFlaAAABPAAAABR3dHB0AAABUAAAABRyVFJDAAABZAAAAChnVFJDAAABZAAAAChiVFJDAAABZAAAAChjcHJ0AAABjAAAADxtbHVjAAAAAAAAAAEAAAAMZW5VUwAAAAgAAAAcAHMAUgBHAEJYWVogAAAAAAAAb6IAADj1AAADkFhZWiAAAAAAAABimQAAt4UAABjaWFlaIAAAAAAAACSgAAAPhAAAts9YWVogAAAAAAAA9tYAAQAAAADTLXBhcmEAAAAAAAQAAAACZmYAAPKnAAANWQAAE9AAAApbAAAAAAAAAABtbHVjAAAAAAAAAAEAAAAMZW5VUwAAACAAAAAcAEcAbwBvAGcAbABlACAASQBuAGMALgAgADIAMAAxADb/2wBDAAUDBAQEAwUEBAQFBQUGBwwIBwcHBw8LCwkMEQ8SEhEPERETFhwXExQaFRERGCEYGh0dHx8fExciJCIeJBweHx7/2wBDAQUFBQcGBw4ICA4eFBEUHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh7/wAARCAAQABgDASIAAhEBAxEB/8QAFwAAAwEAAAAAAAAAAAAAAAAAAAYHCP/EACoQAAACCAUDBQAAAAAAAAAAAAECAAMFBgcSExQEERYhMQgiMhUjJEFR/8QAFgEBAQEAAAAAAAAAAAAAAAAABQEE/8QAIhEAAQQCAgEFAAAAAAAAAAAAAQIDBBEAIQUSEzEyYXGB/9oADAMBAAIRAxEAPwB4jTE9+XdiY1mOx25bYHD0aSq0UnlmUkMO5iCI7mEdxRx6an1eZ8PX9RNK9tLah7CtXJPVm8ChnnKXn8SxJEOqlw3rfbTemGVf2V1cfIVKpJ6MvmYuechuM+EsCD55YS491Sb2fQaPyMXl8uwYHhRGHcADsKvVWfbe/vLegmWIEQmiA7MVmM3G4wLRn4avWXXig8syhYQvaU4iPcYA2D7QTfyMNqI6ENOhwVdj91onAmHFOJtSaz//2Q==";

/** Las páginas del export de referencia: su tamaño en puntos y el formato de su imagen. */
export const EXPORT_BASELINE_PAGES = [
  { widthPt: 612, heightPt: 792, format: "jpeg" },
  { widthPt: 595, heightPt: 842, format: "png" },
] as const;

export const EXPORT_BASELINE_TITLE = "Documento de referencia";

export const BASELINE_JPEG_WIDTH = 24;
export const BASELINE_JPEG_HEIGHT = 16;
export const BASELINE_PNG_WIDTH = 16;
export const BASELINE_PNG_HEIGHT = 12;

export function baselineJpeg(): ArrayBuffer {
  const bytes = Buffer.from(BASELINE_JPEG_BASE64, "base64");
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
}

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
}

/** PNG RGBA 8 bits de 16×12: un degradé con la mitad derecha a medio transparente. */
export function baselinePng(): ArrayBuffer {
  const width = BASELINE_PNG_WIDTH;
  const height = BASELINE_PNG_HEIGHT;
  const raw = new Uint8Array(height * (1 + width * 4));
  let offset = 0;
  for (let y = 0; y < height; y++) {
    raw[offset++] = 0; // filtro "none"
    for (let x = 0; x < width; x++) {
      raw[offset++] = (x * 16) & 255;
      raw[offset++] = (y * 20) & 255;
      raw[offset++] = 128;
      raw[offset++] = x < width / 2 ? 255 : 128;
    }
  }
  const header = new Uint8Array(13);
  const view = new DataView(header.buffer);
  view.setUint32(0, width);
  view.setUint32(4, height);
  header[8] = 8; // profundidad
  header[9] = 6; // RGBA
  const parts = [
    Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(raw)),
    chunk("IEND", new Uint8Array(0)),
  ];
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out.buffer;
}
