<!-- CONTEXT: scope=adr | dependencias=roadmap/Plan_1.2.md,roadmap/formatos/PDFA_2026-12-03.md,adr/ADR-241-La-1.2-Sigue-Con-Pdf-Lib-Y-El-Fork-Se-Reabre-Con-PDF-A.md,adr/ADR-238-El-Formato-De-Origen-Se-Reconoce-Por-El-Contenido-Y-La-Salida-Se-Elige-Al-Exportar.md,adr/ADR-244-El-PDF-Con-Texto-Lleva-Solo-El-Texto-Que-Se-Ve.md,adr/ADR-009-Export-Strategy.md,adr/ADR-196-Las-Licencias-Del-Software-De-Terceros-Viajan-Con-El-Instalador.md,core/Export_Engine.md,core/Convert_Engine.md,architecture/08_Security_Model.md | audiencia=humanos+IA | fase=1.2 -->

# ADR-246 — PDF/A sale del fork de pdf-lib, que reemplaza al original

- **Estado**: Aceptado por el mantenedor el 2026-12-03. Reemplaza a ADR-241.
  Pasado a los contratos y los specs el 2026-12-03. **Enmendado el
  2026-12-11** (§2): no hay casilla, y todo PDF que exporta la app es PDF/A.
- **Fecha**: 2026-12-03.
- **Decidido por**: el mantenedor eligió el fork el 2026-12-03, y también
  que sus dependencias no se fijen (`Plan_1.2.md` §3). Este ADR lo
  formaliza con los datos del spike de PDF/A. Al aceptarlo, el mantenedor
  eligió además:
  - una sola casilla, con la parte 2 y el nivel fijo según la salida (§2;
    enmendado el 2026-12-11: no hay casilla y todo PDF sale PDF/A);
  - la versión exacta del fork (§1);
  - que el perfil de color quede cubierto al nombrar el fork en el aviso de
    licencias (§5).
- **Origen**: `Plan_1.2.md` §6.5, §8 y §10. ADR-241 §3, que pedía decidir el
  fork con este ADR. ADR-238 §5, que dejó `ExportOptions.pdfA` en el
  contrato a la espera de este ADR.

## Contexto

`ExportOptions.pdfA: boolean` está en el contrato desde ADR-238. Hasta que
exista este ADR, la regla de transición rechaza `pdfA: true`.

Un PDF/A pide dos cosas:

- **Contenido que cumpla**: fuentes embebidas y sin cifrado, y en la parte 1,
  sin transparencia.
- **Estructura**: metadatos XMP con la parte y el nivel, un perfil de color
  embebido como intento de salida (OutputIntent), un `/ID` en el trailer y
  la versión de PDF que corresponde.

El fork `@cantoo/pdf-lib` trae `convertToPDFA()`, que hace la parte de
estructura. Por eso el mantenedor eligió pasar al fork, y ADR-241 quedó
reabierto.

### Lo que midió el spike

Informe en `roadmap/formatos/PDFA_2026-12-03.md`. Todo es sintético: no
había ninguna `ANONLY_REAL_DOC_*` definida.

| Pregunta | Resultado |
|---|---|
| ¿Pasa veraPDF 1.30.4? | Sí. El PDF imagen, el PDF con texto (latino y no latino) y la hoja de marcadores pasan 1B, 2B, 2U, 3B y 3U, con 0 reglas fallidas. La capa con rotaciones y 2 600 CID distintos pasa 2B a 3U |
| ¿El validador detecta fallas? | Sí. Sin `convertToPDFA`, 2B falla con 3 reglas: sin OutputIntent, sin `Metadata` y sin `ID`. Un PNG con transparencia real falla 1B. La Helvetica sin embeber falla 2B. La capa sin `ToUnicode` pasa 2B y falla 2U |
| La parte 1 | Prohíbe los flujos de objetos, y el fork lanza un error si se guarda con ellos |
| Cambiar de librería en el export de hoy | En 27 comparaciones: 0 píxeles distintos, 0 texto y el mismo Info. Tamaño: JPEG +0,2 %, PNG −6,4 %. Tiempo: igual o mejor |
| Metadatos | Se arman de cero. Nada sale del documento original: se comprobó con cadenas centinela en el `Document` de entrada |
| Peso del código | El chunk del export pasa de 453 a 736 KB minificado (+98 KB con gzip). Se carga recién al exportar (ADR-099) |
| Código dinámico bajo la CSP | Ninguno que se ejecute. El único hallazgo es el ayudante asíncrono de `fflate`, que el fork no llama |
| Costo de PDF/A | Unos 4 KB por archivo. `convertToPDFA()` tarda menos de 1 ms |

El spike dejó tres cosas para resolver acá:

