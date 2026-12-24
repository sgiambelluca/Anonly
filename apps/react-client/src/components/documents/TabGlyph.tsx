import {
  CircleAlertIcon,
  CircleCheckIcon,
  ClockIcon,
  FileIcon,
  ListIcon,
  LockIcon,
  PauseIcon,
  type LucideIcon,
} from "lucide-react";

import type { TabIcon, TabTone } from "./tabStatus.js";

const ICONS: Readonly<Record<TabIcon | "list", LucideIcon>> = {
  document: FileIcon,
  exported: CircleCheckIcon,
  clock: ClockIcon,
  paused: PauseIcon,
  lock: LockIcon,
  alert: CircleAlertIcon,
  list: ListIcon,
};

/** Color de texto e ícono de cada tono; el fondo es el de la superficie. */
export const TONE_TEXT: Readonly<Record<TabTone, string>> = {
  accent: "text-accent",
  success: "text-success-strong",
  warning: "text-warning-strong",
  error: "text-error",
  neutral: "text-text-secondary",
};

export function TabGlyph({
  icon,
  tone,
  className = "h-[18px] w-[18px]",
}: {
  readonly icon: TabIcon | "list";
  readonly tone: TabTone;
  readonly className?: string;
}) {
  const Icon = ICONS[icon];
  return <Icon aria-hidden className={`shrink-0 ${className} ${TONE_TEXT[tone]}`} />;
}
