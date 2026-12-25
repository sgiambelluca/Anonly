/** Cómo queda el renglón marcado, y qué hay que saber del texto cambiado (ADR-285). */

import { changeLine, lineById } from "../../core-adapter/pdfText.js";
import { usePdfTextStore } from "../../store/pdfText.store.js";
import { Select } from "../common/Select.js";

import { SECONDARY } from "./buttons.js";
import { FONT_SIZES } from "./drawStyle.js";
import { ColorRow, Heading, Row } from "./optionControls.js";
import { eraseLine } from "./TextLines.js";
import { textNotes } from "./textNotes.js";

export function TextOptions() {
  const failed = usePdfTextStore((state) => state.failed);
  const pages = usePdfTextStore((state) => state.pages);
  const drawn = usePdfTextStore((state) => state.drawn);
  const selected = usePdfTextStore((state) => state.selected);
  if (failed) {
    return (
      <p role="status" className="text-sm text-text-secondary">
        No se pudo cambiar el texto de este PDF. Podés agregar cosas encima.
      </p>
    );
  }
  if (pages.size === 0) {
    return (
      <p role="status" className="text-sm text-text-secondary">
        Buscando el texto…
      </p>
    );
  }
  return (
    <>
      <p className="text-sm text-text-secondary">
        Hacé clic en un renglón para corregirlo, o arrastralo para moverlo.
      </p>
      <div role="status" className="flex flex-col gap-2 text-sm text-text-secondary empty:hidden">
        {textNotes(pages, drawn).map((note) => (
          <p key={note}>{note}</p>
        ))}
      </div>
      {selected === null ? null : <LineSection id={selected} />}
    </>
  );
}

function LineSection({ id }: { readonly id: string }) {
  const edit = usePdfTextStore((state) => state.edits[id]);
  const line = lineById(id);
  if (line === undefined) return null;
  const size = Math.round(edit?.fontSize ?? line.fontSize);
  const sizes = [...new Set([...FONT_SIZES, size])].sort((a, b) => a - b);
  return (
    <section className="flex flex-col gap-3 text-sm">
      <Heading>El renglón marcado</Heading>
      <ColorRow
        value={(edit?.color ?? line.color).toLowerCase()}
        onChange={(color) => changeLine(id, { color })}
      />
      <Row label="Tamaño">
        <Select
          aria-label="Tamaño de la letra"
          value={String(size)}
          options={sizes.map((option) => ({ value: String(option), label: String(option) }))}
          onChange={(value) => changeLine(id, { fontSize: Number(value) })}
        />
      </Row>
      <button type="button" className={SECONDARY} onClick={() => eraseLine(id)}>
        Borrar el renglón
      </button>
    </section>
  );
}
