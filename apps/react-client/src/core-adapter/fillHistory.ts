/** Lo que se puede deshacer en «Editar y firmar», en un solo orden: lo agregado y lo corregido. */

let steps: (() => void)[] = [];

/** `undo` deja todo como estaba antes del cambio que se está por hacer. */
export function remember(undo: () => void): void {
  steps.push(undo);
}

export function undoFill(): void {
  steps.pop()?.();
}

export function forgetFillHistory(): void {
  steps = [];
}
