/**
 * El arranque del Core y su reintento (ADR-281 §7). Si `createCore` falla no hay
 * nada que analizar: la pantalla de inicio lo dice y ofrece «Reintentar».
 */

import { create } from "zustand";

import { useDetectionStore } from "../store/detection.store.js";
import { useSettingsStore } from "../store/settings.store.js";

import { deriveCoreOverrides } from "./settingsToEngineConfig.js";

import { initCore } from "./index.js";

interface CoreStartState {
  /** `retrying`: falló y se está probando de nuevo. */
  readonly status: "starting" | "ready" | "failed" | "retrying";
}

export const useCoreStart = create<CoreStartState>(() => ({ status: "starting" }));

export async function startCore(): Promise<void> {
  const { status } = useCoreStart.getState();
  if (status === "retrying") return;
  if (status === "failed") useCoreStart.setState({ status: "retrying" });
  try {
    await initCore(
      deriveCoreOverrides(useSettingsStore.getState(), useDetectionStore.getState().saved),
    );
    useCoreStart.setState({ status: "ready" });
  } catch (error: unknown) {
    console.error("No se pudo inicializar el Core.", error);
    useCoreStart.setState({ status: "failed" });
  }
}
