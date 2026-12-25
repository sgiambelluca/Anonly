/**
 * `ExportDialog` (`ui/Components.md` §7.1, `ui/UX_Guidelines.md` §8.2,
 * simplificado por ADR-087 §5).
 *
 * **Dos controles**: el nombre del archivo y el checkbox de la referencia de
 * marcadores. Los cuatro campos técnicos del formulario anterior —formato de
 * imagen, calidad JPEG, DPI y título de metadata— pasan a ser valores fijos en
 * `exportValidation.ts`.
 *
 * El criterio del recorte: **se pregunta lo que altera el documento, no lo que
 * ajusta su codificación**. El checkbox sobrevive porque suma una página
 * (ADR-059 §6); el nombre porque identifica el resultado y es del usuario.
 * Ninguno de los otros cuatro cambia qué dice el documento, solo cuánto pesa.
 *
 * Sin validación de formulario: el nombre vacío cae al default y la extensión
 * se completa sola (`normalizeExportFilename`), así que no hay estado inválido
 * que reportar. El `formError` del formulario anterior se retira con los
 * campos técnicos.
 *
 * Pre-flight (`ui/React_Client.md` §8, cálculo **local**, no evento):
 * `enabledGroups === 0` → `ConfirmDialog` anidado antes de exportar.
 *
 * **Páginas que no se pudieron leer** (ADR-190 §4, `ui/Components.md` §7.1):
 * segundo pre-flight, también local. Si `computePendingPages` (misma regla
 * que el aviso de `PageCanvas`, §5.4) devuelve algo, se abre
 * `PendingPagesDialog` en vez de exportar directo — a diferencia del de
 * arriba, **no bloquea** (ADR-176 sí bloquea; este no): siempre se puede
 * exportar, pero después de ver la lista. Cada fila viaja con "Tapar página
 * entera" **marcada por defecto**; lo que quede marcado al confirmar se junta
 * en `ExportOptions.coveredPages`.
 *
 * **Formatos que no se aplicaron** (ADR-229 §7, `Components.md` §13b.8): debajo
 * del nombre del documento, `SkippedFormatsExportNotice` repite el aviso de la
 * barra, una fila por formato con «Ir a la página N». **No bloquea.**
 *
 * **1.2 (ADR-247 §5, `Components.md` §13c.4)**: el nombre va sin extensión y,
 * pegado a su derecha, `ExportOutputSelect` con las salidas del documento. Lo
 * que el diálogo dice según la salida sale de `exportOutputCopy.ts`: la
 * tarjeta de resumen, la casilla, la ranura de 62 px y el aviso de los
 * escaneos leídos con el texto del escáner. Cuando el Word limpio o el PDF con
 * texto no salen, el diálogo pasa a su estado de error con el mismo alto, y
 * ofrece «Exportar en PDF de imagen» y «Elegir otra salida».
 *
 * Tras el submit, el diálogo transiciona a `ExportProgress`
 * (`exportPhase.ts#resolveExportPhase` decide la fase a partir del estado
 * local `submitted` + `pipeline.store`). `submitted` se resetea cada vez que
 * el diálogo se abre (mismo patrón que `SettingsDialog`/`MergeDialog`), lo
 * que evita mostrar el resultado obsoleto de una exportación anterior si el
 * usuario reabre el diálogo sin haber vuelto a exportar.
 */

import type {
  EntityGroup,
  EntityTypeId,
  ExportOptions,
  ExportOutput,
} from "@anonly/anonymization-core";
import {
  CircleAlertIcon,
  FileTextIcon,
  FileWarningIcon,
  InfoIcon,
  TriangleAlertIcon,
} from "lucide-react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";

import { actions } from "../../core-adapter/actions.js";
import { useDocumentStore } from "../../store/document.store.js";
import { useEntitiesStore } from "../../store/entities.store.js";
import { usePipelineStore } from "../../store/pipeline.store.js";
import { useUnreadableInkStore } from "../../store/unreadableInk.store.js";
import { useViewerStore } from "../../store/viewer.store.js";
import { Button } from "../common/Button.js";
import { Checkbox } from "../common/Checkbox.js";
import { ConfirmDialog } from "../common/ConfirmDialog.js";
import { Dialog } from "../common/Dialog.js";
import { typeSingular } from "../entities/entityTypeLabels.js";
import { useUserTypes } from "../entities/useUserTypes.js";
import { FORMAT_NAME, formatColorFor, openingKindFor } from "../screens/openingCopy.js";
import { useSkippedFormatEntries } from "../toolbar/SkippedFormatsNotice.js";
import { countPages, firstUnseenPageIndex, scannerTextPages } from "../viewer/pageLabels.js";

