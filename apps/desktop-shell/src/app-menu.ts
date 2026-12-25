/**
 * El menú de la aplicación (ADR-280 §3): en español, y sin «Recargar», que
 * cierra todos los documentos.
 */

import type { MenuItemConstructorOptions } from "electron";

export interface AppMenuOptions {
  readonly platform: NodeJS.Platform;
  readonly isPackaged: boolean;
}

const SEPARATOR: MenuItemConstructorOptions = { type: "separator" };

export function appMenuTemplate({
  platform,
  isPackaged,
}: AppMenuOptions): MenuItemConstructorOptions[] {
  const mac = platform === "darwin";
  return [
    ...(mac
      ? [
          {
            label: "Anonly",
            submenu: [
              { role: "about", label: "Acerca de Anonly" },
              SEPARATOR,
              { role: "hide", label: "Ocultar Anonly" },
              { role: "hideOthers", label: "Ocultar otros" },
              { role: "unhide", label: "Mostrar todo" },
              SEPARATOR,
              { role: "quit", label: "Salir de Anonly" },
            ],
          } satisfies MenuItemConstructorOptions,
        ]
      : [
          {
            label: "Archivo",
            submenu: [{ role: "quit", label: "Salir de Anonly" }],
          } satisfies MenuItemConstructorOptions,
        ]),
    {
      label: "Edición",
      submenu: [
        { role: "undo", label: "Deshacer" },
        { role: "redo", label: "Rehacer" },
        SEPARATOR,
        { role: "cut", label: "Cortar" },
        { role: "copy", label: "Copiar" },
        { role: "paste", label: "Pegar" },
        { role: "selectAll", label: "Seleccionar todo" },
      ],
    },
    {
      label: "Ver",
      submenu: [
        { role: "zoomIn", label: "Agrandar la interfaz" },
        { role: "zoomOut", label: "Achicar la interfaz" },
        { role: "resetZoom", label: "Tamaño normal" },
        SEPARATOR,
        { role: "togglefullscreen", label: "Pantalla completa" },
        ...(isPackaged
          ? []
          : [
              SEPARATOR,
              {
                role: "toggleDevTools",
                label: "Herramientas de desarrollo",
              } satisfies MenuItemConstructorOptions,
            ]),
      ],
    },
    {
      label: "Ventana",
      submenu: [
        { role: "minimize", label: "Minimizar" },
        { role: "close", label: "Cerrar" },
      ],
    },
  ];
}
