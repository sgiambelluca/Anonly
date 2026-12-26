<!-- CONTEXT: scope=seguridad | dependencias=adr/ADR-219-Un-Tipo-De-Entidad-Puede-Ser-Del-Usuario.md,adr/ADR-220-Un-Formato-Se-Arma-Con-Piezas-Y-Se-Recorre-En-Tiempo-Lineal.md,adr/ADR-223-Los-Formatos-Se-Configuran-Desde-Inicio-Y-Viajan-En-Un-Archivo.md,00_Project_Vision.md,01_Technical_Architecture_Document.md,06_Pipeline.md,adr/ADR-130-El-Contenedor-De-Escritorio-Fija-El-Motor.md,adr/ADR-131-El-Actualizador-Es-La-Primera-Salida-De-Red.md,adr/ADR-132-El-Shell-Tiene-Su-Propio-Modelo-De-Seguridad.md,adr/ADR-137-Windows-Verifica-Actualizaciones-Con-Clave-Ed25519-Propia.md,adr/ADR-171-El-Usuario-Puede-Eliminar-Una-Entidad.md,adr/ADR-174-Un-Agregado-Manual-Que-Choca-Se-Resuelve-En-El-Momento.md,roadmap/hardening/Export_Verificado_ADR148_Plan.md,roadmap/hardening/ADR148_Revision_2026-10-05.md | audiencia=IA+humanos | fase=11.6 -->

# Anonly — Modelo de Seguridad

> Define las garantías de seguridad y privacidad del producto. **Anonly procesa documentos potencialmente confidenciales**: la seguridad no es opcional ni best-effort, es un contracto del producto. Toda decisión aquí se respalda con ADRs.

> **El target es una aplicación de escritorio, no una web** (ADR-130). Eso cambia dónde viven las garantías: la CSP y el aislamiento de origen los sirve el propio contenedor en vez de un hosting, aparece una frontera nueva —el proceso **main** de Electron, que tiene permisos que ninguna página web tiene— y el producto gana su primera salida de red, el actualizador (ADR-131). Las tres cosas están tratadas abajo; donde este documento dice "navegador" hay que leer "el renderer del contenedor", que es un Chromium con las mismas restricciones más las de ADR-132 §3.

---

## 1. Promesa de seguridad (resumen ejecutable)

| # | Promesa | Verificación |
|---|---|---|
| S-1 | Ningún byte del documento sale de la máquina del usuario. | gate `shell-no-egress` (§11): un pipeline completo no emite **ninguna** request a un host. Ese gate **no ejercita el actualizador**, que es la única salida de red del producto; lo que lo cubre es que corra en el proceso main —donde no hay documentos—, que su payload se arme por lista blanca (gate `updater-payload-clean`) y que sus destinos estén enumerados desde el código (gate `network-destinations`). |
| S-2 | Ningún documento se persiste remotamente. | sin endpoints de upload; el Core no hace network (regla R-10 de `ai/AI_Development_Guide.md`). |
| S-3 | El PDF exportado no permite recuperar la información original. | tests estructurales de §4.2 y verificación visual del archivo final. El gate OCR de ADR-148 tiene primera implementación **sin aprobar** (§4.2); buscar texto en el buffer no verifica la tinta de la imagen. |
| S-4 | Los modelos IA entran al producto por una vía verificada. | sha256 por asset en `assets.lock.json`, verificado al mirrorearlos y al armar el instalador (ADR-018). **Ya no es SRI**: no hay `<script>` remoto que verificar — todo se sirve desde el propio paquete (ADR-132 §5). |
| S-5 | No se conservan metadatos sensibles del PDF original en el export. | test de metadata del export. |
| S-6 | El procesamiento ocurre en Web Workers con CSP estricta, y el renderer no llega al sistema. | CSP `worker-src 'self' blob:` + `script-src` con `'wasm-unsafe-eval'` acotado a compilar WASM (nunca `'unsafe-eval'` completo — ver §3.2). En el contenedor además `contextIsolation`/`sandbox` activos y `nodeIntegration` apagado, con `require`/`process` inalcanzables desde el renderer (gate `webprefs-locked`, ADR-132 §3). |
| S-3bis | El Word limpio no permite recuperar la información original (ADR-243). | se arma desde un paquete con una lista cerrada de partes, y en cada export se relee y se verifica antes de entregarlo; si falla, no sale (§4.6). La suite de seguridad corre la misma verificación sobre los sintéticos. |
| S-3ter | El texto del PDF con texto es solo el que se ve en su imagen (ADR-244). Nada escondido ni tapado vuelve a poder copiarse. | prueba de visibilidad por palabra con cuatro comprobaciones que fallan cerrado; ninguna palabra que toca una tapa; relectura del PDF exportado antes de entregarlo, y si no da, no sale (§4.7). La suite de seguridad exporta las páginas trampa del spike con `pdf-text`. S-3 sigue entera para `pdf-image`. |
| S-7 | Passwords de PDFs y de Office protegidos no se persisten ni loguean. Una contraseña de Office ni siquiera se retiene en memoria después de abrir (ADR-242 §3). | grep automatizado + test de logger. |
| S-8 | Supply chain auditada: dependencias con hash, sin `postinstall` opaco. | `pnpm audit`, `pnpm-lock.yaml` inmutable, review de `postinstall`. |

---

## 2. Modelo de amenazas

### 2.1 Amenazas consideradas