import {
  DOCX_UNAVAILABLE_TEXT,
  DOCX_UNAVAILABLE_TITLE,
  EXPORT_OUTPUT_COPY,
  exportFootnote,
  exportOutputChoices,
  exportOutputError,
  initialExportOutput,
  legendDescription,
  outputSummaryTile,
  scannerTextExportNotice,
  type ExportOutputError,
} from "./exportOutputCopy.js";
import { ExportOutputSelect } from "./ExportOutputSelect.js";
import { countGroups, needsNoEnabledGroupsConfirmation } from "./exportPreflight.js";
import { ExportProgress } from "./ExportProgress.js";
import {
  buildExportOptions,
  defaultExportBasename,
  normalizeExportFilename,
} from "./exportValidation.js";
import { SkippedFormatsExportNotice } from "./SkippedFormatsExportNotice.js";
import {
  buildCoveredPages,
  computePendingPages,
  shouldConfirmPendingPages,
} from "./unreadableExportConfirmation.js";

export interface ExportDialogProps {
  readonly open: boolean;
  readonly onClose: () => void;
}

export function ExportDialog({ open, onClose }: ExportDialogProps) {
  const pageCount = useDocumentStore((state) => state.pageCount);
  const documentName = useDocumentStore((state) => state.name);
  const sourceFormat = useDocumentStore((state) => state.sourceFormat);
  // ADR-249: Word limpio disponible, páginas del texto que no se ve y del escáner.
  const overview = useDocumentStore((state) => state.overview);
  const userTypes = useUserTypes();
  const groupsByType = useEntitiesStore((state) => state.groupsByType);
  const unreadableInkPages = useUnreadableInkStore((state) => state.pages);
  const skippedEntries = useSkippedFormatEntries();

  const exportResult = usePipelineStore((state) => state.exportResult);
  const currentVersion = usePipelineStore((state) => state.currentVersion);
  const exportedVersion = usePipelineStore((state) => state.exportedVersion);
  const savedVersion = usePipelineStore((state) => state.savedVersion);
  const exportingVersion = usePipelineStore((state) => state.exportingVersion);
  const exportError = usePipelineStore((state) => state.error);

  const defaultBasename = defaultExportBasename(documentName);
  const docxUnavailable = overview?.docxUnavailable;
  const [filename, setFilename] = useState(defaultBasename);
  // ADR-247 §5: arranca en la del formato que entró y no se recuerda.
  const [output, setOutput] = useState<ExportOutput>(
    sourceFormat === null ? "pdf-image" : initialExportOutput(sourceFormat, docxUnavailable),
  );
  // ADR-247 §5: el estado de error mide lo mismo que el formulario.
  const formRef = useRef<HTMLDivElement>(null);
  const [formHeight, setFormHeight] = useState<number | null>(null);
  const [includeMarkerLegend, setIncludeMarkerLegend] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [preflightOpen, setPreflightOpen] = useState(false);
  // ADR-190 §4: filas destildadas de "Tapar página entera" en la confirmación
  // de páginas no leídas — vacío ≡ todas tildadas (default de la fila).
  const [pendingConfirmOpen, setPendingConfirmOpen] = useState(false);
  const [uncheckedPendingPages, setUncheckedPendingPages] = useState<ReadonlySet<number>>(
    new Set(),
  );

  // Re-sincroniza cada vez que se abre (mismo criterio que
  // `SettingsDialog`/`MergeDialog`), **salvo `submitted`**: si hay un
  // `exportResult` vigente, el diálogo reabre mostrándolo en vez del
  // formulario.
  //
  // Resetear `submitted` a ciegas era una pérdida de datos real: al cerrar el
  // diálogo tras exportar, el `blobUrl` seguía existiendo en `pipeline.store`
  // pero **la UI no tenía ningún camino de vuelta a él** — reabrir mostraba un
  // formulario en blanco y la única salida era volver a exportar. Reportado
  // desde la prueba manual.
  useEffect(() => {
    if (!open) return;
    const reopenOnResult = shouldReopenOnResult(exportResult, currentVersion, exportedVersion);
    // El nombre **sobrevive** al reabrir sobre un resultado: es el nombre con
    // el que se exportó, y el ancla "Descargar" lo usa. Resetearlo hacía que
    // reabrir para descargar bajara el archivo como `anonimizado.pdf` en vez
    // del nombre que el usuario había escrito.
    if (exportResult === null) {
      setFilename(defaultBasename);
      if (sourceFormat !== null) setOutput(initialExportOutput(sourceFormat, docxUnavailable));
    }
    setIncludeMarkerLegend(false);
    setPreflightOpen(false);
    setPendingConfirmOpen(false);
    setUncheckedPendingPages(new Set());
    setSubmitted(reopenOnResult);
    // `exportResult` deliberadamente fuera de las deps: lo que decide la vista
    // es su valor **al abrir**. Incluirlo haría que un export terminado
    // mientras el diálogo está abierto reejecutara el reset y borrara el
    // nombre que el usuario acaba de escribir.
  }, [open]);

  useEffect(() => {
    if (submitted && exportingVersion === null && exportResult === null && exportError === null) {
      // Cancelación sin resultado: volver al formulario para que no quede un
      // progreso infinito. Un fallo conserva la vista de error y su reintento.
      setSubmitted(false);
      return;
    }
    if (
      submitted &&
      exportingVersion === null &&
      exportError === null &&
      exportedVersion !== null &&
      currentVersion !== exportedVersion
    ) {
      setSubmitted(false);
    }
  }, [submitted, exportingVersion, exportedVersion, currentVersion, exportResult, exportError]);

  const counts = countGroups(groupsByType);
  const pendingPages = computePendingPages(unreadableInkPages, groupsByType);
  const groups = useMemo(
    (): ReadonlyArray<EntityGroup> => [...groupsByType.values()].flat(),
    [groupsByType],
  );

  const { documentPages, unseenPages } = countPages(overview, pageCount);
  const choices = sourceFormat === null ? [] : exportOutputChoices(sourceFormat, docxUnavailable);
  const summaryTile = outputSummaryTile({
    output,
    documentPages,
    unseenPages,
    includeMarkerLegend,
  });
  const footnote = exportFootnote(output, firstUnseenPageIndex(overview));
  const scannerNotice = scannerTextExportNotice(output, scannerTextPages(overview));
  const outputError: ExportOutputError | null =
    submitted && exportResult === null ? exportOutputError(exportError, groups) : null;
  const openingKind = openingKindFor(sourceFormat, documentName);
  const formatColor = formatColorFor(openingKind);
  const exportedFilename = normalizeExportFilename(filename, output, defaultBasename);

  useLayoutEffect(() => {
    if (!open || submitted || formRef.current === null) return;
    const height = formRef.current.offsetHeight;
    if (height !== formHeight) setFormHeight(height);
  });

  /** Lo último que se pidió: «Reintentar» repite eso mismo (ADR-281 §6). */
  const lastOptions = useRef<ExportOptions | null>(null);

  function request(options: ExportOptions): void {
    lastOptions.current = options;
    if (actions.requestExport(options)) setSubmitted(true);
  }

  function startExport(outputOverride?: ExportOutput): void {
    // Sin DOCUMENT_PARSED no hay documento que exportar.
    if (sourceFormat === null) return;
    const chosen = outputOverride ?? output;
    request(
      buildExportOptions({
        output: chosen,
        defaultBasename,
        filename,
        includeMarkerLegend,
        coveredPages: buildCoveredPages(pendingPages, uncheckedPendingPages),
      }),
    );
  }

  // ADR-247 §5: «Exportar en PDF de imagen» pide el export de nuevo con esa
  // salida y el mismo nombre; «Elegir otra salida» vuelve al formulario con el
  // PDF de imagen elegido.
  function exportAsImagePdf(): void {
    setOutput("pdf-image");
    startExport("pdf-image");
  }

  function chooseAnotherOutput(): void {
    setOutput("pdf-image");
    setSubmitted(false);
  }

  function proceedPastPendingPages(): void {
    if (shouldConfirmPendingPages(pendingPages)) {
      setUncheckedPendingPages(new Set());
      setPendingConfirmOpen(true);
      return;
    }
    startExport();
  }

  function handleSubmit(): void {
    if (needsNoEnabledGroupsConfirmation(counts)) {
      setPreflightOpen(true);
      return;
    }
    proceedPastPendingPages();
  }

  function togglePendingPage(pageIndex: number): void {
    setUncheckedPendingPages((current) => {
      const next = new Set(current);
      if (next.has(pageIndex)) next.delete(pageIndex);
      else next.add(pageIndex);
      return next;
    });
  }

  function handleGoToPendingPage(pageIndex: number): void {
    useViewerStore.getState().requestPageJump(pageIndex);
    setPendingConfirmOpen(false);
    // Cierra también el diálogo de export entero: es modal y taparía el
    // visor al que "Ir a la página" acaba de mandar al usuario.
    onClose();
  }

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Exportar documento anonimizado"
      size="lg"
      {...(submitted ? {} : { description: "Elegí el nombre y qué archivo querés sacar." })}
      footer={
        outputError !== null ? (
          <div className="flex items-center gap-2">
            <span className="flex-1">
              <Button variant="ghost" className="pl-0" onClick={chooseAnotherOutput}>
                Elegir otra salida
              </Button>
            </span>
            <Button variant="secondary" onClick={onClose}>
              Cerrar
            </Button>
            <Button variant="primary" className="min-w-[6.875rem]" onClick={exportAsImagePdf}>
              Exportar en PDF de imagen
            </Button>
          </div>
        ) : submitted ? undefined : (
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={onClose}>
              Cancelar
            </Button>
            <Button
              variant="primary"
              className="min-w-[6rem]"
              onClick={handleSubmit}
              disabled={exportingVersion !== null}
            >
              Exportar
            </Button>
          </div>
        )
      }
    >
      {outputError !== null ? (
        <ExportOutputErrorView
          error={outputError}
          height={formHeight}
          typeName={(type) => typeSingular(type, userTypes)}
          onGoToPage={handleGoToPendingPage}
        />
      ) : submitted ? (
        <ExportProgress
          filename={exportedFilename}
          onChangeOptions={() => setSubmitted(false)}
          onRetry={() => {
            if (lastOptions.current !== null) request(lastOptions.current);
          }}
          onClose={onClose}
        />
      ) : (
        <div ref={formRef} className="flex flex-col gap-3.5 text-sm">
          <div className="flex items-center gap-3.5 rounded-xl border border-border bg-bg-secondary px-4 py-3">
            <span
              className="relative flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-lg"
              style={{ color: formatColor }}
            >
              <span
                aria-hidden
                className="absolute inset-0 opacity-[0.12]"
                style={{ background: formatColor }}
              />
              <FileTextIcon className="relative h-5 w-5" aria-hidden />
            </span>
            <span className="flex min-w-0 flex-col gap-0.5">
              <span className="truncate font-semibold text-text-primary">
                {documentName ?? "Documento"}
              </span>
              <span className="text-text-secondary">
                Documento original · {FORMAT_NAME[openingKind]}
              </span>
            </span>
          </div>

          {/* ADR-247 §5: informativo, el mismo con cualquier salida. */}
          {docxUnavailable !== undefined ? (
            <div
              role="status"
              className="flex gap-2.5 rounded-xl border border-border bg-bg-secondary px-3.5 py-3"
            >
              <InfoIcon className="mt-0.5 h-4 w-4 shrink-0 text-text-secondary" aria-hidden />
              <span className="flex flex-col gap-0.5">
                <span className="font-semibold text-text-primary">{DOCX_UNAVAILABLE_TITLE}</span>
                <span className="text-[13px] leading-snug text-text-secondary">
                  {DOCX_UNAVAILABLE_TEXT[docxUnavailable]}
                </span>
              </span>
            </div>
          ) : null}

          {/* ADR-247 §5: no bloquea, como las páginas ilegibles (ADR-190). */}
          {scannerNotice !== null ? (
            <div
              role="status"
              className="flex flex-col gap-2.5 rounded-xl border border-warning bg-warning/10 px-3.5 py-3"
            >
              <div className="flex gap-2.5">
                <TriangleAlertIcon
                  className="mt-0.5 h-4 w-4 shrink-0 text-warning-strong"
                  aria-hidden
                />
                <span className="flex flex-col gap-0.5">
                  <span className="font-semibold text-text-primary">{scannerNotice.title}</span>
                  <span className="text-[13px] leading-snug text-text-primary">
                    {scannerNotice.text}
                  </span>
                </span>
              </div>
              <div className="flex items-center gap-2 rounded-lg border border-border bg-bg-primary py-1.5 pl-3 pr-1.5">
                <span className="min-w-0 flex-1 truncate font-semibold">{scannerNotice.pages}</span>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => handleGoToPendingPage(scannerNotice.pageIndex)}
                >
                  Ir a la página {scannerNotice.pageIndex + 1}
                </Button>
              </div>
            </div>
          ) : null}

          {/* ADR-229 §7: no bloquea; «Ir a la página N» cierra el diálogo y lleva al visor. */}
          <SkippedFormatsExportNotice entries={skippedEntries} onGoToPage={handleGoToPendingPage} />

          <div className="grid grid-cols-2 gap-3">
            <SummaryTile
              label="Entidades"
              value={`${counts.enabled} de ${counts.total}`}
              note={
                counts.disabled > 0 ? (
                  <span className="text-warning-strong">
                    {counts.disabled === 1
                      ? "1 queda sin anonimizar"
                      : `${counts.disabled} quedan sin anonimizar`}
                  </span>
                ) : null
              }
            >
              {counts.total === 1 ? "entidad será anonimizada" : "entidades serán anonimizadas"}
            </SummaryTile>
            <SummaryTile
              label={summaryTile.label}
              value={summaryTile.value}
              note={summaryTile.note}
            >
              {summaryTile.detail}
            </SummaryTile>
          </div>

          <div className="flex flex-col gap-1.5">
            <label htmlFor="export-filename" className="font-semibold text-text-secondary">
              Nombre del archivo
            </label>
            <div className="flex">
              <input
                id="export-filename"
                type="text"
                value={filename}
                autoComplete="off"
                spellCheck={false}
                onChange={(event) => setFilename(event.target.value)}
                aria-label="Nombre del archivo"
                className="h-10 min-w-0 flex-1 rounded-l-lg border border-border bg-bg-primary px-3 text-sm text-text-primary focus:relative focus:z-10 focus:outline-none focus:ring-2 focus:ring-accent"
              />
              <ExportOutputSelect value={output} choices={choices} onChange={setOutput} />
            </div>
            {/* Alto fijo: la línea de la salida no mueve lo de abajo (UX-10). */}
            <p className="m-0 line-clamp-2 h-[38px] text-text-secondary">
              {EXPORT_OUTPUT_COPY[output].line}
            </p>
            {savedVersion !== null && currentVersion !== savedVersion ? (
              <span role="status" className="text-text-secondary">
                Ya exportaste este documento anteriormente. Hay cambios pendientes de exportar.
              </span>
            ) : null}
          </div>

          <div className="flex flex-col gap-2">
            <div
              className={`flex flex-col gap-2.5 rounded-lg border px-3.5 py-3 ${
                includeMarkerLegend
                  ? "border-accent/35 bg-accent/5"
                  : "border-border bg-bg-secondary"
              }`}
            >
              <Checkbox
                id="export-include-marker-legend"
                checked={includeMarkerLegend}
                onCheckedChange={setIncludeMarkerLegend}
                label={
                  <span className="flex flex-col gap-0.5">
                    <span className="font-semibold">
                      Agregar una página con la referencia de marcadores
                    </span>
                    <span className="line-clamp-2 min-h-10 text-sm text-text-secondary">
                      {legendDescription(output)}
                    </span>
                  </span>
                }
              />
            </div>
            <ExportFootnoteSlot footnote={footnote} onGoToPage={handleGoToPendingPage} />
          </div>
        </div>
      )}

      {/*
        Anidados DENTRO de los `children` del `Dialog` de afuera (no como
        hermanos en un fragment) a propósito: dos `RadixDialog.Root`
        independientes abiertos a la vez, sin relación de anidamiento en el
        árbol de React, confunden la pila de "dismissable layers" de Radix —
        el foco que vuelve a `document.body` cuando el interno se cierra sin
        que nada más lo reciba (el caso de `PendingPagesDialog` confirmando:
        no se abre ningún diálogo detrás) se leía como una interacción "de
        afuera" del externo y lo cerraba también, perdiendo `submitted` justo
        antes de mostrar el resultado del export. Anidado como hijo real de
        `Dialog.Content`, Radix trata la pila correctamente (mismo patrón que
        documenta Radix para diálogos anidados).
      */}
      <ConfirmDialog
        open={preflightOpen}
        title="Exportar sin nada anonimizado"
        message="No hay entidades habilitadas. El documento exportado será idéntico al original. ¿Continuar?"
        confirmLabel="Continuar"
        cancelLabel="Cancelar"
        onCancel={() => setPreflightOpen(false)}
        onConfirm={() => {
          setPreflightOpen(false);
          proceedPastPendingPages();
        }}
      />

      <PendingPagesDialog
        open={pendingConfirmOpen}
        pendingPages={pendingPages}
        uncheckedPages={uncheckedPendingPages}
        onToggleCoverPage={togglePendingPage}
        onGoToPage={handleGoToPendingPage}
        onCancel={() => setPendingConfirmOpen(false)}
        onConfirm={() => {
          setPendingConfirmOpen(false);
          startExport();
        }}
      />
    </Dialog>
  );
}

