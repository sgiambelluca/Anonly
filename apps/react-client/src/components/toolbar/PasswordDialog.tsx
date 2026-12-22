/**
 * `PasswordDialog` (`ui/Components.md` §2.7, ADR-036 §7).
 *
 * Se abre por `PDF_PASSWORD_REQUIRED`: suscripción **directa** de la UI al
 * canal `pdf` (ADR-034 §4), no vía `pipeline.store` (el bus-bridge de PR5
 * deliberadamente no expone este evento a ningún store — ver comentario en
 * `core-adapter/bus-bridge.ts` junto a `DOCUMENT_PARSED`). La suscripción en sí
 * vive en `core-adapter/bus-bridge.ts` (`subscribePasswordRequired`, agregado
 * en este PR): este componente solo la conecta a estado local dentro de un
 * `useEffect` (`ui/Components.md` §13 regla 6 — "sin useEffect para lógica de
 * negocio; solo para suscripciones del adapter").
 *
 * El cierre del diálogo se detecta observando `pipeline.store.stage`: mientras
 * la contraseña es incorrecta el pipeline se queda en `Extracting`
 * (`core/Orchestrator.md` §13 caso 3) y `PDF_PASSWORD_REQUIRED` se re-emite —
 * eso dispara "Contraseña incorrecta". En cuanto `stage` avanza a cualquier
 * otro valor (contraseña aceptada, o el documento falla por otra razón), el
 * diálogo se cierra solo. No se usa la resolución de la promesa de
 * `actions.retryWithPassword` para esto: como con contraseña incorrecta el
 * pipeline nunca llega a `Ready`/`Failed`/`Cancelled`, esa promesa podría no
 * resolver nunca mientras el usuario reintenta.
 *
 * **1.2 (ADR-242 §3, ADR-247 §2):** también pide la contraseña de un Office
 * cifrado, por `OFFICE_PASSWORD_REQUIRED` (canal `convert`). Ese documento
 * espera en `Importing`, no en `Extracting`, así que el diálogo recuerda en
 * qué etapa se abrió y se cierra cuando el pipeline sale de ella. Los textos
 * son los del lienzo de la 1.2, iguales para el PDF y el Office.
 *
 * **1.3 (ADR-256 §5):** el diálogo se abre solo cuando el documento es el que
 * está en pantalla. Si es uno en segundo plano, avisa con un toast que no se
 * va solo; el diálogo se abre desde ahí, desde su pestaña o desde la lista, y
 * «Ahora no» lo deja esperando. Por eso `open` vive en `documentsUi.store`.
 *
 * Seguridad (`architecture/08_Security_Model.md` §7): el input nunca se
 * loguea ni persiste — vive solo en estado de React, `type="password"`, sin
 * autocompletado, y se descarta apenas se llama a `retryWithPassword`.
 */

import { PipelineStage } from "@anonly/anonymization-core";
import { useEffect, useRef, useState } from "react";

import { actions } from "../../core-adapter/actions.js";
import {
  subscribeOfficePasswordRequired,
  subscribePasswordRequired,
} from "../../core-adapter/bus-bridge.js";
import { closeTab } from "../../core-adapter/documentQueue.js";
import { subscribeToLiveCore } from "../../core-adapter/index.js";
import { useDocumentStore } from "../../store/document.store.js";
import { useDocumentsUi } from "../../store/documentsUi.js";
import { useDocumentTabs } from "../../store/documentTabs.js";
import { usePipelineStore } from "../../store/pipeline.store.js";
import { Button } from "../common/Button.js";
import { ConfirmDialog } from "../common/ConfirmDialog.js";
import { Dialog } from "../common/Dialog.js";
import { FieldHint } from "../common/FieldHint.js";
import { fieldBorderClass } from "../common/fieldHintText.js";
import { dismissToastIfCurrent, showToast } from "../common/toast.js";

interface Asking {
  readonly documentId: string;
  /** La etapa en la que espera: `Extracting` un PDF, `Importing` un Office. */
  readonly stage: PipelineStage;
  readonly wrong: boolean;
}

function close(): void {
  useDocumentsUi.setState({ passwordOpen: false });
}

