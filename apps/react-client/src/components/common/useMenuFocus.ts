/**
 * El foco en un menú flotante de botones (UX_Guidelines §9): al abrirse entra al
 * menú, las flechas, Inicio y Fin lo recorren, y al cerrarse vuelve a donde
 * estaba. `Tab` sigue andando como siempre: no es un `role="menu"`.
 */

import { useEffect, type RefObject } from "react";

/** A dónde lleva una tecla; `null` si no es de las que recorren el menú. */
export function nextMenuIndex(key: string, current: number, count: number): number | null {
  if (count === 0) return null;
  switch (key) {
    case "ArrowDown":
      return (current + 1) % count;
    case "ArrowUp":
      return current <= 0 ? count - 1 : current - 1;
    case "Home":
      return 0;
    case "End":
      return count - 1;
    default:
      return null;
  }
}

function focusables(menu: HTMLElement): ReadonlyArray<HTMLElement> {
  return [
    ...menu.querySelectorAll<HTMLElement>(
      "button:not(:disabled), input:not(:disabled), a[href], select:not(:disabled)",
    ),
  ];
}

export function useMenuFocus(
  open: boolean,
  menuRef: RefObject<HTMLElement | null>,
  /** `false` en un panel con campos, donde las flechas son del campo. */
  arrows = true,
): void {
  useEffect(() => {
    const menu = menuRef.current;
    if (!open || menu === null) return;
    const opener = document.activeElement;
    const items = focusables(menu);
    // El elegido, si lo hay, es de donde se quiere partir.
    (items.find((item) => item.getAttribute("aria-pressed") === "true") ?? items[0])?.focus({
      preventScroll: true,
    });

    function handleKeydown(event: KeyboardEvent): void {
      if (menu === null || !(event.target instanceof HTMLElement)) return;
      const current = focusables(menu);
      const next = nextMenuIndex(event.key, current.indexOf(event.target), current.length);
      if (next === null) return;
      event.preventDefault();
      event.stopPropagation();
      current[next]?.focus();
    }
    if (arrows) menu.addEventListener("keydown", handleKeydown);
    return () => {
      menu.removeEventListener("keydown", handleKeydown);
      // Si el foco ya se fue a otro lado (un diálogo, otro clic), se lo deja.
      const active = document.activeElement;
      const lost = active === null || active === document.body || menu.contains(active);
      if (lost && opener instanceof HTMLElement && opener.isConnected) {
        opener.focus({ preventScroll: true });
      }
    };
  }, [open, menuRef, arrows]);
}