/**
 * Si el diálogo reabre mostrando el resultado en vez del formulario.
 *
 * Separado del componente para poder testearlo: los tests de
 * `apps/react-client` corren en Node sin jsdom, así que lo que vive dentro de
 * un componente no se testea.
 */
export function shouldReopenOnResult(
  exportResult: { readonly blobUrl: string } | null,
  currentVersion: number,
  exportedVersion: number | null,
): boolean {
  return exportResult !== null && exportedVersion !== null && currentVersion === exportedVersion;
}

/** Un dato del resumen: la cifra grande y, debajo, qué cuenta. */
function SummaryTile({
  label,
  value,
  note,
  children,
}: {
  readonly label: string;
  readonly value: string;
  /** La línea de abajo. Se reserva siempre: las tarjetas no cambian de alto (UX-10). */
  readonly note: ReactNode;
  readonly children: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-0.5 rounded-lg border border-border bg-bg-primary px-3.5 py-3">
      <span className="font-semibold text-text-secondary">{label}</span>
      <span className="truncate text-2xl font-semibold tabular-nums leading-tight tracking-tight text-text-primary">
        {value}
      </span>
      <span className="text-text-secondary">{children}</span>
      <span className="block h-5 truncate text-[13px] text-text-secondary">{note}</span>
    </div>
  );
}