| Amenaza | Vector | Mitigación |
|---|---|---|
| Fuga de documento al servidor | request de red no intencional | S-1, CSP estricta, Core sin network |
| Recuperación de texto del PDF exportado | capas de texto escondidas, redacción in-place | S-3, reconstrucción completa (ADR-004); con el PDF con texto, S-3ter (ADR-244) |
| Recuperación por metadata | XMP sensible, autor original | S-5, strip de metadata en PDF Engine y export |
| Recuperación por caché del navegador | cache HTTP con el documento | el documento vive solo en RAM, no en cache HTTP |
| Recuperación por IndexedDB | escenarios donde se persiste algo | solo modelos y wasm en IndexedDB/Cache; nunca documentos |
| Supply chain attack | librería comprometida | S-4, S-8, lockfile inmutable, `pnpm audit`, sha256 de `assets.lock.json` |
| XSS que exfiltra el documento | script injectado | CSP estricta, sin `unsafe-inline` en `script-src`, sin `unsafe-eval`; la única concesión es `'wasm-unsafe-eval'` (acotada a compilar WebAssembly, no habilita `eval()`/`Function()`) — ver §3.2 |
| Actualización maliciosa | release comprometido, o alguien en el medio | macOS y Windows validan cada actualización con claves Ed25519 propias antes de instalarla (ADR-131 §4, ADR-137). En Windows la firma cubre versión, nombre y SHA-512 del `.exe`, para impedir también el *replay*. Las privadas no están en el repositorio ni se derivan de las públicas horneadas. Cubren a quien altere el artefacto después de CI o adjunte archivos a un release; **no** cubren una cuenta de GitHub con capacidad de ejecutar Actions, porque las privadas son secrets del workflow. La primera instalación de Windows tampoco queda autenticada: no hay firma Authenticode (§2.3). |
| Fuga de datos por el canal del actualizador | el evento de update lleva algo del documento | gate `updater-payload-clean` (§11): el payload se arma por lista blanca, no por copia |
| Side channel por timing | – | out of scope MVP; mitigación general: sin telemetría |
| Reidentificación por patrones | un DNI reemplazado por el mismo valor en todos lados | agrupación por defecto + modos `synthetic` y `placeholder` con índices únicos |
| Malware en modelo IA | modelo ONNX malicioso | sha256 pineado en `assets.lock.json` (ADR-018): los bytes del modelo entran al instalador por una vía verificable, no por un commit ni por una descarga en runtime |

### 2.2 Fuera de scope

- Ataques de side channel de hardware (Spectre, etc.): asumimos el sandbox del motor de render. En el contenedor eso es Chromium con `sandbox: true` (ADR-132 §3), o sea la misma superficie que en un navegador.
- Protección contra un usuario malicioso con acceso al dispositivo del otro: fuera de alcance (es un producto local).
- Anonimización criptográficamente garantizada (k-anonimidad probada): el producto hace anonimización operacional, no criptográfica. Ver `roadmap/Future_Ideas.md` para futuras garantías.

### 2.3 Riesgos residuales aceptados

**La app de macOS no se firma con Developer ID ni se notariza** (decisión del humano, 2026-09-26). Se distribuye con firma ad-hoc (ADR-138). No hay forma gratuita de hacerlo: el certificado Developer ID y la notarización solo los emite Apple, dentro del Apple Developer Program, que es pago (USD 99 por año). La exención de cuota de Apple excluye expresamente a individuos y empresas unipersonales: solo aplica a personas jurídicas sin fines de lucro, instituciones educativas acreditadas y entes de gobierno. El proyecto no invierte dinero en esto.

Lo que queda sin cubrir:

- **Primera instalación.** macOS bloquea la app con Gatekeeper, y el usuario tiene que permitirla a mano (en versiones recientes, Ajustes → Privacidad y seguridad → «Abrir igualmente»). Es fricción real para un público no técnico; el README tiene que explicar el paso (Hito 12).
- **Manipulación de los archivos después de instalar.** Sin una firma Developer ID verificable, el sistema operativo no garantiza que los archivos instalados no se hayan modificado, y desde ADR-187 la app tampoco lo verifica por dentro (§8.2). En macOS esta amenaza queda sin mitigación.
- **Distribución por Homebrew.** Desde septiembre de 2026 el repositorio oficial de casks exige apps notarizadas; solo quedaría un repositorio propio (tap), con el mismo bloqueo de Gatekeeper.

Lo que sigue cubierto: la **descarga** se puede verificar con `SHA256SUMS.txt` y la atestación de procedencia del release (ADR-132 §6), y cada **actualización** se valida con la clave Ed25519 propia de Sparkle (ADR-131 §4).

Se revisa si el proyecto pasa a tener una persona jurídica elegible para la exención, o financiamiento para la cuota.

**El instalador de Windows no lleva firma Authenticode.** La única vía gratuita era SignPath Foundation, que firma proyectos open source con un certificado propio. La postulación se envió el 2026-10-02 y fue rechazada (informado por el mantenedor el 2026-10-07; `roadmap/distribucion/SignPath_Postulacion.md` §6). Las alternativas son pagas, y el proyecto no invierte dinero en esto.

Lo que queda sin cubrir:

- **Primera instalación.** Windows muestra SmartScreen y «editor desconocido», y el usuario tiene que elegir «Más información» y «Ejecutar de todas formas». El README explica el paso.
- **Manipulación de los archivos después de instalar.** Sin una firma verificable, Windows no garantiza que los archivos instalados no se hayan modificado, y desde ADR-187 la app tampoco lo verifica por dentro (§8.2).

Lo que sigue cubierto: la **descarga** se puede verificar con `SHA256SUMS.txt` y la atestación de procedencia del release (ADR-132 §6), y cada **actualización** se valida con la clave Ed25519 propia, que además ata versión, nombre y SHA-512 del instalador (ADR-137).

Se revisa si hay financiamiento para un certificado, o si el proyecto vuelve a postular a SignPath con más trayectoria pública. El plan de integración que valdría para cualquier certificado está en `SignPath_Postulacion.md` §5.

---

> **Actualización en Windows (ADR-197 §5, versión 1.0.1).** Antes de instalar una actualización, el contenedor vuelve a verificar el instalador contra la firma del manifiesto y deja una entrada en `HKCU...RunOnce` que lo vuelve a correr si la instalación se corta. La interfaz le informa al contenedor si debe instalar al cerrar por el canal `updater:set-install-on-quit` (un booleano), y el contenedor le informa la plataforma por `window.anonlyDevice.platform`, de solo lectura. Esa entrada ejecuta un archivo de la caché del usuario sin volver a verificarlo en ese momento: quien pueda reemplazarlo ya puede escribir en `HKCU` y en la carpeta del usuario, así que no cruza ninguna frontera nueva. Riesgo aceptado.

## 3. Procesamiento 100% local

### 3.1 Reglas

