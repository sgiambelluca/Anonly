/** Los textos de cerrar o reiniciar con trabajo sin exportar (ADR-280 §1). Módulo puro. */

export interface LeavingCopy {
  readonly title: string;
  readonly message: string;
  readonly confirmLabel: string;
}

export function leavingCopy(reason: "close" | "update", count: number): LeavingCopy {
  const documents =
    count === 1 ? "Hay 1 documento sin exportar." : `Hay ${count} documentos sin exportar.`;
  return reason === "close"
    ? {
        title: "Cerrar Anonly",
        message: `${documents} Si cerrás, se pierden los cambios que hiciste.`,
        confirmLabel: "Cerrar Anonly",
      }
    : {
        title: "Reiniciar para actualizar",
        message: `${documents} Si reiniciás, se pierden los cambios que hiciste.`,
        confirmLabel: "Reiniciar",
      };
}
