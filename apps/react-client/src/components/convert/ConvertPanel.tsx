/**
 * El panel derecho de «Convertir archivos» (ADR-257 §1 a §3): el menú de lo
 * que se puede hacer, el detalle de la acción, el avance y el resultado.
 */

import type { FileComparison } from "@anonly/anonymization-core";
import {
  ChevronLeftIcon,
  ChevronRightIcon,
  CircleCheckIcon,
  CombineIcon,
  CropIcon,
  DownloadIcon,
  DropletIcon,
  EyeOffIcon,
  ArchiveIcon,
  ScanTextIcon,
  ShrinkIcon,
  SquarePenIcon,
  WrenchIcon,
  FileCodeIcon,
  FileDiffIcon,
  FileIcon,
  FileSpreadsheetIcon,
  FileTextIcon,
  HashIcon,
  ImageIcon,
  LayoutGridIcon,
  LetterTextIcon,
  LockIcon,
  LockOpenIcon,
  PresentationIcon,
  RefreshCwIcon,
  ScissorsIcon,
  TriangleAlertIcon,
  type LucideIcon,
} from "lucide-react";
import type { ReactNode } from "react";

import {
  cancelRun,
  chooseAction,
  clearFiles,
  repairFile,
  requestFor,
  runAction,
} from "../../core-adapter/fileTools.js";
import { openReview } from "../../core-adapter/wordReview.js";
import { useCompareStore } from "../../store/compare.store.js";
import { useConvertStore } from "../../store/convert.store.js";
import { useFillStore } from "../../store/fill.store.js";
import { usePdfTextStore } from "../../store/pdfText.store.js";
import { useReviewStore } from "../../store/review.store.js";
import { IconButton } from "../common/IconButton.js";
import { showToast } from "../common/toast.js";
import { formatFileSize } from "../export/exportProgressFormat.js";

import { ActionOptions } from "./ActionOptions.js";
import { SECONDARY } from "./buttons.js";
import { DifferenceList } from "./CompareOptions.js";
import {
  ACTION_COPY,
  REPAIR_ABOUT,
  aboutFor,
  actionNotes,
  actionsFor,
  archivedCopy,
  comparisonNotes,
  currentAction,
  KIND_COLOR,
  menuFor,
  mergedName as toFileName,
  overLimitCopy,
  partName,
  repairedCopy,
  resultCopy,
  unreadCopy,
  weightCopy,
  type ActionGroup,
  type ConvertActionId,
} from "./convertModel.js";
import { InsertPagesButton } from "./InsertPagesButton.js";
import { reviewCopy, shownItems, usesScannedWords } from "./reviewModel.js";
import { ReviewWords } from "./ReviewWords.js";
import { saveInFolder, saveOne, type NamedOutput } from "./saveOutputs.js";

const ACTION_ICON: Readonly<
  Record<ConvertActionId, { readonly Icon: LucideIcon; readonly color?: string }>