- El Core **nunca** hace `fetch`, `XMLHttpRequest`, `WebSocket`, `EventSource` ni ningún API de red. Regla R-10 de `ai/AI_Development_Guide.md`.
- **No hay CDN ni servidor.** Los assets estáticos —chunks, wasm, modelos— viajan adentro del instalador y los sirve el propio contenedor por el esquema `app://` (ADR-130). El renderer los pide a su propio origen y nada más: `connect-src 'self'`, sin excepciones.
- **La única salida de red del producto es el actualizador**, y no vive en el renderer sino en el proceso **main**, donde la CSP no aplica y donde no hay documentos (ADR-132 §1). Consulta versiones y descarga actualizaciones firmadas con claves propias en las dos plataformas; nunca manda contenido, nombre ni metadato de un documento (ADR-131 §5, ADR-137).
- Esa consulta le revela a GitHub la IP del usuario y la versión instalada. Se dice en la UI y en el README en vez de esperar a que alguien lo descubra, y el chequeo es desactivable desde Configuración ("Buscar actualizaciones automáticamente", ADR-188). Desde el Hito 12.5 el texto de la UI lo presenta como lo que es —*"Como en cualquier conexión, GitHub ve desde dónde llega la consulta (tu IP) y qué versión tenés"*— sin dejar de decirlo (ADR-131 §5 intacto; `ui/Components.md` §2.6).

### 3.2 CSP verificada (ADR-039, Hito 10 PR10)

> **Desde ADR-130 la CSP no la manda un hosting: la manda el shell.** El
> contenedor registra el esquema `app://` y sirve el `dist` con estos mismos
> headers más los dos de aislamiento de ADR-100 (`apps/desktop-shell/src/security.ts`,
> fuente única). La política es idéntica; lo que cambia es que dejó de depender
> de configurar bien un servidor ajeno. Lo verifica el gate
> `csp-under-app-protocol` de §11.
>
> `connect-src 'self'` **sigue sin excepciones** aunque el producto ahora tenga
> un actualizador: ese vive en el proceso main, donde la CSP no aplica y donde
> no hay documentos (ADR-132 §1).

```
default-src 'self';
script-src 'self' blob: 'wasm-unsafe-eval';
worker-src 'self' blob:;
style-src 'self' 'unsafe-inline';   /* Tailwind lo requiere; revisar ADR-005 */
connect-src 'self';                 /* sin third-party */
img-src 'self' data: blob:;
font-src 'self';
object-src 'none';
frame-src 'none';
base-uri 'self';
form-action 'self';
manifest-src 'self';
```

Notas:
- **`'wasm-unsafe-eval'` en `script-src`** (CSP Level 3, no `'unsafe-eval'` completo): la nota previa de este documento decía "sin `unsafe-eval`... verificar al integrar" — la verificación (Hito 10 PR10, Escenario 1 E2E, primera vez que `onnxruntime-web` corre en un browser real) confirmó que **hace falta** para el build `asyncify` pinneado en `assets.lock.json` (`WebAssembly.instantiate()` rechaza sin esto: `CompileError: ... violates ... "wasm-unsafe-eval" is not an allowed source`). `'wasm-unsafe-eval'` es la concesión mínima posible: habilita únicamente compilar/instanciar módulos WASM, **no** `eval()`, `new Function()` ni `setTimeout`/`setInterval` con string — el vector de XSS que S-6/§2.1 mitigan (inyectar y ejecutar JS arbitrario vía `eval`) sigue bloqueado.
- **`blob:` en `worker-src` y `script-src`**: `onnxruntime-web` (build threaded/asyncify) construye su worker de inferencia a partir de un Blob del `.mjs` que la app le inyecta por `NerConfig.wasmPaths` (ADR-039) y lo `import()`a dinámicamente — sin `blob:` en ambas directivas, ese `import()` es rechazado (`Failed to fetch dynamically imported module: blob:...`). El blob solo puede originarse de JS same-origin ya en ejecución (no hay `connect-src` a terceros que permita traer un blob malicioso desde afuera), así que esto no abre un vector nuevo de inyección remota: sigue dependiendo de que `script-src 'self'` (sin `unsafe-inline`) ya esté comprometido.
- `unsafe-inline` en `style-src` es necesario para Tailwind inject; mitigable con build que extrae CSS a archivo (trabajar para eliminarlo en v1.0).
- `connect-src 'self'` bloquea cualquier exfiltración y **no admite excepciones**: los modelos de IA y el wasm también se sirven desde el mismo origen (mirror first-party, ADR-018), por lo que Tesseract.js/Transformers.js se configuran para no tocar CDNs de terceros.

### 3.3 CORS

- Los assets se sirven con `Access-Control-Allow-Origin: 'self'` (o el origen exacto).
- No hay endpoints con CORS abierto.

---

## 4. No-recuperabilidad del export

### 4.1 Garantía

El PDF exportado se reconstruye desde cero:

1. Cada página se renderiza a imagen (PNG/JPEG) con los reemplazos ya aplicados visualmente.
2. `@cantoo/pdf-lib`, el fork mantenido de `pdf-lib` (ADR-246), crea un `PDFDocument` nuevo y adjunta las imágenes como páginas.
3. No se copia ninguna capa de texto, ningún bookmark, ningún JavaScript, ningún form, ninguna XMP del original.
4. La metadata del nuevo PDF es mínima y generada por Anonly (no contiene autor, título ni datos del original).

### 4.2 Verificación estructural y de la imagen final

Los tests de `tests/security/security.test.ts` verifican que Export no copia
texto, estructuras ni metadatos sensibles del original. Usan pdf-lib real,
pero el proveedor de imágenes entrega un PNG transparente constante:
**no prueban que Render tape la tinta**. Se conservan como garantía
estructural. Una coincidencia de texto original o metadata sensible en el
archivo de salida hace fallar esa garantía.

ADR-148 agrega la otra mitad: rasterizar y leer con OCR el **PDF final**,
con un control original legible, ausencia de objetivos y fragmentos
prohibidos, páginas y dimensiones conservadas y vecinos presentes.
Separar reemplazos conocidos (geometría) del flujo de importación y
detección (E2E). Un original que el OCR verificador no lee es inconcluso y
falla; una página en blanco o totalmente tapada también falla.

**Estado al 2026-10-05:** decisión aceptada, spec de implementación cerrado
en `roadmap/hardening/Export_Verificado_ADR148_Plan.md`. Primera entrega
sin aprobar: 20/21 en Windows, cero salteados, correcciones del arnés y
diagnóstico mixto pendientes (`roadmap/hardening/ADR148_Revision_2026-10-05.md`).
El comando existente y su estado se registran en la tabla canónica de
`07_Performance_Strategy.md` §11.4; CI/macOS no verificada. No se
atribuye esta cobertura al gate estructural actual. La lectura OCR es
evidencia limitada: no reemplaza la revisión visual manual (ADR-148 §9).

