/**
 * Estado de pantalla de la lista «Documentos» y de los diálogos de la cola
 * (ADR-256 §3, §5 y §6). Es de la ventana y no de un documento, así que no usa
 * los stores por pestaña.
 */
import { create } from "zustand";

import type { CloseConfirmation } from "../components/documents/closeRequest.js";
import type { TabKind } from "../components/documents/tabStatus.js";

import type { DocumentTab } from "./documentTabs.js";

interface DocumentsUiState {
  /** La lista flotante «Documentos». */
  readonly listOpen: boolean;
  /** El diálogo de contraseña del turno en curso. */
  readonly passwordOpen: boolean;
  /** El documento que se pidió cerrar o cancelar y espera confirmación. */
  readonly closing: {
    readonly tab: DocumentTab;
    /** En qué estaba cuando se preguntó. */
    readonly kind: TabKind;
    readonly confirmation: CloseConfirmation;
  } | null;
  /** «Exportar varios» (ADR-281 §3). */
  readonly batchOpen: boolean;
  /** Se pidió cerrar la aplicación, o reiniciarla para actualizar, con trabajo sin exportar. */
  readonly leaving: "close" | "update" | null;
}

export const useDocumentsUi = create<DocumentsUiState>(() => ({
  listOpen: false,
  passwordOpen: false,
  closing: null,
  batchOpen: false,
  leaving: null,
}));
