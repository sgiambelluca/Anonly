/** Qué hacer cuando se cae el proceso de la pantalla (ADR-280 §4). */

export type CrashAction = "ignore" | "recover" | "give-up";

/** Dos caídas en este plazo no son mala suerte: volver a cargar entraría en un bucle. */
export const CRASH_LOOP_WINDOW_MS = 60_000;

export function createCrashPolicy(now: () => number): (reason: string) => CrashAction {
  let last: number | null = null;
  return (reason) => {
    if (reason === "clean-exit") return "ignore";
    const at = now();
    const looping = last !== null && at - last < CRASH_LOOP_WINDOW_MS;
    last = at;
    return looping ? "give-up" : "recover";
  };
}