### 4.3 Modo `redact` (censura visual)

- En modo `redact`, el render pinta un bloque negro sólido sobre el bbox.
- El texto **original** no se incluye en la imagen resultante (se pinta encima con fill opaco).
- El bloque opaco elimina la tinta cubierta al rasterizar. La corrección de
  su posición y extensión se verifica sobre el archivo final según §4.2;
  la ausencia de lectura por un OCR no es una prueba matemática de
  ilegibilidad para una persona (ADR-148 §9).

### 4.4 Caso trampa: redacción in-place

Anonly **nunca** redacta in-place sobre el PDF original (ADR-004). Redactar in-place deja el texto debajo del bloque negro, recuperable quitando el bloque. Por eso se reconstruye desde cero.

---

### 4.5 Una entidad eliminada queda a la vista (ADR-171)

Eliminar una entidad (menú ⋯ → "Eliminar entidad") tiene en el PDF exportado el **mismo efecto que
deshabilitarla**: su texto queda sin anonimizar. La diferencia es que ya no aparece en la lista para
recordarlo, y que su valor queda suprimido por sesión para que un re-análisis no lo vuelva a detectar.
Por eso la confirmación lo dice con esas palabras, la acción se puede deshacer (ADR-172) y el
pre-flight del export no cambia. No es una fuga: es la decisión explícita del usuario de que ese texto
no es un dato personal.

### 4.6 El Word limpio (ADR-243)

Cuando entra un Word, sale el mismo Word con los datos reemplazados. No es
una imagen, así que la garantía es otra que la del PDF, y se sostiene así:

1. **El Word se limpia al entrar.** El Convert Engine arma un paquete con una
   lista cerrada de partes y descarta el original. Se van los metadatos, los
   comentarios, el historial de cambios, el texto oculto, los objetos
   incrustados, las macros y los identificadores de edición; las imágenes se
   recodifican desde los píxeles (`core/OOXML.md` §6.2). Lo que la app
   muestra sale de ese paquete.
2. **Cada reemplazo se ubica en el XML**, y además cada valor se reemplaza en
   todo el XML que queda. Si un reemplazo no se ubica, el Word no se exporta
   y se ofrece el PDF.
3. **Al exportar, el Word se relee con un paso propio**, independiente del
   que escribió, y no sale si aparece un valor original, una parte fuera de
   la lista o una estructura prohibida (`EXPORT_DOCX_VERIFY_FAILED`).

**Lo que la verificación no ve**, como limitación conocida:

- un valor pegado adentro de una palabra más larga, sin espacios, como en
  una URL;
- un valor que no está como texto del XML, por ejemplo adentro de una
  imagen vectorial. Una tapa ahí frena el Word: se ofrece el PDF.

El texto que LibreOffice no dibuja se muestra en páginas extra de la vista
previa, para que se detecte y se tape (ADR-243 §4). Esas páginas no van a
ningún PDF.

### 4.7 El PDF con texto (ADR-244)

La 1.2 ofrece, además del PDF imagen, un PDF con texto: la misma imagen por
página, con una capa de texto invisible encima, que se puede seleccionar,
copiar y buscar. El PDF imagen no cambia: sigue sin un solo objeto de texto,
y sigue siendo la salida que viene elegida. **La regla del PDF con texto: el
texto de la capa es el que se ve en la imagen, ni más ni menos.** Se sostiene
así:

1. **Lo que no se ve no entra.** Una palabra del texto nativo entra solo si su
   tinta cambia la imagen de la página: el Render Engine dibuja la página con
   y sin el texto y compara, en el área que es solo de esa palabra y en cada
   uno de sus caracteres. Así no entra el texto debajo de una caja negra, el
   blanco sobre blanco, el de opacidad 0, el invisible, ni el escondido
   adentro de una palabra visible. Si la prueba no se puede correr, falla
   cerrado y no sale el archivo (`core/Render_Engine.md` §6).
2. **Las palabras de un escaneo salen del OCR de la tinta.** Un escaneo que
   ya trae una capa invisible se lee con OCR al importar (ADR-245), y la capa
   vieja nunca llega al PDF. Con esa opción apagada, esas páginas salen sin
   texto.
3. **Lo tapado no entra.** Una palabra que toca una tapa, aunque sea apenas,
   no entra, y en el lugar de la tapa va su reemplazo, como en la imagen. El
   texto escondido no deja marca.
4. **Al exportar, el PDF se relee** con pdfjs, independiente de quien lo
   escribió, y no sale si una palabra del original quedó bajo una tapa o si
   el texto no es el planeado (`EXPORT_PDF_TEXT_VERIFY_FAILED`).

**Lo que cambia, y es un costo aceptado al elegir el PDF con texto** (ADR-244
§8): un dato que la detección no encontró y que está a la vista pasa a poder
copiarse y buscarse. En el PDF imagen solo se lee en la imagen. No se
recupera nada oculto.

**Lo que no se cierra, como limitación conocida**:

- la relectura no ve una palabra del original que además es un pedazo del
  texto del reemplazo (1 de 461 tapas en el spike); esa palabra ya está a la
  vista en el reemplazo;
- un escaneo con capa que la regla de ADR-245 §2 no reconoce (texto blanco
  escrito encima de la foto, una imagen de menos del 60 % o en tiras) sigue
  analizándose con su capa, como hasta la 1.1: los detectores leen la capa y
  no la foto. En el PDF con texto, la prueba de visibilidad saca la capa
  invisible; el texto blanco escrito encima se ve en la imagen, así que
  entra.

## 5. Metadatos sensibles

### 5.1 Strip en el PDF Engine

El PDF Engine extrae `DocumentMetadata` solo con campos **no sensibles** (ver `03_Data_Model.md` §3):

- Se conservan: `pdfVersion`, `encrypted`, `hasForms`, `producer` (software, no persona).
- Se descartan: `author`, `creator` (si es nombre de persona), `title` sensible, `subject`, `keywords`, XMP completo.

### 5.2 Metadata del export