/**
 * ADR-247 §5: la ranura de 62 px debajo de la casilla. Con el Word limpio y
 * páginas del texto que no se ve, el aviso con «Ir a la página N»; si no, lo
 * que la salida deja afuera.
 */
function ExportFootnoteSlot({
  footnote,
  onGoToPage,
}: {
  readonly footnote: ReturnType<typeof exportFootnote>;
  readonly onGoToPage: (pageIndex: number) => void;
}) {
  return (
    <div className="flex h-[62px]">
      {footnote.kind === "unseen" ? (
        <div
          role="status"
          className="flex flex-1 items-center gap-2.5 rounded-[10px] border border-accent bg-accent/10 py-0 pl-3.5 pr-2"
        >
          <span className="line-clamp-3 flex-1 text-[13px] leading-snug text-text-primary">
            {footnote.text}
          </span>
          <Button variant="ghost" size="sm" onClick={() => onGoToPage(footnote.pageIndex)}>
            Ir a la página {footnote.pageIndex + 1}
          </Button>
        </div>
      ) : (
        <div className="flex flex-1 items-center rounded-[10px] border border-border bg-bg-secondary px-3.5">
          <span className="line-clamp-3 text-text-secondary">{footnote.text}</span>
        </div>
      )}
    </div>
  );
}

