/** Las pistas de atajo de los avisos y botones, con las teclas de este sistema. */
import { readShellPlatform } from "../../core-adapter/settingsToEngineConfig.js";

import { shortcutText, type ShortcutId } from "./shortcuts.js";

export function shortcutHint(id: ShortcutId): string {
  return shortcutText(id, readShellPlatform() === "macos" ? "mac" : "other");
}