El export genera metadata mínima:

```ts
export interface ExportMetadata {
  readonly producer: "Anonly";
  readonly creator: "Anonly";
  readonly creationDate: Date;
  readonly title?: string;       // solo si el usuario pone uno explícito
}
```

Nunca se copian campos del original. El test de no-recuperabilidad valida esto.

**Con PDF/A** (ADR-246 §4), el fork suma tres cosas, todas de la app:

- un XMP escrito de cero, copiado de estos mismos campos, más `dc:format`, la parte y el nivel (`pdfaid`) y el nombre de la librería (`x:xmptk`);
- un `/ID` de 16 bytes aleatorios, distinto en cada export, que no sale del contenido;
- un intento de salida con el perfil sRGB, constante.

Nada de eso sale del documento original. Lo verifica `pdfa-xmp-only-app-fields` (§11).

### 5.3 XMP, JavaScript y forms

- XMP del original: descartado, no se replica. Con PDF/A, el XMP del archivo es el de §5.2, escrito de cero.
- JavaScript embebido en el PDF original: descartado (los PDFs pueden tener JS; Anonly no lo ejecuta ni lo replica).
- Forms (AcroForm) del original: descartados. El export no contiene forms.

---

## 6. Passwords de PDFs protegidos

### 6.1 Flujo

1. PDF Engine detecta protección → emite `PDF_PASSWORD_REQUIRED`.
2. UI pide password al usuario.
3. El password viaja **solo en RAM**. Al anonimizar un PDF va en exactamente **dos** payloads del transporte (enmendado por ADR-050 §3): el job `pdf-parse` (PdfWorker) y el control broadcast `load-document` (RenderWorkers, `LoadDocumentPayload.password`). El de un Office va en `decrypt-office` (ADR-242). «Convertir archivos» (ADR-257, ADR-258) suma `pdf-tool` y `pdf-layout`, en sus workers propios. En ningún otro mensaje, payload ni evento.
4. Cada worker lo usa para abrir el PDF con PDF.js y lo **descarta de su scope**: ni el PdfWorker ni el RenderWorker lo guardan en su estado (una vez abierto el `PDFDocumentProxy`, no se vuelve a necesitar en el worker).
5. No se loguea (regla R-9 + regla específica de logger).
6. **No se persiste fuera de RAM** (ADR-050 §3): ni disco, ni IndexedDB, ni `localStorage`, ni logs, ni eventos. En RAM se retiene **host-side** mientras el documento esté abierto — en `retainedInputs` del Orchestrator (para re-correr el pipeline) y junto a `{ buffer, pageCount }` del `RenderEngine` host (para re-primear workers nuevos o reemplazados, ADR-043 §5) — y se borra en `DOCUMENT_CLOSED`/`unloadDocument`/`dispose`. «Convertir archivos» lo retiene en el puerto `files` del façade mientras el archivo esté abierto, y lo suelta en `files.close` o en `dispose`. La contraseña nueva de «Proteger» no se retiene: viaja en el pedido.

> **Por qué la retención host-side** (ADR-050, alternativa C descartada): sin ella, un RenderWorker reemplazado tras crash no puede recargar un documento protegido y el preview queda muerto en silencio hasta que el usuario reabra el archivo. La exposición adicional es nula en la práctica: es la misma RAM del mismo proceso donde ya vive el buffer del documento, en una app 100% local sin backend (ADR-002).

### 6.2 Garantías

- El password **no** se incluye en ningún evento del bus.
- El password **no** se incluye en logs (`ctx.logger` rechaza campos con nombre `password`, `pwd`, `secret`).
- Tras `DOCUMENT_CLOSED`, el password se elimina de la memoria del worker (se sobreescribe con `new Uint8Array(len)` antes de GC, si el motor lo permite) y de las dos retenciones host-side de §6.1.6.

### 6.3 Test

- Grep en CI (**hoy documentado, no automatizado** — ver la nota de abajo): `grep -rn "password\|Password" packages/ --include='*.ts'`, descartando los identificadores que **nombran** el secreto sin transportarlo (`PDF_PASSWORD_REQUIRED`, `PdfPasswordRequired`, `PdfPasswordRequiredError`), debe no encontrar usos **fuera de esta lista enumerada** (ADR-050 §3, corregida 2026-08-18):
  - `pdf-engine`: `pdf.types.ts`, `pdf.engine.ts`, `worker/entry.ts`.
  - `render-engine`: `render.engine.ts` (`RetainedDocument.password`, host-side), `worker/kernel.ts` (lo pasa a `getDocument`, no lo retiene), `worker/entry.ts`.
  - `shared/src/types.ts`: `LoadDocumentPayload.password`.
  - `shared/src/file-tools.ts`: los pedidos de «Convertir archivos» (ADR-257, ADR-258).
  - `convert-engine`: `office-crypto.ts` (ADR-242), `convert.types.ts`, `convert.engine.ts`, `pdf-tools.ts`, `pdf-edit.ts` y `pdf-fill.ts`.
  - `src/orchestrator.ts`: `retainedInputs`, `retryWithPassword`.
  - `src/file-tools.ts`, `src/file-tools-edit.ts` y `src/file-tools-final.ts`: la retención hasta `close` y los dos trabajos de §6.1.
  - **`src/types.ts`**: `ImportDocumentInput.password` y la firma de `retryWithPassword` en `IPipelineOrchestrator`. *(Hueco de la lista original: es el tipo público por el que el password entra al Core, así que no puede faltar en la enumeración — sin él, el primer grep real da un hallazgo falso.)*

  **Nota sobre el filtro**: la versión original (`grep -v "PDF_PASSWORD_REQUIRED\|errors.ts"`) no cubría los identificadores PascalCase (`PdfPasswordRequiredError`, `PdfPasswordRequired`), que aparecen en `pdf-engine/src/index.ts`, `pdf.errors.ts`, `shared/src/events.ts`, `shared/src/index.ts` y en un comentario de `src/worker-pool.ts`. Son el **nombre** del error, no el secreto; el filtro tiene que descartarlos por nombre, no por archivo.

  **Estado**: este grep **no existe todavía como script ni como gate de `07_Performance_Strategy.md` §11.4** — se verifica a mano. Automatizarlo no requiere ADR, pero sí aceptar un gate nuevo que puede poner CI en rojo por un falso positivo de grep; queda propuesto, sin implementar.