/**
 * ADR-247 §5: la salida pedida no salió. Mide lo mismo que el formulario
 * (`height`, medido mientras se veía); una lista larga de datos sin ubicar
 * scrollea adentro.
 */
function ExportOutputErrorView({
  error,
  height,
  typeName,
  onGoToPage,
}: {
  readonly error: ExportOutputError;
  readonly height: number | null;
  readonly typeName: (type: EntityTypeId) => string;
  readonly onGoToPage: (pageIndex: number) => void;
}) {
  return (
    <div className="flex flex-col text-sm" {...(height !== null ? { style: { height } } : {})}>
      <div
        role="alert"
        className="flex min-h-0 flex-col gap-3 rounded-xl border border-error bg-error/10 p-3.5"
      >
        <div className="flex gap-2.5">
          <CircleAlertIcon className="mt-0.5 h-4 w-4 shrink-0 text-error" aria-hidden />
          <span className="flex flex-col gap-1">
            <span className="font-semibold text-text-primary">{error.title}</span>
            <span className="text-[13.5px] leading-normal text-text-primary">{error.text}</span>
          </span>
        </div>
        {error.kind === "unlocated" && error.rows.length > 0 ? (
          <div className="min-h-0 overflow-y-auto rounded-lg border border-border bg-bg-primary">
            {error.rows.map((row, index) => (
              <div
                key={`${row.pageIndex}-${index}`}
                className="grid grid-cols-[auto_minmax(0,1fr)_auto_auto] items-center gap-3 border-t border-border py-1.5 pl-3 pr-1.5 first:border-t-0"
              >
                <span className="font-semibold text-text-secondary">
                  {row.type !== null ? typeName(row.type) : "Dato"}
                </span>
                <span className="truncate font-semibold text-text-primary">{row.value ?? "—"}</span>
                <span className="text-text-secondary">Página {row.pageIndex + 1}</span>
                <Button variant="ghost" size="sm" onClick={() => onGoToPage(row.pageIndex)}>
                  Ir a la página {row.pageIndex + 1}
                </Button>
              </div>
            ))}
          </div>
        ) : null}
      </div>
    </div>
  );
}

