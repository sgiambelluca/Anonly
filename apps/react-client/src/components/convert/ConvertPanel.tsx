/**
 * El panel derecho de «Convertir archivos» (ADR-257 §1 a §3): el menú de lo
 * que se puede hacer, el detalle de la acción, el avance y el resultado.
 */

import {
  ChevronLeftIcon,
  ChevronRightIcon,
  CircleCheckIcon,
  CombineIcon,
  DownloadIcon,
  FileIcon,
  TriangleAlertIcon,
} from "lucide-react";
import type { ReactNode } from "react";

import { cancelRun, chooseAction, clearFiles, runAction } from "../../core-adapter/fileTools.js";
import { useConvertStore } from "../../store/convert.store.js";
import { Checkbox } from "../common/Checkbox.js";
import { IconButton } from "../common/IconButton.js";
import { showToast } from "../common/toast.js";

import {
  ACTION_COPY,
  actionNotes,
  actionsFor,
  currentAction,
  KIND_COLOR,
  mergedName as toFileName,
  officeOptionsFor,
  outputName,
  resultCopy,
  type ConvertActionId,
} from "./convertModel.js";
import { saveInFolder, saveOne, type NamedOutput } from "./saveOutputs.js";

const ACTION_ICON = { "to-pdf": FileIcon, "merge-pdf": CombineIcon } as const;
const SECONDARY =
  "inline-flex min-h-10 w-full items-center justify-center rounded-lg border border-border bg-bg-primary px-4 text-sm font-semibold text-text-primary transition-colors hover:bg-bg-tertiary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent";
const PRIMARY = "anonly-button-primary min-h-10 w-full justify-center px-4";

export function ConvertPanel() {
  const files = useConvertStore((state) => state.files);
  const chosen = useConvertStore((state) => state.action);
  const phase = useConvertStore((state) => state.phase);
  const openingId = useConvertStore((state) => state.openingId);

  const ready = files.flatMap((file) => (file.opened ? [file.opened] : []));
  const available = actionsFor(ready);
  const action = currentAction(chosen, available);

  return (
    <aside
      aria-label="Qué hacer"
      className="flex min-h-0 flex-col gap-4 rounded-xl border border-border bg-bg-secondary p-5 lg:overflow-y-auto"
    >
      {openingId !== null ? (
        <p role="status" className="text-sm font-medium text-text-primary">
          Abriendo los archivos…
        </p>
      ) : action === null ? (
        <Menu available={available} opened={ready.length} />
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
          {phase === "done" ? <Result action={action} several={available.length > 1} /> : null}
        </>
      )}
    </aside>
  );
}

function Menu({
  available,
  opened,
}: {
  readonly available: readonly ConvertActionId[];
  readonly opened: number;
}) {
  if (available.length === 0) {
    return (
      <p className="text-sm text-text-secondary">
        {opened === 0
          ? "Ninguno de estos archivos se pudo abrir."
          : "Agregá otro archivo para unirlo con este PDF."}
      </p>
    );
  }
  return (
    <>
      <h2 className="text-base font-semibold text-text-primary">¿Qué querés hacer?</h2>
      <ul className="-mx-2 -mt-1 overflow-hidden rounded-[10px] border border-border bg-bg-primary">
        {available.map((action) => {
          const Icon = ACTION_ICON[action];
          return (
            <li key={action} className="border-t border-border first:border-t-0">
              <button
                type="button"
                onClick={() => chooseAction(action)}
                className="flex min-h-11 w-full items-center gap-3 px-3 text-left text-sm font-medium text-text-primary transition-colors hover:bg-accent/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent"
              >
                <Icon
                  className="h-[18px] w-[18px] shrink-0"
                  style={{ color: KIND_COLOR.pdf }}
                  aria-hidden
                />
                <span className="flex-1 truncate">{ACTION_COPY[action].title}</span>
                <ChevronRightIcon className="h-3.5 w-3.5 text-text-secondary" aria-hidden />
              </button>
            </li>
          );
        })}
      </ul>
    </>
  );
}

/** Los botones quedan abajo del panel en las tres fases, para que no salten. */
function Actions({ children }: { readonly children: ReactNode }) {
  return <div className="mt-auto flex flex-col gap-2.5 pt-2">{children}</div>;
}

function Details({ action }: { readonly action: ConvertActionId }) {
  const files = useConvertStore((state) => state.files);
  const office = useConvertStore((state) => state.office);
  const mergedName = useConvertStore((state) => state.mergedName);
  const ready = files.flatMap((file) => (file.opened ? [file.opened] : []));
  return (
    <form
      className="flex flex-1 flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        void runAction(action);
      }}
    >
      {action === "merge-pdf" ? (
        <label className="block text-sm font-medium text-text-primary">
          Nombre del PDF
          <input
            type="text"
            value={mergedName}
            onChange={(event) => useConvertStore.setState({ mergedName: event.target.value })}
            className="mt-1.5 h-[38px] w-full rounded-lg border border-border bg-bg-primary px-3 text-sm font-normal text-text-primary focus:outline-none focus:ring-2 focus:ring-accent"
          />
        </label>
      ) : null}
      {officeOptionsFor(ready).map((option) => (
        <Checkbox
          key={option.key}
          checked={office[option.key]}
          onCheckedChange={(checked) =>
            useConvertStore.setState({ office: { ...office, [option.key]: checked } })
          }
          label={
            <span>
              <span className="block font-medium">{option.label}</span>
              <span className="block text-[13px] leading-[18px] text-text-secondary">
                {option.detail}
              </span>
            </span>
          }
        />
      ))}
      {actionNotes(action, ready).map((note) => (
        <p key={note} className="text-sm text-text-secondary">
          {note}
        </p>
      ))}
      <Actions>
        <button type="submit" className={PRIMARY}>
          {ACTION_COPY[action].button}
        </button>
      </Actions>
    </form>
  );
}

function Progress() {
  const total = useConvertStore((state) => state.files.filter((file) => file.opened).length);
  const done = useConvertStore((state) => state.finished.length);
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
        {/* De un solo archivo no hay avance que medir: el ícono de su fila ya gira. */}
        {total > 1 ? (
          <div className="mt-2.5 h-1.5 overflow-hidden rounded-full bg-border">
            <div
              className="h-full rounded-full bg-accent transition-[width] duration-300"
              style={{ width: `${Math.round((done / total) * 100)}%` }}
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

function namedOutputs(action: ConvertActionId): readonly NamedOutput[] {
  const { files, mergedName, outputs } = useConvertStore.getState();
  return outputs.map((output) => {
    const source = files.find((file) => file.id === output.fileIds[0])?.name ?? "";
    return {
      name: action === "merge-pdf" ? toFileName(mergedName) : outputName(source, output.extension),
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
  const outputs = useConvertStore((state) => state.outputs.length);
  const failures = useConvertStore(
    (state) => state.files.filter((file) => file.opened !== null && file.failure !== null).length,
  );
  const total = useConvertStore((state) => state.files.length);
  const copy = resultCopy(outputs, failures, action);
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
          {copy.detail !== null ? (
            <p className="mt-0.5 text-text-secondary">{copy.detail}</p>
          ) : null}
        </div>
      </div>
      <Actions>
        {copy.ok ? (
          <>
            <button type="button" className={PRIMARY} onClick={() => void save(action)}>
              <DownloadIcon className="h-4 w-4" aria-hidden />
              {outputs === 1 ? "Guardar" : `Guardar los ${outputs}`}
            </button>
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