- **`html-entities` es una dependencia más**, que ADR-241 no nombra. Es peer
  del fork, y `convertToPDFA()` la usa para escribir el XMP.
- **El test de seguridad `export has no XMP from original`** exige que el
  catálogo no tenga `/Metadata`. Con PDF/A lo tiene, escrito de cero.
- **El perfil de color del fork** es el sRGB de Hewlett-Packard, de 1998. Su
  licencia no se verificó más allá de un comentario del fork. El planificador
  la buscó en la página de perfiles del ICC, que no la publica: allí solo
  están los perfiles cuyo titular es el ICC.

## Decisión

### 1. La app pasa a `@cantoo/pdf-lib`

- **El Export Engine y el Convert Engine** usan `@cantoo/pdf-lib` 2.11.1:
  - versión exacta en el `package.json` de cada motor, y la misma en los dos
    (ADR-241 §3, `Convert_Engine.md` §4);
  - actualizarlo es un commit propio, que vuelve a correr las pruebas de §6.
- **Las dependencias del fork no se fijan** (decisión del mantenedor).
  - `fflate`, `culori`, `node-html-better-parser` y `tslib` entran con los
    rangos que pide el fork.
  - El lockfile fija la versión instalada. Una versión nueva entra solo al
    actualizar el lockfile, y pasa los mismos gates.
- **`html-entities` se declara junto al fork** en el `package.json` de cada
  motor, con `^2.6.0`, la versión medida.
  - Con `auto-install-peers=true`, pnpm la instalaría igual.
  - Declarada, queda a la vista en el diff y en la revisión.
- **El código de `packages/` no importa más `pdf-lib`.** ESLint lo bloquea
  con `no-restricted-imports` en `packages/`, tests incluidos.
- **`pdf-lib` 1.17.1 queda como dependencia de desarrollo de la raíz**, para
  los arneses de `tests/` y los generadores de fixtures.
  - No viaja con la app.
  - Cambiarlo ahí regeneraría fixtures sin ninguna ganancia.

### 2. Qué nivel sale

> **Enmienda del 2026-12-11, decisión del mantenedor.** La interfaz no
> ofrece la casilla: **todo PDF que exporta la app sale como PDF/A**, con el
> nivel de la tabla de abajo. El cliente manda siempre `pdfA: true` con
> `pdf-image` y `pdf-text`, y `pdfA: false` con `docx` (ADR-247 §5).
>
> El motivo es que el usuario no distingue un PDF/A de un PDF común, y una
> casilla a la vista en el diálogo lo hace dudar. El costo medido es fijo y
> chico (`roadmap/formatos/PDFA_2026-12-03.md` §6):
>
> - unos 4 KB por archivo, sin importar las páginas: el perfil sRGB
>   (2.597 bytes), el XMP (1.019) y unos 380 bytes de referencias;
> - de 0,2 a 0,5 ms para `convertToPDFA()`, y el guardado no cambia de
>   forma medible;
> - 0 píxeles distintos y el mismo texto extraído.
>
> Lo único visible es la franja de «solo lectura» con que Acrobat abre un
> PDF/A. La ganancia es que el archivo sirve donde se exige PDF/A, como en
> la presentación electrónica de escritos ante los tribunales de España y
> ante algunos tribunales federales de Estados Unidos, sin que el usuario
> tenga que saberlo.
>
> **El contrato no cambia.** `ExportOptions.pdfA` sigue siendo un `boolean`
> obligatorio, y el Core sigue exportando sin PDF/A cuando llega `false`:
> lo usan los tests de no regresión de §6. Cambia solo lo que manda el
> cliente.

PDF/A es un `boolean` (`pdfA`, ADR-238 §5), no una lista de niveles. El
nivel lo fija la salida:

| Salida | Nivel | Por qué |
|---|---|---|
| `pdf-image` | PDF/A-2B | No tiene texto. B promete que el archivo se va a ver igual |
| `pdf-text` | PDF/A-2U | U promete además que el texto se busca y se copia bien. Lo cumple el `ToUnicode` de ADR-244 §6 |

- **El usuario no elige ni ve las siglas**: la app pone el nivel que
  corresponde a la salida (mantenedor, 2026-12-03). Desde la enmienda de
  arriba, tampoco elige si sale como PDF/A.
- **Se usa la parte 2** porque pasa todo lo medido con los flujos de objetos
  que el export ya usa.
  - La parte 1 prohíbe los flujos de objetos y la transparencia.
  - La parte 3 se basa en la misma versión de PDF que la 2, con las mismas
    reglas. Lo único que cambia es que admite adjuntar archivos de cualquier
    formato, y la app nunca adjunta nada.