- Test de logger: spy sobre `ctx.logger` y verificar que ningún argumento contenga el password de `protected.pdf`.

---

## 7. Sanitización de logs

Reglas del `ILogger` (inyectado en `ctx`):

| Regla | Detalle |
|---|---|
| No loguear contenido del documento | nunca `Page.text`, `Word.text`, `Occurrence.value`, `EntityGroup.canonicalValue`. |
| No loguear passwords, secrets, tokens | el logger filtra campos por nombre y por valor (heuristic: looks-like-secret). |
| Solo loguear IDs y metadatos | `documentId`, `pageIndex`, `engineId`, `durationMs`, `groupCount`. |
| Niveles | `debug` solo en dev; `info`, `warn`, `error` en prod. |
| Sin `console.*` | regla R-9 de `ai/AI_Development_Guide.md`. |

El logger se implementa en `event-system` o `shared` y se inyecta vía `EngineContext`.

---

## 8. Supply chain

### 8.1 Dependencias

- Todas las dependencias se fijan en `pnpm-lock.yaml` (lockfile inmutable en git).
- `pnpm audit` en CI: cero `high` o `critical` para merge.
- Solo se permiten dependencias con ≥ 1000 stars en GitHub o mantenidas por organizaciones reconocidas, con justificación en el ADR correspondiente.
- Sin dependencias con `postinstall` opaco. Si una dependencia crítica tiene `postinstall`, se audit en PR y se documenta.

### 8.2 Integridad de assets

**SRI se retiró (ADR-132 §5).** Protege contra un CDN comprometido, y no hay CDN: desde ADR-130 todo se sirve desde el propio paquete instalado, por `app://`. Un `integrity` sobre un archivo que viaja adentro del binario no verifica nada que la integridad del binario no verifique antes.

Lo que la reemplaza son dos verificaciones que sí muerden:

- **sha256 por asset en `assets.lock.json`** (ADR-018). Es la única vía por la que bytes de terceros —modelos, wasm de Tesseract y de onnxruntime— entran al build: `pnpm assets:mirror` descarga, compara contra el pin y **no escribe el archivo** si el hash no coincide. Corre en CI antes de empaquetar.
- **Procedencia del binario publicado** (ADR-132 §6): el workflow de release publica un `SHA256SUMS.txt` y una atestación de `attest-build-provenance`, que ata criptográficamente cada instalador a este commit y a este workflow. Sin certificado de Apple, esto **es** el argumento de confianza, no un extra.

**No hay verificación de integridad en runtime (ADR-187).** ADR-018 punto 3 la pedía para cubrir la manipulación de un archivo **después** de instalado, pero dentro de la app no puede cumplirlo: los modelos y el JavaScript que los verificaría viven juntos, como archivos sueltos fuera del `asar`, y quien reemplaza uno puede reemplazar el otro. Contra esa amenaza la defensa es la firma de código del instalador, no un chequeo interno. Esa firma no existe ni en macOS ni en Windows: es un riesgo aceptado (§2.3). La integridad de los assets se garantiza al construir (mirror contra el pin, arriba) y al distribuir (procedencia del binario).

### 8.3 Modelos IA

- **Todos los modelos y wasm se sirven first-party**: viajan adentro del instalador y los entrega el protocolo `app://` del propio contenedor (ADR-130). Nunca desde HuggingFace ni jsDelivr en runtime (ADR-018).
- El mirror se construye en build con `assets.lock.json` (URL de origen + revisión + `sha256` pinneados, verificados al descargar; no se re-verifican al cargar en runtime, ADR-187).
- HuggingFace es solo la **fuente** del mirror (pinneada por commit hash), no un origen de runtime.
- No se cargan modelos desde URLs arbitrarias o configurables por el usuario en MVP.

### 8.4 Origen de los chunks

- Todos los chunks JS se sirven desde el mismo origen que la app.
- Sin CDN third-party para JS (sí para imágenes estáticas si hace falta, pero nunca para JS/wasm/modelos).

---

## 9. SAN (Single Attribute Non-identifiability)

Para evitar reidentificación por patrones:

- Cada `EntityGroup` tiene un `indexInType` único. En modo `placeholder`, `[DNI 01]` es consistente en todo el documento (mismo grupo → mismo placeholder).
- En modo `synthetic`, el valor sintético es **determinista por seed** (configurable por documento) pero **diferente entre grupos** del mismo tipo. Dos DNIs distintos no se reemplazan por el mismo sintético.
- En modo `mask`, el formato se preserva pero se censura, evitando correlación por valor.
- En modo `redact`, no hay valor, solo bloque negro, evitando correlación por longitud (todos los bloques son del tamaño del bbox).

### 9.1 Riesgo residual