> = {
  "to-pdf": { Icon: FileIcon, color: KIND_COLOR.pdf },
  "merge-pdf": { Icon: CombineIcon, color: KIND_COLOR.pdf },
  "pdf-to-word": { Icon: FileTextIcon, color: KIND_COLOR.word },
  "pdf-to-excel": { Icon: FileSpreadsheetIcon, color: KIND_COLOR.excel },
  "pdf-to-powerpoint": { Icon: PresentationIcon, color: KIND_COLOR.powerpoint },
  "pdf-to-text": { Icon: LetterTextIcon },
  "pdf-to-markdown": { Icon: FileCodeIcon },
  "pdf-to-images": { Icon: ImageIcon, color: KIND_COLOR.image },
  "arrange-pages": { Icon: LayoutGridIcon },
  "split-pdf": { Icon: ScissorsIcon },
  "crop-pages": { Icon: CropIcon },
  "number-pages": { Icon: HashIcon },
  "watermark-pdf": { Icon: DropletIcon },
  "protect-pdf": { Icon: LockIcon },
  "unprotect-pdf": { Icon: LockOpenIcon },
  "fill-pdf": { Icon: SquarePenIcon },
  "clean-pdf": { Icon: EyeOffIcon },
  "make-searchable": { Icon: ScanTextIcon },
  "compress-pdf": { Icon: ShrinkIcon },
  "pdf-to-pdfa": { Icon: ArchiveIcon },
  "repair-pdf": { Icon: WrenchIcon },
  compare: { Icon: FileDiffIcon },
  "update-office": { Icon: RefreshCwIcon },
  "convert-images": { Icon: ImageIcon, color: KIND_COLOR.image },
};
const GROUP_LAYOUT: Readonly<Record<ActionGroup["layout"], string>> = {
  tiles: "grid grid-cols-2 gap-2 sm:grid-cols-3",
  pairs: "grid gap-px overflow-hidden rounded-[10px] border border-border bg-border sm:grid-cols-2",
  rows: "grid gap-px overflow-hidden rounded-[10px] border border-border bg-border",
};
// En una ventana baja los renglones son más chicos, para que el menú entre sin desplazarse.
const MENU_BUTTON =
  "flex min-h-11 w-full [@media(max-height:839px)]:min-h-9 items-center bg-bg-primary text-left text-sm text-text-primary transition-colors hover:bg-bg-tertiary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent";
const PRIMARY = "anonly-button-primary min-h-10 w-full justify-center px-4";

export function ConvertPanel() {
  const files = useConvertStore((state) => state.files);
  const chosen = useConvertStore((state) => state.action);
  const phase = useConvertStore((state) => state.phase);
  const openingId = useConvertStore((state) => state.openingId);
  const comparison = useCompareStore((state) => state.result);
  const reviewing = useReviewStore((state) => state.open) && phase === "done";

  const ready = files.flatMap((file) => (file.opened ? [file.opened] : []));
  const available = actionsFor(ready);
  const action = currentAction(chosen, available);

  return (
    <aside
      aria-label="Qué hacer"
      className="flex min-h-0 flex-col gap-4 rounded-xl [@media(max-height:839px)]:gap-3 border border-border bg-bg-secondary p-5 lg:overflow-y-auto"
    >
      {openingId !== null ? (
        <p role="status" className="text-sm font-medium text-text-primary">
          {files.some((file) => file.id === openingId && file.damaged !== null)
            ? "Reparando el PDF…"
            : "Abriendo los archivos…"}
        </p>
      ) : files.length === 1 && files[0]?.damaged ? (
        <Repair id={files[0].id} />
      ) : reviewing ? (
        <ReviewWords />
      ) : action === null ? (
        <Menu groups={menuFor(ready)} />
      ) : (
        <>
          <div className="flex min-h-8 items-center gap-1.5">
            {available.length > 1 && phase !== "running" ? (
              <IconButton
                label="Volver a las opciones"
                className="-ml-1.5"
                onClick={() => chooseAction(null)}
              >
                <ChevronLeftIcon className="h-4 w-4" aria-hidden />
              </IconButton>
            ) : null}
            <h2 className="text-base font-semibold text-text-primary">
              {ACTION_COPY[action].title}
            </h2>
          </div>
          {phase === "choose" ? <Details action={action} /> : null}
          {phase === "running" ? <Progress /> : null}
          {phase === "done" && comparison !== null ? (
            <Differences comparison={comparison} />
          ) : phase === "done" ? (
            <Result action={action} several={available.length > 1} />
          ) : null}
        </>
      )}
    </aside>
  );
}

/** Un solo PDF, y dañado: lo único que se puede hacer es repararlo. */
function Repair({ id }: { readonly id: string }) {
  return (
    <>
      <h2 className="flex min-h-8 items-center text-base font-semibold text-text-primary">
        {ACTION_COPY["repair-pdf"].title}
      </h2>
      <p className="text-sm text-text-secondary">{REPAIR_ABOUT}</p>
      <Actions>
        <button type="button" className={PRIMARY} onClick={() => void repairFile(id)}>
          Intentar repararlo
        </button>
      </Actions>
    </>
  );
}