- **El nivel A no se ofrece.** Pide la estructura del documento: títulos,
  párrafos y orden de lectura. Un PDF hecho de imágenes no la tiene
  (`Plan_1.2.md` §3).
- **Ofrecer la parte 1 o la 3 pide un ADR.** La parte 1 obliga a guardar sin
  flujos de objetos, y el fork falla si no se hace.
- **`docx` con `pdfA: true` sigue siendo `InvalidInputError`** (ADR-238 §5).
- **Dónde se elige y cómo se ve**: no se elige ni se ve (enmienda de arriba
  y ADR-247 §5).

### 3. Cómo se arma

- **El host elige la conformidad** según la salida, y la manda en
  `ExportSavePayload.pdfA` (`"2B"` o `"2U"`). Sin PDF/A, el campo no está.
  El ensamblador no ve `ExportOptions`, como hoy (ADR-047).
- **`savePdf` sigue este orden:**
  1. aplica los metadatos, como hoy;
  2. llama a `convertToPDFA({ conformance })`;
  3. guarda con `save({ useObjectStreams: true })`.

  `convertToPDFA` va antes de `save` porque el fork regenera el XMP a partir
  del Info en cada guardado.
- **A `convertToPDFA` no se le pasa ninguna otra opción**: ni
  `iccProfile`, ni `outputConditionIdentifier`, ni `extensions`. Va el perfil
  que trae el fork (§5).
- **`ExportFinished.pdfA`** sigue copiando la opción (ADR-238 §5).
- **Sin PDF/A, el export no cambia** en lo que se ve ni en lo que contiene
  (§6).

### 4. Los metadatos son todos de la app

Con PDF/A, el archivo suma estos campos. Ninguno sale del documento
original:

| Campo | Valor |
|---|---|
| Info | Los de hoy: `Producer` y `Creator` en `Anonly`, `CreationDate`, `ModDate`, y `Title` solo si llega `options.title`. Hoy el cliente no lo manda (`exportValidation.ts`) |
| XMP | Copia del Info: `dc:title` (si hay título), `xmp:CreatorTool`, `xmp:CreateDate`, `xmp:ModifyDate`, `xmp:MetadataDate` y `pdf:Producer`. Suma `dc:format`, `pdfaid:part`, `pdfaid:conformance` y `x:xmptk="pdf-lib"` |
| `/ID` | 16 bytes aleatorios, distintos en cada export |
| OutputIntent | Constante: el perfil sRGB, con `sRGB IEC61966-2.1` como identificador |

- **Las fechas** son la hora del equipo del usuario, en UTC, como hoy.
- **`x:xmptk`** dice con qué librería se armó el archivo, como `Producer`
  dice con qué aplicación. No es un dato del documento.
- **`includeOriginalMetadata: false` no cambia** (ADR-009). El XMP del
  original sigue sin copiarse: el de PDF/A se escribe de cero.

### 5. El perfil de color

- **Se usa el perfil que trae el fork.** Es el que midió el spike y el que
  validó veraPDF.
- **Sus bytes viajan dentro del código del fork**, se use o no. El parámetro
  por defecto de `convertToPDFA` lo referencia, así que queda en el bundle.
- **El aviso de licencias lo cubre con la entrada del fork** (mantenedor,
  2026-12-03).
  - El perfil es parte del código que publica el fork, como el resto de lo
    que trae. No lleva una entrada propia ni un texto de licencia aparte.
  - Es el mismo criterio que ADR-196 §2quinquies aceptó para lo que viene
    compilado dentro de `tesseract.js-core`: no se agregan textos de licencia
    que nadie pudo confirmar.
  - El planificador buscó esa licencia en la página de perfiles del ICC, y no
    está publicada.

### 6. Cómo se verifica

- **Sin PDF/A, el export sigue igual.** El test `pdf-image without pdfA
  exports exactly as before` compara contra el export de la 1.1:
  - la misma cantidad y el mismo tamaño de páginas;
  - los mismos píxeles en cada página;
  - sin texto ni fuentes;
  - las mismas claves de Info, y sin `/Metadata`.

  Deja de exigir «byte por byte salvo la fecha». El fork arma el flujo de
  objetos de otra forma (unos 150 bytes) y recomprime el PNG con `fflate`.
