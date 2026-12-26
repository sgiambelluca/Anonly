/**
 * Pregunta antes de cerrar con trabajo sin exportar (ADR-280 §1). Puro: el
 * diálogo lo dibuja el renderer y las acciones llegan inyectadas.
 */

export interface CancelableEvent {
  readonly defaultPrevented: boolean;
  preventDefault(): void;
}

export interface CloseGuardDeps {
  /** Le pide al renderer que pregunte. */
  ask(): void;
  closeWindow(): void;
  quit(): void;
}

export interface CloseGuard {
  /** Un valor que no sea `boolean` se ignora. */
  setUnsavedWork(value: unknown): void;
  /** Sin respuesta posible no se pregunta: el proceso no contesta o se cayó. */
  setResponsive(responsive: boolean): void;
  /** Ya se confirmó en otro lado: el próximo cierre pasa. */
  approve(): void;
  /** Lo que se había confirmado no pasó: se vuelve a preguntar. */
  revoke(): void;
  /** La ventana es otra: nada de lo anterior vale. */
  reset(): void;
  onWindowClose(event: CancelableEvent): void;
  onBeforeQuit(event: CancelableEvent): void;
  answer(accepted: unknown): void;
}

export function createCloseGuard(deps: CloseGuardDeps): CloseGuard {
  let unsaved = false;
  let responsive = true;
  let approved = false;
  let pending: "close" | "quit" | null = null;

  function hold(event: CancelableEvent, kind: "close" | "quit"): void {
    if (event.defaultPrevented || approved || !unsaved || !responsive) return;
    event.preventDefault();
    // Salir de la aplicación abarca cerrar la ventana.
    pending = pending === "quit" ? "quit" : kind;
    deps.ask();
  }

  return {
    setUnsavedWork(value) {
      if (typeof value === "boolean") unsaved = value;
    },
    setResponsive(value) {
      responsive = value;
    },
    approve() {
      approved = true;
    },
    revoke() {
      approved = false;
    },
    reset() {
      unsaved = false;
      responsive = true;
      approved = false;
      pending = null;
    },
    onWindowClose: (event) => hold(event, "close"),
    onBeforeQuit: (event) => hold(event, "quit"),
    answer(accepted) {
      const kind = pending;
      pending = null;
      if (kind === null || accepted !== true) return;
      approved = true;
      if (kind === "quit") deps.quit();
      else deps.closeWindow();
    },
  };
}