function Menu({ groups }: { readonly groups: readonly ActionGroup[] }) {
  if (groups.length === 0) {
    return <p className="text-sm text-text-secondary">Ninguno de estos archivos se pudo abrir.</p>;
  }
  return (
    <>
      <h2 className="text-base font-semibold text-text-primary">¿Qué querés hacer?</h2>
      {groups.map((group) => (
        <section key={group.title} className="-mx-2">
          {group.title === null ? null : (
            <h3 className="mb-1 px-2 text-[13px] font-medium leading-[18px] text-text-secondary">
              {group.title}
            </h3>
          )}
          <ul className={GROUP_LAYOUT[group.layout]}>
            {group.actions.map((action) => (
              <li key={action} className={group.layout === "pairs" ? "sm:last:odd:col-span-2" : ""}>
                <MenuButton action={action} layout={group.layout} />
              </li>
            ))}
            {group.actions.includes("arrange-pages") ? (
              <li className="sm:col-span-2">
                <InsertPagesButton
                  className={`${MENU_BUTTON} gap-3 px-3 font-medium focus-visible:ring-inset`}
                />
              </li>
            ) : null}
          </ul>
        </section>
      ))}
    </>
  );
}

function MenuButton({
  action,
  layout,
}: {
  readonly action: ConvertActionId;
  readonly layout: ActionGroup["layout"];
}) {
  const { Icon, color } = ACTION_ICON[action];
  const { title, short = title } = ACTION_COPY[action];
  const tile = layout === "tiles";
  return (
    <button
      type="button"
      // «Word» solo no dice qué hace; en las demás, el nombre es el que se lee.
      aria-label={tile ? title : undefined}
      onClick={() => chooseAction(action)}
      className={`${MENU_BUTTON} ${
        tile
          ? "gap-2 rounded-[10px] border border-border px-3 font-semibold hover:border-accent"
          : "gap-3 px-3 font-medium focus-visible:ring-inset"
      }`}
    >
      <Icon className="h-[18px] w-[18px] shrink-0" style={{ color }} aria-hidden />
      <span className="flex-1 truncate">{layout === "rows" ? title : short}</span>
      {layout === "rows" ? (
        <ChevronRightIcon className="h-3.5 w-3.5 text-text-secondary" aria-hidden />
      ) : null}
    </button>
  );
}

/** Los botones quedan abajo del panel en las tres fases, para que no salten. */
function Actions({ children }: { readonly children: ReactNode }) {
  return <div className="mt-auto flex flex-col gap-2.5 pt-2">{children}</div>;
}

function Details({ action }: { readonly action: ConvertActionId }) {
  const files = useConvertStore((state) => state.files);
  // Lo que se completa vive en su propio estado: se vuelve a mirar cuando cambia.
  useFillStore((state) => (action === "fill-pdf" ? state : null));
  usePdfTextStore((state) => (action === "fill-pdf" ? state.edits : null));
  // Falta escribir o marcar algo, o todavía se está calculando por dónde separar.
  const blocked = useConvertStore(
    (state) =>
      (action !== "compare" && requestFor(action, []) === null) ||
      (action === "split-pdf" &&
        ((state.pdf.splitBy === "size" && (state.sizeCuts?.length ?? 0) === 0) ||
          state.pages.length < 2)),
  );
  const ready = files.flatMap((file) => (file.opened ? [file.opened] : []));
  const about = aboutFor(action, ready);
  return (
    <form
      className="flex flex-1 flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        void runAction(action);
      }}
    >
      {about === undefined ? null : <p className="text-sm text-text-secondary">{about}</p>}
      <ActionOptions action={action} files={ready} />
      {actionNotes(action, ready).map((note) => (
        <p key={note} className="text-sm text-text-secondary">
          {note}
        </p>
      ))}
      {/* Con uno solo, el botón es el de elegir el otro. */}
      {action === "compare" && ready.length < 2 ? null : (
        <Actions>
          <button type="submit" className={PRIMARY} disabled={blocked}>
            {ACTION_COPY[action].button}
          </button>
        </Actions>
      )}
    </form>
  );
}

