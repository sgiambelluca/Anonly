import { PipelineStage } from "@anonly/anonymization-core";
import { describe, expect, it } from "vitest";

import { closeConfirmation, closeLabel } from "../components/documents/closeRequest.js";
import { exportFollowUp, type FollowUpDocument } from "../components/documents/exportFollowUp.js";
import { queueSections, summarizeQueue } from "../components/documents/queueSummary.js";
import {
  describeTab,
  shortStageLabel,
  tabKind,
  type TabFacts,
  type TabStatusInput,
} from "../components/documents/tabStatus.js";

// ADR-256: las decisiones de la interfaz de varios documentos.

const IDLE: TabFacts = {
  stage: PipelineStage.Idle,
  running: false,
  waiting: false,
  asksPassword: false,
};

function input(patch: Partial<TabStatusInput>): TabStatusInput {
  return {
    ...IDLE,
    paused: false,
    viewed: false,
    exported: false,
    preparingDetector: false,
    counter: null,
    percent: null,
    formatName: "PDF",
    ...patch,
  };
}

describe("tabKind", () => {
  it.each([
    [PipelineStage.Ready, "ready"],
    [PipelineStage.Exporting, "ready"],
    [PipelineStage.Done, "ready"],
    [PipelineStage.Failed, "failed"],
    [PipelineStage.Cancelled, "failed"],
    [PipelineStage.Detecting, "analysing"],
  ] as const)("sin turno ni espera, %s es %s", (stage, kind) => {
    expect(tabKind({ ...IDLE, stage })).toBe(kind);
  });

  it("la espera y el turno mandan sobre la etapa, y la contraseña sobre todo", () => {
    expect(tabKind({ ...IDLE, waiting: true })).toBe("waiting");
    // Terminó de analizar pero todavía no soltó el turno: no se puede abrir.
    expect(tabKind({ ...IDLE, running: true, stage: PipelineStage.Ready })).toBe("analysing");
    expect(tabKind({ ...IDLE, running: true, asksPassword: true })).toBe("password");
  });
});

describe("describeTab", () => {
  it("un resultado que nadie abrió se anuncia y uno ya visto dice que falta exportar", () => {
    const fresh = describeTab(input({ stage: PipelineStage.Ready }));
    expect(fresh).toMatchObject({ text: "Listo para revisar", tone: "accent", fresh: true });
    const seen = describeTab(input({ stage: PipelineStage.Ready, viewed: true }));
    expect(seen).toMatchObject({ text: "Sin exportar", tone: "neutral", fresh: false });
  });

  it("exportado cambia de ícono y de texto, no solo de color", () => {
    const status = describeTab(input({ stage: PipelineStage.Done, viewed: true, exported: true }));
    expect(status).toMatchObject({ text: "Exportado", icon: "exported", tone: "success" });
  });

  it("analizando cuenta páginas cuando las hay y si no nombra la etapa", () => {
    const counting = describeTab(
      input({
        running: true,
        stage: PipelineStage.OCRing,
        counter: { current: 15, total: 72 },
        percent: 20,
      }),
    );
    expect(counting).toMatchObject({ text: "Página 15 de 72", percent: 20, icon: "clock" });
    const opening = describeTab(input({ running: true, stage: PipelineStage.Extracting }));
    expect(opening).toMatchObject({ text: "Abriendo…", percent: 0 });
  });

  it("en pausa conserva la barra y la lista dice en qué página quedó", () => {
    const paused = describeTab(
      input({
        running: true,
        paused: true,
        stage: PipelineStage.Detecting,
        counter: { current: 3, total: 9 },
        percent: 33,
      }),
    );
    expect(paused).toMatchObject({ text: "En pausa", icon: "paused", percent: 33 });
    expect(paused.listText).toBe("En pausa en la página 3 de 9");
    expect(describeTab(input({ running: true, paused: true })).listText).toBe("En pausa");
  });

  it("en espera, con contraseña y con error no llevan barra", () => {
    const waiting = describeTab(input({ waiting: true, formatName: "Word" }));
    expect(waiting).toMatchObject({ text: "En espera", listText: "Word", percent: null });
    const locked = describeTab(input({ running: true, asksPassword: true }));
    expect(locked).toMatchObject({ text: "Pide contraseña", icon: "lock", percent: null });
    const failed = describeTab(input({ stage: PipelineStage.Failed }));
    expect(failed).toMatchObject({ text: "No se pudo abrir", icon: "alert", percent: null });
    const cancelled = describeTab(input({ stage: PipelineStage.Cancelled }));
    expect(cancelled.text).toBe("Análisis cancelado");
  });

  it("la etapa en una palabra", () => {
    expect(shortStageLabel(PipelineStage.OCRing, false)).toBe("Leyendo…");
    expect(shortStageLabel(PipelineStage.Detecting, false)).toBe("Escaneando…");
    expect(shortStageLabel(PipelineStage.Detecting, true)).toBe("Preparando el detector…");
    expect(shortStageLabel(PipelineStage.Grouping, false)).toBe("Ordenando…");
  });
});