export function PasswordDialog() {
  const requested = useDocumentsUi((state) => state.passwordOpen);
  const [asking, setAsking] = useState<Asking | null>(null);
  const [password, setPassword] = useState("");
  const [confirmCloseOpen, setConfirmCloseOpen] = useState(false);
  const submittedFor = useRef<string | null>(null);
  const toastId = useRef<number | null>(null);
  // La contraseña puede ser de una pestaña en segundo plano.
  const running = useDocumentTabs((state) => state.running);
  const background = useDocumentTabs((state) => state.selected !== null);
  const alone = useDocumentTabs((state) => state.tabs.length <= 1);
  const useTargetPipeline = usePipelineStore.forTab(running);
  const useTargetDocument = useDocumentStore.forTab(running);
  const stage = useTargetPipeline((state) => state.stage);
  const targetId = useTargetDocument((state) => state.id);
  const fileName = useTargetDocument((state) => state.name) ?? "El documento";

  // Deja de pedirla cuando el pipeline sale de la etapa en la que esperaba
  // (contraseña aceptada, o falló por otra razón) o cuando se quita el documento.
  const waiting = asking !== null && asking.documentId === targetId && asking.stage === stage;
  const open = requested && waiting;

  useEffect(() => {
    function ask(next: Asking): void {
      const { running: tab, selected } = useDocumentTabs.getState();
      const target = useDocumentStore.forTab(tab).getState();
      if (next.documentId !== target.id) return;
      setAsking(next);
      setPassword("");
      if (selected === null || submittedFor.current === next.documentId) {
        useDocumentsUi.setState({ passwordOpen: true });
        return;
      }
      toastId.current = showToast({
        title: `${target.name ?? "Un documento"} tiene contraseña`,
        description: "Los que siguen esperan hasta que la escribas o lo quites.",
        tone: "warning",
        persistent: true,
        actions: [
          {
            label: "Escribir la contraseña",
            run: () => useDocumentsUi.setState({ listOpen: false, passwordOpen: true }),
          },
        ],
      }).id;
    }

    // `subscribeToLiveCore`, no `initCore()` (PR17.3): este componente solo
    // necesita el bus, nunca debe tener autoridad para arrancar `createCore()`
    // — eso es exclusivo de `App.tsx`, que le pasa el `EngineConfigOverrides`
    // derivado de `settings.store` (PR16.5). Y sigue al Core vivo (ADR-194
    // §9): cada Core tiene su propio bus, y tras una recreación el evento del
    // Core nuevo no llegaría a una suscripción hecha al montar.
    return subscribeToLiveCore((bus) => {
      const offPdf = subscribePasswordRequired(bus, (documentId) =>
        ask({
          documentId,
          stage: PipelineStage.Extracting,
          wrong: submittedFor.current === documentId,
        }),
      );
      // Caso 4quinquies del Orchestrator: `incorrect` dice si la que llegó no
      // era la correcta; el primer aviso llega con `false`.
      const offOffice = subscribeOfficePasswordRequired(bus, (documentId, incorrect) =>
        ask({ documentId, stage: PipelineStage.Importing, wrong: incorrect }),
      );
      return () => {
        offPdf();
        offOffice();
      };
    });
  }, []);

  useEffect(() => {
    if (asking === null || waiting) return;
    close();
    setAsking(null);
    setPassword("");
    setConfirmCloseOpen(false);
    submittedFor.current = null;
  }, [asking, waiting]);

  // El aviso no sobrevive a lo que pide: se abrió el diálogo o ya no hace falta.
  useEffect(() => {
    if (toastId.current === null || (waiting && !open)) return;
    dismissToastIfCurrent(toastId.current);
    toastId.current = null;
  }, [waiting, open]);

  function handleSubmit(): void {
    if (password.length === 0) return;
    submittedFor.current = targetId;
    setAsking((current) => (current === null ? null : { ...current, wrong: false }));
    void actions.retryWithPassword(password);
    // El password nunca se persiste ni se loguea (08_Security_Model.md §7):
    // se descarta del estado local apenas se envía.
    setPassword("");
  }

  /** En segundo plano queda esperando; si es el que se ve, salir es cerrarlo. */
  function handleDismiss(): void {
    if (background) {
      setPassword("");
      close();
    } else {
      setConfirmCloseOpen(true);
    }
  }

  const wrong = asking?.wrong === true;
  return (
    <>
      <Dialog
        open={open}
        onClose={handleDismiss}
        title={`${fileName} tiene contraseña`}
        description="Anonly la usa solo para abrir el archivo y no la guarda."
        hideCloseButton
      >
        <form
          onSubmit={(event) => {
            event.preventDefault();
            handleSubmit();
          }}
          className="flex flex-col gap-3"
        >
          <div className="flex flex-col gap-1">
            <label htmlFor="pdf-password" className="text-sm font-medium text-text-secondary">
              Contraseña
            </label>
            <input
              id="pdf-password"
              type="password"
              autoComplete="off"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              aria-invalid={wrong}
              aria-describedby="pdf-password-hint"
              className={`rounded-md border ${fieldBorderClass(wrong)} px-3 py-1.5 text-sm text-text-primary focus:outline-none focus:ring-2 focus:ring-accent`}
            />
            {/* Línea de ayuda (§11b.17): siempre ocupa su renglón. */}
            <FieldHint
              id="pdf-password-hint"
              help="Distingue mayúsculas de minúsculas."
              error={wrong ? "La contraseña no es correcta. Probá de nuevo." : null}
            />
          </div>
          <div className="flex justify-end gap-2 pt-1">
            <Button type="button" variant="secondary" onClick={handleDismiss}>
              {background ? "Ahora no" : "Cancelar"}
            </Button>
            <Button type="submit" variant="primary" disabled={password.length === 0}>
              Abrir
            </Button>
          </div>
        </form>
      </Dialog>

      <ConfirmDialog
        open={confirmCloseOpen && open}
        title={`Cerrar ${fileName}`}
        message={
          alone ? "Volvés a la pantalla de inicio." : "Los otros documentos siguen como están."
        }
        confirmLabel="Cerrar documento"
        cancelLabel="Volver"
        variant="danger"
        onCancel={() => setConfirmCloseOpen(false)}
        onConfirm={() => {
          if (running) closeTab(running);
          else actions.closeDocument();
        }}
      />
    </>
  );
}