/**
 * Confirmación de páginas con `unreadableInk` y ninguna entidad (ADR-190 §4,
 * `ui/Components.md` §7.1). No bloquea: siempre hay un botón "Exportar" acá
 * también, a diferencia de `ManualOverlapDialog`/ADR-176.
 */
interface PendingPagesDialogProps {
  readonly open: boolean;
  readonly pendingPages: ReadonlyArray<number>;
  readonly uncheckedPages: ReadonlySet<number>;
  readonly onToggleCoverPage: (pageIndex: number) => void;
  readonly onGoToPage: (pageIndex: number) => void;
  readonly onCancel: () => void;
  readonly onConfirm: () => void;
}

function PendingPagesDialog({
  open,
  pendingPages,
  uncheckedPages,
  onToggleCoverPage,
  onGoToPage,
  onCancel,
  onConfirm,
}: PendingPagesDialogProps) {
  return (
    <Dialog
      open={open}
      onClose={onCancel}
      title="Páginas que no se pudieron leer"
      description="Estas páginas tienen contenido que no se pudo leer y no tienen nada marcado para tapar."
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onCancel}>
            Cancelar
          </Button>
          <Button variant="primary" className="min-w-[6rem]" onClick={onConfirm}>
            Exportar
          </Button>
        </div>
      }
    >
      <div className="flex flex-col gap-2 text-sm">
        {pendingPages.map((pageIndex) => (
          <div
            key={pageIndex}
            className="flex items-center gap-3 rounded-lg border border-border bg-bg-secondary px-3 py-2.5"
          >
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-warning/15 text-warning-strong">
              <FileWarningIcon className="h-4 w-4" aria-hidden />
            </span>
            <div className="flex min-w-0 flex-1 flex-col gap-1">
              <span className="font-semibold text-text-primary">Página {pageIndex + 1}</span>
              <Checkbox
                id={`pending-page-${pageIndex}-cover`}
                checked={!uncheckedPages.has(pageIndex)}
                onCheckedChange={() => onToggleCoverPage(pageIndex)}
                label="Tapar página entera"
              />
            </div>
            <Button variant="ghost" size="sm" onClick={() => onGoToPage(pageIndex)}>
              Ir a la página
            </Button>
          </div>
        ))}
      </div>
    </Dialog>
  );
}