describe("summarizeQueue", () => {
  it("cuenta el que se analiza sobre el total", () => {
    expect(summarizeQueue(["ready", "analysing", "waiting"], false)).toMatchObject({
      text: "Analizando 2 de 3",
      shortText: "2 de 3",
    });
  });

  it("en pausa dice cuántos faltan", () => {
    expect(summarizeQueue(["ready", "analysing", "waiting"], true).text).toBe("En pausa, faltan 2");
    expect(summarizeQueue(["ready", "waiting"], true).text).toBe("En pausa, falta 1");
  });

  it("una contraseña pendiente manda, porque frena a los demás", () => {
    expect(summarizeQueue(["password", "waiting"], true)).toMatchObject({
      text: "Falta una contraseña",
      tone: "warning",
    });
  });

  it("con todo terminado solo dice cuántos hay", () => {
    expect(summarizeQueue(["ready", "failed", "ready"], false).text).toBe("3 documentos");
  });
});

describe("queueSections", () => {
  const items = [
    { item: "a", kind: "ready" },
    { item: "b", kind: "failed" },
    { item: "c", kind: "analysing" },
    { item: "d", kind: "waiting" },
    { item: "e", kind: "waiting" },
  ] as const;

  it("agrupa por lo que piden y solo reordena los que esperan", () => {
    const sections = queueSections(items, false);
    expect(sections.map(({ title, items: rows }) => [title, rows])).toEqual([
      ["Para resolver", ["b"]],
      ["Analizando", ["c"]],
      ["En espera", ["d", "e"]],
      ["Terminados", ["a"]],
    ]);
    expect(sections.filter((section) => section.sortable).map(({ title }) => title)).toEqual([
      "En espera",
    ]);
  });

  it("la sección del turno dice «En pausa» y las vacías no aparecen", () => {
    expect(queueSections([{ item: "c", kind: "analysing" }], true).map((s) => s.title)).toEqual([
      "En pausa",
    ]);
  });
});

describe("closeConfirmation", () => {
  const base = { name: "acta.pdf", exported: false, alone: false, reviewed: false };

  it("no pregunta cuando no hay nada que perder", () => {
    expect(closeConfirmation({ ...base, kind: "waiting" })).toBeNull();
    expect(closeConfirmation({ ...base, kind: "password" })).toBeNull();
    expect(closeConfirmation({ ...base, kind: "failed" })).toBeNull();
  });

  it("cancelar un análisis dice qué pasa con los demás, o que se vuelve al inicio", () => {
    expect(closeConfirmation({ ...base, kind: "analysing" })).toMatchObject({
      title: "Cancelar el análisis de acta.pdf",
      message: "Los otros documentos siguen como están.",
      confirmLabel: "Cancelar análisis",
    });
    expect(closeConfirmation({ ...base, kind: "analysing", alone: true })?.message).toBe(
      "Volvés a la pantalla de inicio.",
    );
    expect(closeConfirmation({ ...base, kind: "analysing", reviewed: true })?.message).toBe(
      "Los cambios que hiciste se pierden.",
    );
  });

  it("cerrar uno listo dice si ya se exportó", () => {
    expect(closeConfirmation({ ...base, kind: "ready", reviewed: true })?.message).toMatch(
      /^Todavía no lo exportaste/,
    );
    expect(
      closeConfirmation({ ...base, kind: "ready", reviewed: true, exported: true })?.message,
    ).toMatch(/^Ya lo exportaste/);
  });

  it("uno que falló después de revisarse también pregunta: tiene ediciones", () => {
    expect(closeConfirmation({ ...base, kind: "failed", reviewed: true })?.title).toBe(
      "Cerrar acta.pdf",
    );
  });

  it("la × dice lo que hace", () => {
    expect(closeLabel("ready")).toBe("Cerrar documento");
    expect(closeLabel("analysing")).toBe("Cancelar el análisis de");
    expect(closeLabel("waiting")).toBe("Quitar");
  });
});

describe("exportFollowUp", () => {
  const doc = (
    name: string,
    patch: Partial<FollowUpDocument<string>> = {},
  ): FollowUpDocument<string> => ({ item: name, name, kind: "ready", exported: false, ...patch });

  it("ofrece el siguiente sin exportar en el orden de las pestañas, dando la vuelta", () => {
    const documents = [doc("a"), doc("b", { exported: true }), doc("c", { exported: true })];
    expect(exportFollowUp(documents, "b")).toEqual({
      title: "Exportaste b",
      description: "Sigue sin exportar a.",
      next: "a",
    });
  });

  it("no dice que terminó si quedan otros sin analizar", () => {
    const documents = [doc("a", { exported: true }), doc("b", { kind: "waiting" })];
    expect(exportFollowUp(documents, "a")).toMatchObject({
      next: null,
      description: "Los que faltan todavía no terminaron de analizarse.",
    });
  });

  it("con todos exportados lo dice, y un fallido no cuenta como pendiente", () => {
    const documents = [doc("a", { exported: true }), doc("b", { kind: "failed" })];
    expect(exportFollowUp(documents, "a")?.description).toBe("No queda ninguno sin exportar.");
  });

  it("con un solo documento no hay aviso", () => {
    expect(exportFollowUp([doc("a", { exported: true })], "a")).toBeNull();
    expect(exportFollowUp([doc("a"), doc("b")], "otro")).toBeNull();
  });
});
