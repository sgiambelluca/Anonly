/**
 * `ModeGlyph` — el glifo de un modo de reemplazo en su caja chica (ADR-250 §3,
 * `UX_Guidelines.md` §3.5). Lo usan el selector de modo de los tres niveles,
 * su menú y el filtro «Modo de reemplazo».
 *
 * | Modo | Glifo |
 * |---|---|
 * | Etiquetar | `[#]` |
 * | Iniciales (ADR-251) | `A.B.` |
 * | Ocultar parcialmente | `X··` |
 * | Dato falso | `Ab` |
 * | Tapar con negro | un bloque negro |
 *
 * El bloque negro es el mismo en los dos temas, como la barra del menú: dibuja
 * lo que queda en el papel. Es decorativo (`aria-hidden`): al lado siempre va el
 * nombre del modo.
 */

import { ReplacementMode } from "@anonly/anonymization-core";

export const MODE_GLYPH: Readonly<Record<ReplacementMode, string>> = {
  [ReplacementMode.Placeholder]: "[#]",
  [ReplacementMode.Initials]: "A.B.",
  [ReplacementMode.Mask]: "X··",
  [ReplacementMode.Synthetic]: "Ab",
  [ReplacementMode.Redact]: "",
};

export interface ModeGlyphProps {
  readonly mode: ReplacementMode;
}

export function ModeGlyph({ mode }: ModeGlyphProps) {
  if (mode === ReplacementMode.Redact) {
    return (
      <span
        aria-hidden
        className="inline-block h-4 w-[26px] shrink-0 rounded bg-[#111827] ring-1 ring-border"
      />
    );
  }
  return (
    <span
      aria-hidden
      className="inline-flex h-4 w-[26px] shrink-0 items-center justify-center rounded bg-bg-tertiary font-mono text-[9.5px] font-bold tracking-[-0.02em] text-text-primary"
    >
      {MODE_GLYPH[mode]}
    </span>
  );
}
