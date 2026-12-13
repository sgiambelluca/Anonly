<!-- CONTEXT: scope=adr | dependencias=adr/ADR-240-Word-Excel-Y-PowerPoint-Entran-Por-Un-LibreOffice-Compilado-Por-Nosotros.md,adr/ADR-196-Las-Licencias-Del-Software-De-Terceros-Viajan-Con-El-Instalador.md,adr/ADR-018-First-Party-Assets.md,core/Convert_Engine.md,roadmap/formatos/Spike_ZetaOffice_2026-11-23.md,roadmap/formatos/Spike_LOWA_2026-11-23.md | audiencia=humanos+IA | fase=1.2 -->

# ADR-248 — El puente con LibreOffice es zetajs, fijo y servido desde `app://`

- **Estado**: Aceptado por el mantenedor el 2026-12-13.
- **Fecha**: 2026-12-13.
- **Decidido por**: el mantenedor, sobre la propuesta del planificador.
- **Origen**: el implementador del frente 3 de `Plan_1.2.md` §9 paró en este
  punto. ADR-240 fija el conversor, pero no cómo le habla el código de la
  app: abrir, preprocesar y exportar pasan por la API UNO de LibreOffice, y
  ningún doc nombra el enlace con JavaScript.

## Contexto

Los dos spikes le hablaron a LibreOffice con **`zetajs` 1.2.0** de
allotropia (MIT):

- `zeta.js` (43 KB) corre dentro del hilo de LibreOffice, cargado por
  `Module.uno_scripts`, y expone UNO a JavaScript.
- `zetaHelper.js` (9 KB) arma el hilo y el canal de mensajes con quien lo
  creó.

Lo que encontraron (`Spike_ZetaOffice` §3, `Spike_LOWA` §2):

- **Ninguno de los dos archivos tiene código dinámico** (ni `eval` ni
  `new Function`), ni dependencias npm.
- **El `threadWrapScript` de `zetaHelper.js` es una URL `data:`**, y la CSP
  (`script-src 'self' blob: 'wasm-unsafe-eval'`) la bloquea. El spike lo
  resolvió sirviendo ese mismo código como un archivo propio del mismo
  origen (`thread-wrap.js`), sin tocar la CSP.
- **`zetaHelper.js` trae como valor por defecto el CDN de ZetaOffice.** No
  se usa: el conversor es el nuestro (ADR-240 §6), y el shell corta toda red
  que no sea `app://`.

Escribir un enlace UNO propio sería reescribir lo que `zeta.js` ya resuelve,
sin ninguna medición que lo pida.

## Decisión

### 1. Cómo entra

`zetajs` entra como **dependencia npm de `apps/react-client`, con la versión
exacta `1.2.0`** (sin `^`). Así:

- pnpm verifica su integridad contra el lockfile;
- dependabot la ve;
- su MIT entra al aviso de licencias de terceros por el mismo camino que el
  resto (ADR-196).

No se importa desde `packages/`: el Convert Engine no la conoce. El motor le
habla al host por mensajes (`core/Convert_Engine.md` §6.4), y todo lo que
toca UNO corre adentro del host y del hilo de LibreOffice.

### 2. Cómo llega al hilo de LibreOffice

`zeta.js` y `zetaHelper.js` tienen que correr dentro del hilo de LibreOffice,
así que no van empaquetados con el resto:

- **El build los copia tal cual**, desde `node_modules/zetajs/source/`, a la
  carpeta de los archivos del conversor (`officeAssetsBase`, por defecto
  `/lowa/`), junto a `office-host.js`. Se sirven desde `app://`, nunca desde
  un CDN.
- **El script que envuelve el hilo es nuestro**: un archivo del mismo origen
  con el código del `threadWrapScript`, como en el spike. La CSP no cambia.
- **Toda URL que se le pase a zetajs es de `officeAssetsBase`**. El valor por
  defecto del CDN de ZetaOffice nunca se usa, y un test lo verifica.

### 3. Actualizarla

Cambiar de versión es un PR que repite la prueba de humo de los tres
formatos con el conversor real, como pide ADR-240 §6 para LibreOffice. Si
la versión nueva vuelve a traer una URL `data:` o código dinámico, el PR lo
dice y no cambia la CSP.

## Consecuencias

- **Dependencia nueva** (R-12): esta es su ADR. Pesa 52 KB y no trae
  dependencias propias.
- `core/Convert_Engine.md` §4 y §6.4 la nombran.
- **El riesgo** es que allotropia la abandone. Son 52 KB de JavaScript MIT
  que se pueden copiar al repo si hace falta, y ese cambio no toca el motor.

## Referencias

- ADR-240 §2 y §6: el conversor y su distribución.
- ADR-196: el aviso de licencias.
- ADR-018: los assets first-party.
- `formatos/Spike_ZetaOffice_2026-11-23.md` §3 y
  `formatos/Spike_LOWA_2026-11-23.md` §2.