- **veraPDF entra como gate nuevo**, `pnpm test:pdfa`, en `tests/pdfa/`.
  - Usa el Export Engine real, por el camino sin worker (ADR-035), con un
    `RenderPageProvider` de prueba que entrega imágenes ya codificadas y las
    palabras de la capa.
  - Cubre el PDF imagen y el PDF con texto (latino y no latino), con y sin
    hoja de marcadores, todos con PDF/A. Cada archivo pasa veraPDF en su
    nivel, con 0 reglas fallidas.
  - Lleva un control negativo: el mismo export sin PDF/A, validado como 2B,
    tiene que fallar. Prueba que el validador corre.
  - Ejecuta o falla (ADR-149 §1): si no encuentra veraPDF, el gate falla, no
    se saltea.
  - veraPDF es una herramienta de desarrollo y no viaja con la app. Se usa
    solo la CLI, en una versión fija de la serie 1.30, con Java 11 o más
    nuevo.
  - **En CI** corre en el job Security gates (Linux), que instala Java y la
    CLI de veraPDF con su versión y su suma de verificación fijas.
  - **En local**, la ruta a la CLI va en una variable de entorno.
  - Entra a la tabla canónica de `07_Performance_Strategy.md` §11.4.
- **Seguridad** (`tests/security/`):
  - `export has no XMP from original` se acota a `pdfA: false`: el catálogo
    no tiene `/Metadata`.
  - Un test nuevo lee el XMP de un export con PDF/A. El `Document` de entrada
    lleva cadenas centinela en el título, el productor y el nombre. El XMP
    tiene solo los campos de §4, y ninguna centinela aparece en el archivo.
- **El ExportWorker real bajo la CSP**, que el spike no midió, lo cubre un
  caso del E2E de export con PDF/A. Comprueba `ExportFinished.pdfA` y que el
  archivo tenga `/Metadata` con la parte y el nivel que corresponden.

### 7. Licencias y CSP

- **El aviso de licencias** (ADR-196) se regenera solo con lo que entra al
  bundle.
  - Suma el fork y sus dependencias: todas MIT, y `tslib` con 0BSD, como hoy.
  - Salen `@pdf-lib/standard-fonts` y `@pdf-lib/upng`.
  - `pako` sigue, porque lo usa `utif2` en el Convert Engine.
  - El perfil de color lo cubre la entrada del fork (§5).
- **La CSP no cambia.** El ayudante asíncrono de `fflate` crea un `Worker`
  desde un Blob. Está en el bundle, pero el fork solo usa `zlibSync` y
  `unzlibSync`, así que no se llama.

### 8. Migración

Un commit por módulo:

1. **Export Engine**: cambia la librería, sin cambiar el comportamiento, con
   la comparación de §6.
2. **Convert Engine**: no está implementado, así que nace con el fork.
3. **ESLint**: bloquea `pdf-lib` en `packages/`.
4. **Export Engine**: PDF/A (§2 a §4).
5. **`tests/pdfa/` y CI**: el gate de veraPDF.
6. **`tests/security/`**: los dos tests de §6.

El aviso de licencias no pide un commit: se regenera en el build (§7).

## Consecuencias

- **ADR-241 queda reemplazado.**
- **La regla de transición de ADR-238 §6 queda vacía**: ya no queda ninguna
  salida ni variante sin su ADR.
- **ADR-009**: PDF/A deja de ser una idea para el futuro.
- **ADR-244 §6**: la capa de texto se escribe con el fork. El spike la armó
  con las dos librerías, y pasa 2U y 3U gracias a su `ToUnicode`.
- **Specs que cambian al aceptarse este ADR:**
  - `Contracts.md`: la regla de transición y una nota;
  - `03_Data_Model.md`: `ExportSavePayload.pdfA`;
  - `Export_Engine.md`: §4, §9, una §10.3 nueva, los casos y los tests;
  - `Convert_Engine.md` §4;
  - `08_Security_Model.md`: §5.2, §5.3 y §11;
  - `07_Performance_Strategy.md` §11.4.
- **Costo**:
  - +283 KB minificado en el chunk del export (+98 KB con gzip), que se
    carga recién al exportar;
  - unos 4 KB por cada archivo PDF/A.

## Lo que no se midió

- **Documentos reales.**
- **La hoja de marcadores que dibuja el Render Engine.** El spike usó una
  tabla equivalente. En la parte 2 la transparencia está permitida, así que
  aunque no saliera opaca, el nivel no se rompe.
- **El ExportWorker en Electron bajo la CSP real.** Lo cubre el E2E de §6.
- **Más de 50 páginas, y páginas que no son A4.**
- **Otros validadores y visores**: Acrobat Preflight, Edge y Preview.
- **El peso del instalador entero.**
- **La licencia del perfil de HP.** No está publicada en la página del ICC.
  La cubre la entrada del fork (§5).
- **La limpieza del PDF del conversor con el fork** (ADR-240 §3). La cubre el
  test del Convert Engine `the intermediate PDF has no Info, XMP, Annots or
  catalog extras`, que corre con la librería real.
- El PDF de una imagen suelta con el fork ya se midió en el spike de imágenes
  (`Plan_1.2.md` §8.2).