- Si el documento tiene un solo grupo de un tipo (ej. un solo DNI), `placeholder` `[DNI 01]` podría revelar que hay un único DNI. No revela el valor, pero sí el conteo. Aceptable para el producto; documentado en la UI ("X ocurrencias" se muestra al usuario, pero no al receptor del PDF).
- Modo `synthetic` con seed predecible: si el atacante conoce el seed, puede revertir el sintético. Mitigación: seed default aleatorio por sesión, configurable pero nunca expuesto en el PDF resultante.
- **Divulgación de género (ADR-060, opt-in por grupo)**. `[MUJER 01]` revela un atributo que `[PERSONA 01]` ocultaba, y ese atributo **reduce activamente el conjunto de candidatos** de reidentificación: se compone con cualquier otro dato que sobreviva en el texto (profesión, ciudad, cargo, fecha). Un documento con un solo `[MUJER 01]` entre tres personas es sustancialmente más identificable que el mismo con tres `[PERSONA nn]`.

  Es la **primera función del producto que agrega un atributo** al documento anonimizado en vez de quitarlo, y es una categoría sensible por sí misma. Se acepta como trade-off explícito a cambio de la coherencia referencial del texto —sin género, "en la casa de ella" pierde su antecedente y el documento deja de entenderse—, con tres mitigaciones de diseño:
  - **Opt-in por grupo, nunca global ni por tipo** (ADR-060 §6): el atributo se divulga de a una persona por vez, con el usuario mirando. No hay casilla que lo active sobre todo el documento.
  - **Ante la duda no se decide** (ADR-060 §4): nombre ausente del léxico, ambiguo o iniciales → token neutro. Nunca se imprime una inferencia dudosa, porque el error viajaría en un documento que va a manos de un tercero.
  - **Sin secuencias separadas** (ADR-060 §7): los grupos `Person` comparten una sola secuencia de `indexInType`, así que la unicidad que exige §9 se conserva y el índice no revela cuántas personas hay de cada género.

  Riesgo residual reconocido y no mitigado: en un documento con pocas personas, la sola presencia de un token con género ya es información. La contramedida disponible es no usar la función en esos documentos, o editar el `replacementValue` de ese grupo a mano.

  > **Alcance precisado por ADR-071 §5 (2026-08-14): todo lo de arriba es sobre `placeholder`.** El modo `synthetic` también pasa a respetar `personGender`, y ahí el análisis es distinto y más benigno: ese modo **ya imprimía un género** —el del nombre falso que sorteaba, al azar y a veces el contrario al del original—, así que respetar el del grupo **no agrega un atributo, corrige uno falso**. "Primera función del producto que agrega un atributo" sigue describiendo al `placeholder` con género, no a esto. Las tres mitigaciones se aplican igual (opt-in por grupo, caída a neutro, secuencia única), con una salvedad honesta: en `synthetic` el neutro **no** evita divulgar un género, porque no hay nombre de pila neutro en español al cual caer — sortea del pool completo, igual que antes de ADR-071. Quien necesite que el documento no afirme ningún género tiene que usar `placeholder` sin género, `mask` o `redact`.
  >
  > **Y una propiedad SAN nueva, de ADR-072 §6**: la semilla del sintetizador es `EntityGroup.id`, un UUID sin relación con el contenido, **nunca el valor real**. Sembrar con el `canonicalValue` convertiría al sintetizador en un oráculo de confirmación —con el seed en mano se podría computar el valor sintético de un nombre sospechado y buscarlo en el documento— y por eso se rechazó explícitamente, pese a tener mejores propiedades funcionales.
- **Leyenda de marcadores (ADR-059, opt-in por export)**. Lista `prefijo → tipo` con conteos — **nunca valores originales**, imposibilidad garantizada **por tipo** y no por convención: `MarkerLegendEntry` no tiene ningún campo capaz de transportar contenido del documento, así que filtrar un dato exige cambiar el contrato (mismo mecanismo que `includeOriginalMetadata: false`). Divulga, como los tokens del cuerpo ya divulgaban, cuántos marcadores de cada tipo hay; no agrega información nueva. **Se rasteriza como cualquier otra página** (ADR-059 §4): el export sigue siendo 100% imagen sin excepciones, y §4 de este documento no necesita ninguna salvedad. Validado por dos tests en `tests/security/`: el `no-recuperability` sobre el camino con leyenda, y la aserción de que **ninguna página del export contiene objetos de texto** — que es lo que hace de "100% imagen" una propiedad verificable en vez de una convención.

---

## 10. Privacidad del usuario de Anonly

- Sin analytics en MVP. Sin telemetry. Sin error reporting automático.
- Sin cookies (excepto las estrictamente necesarias, ninguna en MVP).
- Sin accounts. Sin login.
- No hay un botón para borrar datos locales: Anonly guarda la configuración y los formatos, nunca documentos, y se van con la carpeta de datos de la aplicación. (Hasta la 1.3.2 este documento prometía uno que no existió.)

### 10.2 localStorage / IndexedDB

- `localStorage`: solo settings del usuario (idioma, modo default, performance preset) y, desde la 1.1, la **configuración de detección** (ADR-223 §3, clave `anonly:detection`). Nunca documentos ni datos sensibles.

> **Configuración de detección (ADR-223 §3).** Se guardan en claro, en el equipo, el país activo, qué formatos base están apagados y las copias editadas, los tipos propios guardados, los formatos propios y las referencias a otros países. Son **definiciones**, no datos del documento. Lo que **nunca** se guarda:
>
> - un valor detectado, una aparición o cualquier contenido del documento;
> - el texto de la prueba en vivo del generador (ADR-220 §3), que tampoco se loguea;
> - un tipo creado con el documento abierto (ADR-219 §5), que muere al cerrarlo. **La excepción es que el usuario lo guarde** con «Guardar para los próximos documentos» (ADR-225 §5). Ahí se guarda **solo su definición**, el nombre y las versiones cortas, como la de cualquier tipo propio. Sus entidades, sus valores y sus apariciones siguen sin guardarse.
>
> **El riesgo residual es el texto fijo de un formato y las palabras de contexto**, que se guardan tal cual se escribieron. Lo acotan dos cosas: cada variante tiene que tener una pieza de caracteres, así que un formato no puede ser una lista de palabras (ADR-220 §1), y el generador avisa que lo que se escribe en un formato queda guardado. Se decidió no cifrarlo: son estructuras, y el cifrado queda para el glosario de la 1.4, que sí guarda valores originales.
>
> **El archivo de formatos** (ADR-223 §5) es el mismo contenido, en claro, elegido por el usuario. Al importar uno, la aplicación lo valida entero con las mismas reglas que una creación (`validateFormatsFile`), y como el generador no admite regex escrita a mano, un archivo de afuera no puede traer un patrón que cuelgue la aplicación (ADR-220 §2).
- `IndexedDB`: solo modelos y wasm cacheados. Nunca documentos.

> **«Convertir con Anonly» (ADR-258 §12, 1.3).** Es la única entrada por la que el shell lee un archivo del usuario sin su
> diálogo. Lo acotan cuatro reglas: solo lo que sigue a `--convert`, solo extensiones de la lista, solo cuando el renderer lo
> pide con un token de un solo uso, y la ruta nunca llega al renderer ni a un log. Los archivos no se guardan.
>
> **El cierre y el guardado (ADR-280, 1.3.2).** `anonlyShell` lleva además si hay trabajo sin exportar, la pregunta de cierre y cómo
> terminó cada descarga. De una descarga cruza el nombre elegido, nunca la carpeta. Nada de esto se guarda ni se registra.
>
> **La firma de «Editar y firmar» (ADR-258 §8)**, y cualquier imagen que se ponga en un PDF, vive en la memoria del renderer mientras la pantalla está abierta. No va a
> `localStorage`, a `IndexedDB` ni al disco.

