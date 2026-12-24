/** Suma las páginas de otro PDF y cuenta cómo salió (ADR-258 §13). */

import { insertPagesFrom, undoPages } from "../../core-adapter/fileTools.js";
import { showToast } from "../common/toast.js";
import { shortcutHint } from "../toolbar/shortcutHint.js";

import { pageCountLabel } from "./convertModel.js";

export async function addPagesFrom(file: File): Promise<void> {
  const result = await insertPagesFrom(file);
  if (result === null) return;
  if ("problem" in result) {
    showToast({ title: `No se agregó ${file.name}`, description: result.problem, tone: "error" });
    return;
  }
  showToast({
    title: `${pageCountLabel(result.added)} de ${file.name}`,
    description: "Están al final. Arrastralas al lugar que quieras.",
    actions: [{ label: "Deshacer", shortcut: shortcutHint("undo"), run: undoPages }],
  });
}