function Progress() {
  const reading = useConvertStore((state) => state.reading);
  const drawn = useConvertStore((state) => state.drawn);
  const total = useConvertStore((state) => state.files.filter((file) => file.opened).length);
  const done = useConvertStore((state) => state.finished.length);
  const pages = reading ?? drawn;
  const readPages = pages === null ? 0 : pages.done / pages.total;
  return (
    <>
      <div role="status">
        <p className="text-sm font-medium text-text-primary">
          {done >= total
            ? "Terminando…"
            : total === 1
              ? "Convirtiendo…"
              : `${done + 1} de ${total} archivos`}
        </p>
        {/* El renglón existe siempre: si aparece un escaneo, la barra no se corre. */}
        <p className="mt-0.5 min-h-5 text-sm text-text-secondary">
          {pages === null
            ? null
            : `${reading === null ? "Página" : "Leyendo el escaneo: página"} ${Math.min(pages.done + 1, pages.total)} de ${pages.total}`}
        </p>
        {/* De un solo archivo que sale de una vez no hay avance que medir. */}
        {total > 1 || pages !== null ? (
          <div className="mt-2.5 h-1.5 overflow-hidden rounded-full bg-border">
            <div
              className="h-full rounded-full bg-accent transition-[width] duration-300"
              style={{ width: `${Math.round(((done + readPages) / total) * 100)}%` }}
            />
          </div>
        ) : null}
      </div>
      <Actions>
        <button type="button" className={SECONDARY} onClick={cancelRun}>
          Cancelar
        </button>
      </Actions>
    </>
  );
}

function Differences({ comparison }: { readonly comparison: FileComparison }) {
  const count = comparison.differences.length;
  const { one, many } = ACTION_COPY.compare.result;
  return (
    <>
      <div role="status" className="flex gap-2.5 text-sm">
        <CircleCheckIcon className="h-5 w-5 shrink-0 text-success-strong" aria-hidden />
        <div>
          <p className="font-medium text-text-primary">
            {count === 0
              ? "No encontramos diferencias"
              : count === 1
                ? one
                : many.replace("#", String(count))}
          </p>
          {comparisonNotes(comparison).map((note) => (
            <p key={note} className="mt-0.5 text-text-secondary">
              {note}
            </p>
          ))}
        </div>
      </div>
      <DifferenceList />
      <Actions>
        <button type="button" className={SECONDARY} onClick={() => chooseAction(null)}>
          Hacer otra cosa con estos archivos
        </button>
        <button type="button" className={SECONDARY} onClick={clearFiles}>
          Elegir otros archivos
        </button>
      </Actions>
    </>
  );
}

function namedOutputs(action: ConvertActionId): readonly NamedOutput[] {
  const { files, mergedName, outputs, pdf } = useConvertStore.getState();
  const pages =
    action === "convert-images" ||
    (action === "pdf-to-images" && pdf.imagesOf === "pages") ||
    (action === "split-pdf" && pdf.splitBy === "every" && Number(pdf.splitEvery) === 1);
  const word = pages ? "página" : action === "pdf-to-images" ? "imagen" : "parte";
  return outputs.map((output) => {
    const source = files.find((file) => file.id === output.fileIds[0])?.name ?? "";
    return {
      name: action === "merge-pdf" ? toFileName(mergedName) : partName(source, output, word),
      bytes: output.bytes,
    };
  });
}

