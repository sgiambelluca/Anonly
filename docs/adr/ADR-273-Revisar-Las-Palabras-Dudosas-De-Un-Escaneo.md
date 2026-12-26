<!-- CONTEXT: scope=adr | dependencias=adr/ADR-258-Convertir-Archivos-Suma-Comparar-Limpiar-Y-El-Clic-Derecho.md,adr/ADR-267-Un-Escaneo-Abierto-Se-Lee-Una-Sola-Vez.md,adr/ADR-196-Las-Licencias-Del-Software-De-Terceros-Viajan-Con-El-Instalador.md,core/Contracts.md,core/Orchestrator.md,ui/Components.md | audiencia=humanos+IA | fase=1.3.1 -->

# ADR-273 — Revisar las palabras dudosas de un escaneo

- **Estado**: Aceptado por el mantenedor el 2026-12-24, con el prototipo aprobado el mismo día.
- **Fecha**: 2026-12-24.
- **Alcance**: la pantalla «Convertir archivos». Cambia `Contracts.md` §3.6 y suma dos dependencias. No toca la anonimización.

## Contexto

El OCR lee mal algunas palabras de un escaneo: «tribunai» por «tribunal». El Word sale con esos errores, y encontrarlos obliga a
leerlo entero contra el papel. El mantenedor pidió una última pasada de ortografía, que se pueda corregir rápido si se equivoca.

Se midió sobre 12 hojas inventadas (~1010 palabras), en tres calidades de escaneo:

| | Leve | Media | Mala |
|---|---|---|---|
| Palabras mal leídas | 1 | 10 | 105 |
| De esas, las que no están en el diccionario | 0 | 8 | 73 |
| Bien leídas que no están (casi todas, nombres) | 11 | 10 | 1 |

- **Corregir sola no sirve.** Cuando había una única corrección posible por letras parecidas, acertó 7 veces y se equivocó 8:
  «cientes» pasaba a «cientos» y era «clientes».
- **La confianza del OCR no alcanza.** «cientes» se leyó con 0,91 y «Echegoyen», que está bien, con 0,92. Con las palabras que
  sí están en el diccionario solo ayuda muy abajo: por debajo de 0,5.

## Decisión

### 1. Anonly sugiere y el usuario decide

Con el archivo ya convertido, un botón ofrece revisar las palabras dudosas. Es opcional: «Guardar» sigue siendo el principal. Se
ven de a una, con el recorte de la hoja. **Ninguna palabra cambia sin que el usuario lo confirme.**

La forma es la del recorrido de «Revisar entidad» (ADR-083): contador «3/8», opciones en la caja gris, «Actual» en la vigente, y
«Atrás», «Saltear» y «Aplicar». «Atrás» vuelve a la palabra anterior, también si se salteó; la flecha del título, al resultado
(pedido del mantenedor, 2026-12-26: antes había un «Cerrar»).

### 2. Qué es una palabra dudosa

- **No está en el diccionario.** Se prueban también en minúscula, sin los pronombres pegados («notifíquese») y por partes si
  lleva guion, y unos pocos términos de expediente que el diccionario no trae («actora»). Una que empieza con mayúscula se toma por nombre propio, y va solo si se leyó con menos de 0,8 o si cambiando
  letras que se confunden da una palabra del diccionario.
- **Está, pero se leyó con menos de 0,5.** Lo mismo un número.
- **Un número con una letra que se le parece**, como «45O.000».

Las de una o dos letras no se ofrecen si existen, aunque se hayan leído mal: serían casi todas «su» o «a».

No van las direcciones web, los correos, ni las palabras cortadas al final de un renglón, salvo por debajo de 0,5. Tampoco las de
una hoja que en el resultado quedó como imagen, porque su texto no está en el archivo.

Las que se leyeron igual, en todas las hojas del archivo, se revisan juntas, con una casilla para cambiar solo esa.

### 3. Qué se sugiere

Hasta tres palabras del diccionario a una letra de distancia. Primero, las que salen de reponer una letra fina que el OCR se comió
(«cientes» por «clientes») o de cambiar letras que confunde (l por i, q por g, rn por m, una tilde); después, las que ya aparecen en el documento. La primera queda elegida solo si lo leído no está en el
diccionario. A un nombre propio solo se le sugieren las primeras.

### 4. El Core guarda la corrección, no la decide

`IFileTools` gana `scannedPages`, que da lo leído, y `correctScan`, que guarda qué palabras cambiar. Todo lo que se convierta después
de ese archivo sale corregido, sin volver a leer el escaneo (ADR-267): si se corrige para el Word, el PDF buscable también queda
corregido. Se conserva el lugar y la confianza de cada palabra, así que la hoja se arma igual que antes.

### 5. El diccionario

- **`dictionary-es-ar` 2.0.0**: el diccionario de español rioplatense de LibreOffice. Es GPL-3.0, LGPL-3.0 o MPL-1.1, a elección;
  Anonly lo distribuye **bajo la MPL-1.1**, sin modificar, y con su texto. `ALLOWED_LICENSES` (ADR-196 §3) gana `MPL-1.1`.
- **`nspell` 2.1.5** (MIT): el corrector que lo lee.

Vive en `apps/react-client`, en un Web Worker que se crea al terminar de leer un escaneo y se cierra apenas da la lista: ocupa unos
56 MB, y así no compite con el OCR. Va dentro del paquete: no hay red. Si falla, el archivo se entrega igual y no se ofrece revisar.

Es español, así que un escaneo en otro idioma marcaría casi todo. Si más de la mitad de las palabras de una hoja no está en el
diccionario, de esa hoja solo van las de confianza menor a 0,5 y los números con una letra. Se mide solo si la hoja tiene 10 palabras o más.

## Consecuencias

- Convertir un escaneo tarda cerca de un segundo más, por la carga del diccionario.
- Una palabra mal leída que también existe («barro» por «barrio») no se ofrece si se leyó con seguridad.
- Sin eventos, códigos de error ni trabajos nuevos.

## Alternativas descartadas

- **Corregir sola lo evidente**: acertó menos de la mitad (Contexto).
- **Una lista con todas las palabras**: estuvo en el primer prototipo. Repetía lo que ya marca la hoja, y la app ya resuelve ese
  problema de a uno.
- **Corregir dentro del OCR**: cambiaría también lo que lee la anonimización.
- **`typo-js` y `hunspell-asm`**: hacen lo mismo; el segundo suma otro binario.
- **`@embedpdf/pdfium` para cambiar el texto del PDF**: es otro problema. Queda para más adelante, sin versión.
