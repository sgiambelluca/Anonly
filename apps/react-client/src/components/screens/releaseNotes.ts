/**
 * `releaseNotes.ts` — las novedades de cada versión, escritas para quien usa la
 * aplicación (`ui/Components.md` §2.9b, ADR-216 §3 y §4).
 *
 * Es un dato `readonly` tipado que se compila dentro de la interfaz, igual que
 * el número de versión (`__ANONLY_VERSION__`): el menú de novedades del pie de
 * `LoadScreen` no se conecta a nada (`PRIVACY.md`, ADR-216 Contexto §3). El
 * detalle completo sigue en GitHub Releases; los `CHANGELOG.md` de Changesets
 * son el registro técnico y no alimentan esto.
 *
 * **Reglas de redacción** (ADR-216 §3):
 *
 * - Se escribe para quien usa la aplicación. Sin ADR, sin nombres de archivos,
 *   paquetes ni herramientas.
 * - Una oración por novedad, de 140 caracteres como máximo.
 * - Dos o tres novedades por versión alcanzan.
 * - Cuando cambia la detección, una novedad lo dice: el mismo documento puede
 *   dar otro resultado (`Roadmap_1.x.md` §2).
 *
 * **Al preparar un release**, la entrada de la versión nueva va primera y se
 * escribe después de `pnpm run version` (`RELEASING.md`). El test
 * `release-notes.test.ts` falla hasta que la primera entrada coincide con la
 * versión de `apps/desktop-shell/package.json`: es lo que impide publicar una
 * versión sin novedades. Solo figuran las versiones estables publicadas: la lista
 * empieza en la 1.0.0.
 */

/** Qué clase de novedad es (ADR-216 §3). */
export type ReleaseNoteKind =
  /** Algo que antes no se podía hacer. */
  | "new"
  /** Algo que ya existía y ahora funciona mejor. */
  | "improvement"
  /** Algo que fallaba. */
  | "fix";

export interface ReleaseNote {
  readonly kind: ReleaseNoteKind;
  /** Una oración, de 140 caracteres como máximo. */
  readonly text: string;
}

export interface ReleaseNotesEntry {
  /** `X.Y.Z`, igual que `package.json`. */
  readonly version: string;
  /** Fecha de publicación, `AAAA-MM-DD`. */
  readonly date: string;
  /** Un resumen de una línea, opcional. */
  readonly summary?: string;
  readonly notes: ReadonlyArray<ReleaseNote>;
}

/** Más nueva primero. */
export const RELEASE_NOTES: ReadonlyArray<ReleaseNotesEntry> = [
  {
    version: "1.3.2",
    date: "2026-12-26",
    summary: "Corregí el texto de un PDF y exportá varios documentos juntos.",
    notes: [
      {
        kind: "new",
        text: "Editá el texto que un PDF ya trae: en «Editar y firmar», hacé clic en un párrafo y corregilo.",
      },
      {
        kind: "new",
        text: "Exportá varios documentos juntos y repasá de a una las sugerencias marcadas con «?».",
      },
      {
        kind: "improvement",
        text: "Cambió la detección: tapa menos montos y leyes y encuentra más nombres. El mismo documento puede dar otro resultado.",
      },
      {
        kind: "improvement",
        text: "Anonly avisa si cerrás con trabajo sin exportar o si alguna página quedó sin analizar, y te deja reintentarla.",
      },
      {
        kind: "improvement",
        text: "Al revisar las palabras dudosas de un escaneo, «Volver atrás» te devuelve a la anterior si salteaste una sin querer.",
      },
    ],
  },
  {
    version: "1.3.1",
    date: "2026-12-24",
    notes: [
      {
        kind: "new",
        text: "Al convertir un escaneo, podés revisar las palabras que Anonly leyó con dudas y corregirlas antes de guardar.",
      },
    ],
  },
  {
    version: "1.3.0",
    date: "2026-12-24",
    summary: "Trabajá con varios documentos a la vez y convertí archivos.",
    notes: [
      {
        kind: "new",
        text: "Abrí varios documentos, cada uno en su pestaña: mientras revisás uno, Anonly analiza los siguientes.",
      },
      {
        kind: "new",
        text: "Convertí, uní, separá, editá o firmá archivos desde Inicio, sin que salgan de tu equipo. Convertir no anonimiza.",
      },
      {
        kind: "fix",
        text: "Un escaneo con un sello encima ahora se lee entero. Cambió la detección: revisá las copias que ya hiciste.",
      },
    ],
  },
  {
    version: "1.2.0",
    date: "2026-12-19",
    summary: "Ahora podés abrir Word, Excel, PowerPoint e imágenes.",
    notes: [
      {
        kind: "new",
        text: "Podés exportar un PDF/A de imagen o con texto y, si abriste un Word compatible, guardar una copia editable.",
      },
      {
        kind: "new",
        text: "Usá el modo «Iniciales» para mostrar «A.P.» en lugar de «Ana Pérez».",
      },
      {
        kind: "improvement",
        text: "Si un escaneo ya trae texto, en Configuración podés pedir que Anonly lea también la imagen para detectar más datos.",
      },
    ],
  },
  {
    version: "1.1.0",
    date: "2026-11-22",
    summary: "Detección a medida: tus propios tipos de entidad y formatos.",
    notes: [
      {
        kind: "new",
        text: "Podés crear tus propios tipos de entidad y armar, pieza por pieza, los formatos que Anonly tiene que reconocer y tapar.",
      },
      {
        kind: "new",
        text: "Los formatos que trae Anonly se pueden prender y apagar, y algunos se pueden copiar y ajustar a tu caso.",
      },
      {
        kind: "new",
        text: "Tus formatos se pueden guardar en un archivo para usarlos en otra computadora o compartirlos.",
      },
      {
        kind: "new",
        text: "Con un documento abierto podés crear un tipo nuevo al vuelo y, si te sirve, guardarlo para los próximos.",
      },
      {
        kind: "improvement",
        text: "La lista de entidades suma filtros, el visor dice cuál de tus formatos detectó cada dato y Configuración muestra los atajos.",
      },
      {
        kind: "improvement",
        text: "Un clic sobre un dato resaltado en el documento lo selecciona en la lista de entidades.",
      },
      {
        kind: "improvement",
        text: "El segundo escaneo de un documento usa menos memoria.",
      },
      {
        kind: "improvement",
        text: "Mejoras de seguridad y componentes internos actualizados.",
      },
    ],
  },
  {
    version: "1.0.2",
    date: "2026-10-12",
    notes: [
      {
        kind: "new",
        text: "Ahora podés consultar las novedades de cada versión y ver qué texto queda visible antes de eliminar una entidad.",
      },
      {
        kind: "fix",
        text: "Mejora la detección de direcciones y emails; el mismo documento puede dar otro resultado.",
      },
      {
        kind: "fix",
        text: "Las etiquetas largas conservan la letra del renglón y la búsqueda sigue el texto visible en el PDF anonimizado.",
      },
    ],
  },
  {
    version: "1.0.1",
    date: "2026-10-02",
    notes: [
      {
        kind: "improvement",
        text: "Las actualizaciones muestran el avance de la descarga y se instalan sin asistente.",
      },
      {
        kind: "improvement",
        text: "Con «Instalar automáticamente», la actualización se instala al cerrar Anonly (en macOS, al abrirlo).",
      },
      {
        kind: "fix",
        text: "Si la instalación se corta en Windows, se vuelve a correr sola.",
      },
    ],
  },
  {
    version: "1.0.0",
    date: "2026-10-02",
    summary: "Primera versión estable.",
    notes: [],
  },
];
