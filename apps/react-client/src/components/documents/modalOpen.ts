/**
 * Hay un diálogo modal abierto. Mientras tanto no se agregan documentos: el
 * usuario está decidiendo otra cosa. La lista «Documentos» y los globos no
 * cuentan, porque no son modales (Radix marca los suyos con `data-state`).
 */
export function isModalOpen(): boolean {
  return document.querySelector('[role="dialog"][data-state="open"]') !== null;
}
