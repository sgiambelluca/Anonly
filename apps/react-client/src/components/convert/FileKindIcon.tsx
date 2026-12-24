/** El ícono de cada tipo de archivo, en el color de su formato (ADR-247 §7). */

import {
  FileChartColumnIcon,
  FileIcon,
  FileSpreadsheetIcon,
  FileTextIcon,
  ImageIcon,
} from "lucide-react";

import { KIND_COLOR, type FileKind } from "./convertModel.js";

const ICON = {
  pdf: FileIcon,
  word: FileTextIcon,
  excel: FileSpreadsheetIcon,
  powerpoint: FileChartColumnIcon,
  image: ImageIcon,
} as const;

export function FileKindIcon({
  kind,
  className = "h-5 w-5",
}: {
  readonly kind: FileKind;
  readonly className?: string;
}) {
  const Icon = ICON[kind];
  return (
    <Icon className={`shrink-0 ${className}`} style={{ color: KIND_COLOR[kind] }} aria-hidden />
  );
}
