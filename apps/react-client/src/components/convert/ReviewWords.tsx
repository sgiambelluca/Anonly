/**
 * El panel de «Revisar palabras» (ADR-273): una por vez, con la forma del
 * recorrido de `ConflictDialog`. Nada cambia sin «Aplicar».
 */

import { ChevronLeftIcon } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";

import { finishReview } from "../../core-adapter/fileTools.js";
import { applyWord, skipWord, undoWord } from "../../core-adapter/wordReview.js";
import { useConvertStore } from "../../store/convert.store.js";
import { useReviewStore } from "../../store/review.store.js";
import { Button } from "../common/Button.js";
import { Checkbox } from "../common/Checkbox.js";
import { ChoiceGroup, ChoiceOption } from "../common/ChoiceGroup.js";
import { IconButton } from "../common/IconButton.js";
import { showToast } from "../common/toast.js";
import { shortcutHint } from "../toolbar/shortcutHint.js";

import { decisionCopy, preselected, shownItems, type ReviewItem } from "./reviewModel.js";
import { useUndoKey } from "./useUndoKey.js";
import { WordCrop } from "./WordCrop.js";

/** El valor del campo «Escribir otra»: ninguna palabra lo tiene. */
const OTHER = "";
/** De dónde lee su lugar `ToastHost`. */
const TOAST_BOTTOM = "--anonly-toast-bottom";

function undo(): void {
  if (useConvertStore.getState().phase !== "choose") undoWord();
}

const undoAction = () => ({ label: "Deshacer", shortcut: shortcutHint("undo"), run: undo });

/** `undoable`: terminó al aplicar o saltear la última, y su «Deshacer» sigue a mano. */
async function finish(undoable: boolean): Promise<void> {
  if (await finishReview()) {
    showToast({
      title: "Tus correcciones ya están en el archivo",
      tone: "success",
      ...(undoable ? { actions: [undoAction()] } : {}),
    });
  } else if (undoable && useConvertStore.getState().phase === "done") {
    // Se salteó la última: el panel ya se cerró, y también se puede volver a ella.
    showToast({
      title: "No quedan más palabras para revisar",
      actions: [{ ...undoAction(), label: "Volver a la última" }],
    });
  }
}

/** El aviso de cada cambio va por encima de los botones, que se usan enseguida. */
function useToastAboveButtons(): void {
  useLayoutEffect(() => {
    const { style } = document.documentElement;
    const before = style.getPropertyValue(TOAST_BOTTOM);
    style.setProperty(TOAST_BOTTOM, "7rem");
    return () => style.setProperty(TOAST_BOTTOM, before);
  }, []);
}

export function ReviewWords() {
  const items = useReviewStore((state) => state.items);
  const hidden = useReviewStore((state) => state.hidden);
  const current = useReviewStore((state) => state.current);
  const shown = shownItems(items, hidden);
  const index = shown.findIndex(({ key }) => key === current);
  const item = shown[index];
  useUndoKey(true, undo);
  useToastAboveButtons();
  if (item === undefined) return null;
  return (
    <>
      <div className="flex min-h-8 items-center gap-1.5">
        <IconButton
          label="Volver al resultado"
          className="-ml-1.5"
          onClick={() => void finish(false)}
        >
          <ChevronLeftIcon className="h-4 w-4" aria-hidden />
        </IconButton>
        <h2 className="text-base font-semibold text-text-primary">Revisar palabras</h2>
        <span
          aria-label={`Palabra ${index + 1} de ${shown.length}`}
          className="text-sm tabular-nums text-text-secondary"
        >
          {index + 1}/{shown.length}
        </span>
      </div>
      {/* Al partirla o deshacer, la palabra puede conservar su clave: igual empieza de cero. */}
      <Word key={`${item.key}|${item.places.length}|${item.text ?? ""}`} item={item} />
    </>
  );
}

function Word({ item }: { readonly item: ReviewItem }) {
  // Todas, también las de una hoja que en este archivo quedó como imagen.
  const times = item.places.length;
  const canGoBack = useReviewStore((state) => state.canGoBack);
  const place = useReviewStore((state) => item.places[state.place] ?? item.places[0]);
  const options = [...new Set([...item.suggestions, item.read])];
  const now = item.text ?? item.read;
  const written = !options.includes(now);
  const [selected, setSelected] = useState(() => (written ? OTHER : preselected(item)));
  const [typed, setTyped] = useState(written ? now : "");
  const [everywhere, setEverywhere] = useState(true);
  const form = useRef<HTMLFormElement>(null);
  const field = useRef<HTMLInputElement>(null);
  // Con el teclado se sigue de largo: Enter aplica la que está elegida.
  useEffect(() => {
    form.current?.querySelector<HTMLInputElement>("input:checked")?.focus({ preventScroll: true });
  }, []);

  function apply(): void {
    const text = selected === OTHER ? typed.trim() : selected;
    if (text === "") {
      field.current?.focus();
      return;
    }
    const more = applyWord(text, everywhere);
    showToast({
      title: decisionCopy(item.read, text),
      actions: [undoAction()],
    });
    if (!more) void finish(true);
  }

  return (
    <form
      ref={form}
      className="flex min-h-0 flex-1 flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        apply();
      }}
    >
      {place === undefined ? null : <WordCrop item={item} place={place} />}
      <p className="break-words text-sm text-text-secondary">
        Anonly leyó <b className="font-semibold text-text-primary">«{item.read}»</b>
      </p>
      <div className="text-sm">
        <ChoiceGroup id="review-word" label="¿Qué dice en la hoja?">
          {options.map((option) => (
            <ChoiceOption
              key={option}
              name="review-word"
              value={option}
              checked={selected === option}
              isCurrent={option === now}
              onSelect={() => setSelected(option)}
            >
              {option}
            </ChoiceOption>
          ))}
          <ChoiceOption
            name="review-word"
            value={OTHER}
            checked={selected === OTHER}
            isCurrent={written}
            onSelect={() => setSelected(OTHER)}
          >
            <input
              ref={field}
              type="text"
              aria-label="Escribir otra"
              placeholder="Escribir otra"
              autoComplete="off"
              spellCheck={false}
              value={typed}
              onFocus={() => setSelected(OTHER)}
              onChange={(event) => setTyped(event.target.value)}
              className="w-full bg-transparent py-0.5 placeholder:font-normal placeholder:text-text-secondary focus:outline-none"
            />
          </ChoiceOption>
        </ChoiceGroup>
      </div>
      {times > 1 ? (
        <Checkbox
          checked={everywhere}
          onCheckedChange={setEverywhere}
          label={`Cambiar las ${times} veces que aparece así`}
        />
      ) : null}
      <div className="mt-auto flex justify-end gap-2">
        <Button
          variant="secondary"
          className="min-h-9"
          disabled={!canGoBack}
          title="Vuelve a la palabra que acabás de aplicar o saltear"
          onClick={undo}
        >
          Atrás
        </Button>
        <Button
          variant="secondary"
          className="min-h-9"
          onClick={() => {
            if (!skipWord()) void finish(true);
          }}
        >
          Saltear
        </Button>
        <Button type="submit" className="min-h-9 min-w-[6rem]">
          Aplicar
        </Button>
      </div>
    </form>
  );
}