async function save(action: ConvertActionId): Promise<void> {
  const named = namedOutputs(action);
  const [only] = named;
  if (named.length === 1 && only) return saveOne(only);
  try {
    const folder = await saveInFolder(named);
    if (folder === null) return;
    showToast({
      title: `${named.length} archivos guardados`,
      description: `Están en la carpeta «${folder}».`,
      tone: "success",
    });
  } catch {
    showToast({
      title: "No se pudieron guardar todos los archivos",
      description: "Revisá que haya lugar y permiso en esa carpeta, o elegí otra.",
      tone: "error",
    });
  }
}

function Result({
  action,
  several,
}: {
  readonly action: ConvertActionId;
  /** Hay más de una acción posible para estos archivos. */
  readonly several: boolean;
}) {
  const results = useConvertStore((state) => state.outputs);
  const outputs = results.length;
  const failures = useConvertStore(
    (state) => state.files.filter((file) => file.opened !== null && file.failure !== null).length,
  );
  const total = useConvertStore((state) => state.files.length);
  // Un solo PDF, o dos que se comparan, muestran sus páginas y no filas: la falla se lee acá.
  const onlyFailure = useConvertStore(({ files: [first, ...others] }) =>
    action === "compare" || (others.length === 0 && first?.opened?.sourceFormat === "pdf")
      ? (first?.failure ?? null)
      : null,
  );
  const copy = resultCopy(outputs, failures, action);
  const detail = copy.detail ?? onlyFailure;
  const only = useConvertStore((state) => (state.files.length === 1 ? state.files[0] : undefined));
  const [first] = results;
  const words = useReviewStore((state) => state.items);
  const hidden = useReviewStore((state) => state.hidden);
  const review = usesScannedWords(action) ? reviewCopy(shownItems(words, hidden)) : null;
  const notes = [
    action === "pdf-to-pdfa" ? archivedCopy(results) : unreadCopy(results),
    action === "compress-pdf"
      ? first !== undefined && only !== undefined
        ? weightCopy(first, only.size, formatFileSize)
        : null
      : overLimitCopy(results),
    action === "repair-pdf" && only?.opened?.repaired
      ? repairedCopy(only.opened.repaired.pages)
      : null,
    copy.ok ? (review?.note ?? null) : null,
  ].filter((note) => note !== null);
  const Icon = copy.ok ? CircleCheckIcon : TriangleAlertIcon;
  return (
    <>
      <div role="status" className="flex gap-2.5 text-sm">
        <Icon
          className={`h-5 w-5 shrink-0 ${copy.ok ? "text-success-strong" : "text-error"}`}
          aria-hidden
        />
        <div>
          <p className="font-medium text-text-primary">{copy.title}</p>
          {detail !== null ? <p className="mt-0.5 text-text-secondary">{detail}</p> : null}
          {notes.map((note) => (
            <p key={note} className="mt-0.5 text-text-secondary">
              {note}
            </p>
          ))}
        </div>
      </div>
      <Actions>
        {copy.ok ? (
          <>
            <button type="button" className={PRIMARY} onClick={() => void save(action)}>
              <DownloadIcon className="h-4 w-4" aria-hidden />
              {outputs === 1
                ? "Guardar"
                : action === "pdf-to-images" || action === "convert-images"
                  ? "Guardar las imágenes"
                  : `Guardar los ${outputs}`}
            </button>
            {review === null ? null : (
              <button type="button" className={SECONDARY} onClick={openReview}>
                {review.button}
              </button>
            )}
            {several ? (
              <button type="button" className={SECONDARY} onClick={() => chooseAction(null)}>
                {total === 1
                  ? "Hacer otra cosa con este archivo"
                  : "Hacer otra cosa con estos archivos"}
              </button>
            ) : null}
          </>
        ) : (
          <button type="button" className={PRIMARY} onClick={() => chooseAction(action)}>
            Volver
          </button>
        )}
        <button type="button" className={SECONDARY} onClick={clearFiles}>
          Elegir otros archivos
        </button>
      </Actions>
    </>
  );
}