> **Memoria de reclasificación (ADR-085)**: cuando el usuario corrige el tipo de una entidad, el motor lo recuerda para que la corrección se propague a las ocurrencias que aparezcan después. Esa memoria incluye el **valor** corregido (`normalizedValue`), o sea contenido del documento — y por eso vive **solo en RAM, en la sesión de Grouping, por documento**, y se borra en `DOCUMENT_CLOSED`. **No** va a `localStorage` ni a `IndexedDB`: una lista de correcciones es un índice destilado de las entidades de la pericia (nombres de personas, organizaciones, direcciones), lo más sensible que se podría persistir. El costo aceptado es que reabrir el documento obliga a re-corregir (ADR-085, Consecuencias).

---

## 11. Test de seguridad (CI)

| Test | Tipo | Validación |
|---|---|---|
| `no-network-from-core` | grep + unit | ningún `fetch`, `XMLHttpRequest`, `WebSocket` en `packages/`, salvo las factories de CMap/standard-fonts de `pdf-engine`/`render-engine` contra la constante same-origin `/pdfjs/` (ADR-053 §2) |
| `no-recuperability` | integration | buscar texto original en export = 0 hits |
| `no-recuperability-with-legend` | integration | ídem sobre el camino con `includeMarkerLegend: true`: la leyenda es la única página cuyo contenido no proviene del render de una página del documento, así que es el único lugar donde un valor original podría entrar por otra vía (ADR-059 §8) |
| `export-has-no-text-objects` | integration | con `output: "pdf-image"`, ninguna página del export contiene objetos de texto — hace **verificable** la propiedad "el export es 100% imagen" en vez de dejarla como convención (ADR-004, ADR-059 §4). Con `pdf-text` no aplica: lo cubre la fila siguiente (ADR-244 §8) |
| `pdf-text-only-visible-text` | integration | ADR-244 §8, S-3ter: las páginas trampa de las rondas 1 a 4 del spike, rearmadas como sintéticos y exportadas con `pdf-text`. Ningún token escondido ni valor tapado en el texto que relee pdfjs; la hoja de referencia, las páginas tapadas y las de `hiddenLayerInWords` sin texto (`core/Export_Engine.md` §14, `tests/security/pdf-text.test.ts`) |
| `metadata-strip` | integration | export no contiene `author`/`creator`/`title` del original. Sin PDF/A, el catálogo no tiene `/Metadata` (ADR-246 §6) |
| `pdfa-xmp-only-app-fields` | integration | ADR-246 §6: un export con PDF/A, con cadenas centinela en el título, el productor y el nombre del `Document` de entrada. El XMP tiene solo los campos de §5.2, y ninguna centinela aparece en el archivo |
| `no-password-in-logs` | unit | spy de logger no recibe password |
| `csp-under-app-protocol` | E2E (shell) | la CSP de §3.2 y los headers de aislamiento llegan bajo `app://` — reemplaza a `csp-strict`, que leía response headers de un servidor que ya no existe |
| `shell-no-egress` | E2E (shell) | un pipeline completo no emite **ninguna** request a un host `http(s)`. Reemplaza a `no-third-party-connect`, que solo prohibía dominios ajenos: acá no se permite ninguno. **No cubre el actualizador**: los E2E corren la app desempaquetada, donde el `Info.plist` no tiene `SUPublicEDKey` y Sparkle no arranca, así que el único componente que habla con la red nunca está presente — hoy pasa por ausencia. Eso lo cubren `network-destinations` y `updater-payload-clean` (ADR-132 §5) |
| `network-destinations` | unit (shell) | el código del shell no nombra ninguna URL de red fuera de la lista blanca, y el appcast sigue siendo una constante y no una plantilla. Es la contraparte estática de lo que `shell-no-egress` no puede observar |
| `cross-origin-isolated` | E2E (shell) | `crossOriginIsolated` en el renderer **y adentro de un worker**; sin eso `onnxruntime-web` cae a un hilo (ADR-100) |
| `webprefs-locked` | E2E (shell) | `contextIsolation`/`sandbox` on, `nodeIntegration` off, y `require`/`process` inalcanzables desde el renderer; el corrector de Chromium apagado, porque baja diccionarios de internet (ADR-132 §4) |
| `no-cache-storage-writes` | E2E (shell) | ningún intento de escribir en `Cache Storage`, que rechaza `app://` (ADR-132 §7) |
| `updater-payload-clean` | unit (shell) | el payload que el actualizador manda al renderer se arma **por lista blanca**: nunca contenido, nombre ni metadato de un documento (ADR-131 §5) |
| `pnpm-audit` | CI | cero high/critical |
| `lockfile-immutable` | CI | `pnpm-lock.yaml` no cambia sin `pnpm install` deliberado |

> **`sri-present` se retiró (ADR-132 §5).** Verificaba `integrity` en los
> `<script>`, y eso protege contra un CDN comprometido. No hay `<script>`
> remoto: todo se sirve desde el propio paquete. La integridad de lo que entra
> al instalador la garantiza el sha256 de `assets.lock.json` (ADR-018), que es
> una verificación real y no una vacua.
>
> **`csp-strict` y `no-third-party-connect` fueron reemplazados**, no
> eliminados: cambia el mecanismo —ya no hay response headers de un servidor
> que leer— y la intención se endurece, porque `shell-no-egress` no permite
> ningún host en vez de solo los ajenos.
>
> **Lo que `shell-no-egress` no puede ver**: solo observa lo que pasa por la
> sesión de Electron. Un servicio interno de Chromium que use otro contexto no
> aparecería. Por eso ADR-132 §4 además **apaga** esos caminos por línea de
> comandos: el gate prueba lo observable, los switches cierran lo que no.

---

## 12. Referencias

- `00_Project_Vision.md` §7 — métricas.
- `adr/ADR-002-No-Backend.md` — sin backend.
- `adr/ADR-004-Rendering.md` — reconstrucción vs redacción.
- `adr/ADR-009-Export-Strategy.md` — estrategia de export.
- `adr/ADR-012-Replacement-Modes.md` — modos de reemplazo y SAN.
- `ai/Code_Standards.md` §12 — prohibiciones absolutas.
- `ai/AI_Development_Guide.md` §2.2 — regla R-10 (no network).
