<!-- CONTEXT: scope=regex-engine | dependencias=adr/ADR-275-Montos-Y-Leyes-No-Son-Datos-Y-Mas-Formas-De-Escribir-Uno.md,core/Contracts.md,architecture/06_Pipeline.md,adr/ADR-021-Engines-Inline-Hasta-Hito9.md,adr/ADR-022-Regex-Phone-AR-Word-Boundaries.md,adr/ADR-066-Texto-De-Anotaciones-Y-Reemplazo-Rotado.md,adr/ADR-074-Una-Entidad-Partida-En-Varias-Lineas.md,adr/ADR-075-Fechas-En-Texto-Y-Tramos-De-Identificadores.md,adr/ADR-089-Buscar-No-Es-Agregar.md,adr/ADR-115-La-Puntuacion-Pegada-No-Es-Parte-Del-Valor.md,adr/ADR-091-El-Lexico-De-Nombres-No-Es-De-Un-Motor.md,adr/ADR-092-La-Caratula-Es-Un-Patron-No-Un-Caso-De-Modelo.md,adr/ADR-093-La-Caracteristica-Telefonica-No-Siempre-Tiene-Dos-Digitos.md,adr/ADR-122-Una-Caratula-Se-Escribe-En-Mayusculas.md,adr/ADR-181-Email-Default-Con-Escaner-Lineal.md,adr/ADR-217-Una-Direccion-Con-Palabra-Clave-Es-Un-Patron.md,adr/ADR-219-Un-Tipo-De-Entidad-Puede-Ser-Del-Usuario.md,adr/ADR-220-Un-Formato-Se-Arma-Con-Piezas-Y-Se-Recorre-En-Tiempo-Lineal.md,adr/ADR-221-Los-Formatos-Base-Salen-De-Un-Catalogo-Por-Pais.md,adr/ADR-222-Dos-Formatos-Que-Se-Pisan-Van-Al-Panel-De-Conflicto.md,adr/ADR-223-Los-Formatos-Se-Configuran-Desde-Inicio-Y-Viajan-En-Un-Archivo.md,adr/ADR-233-Una-Variante-Puede-Tener-Nombre.md | audiencia=IA-implementador | fase=3 (§2/§6/§10/§13/§14/§15 y la tabla de patrones en fase 10.9: `fragments` por línea en `mapSpanToWords` —ADR-074 §2—, patrón `date-textual-ar` y guarda de corrida alfanumérica —ADR-075 §1/§2—; la tabla de patrones/§13/§14 en fase 11 por ADR-092: fila `caratula-ar` con el léxico de nombres como checksum; §6/§13/§14 en fase 11 por ADR-089: la comparación literal pasa a ser por sub-token y `searchText` afloja el último por prefijo mientras `findLiteral` no; §6/§13/§14 en fase 11 por la v1.6.2: `runPattern` recorta el espacio de borde del match antes de armar el `RawMatch`, para que el `value` de la ocurrencia se pueda volver a buscar; §6/§13/§14 en fase 10.9 post-mergeo: la guarda recorta el espacio de borde que `phone-mobile-ar` se traga antes de medir la corrida, caso 29, v1.6.1; items §15 1-18 implementados; tests cancel/perf de §14 diferidos a Hito 11; §4/§6/§13/§14/§15 en fase 10.7: findLiteral para el agregado manual de entidades, ADR-061, con sus dos primitivas importadas de shared y no reimplementadas —errata de ADR-061 §2—, y searchText de solo lectura como primitiva de findLiteral y de la lupa —errata de ADR-061 §8—; §6/§13/§14/§15 en fase 10.7 post-aprobación: stripEdgePunctuation, segunda errata de ADR-061 §2; §10/§14/§15 en fase 10.8: propagación de bbox.rotation, ADR-066 §6; la tabla de patrones/§13/§14 en fase 11 por ADR-093: fila `phone-mobile-ar` pasa de característica fija de 2 dígitos a una alternancia de tres ramas, característica+abonado suman 10; §12/§13/§14/§15 en fase 11 por ADR-181: escáner lineal para email default con salida idéntica) -->

# Regex Engine — Spec de Motor

> Detecta patrones determinísticos (DNI, CUIT, teléfono, email, IBAN, tarjeta, fecha, matrícula, patente) y los formatos que arma el usuario con el generador (ADR-220) en el texto de cada página. Emite `Occurrence[]` con `source: "regex"` y `confidence: 1.0`. Es determinista: mismo input → mismo output.

**EngineId**: `regex`
**Versión del spec**: 2.3.0
**Última actualización**: 2026-12-25

> **Nota (v2.3.0, ADR-275, 2026-12-25 — montos y leyes no son datos, y más formas de escribir uno)**: una guarda de contexto para `dni-ar` y `plate-vieja-ar`, más formas en cinco formatos y tres formatos nuevos. El catálogo pasa de quince a dieciocho. No cambia ningún tipo ni evento. Ver «Patrones de ADR-275», §13 casos 58 a 61 y §14.

> **Nota (v2.2.0, ADR-245 §4, 2026-12-03 — la capa invisible de un escaneo también se recorre)**: en una página con `Page.hiddenLayer` (un escaneo con capa invisible que pasó por OCR), `process` y `findLiteral` recorren además `hiddenLayer.text`, **por separado** de `Page.text`: un dato no empieza en una fuente y termina en la otra. Lo que encuentran ahí lleva `Occurrence.fromHiddenLayer: true`, y su `wordSpan`, su caja y sus fragmentos salen de `hiddenLayer.words`. `searchText` no cambia: la lupa busca en lo que se ve. Versión menor: suma un campo a la salida y no retira nada. Ver §2, §9, §10, §13 casos 53 a 57, §14 y §15 ítem 29.

> **Nota (v2.1.0, ADR-233, 2026-11-21 — una variante puede tener nombre)**: versión menor porque **suma contrato público** sin retirar nada. `FormatDefinition` gana `variantNames`, opcional y en paralelo a `variants`, y `validateFormat` gana dos códigos: `variant_name_too_long` (con `variantIndex`) y `variant_names_mismatch` (del formato entero) (`Contracts.md` §5.2). El nombre **no cambia qué se reconoce**: el autómata, `process` y `testFormat` no lo leen, `testFormat` no cuenta los dos códigos como problema de forma, y `compareFormat` lo deja fuera de la forma canónica. `init` descarta un formato con esos códigos como a cualquier inválido. Ver §6, caso 49 y dos filas nuevas en §14.

> **Nota (v2.0.2, 2026-11-20 — auditoría antes de F2)**: precisiones para los ítems 26 a 28. No cambia ningún contrato público. Las dos primeras las decidió el mantenedor el 2026-11-20.
>
> 1. **Una copia editada que no pasa `validateFormat` no reemplaza al original**: se descarta como cualquier formato inválido, y el original corre (§6, «Qué corre», paso 1; caso 39, con una fila nueva en §14). Así un DNI no deja de detectarse porque su copia llegó rota.
> 2. **Sin tope de cantidad de formatos propios.** El costo medido crece lineal con la cantidad, y los números quedan en §12.
> 3. **`skippedFormats` lo arma `process`**, porque `init` no conoce el documento. Se precisa qué páginas lleva cada entrada y en qué orden van (§6).
> 4. **El fallo por página es de los formatos del generador.** Un formato base que lanza sigue como en la v1.16.0. El `warn` lleva el id, la página y el nombre de la clase del error, y nunca su mensaje (§11, caso 48).
> 5. **El borde del generador no es el `\b` del `RegExp`.** La diferencia no aparece en el corpus del caso 50 y queda escrita en «Definiciones equivalentes», con un test que la fija.
> 6. **El caso 50 son dos tests**: el del paquete, sobre los textos de §13, y uno nuevo en `tests/quality`, sobre las páginas de la línea de base de calidad, que un paquete no puede importar (§14).
> 7. En `04_Event_System.md` §5, `ENTITY_FOUND` suma `manual` a sus `source`: es el de `findLiteral` (ADR-061).
> 8. **`compareFormat`**, dos precisiones de lo que ya hace el código de F1:
>    - ante un problema de forma devuelve `{ identicalTo: null, overlaps: [] }`;
>    - no valida la copia de un base, porque no recibe `userTypes`.

> **Nota (v2.0.1, 2026-11-20 — auditoría antes de F1)**: precisiones y un reparto nuevo entre F1 y F2. No cambia ningún contrato público. Las decidió el mantenedor el 2026-11-20.
>
> 1. **F1 ya detecta.** El ítem 25 suma el cableado mínimo:
>    - `init` compila los formatos prendidos de `detection.userFormats` y descarta los inválidos;
>    - `process` los corre después de los base, con la resolución de siempre (caso 10);
>    - `BASE_CATALOG` y `getCatalog` pasan de F2 a F1, porque `compareFormat` compara contra el catálogo.
>
>    Lo demás de la lista que corre, el origen en la resolución, el `formatId` de los base y `skippedFormats` quedan en F2 (ítems 26 a 28).
> 2. **`testFormat`** devuelve `[]` solo ante un problema de la forma del formato. El nombre, el tipo y el id no frenan la prueba (§6, `Contracts.md` §5.2).
> 3. **`compareFormat`** compara contra todos los formatos propios y las referencias, prendidos o apagados, y contra los base que corren. Un formato idéntico va solo en `identicalTo`, y el ejemplo de solapamiento es determinista (§6).
> 4. **`id_invalid`** tiene regla. Las definiciones del catálogo, con id `fmt:base:…`, son la excepción, porque nunca se validan («Definiciones equivalentes», `Contracts.md` §5.2).
> 5. **`init` valida con `existingFormats: []`**: un nombre repetido no descarta un formato al analizar (§6).
> 6. En **§10**, `formatId` y `formatOrigin` figuran como opcionales, igual que en el tipo. En **§15** se corrigen los ítems 6 y 17, que seguían hablando de patrones custom y de los exports de antes.

> **Nota (v2.0.0, ADR-219 a ADR-223, 2026-10-19 — catálogo, formatos del generador y colisiones)**: versión mayor porque **retira contrato público**: `RegexEngineConfig.customPatterns`, `addPattern`, `removePattern` y el presupuesto de 1000 ms por patrón custom (ADR-220 §7). Ningún código de producto los usaba. En su lugar:
>
> 1. **Catálogo** (ADR-221): los quince patrones pasan a ser el catálogo `AR` más los universales (`BASE_CATALOG`), con los mismos ids, el mismo orden y el mismo comportamiento. Cada uno declara si es `structure` o `control` (ADR-220 §4). Los apagados por `detection.baseFormats` no corren.
> 2. **Formatos del generador** (ADR-220): un `FormatDefinition` se compila a un autómata y se recorre en tiempo lineal, sin `RegExp`. Por construcción, un formato del usuario no puede colgar el motor.
> 3. **Funciones puras** `getCatalog`, `validateFormat`, `testFormat` y `compareFormat` (ADR-220 §3).
> 4. **Colisiones** (ADR-222): dos matches de tipos distintos que se pisan sin que uno contenga al otro se emiten los dos cuando uno es propio, y cada `Occurrence` lleva `formatId`/`formatOrigin`.
> 5. **Fallos** (ADR-220 §6): un formato que falla en una página se saltea y se informa en `REGEX_FINISHED.skippedFormats`.
>
> **Hallazgo al escribir el spec**: `phone-mobile-ar` y `license-ar` no se pueden expresar con el generador, y pasan a `control` por la regla de ADR-220 §4 (nota en «Catálogo»). Quedan cinco formatos `structure`.
>
> Los casos 8, 9 y 13 de §13 quedan superados; los casos 37 a 52 son nuevos. Ver §2, §3, §4, §6, §7, §10, §11, §12, §13, §14, §15, «Catálogo» y la tabla de patrones.

> **Nota (v1.16.0, ADR-217, 2026-10-08 — una dirección con palabra clave es un patrón)**: el modelo de nombres no marca todas las calles, y cuando no la marca quedan a la vista la calle y la altura. Medido en M-D2 con una palabra clave antes de la calle: algo a la vista en 41 de 138 páginas sintéticas, 8 en escritura normal y 33 en mayúsculas. Se agrega el patrón `address-keyword-ar`, tipo `Address`: empieza en una palabra de vía («calle», «Av.») o justo después de una palabra de domicilio («domicilio en»), toma de una a seis palabras de nombre y termina en la altura. La palabra clave vale en mayúsculas y en minúsculas; cada palabra del nombre empieza con mayúscula o con un dígito, salvo conectores. Es la misma regla para un texto en escritura normal y para uno todo en mayúsculas, y en este último tapa de más cuando la palabra de vía se usa como palabra común: costo aceptado por el mantenedor. Sin contrato nuevo. §3 deja de decir que ninguna dirección es de este motor. Ver caso 36, §14, §15 ítem 24 y la tabla de patrones.

> **Nota (v1.15.0, ADR-211, 2026-10-07 — el email tolera la `@` leída como `Q` en texto de OCR)**: en un escaneo de baja resolución el OCR puede leer la `@` como `Q` mayúscula, a veces con un espacio después del punto del nombre (`contacto. estudioQexample.org`). El email default suma una **segunda búsqueda**, que solo corre sobre palabras con `source: "ocr"` y solo acepta una forma estricta en minúsculas. Un email con `@` sale exactamente igual que antes (ADR-181 no cambia). La ocurrencia conserva en `value` el texto como se leyó y lleva en `normalizedValue` el email restituido, así que se agrupa con las apariciones leídas bien. Sin contrato nuevo. Ver caso 35, §14, §15 ítem 23 y la tabla de patrones.

> **Nota (v1.14.0, ADR-181, 2026-09-24 — email default lineal)**: el patrón `email` conserva exactamente el lenguaje, spans, orden, normalización y salida de `\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b` con flag global, pero su recorrido productivo se especializa mediante un escáner lineal por `@`. El `RegExp` queda como oráculo acotado en tests. Se especializa el objeto del **default**, no el id: un custom llamado `email` sigue siendo custom. El hallazgo de 42,5 s sobre 160 KiB sin `@`, los controles R1/R2 y el criterio diferencial están en `roadmap/mediciones/regex/Patron_Email_Regex_Medicion.md` y ADR-181. No cambia ningún contrato público ni la cancelación entre páginas.

> **Nota (v1.13.0, ADR-122, 2026-09-02 — una carátula se escribe en mayúsculas)**: `caratula-ar` exigía `\p{Lu}\p{Ll}+` de los dos lados y un `s/`/`c/` en minúscula. Una carátula de expediente se escribe `APELLIDO, NOMBRE SEGUNDO S/ RECURSO DE CASACIÓN`: medido sobre un fallo escaneado de 20 páginas, **0 matches** — el patrón estaba apagado justo sobre el formato más previsible que hay, que es para el que ADR-092 lo escribió. Tres bloqueos a la vez, y hasta arreglar los tres sigue en cero: la **caja**, la **cantidad de nombres de pila** (uno solo) y el **separador**. Ahora los dos lados aceptan `\p{Lu}\p{L}+`, el separador acepta `[CS]\/` y —solo en la rama que **cierra** con `s/`/`c/`— el tramo de nombres se abre a `{1,3}`. La rama anclada por MARCA (ADR-103) queda **igual**: una palabra de cada lado, en Título. La distinción es el punto: la marca ancla por la izquierda, el `s/` ancla por la **derecha**, y solo el segundo acota lo que el match se traga — que es la razón real del límite de ADR-092 §1, no un capricho. El **orden de las ramas importa**: la alternancia de JS es ordenada, así que la rama con cierre va **primero** o el match corto trunca el nombre (`"Autos: López, María Fernanda c/ Empresa"` → `"López, María"`). El `8/` y el `$/` son los dos glifos que Tesseract puso de verdad en lugar de la `S`, en 2 de las 20 páginas: sin ellos el patrón queda en 18/20. Medido: **0/20 → 20/20**, un hallazgo extra que **no es un falso positivo** sino una carátula real que antes se perdía (`"Alberti, Marta Beatriz c/ Provincia de Corrientes"`, con dos nombres), las cinco trampas de ADR-092 y ADR-103 siguen sin matchear, y `pnpm test:quality` queda idéntico (61/61, 61/62). Sobre el escaneo, de las 40 vecinas que tocan una carátula **0 son de otro tipo** — el riesgo que ADR-092 midió no aparece; sí hay **35 ocurrencias de NER del mismo tipo contenidas enteras**, que ADR-117 no registra: no se pierde cobertura (la carátula es más ancha) pero los grupos se reparten distinto. `entityType`, `checksum`, `normalizer` y `maskFormat` **no cambian**. Ver la tabla de patrones, §13 caso 31 y §14.

> **Nota (v1.12.0, ADR-115, 2026-09-02 — la puntuación pegada no es parte del valor)**: `buildManualOccurrence` sacaba `normalizedValue` de `normalizeForComparison`, que **no recorta los bordes**. Como un match manual entra con las palabras enteras (ADR-089 §3) y `Page.words` separa por whitespace (ADR-020 §1), el mismo apellido llega con lo que tuviera pegado —`SUAREZ,` en un sello, `“SUAREZ,` en una carátula, `Suarez.` al final de una oración— y salía con **tres claves de agrupado distintas**. El pase difuso de `grouping-engine` no las junta: contra `suarez` dan **0,857 y 0,750**, por debajo del umbral de 0,88. Medido sobre un expediente escaneado, un solo apellido agregado a mano abría **cuatro grupos** en vez de uno. Pasa a usar `normalizeEntityValue` (`@anonly/shared`, ADR-115 §1): `normalizeForComparison` más el recorte de todo lo que no sea letra ni dígito en los **bordes**, por clase Unicode y no por una lista de signos —las comillas tipográficas de una carátula no estaban en ninguna lista—. La puntuación **interna** no se toca. `normalizeForComparison` no cambia: sigue siendo la de `findLiteral` y la del léxico de género. Ver §13 caso 30 y §14.
**Estado de implementación**: Hito 4, checklist §15 (items 1-18) implementado; item 19 (propagación de `bbox.rotation`) en Hito 10.8; items 20 y 21 (fragmentos por línea y los dos cambios de la tabla de patrones) en Hito 10.9. `findLiteral` (item 10b) y `searchText` (item 10c) implementados en los PRs 2 y 3c del Hito 10.7 respectivamente; `stripEdgePunctuation` (item 10d) corrige un gap de matcheo hallado post-aprobación del hito. La corrección de `phone-mobile-ar` (ADR-093) y los cuatro cambios de ADR-096 son cambios de patrón en la tabla (tres reescrituras y una fila nueva), sin ítem nuevo de checklist. Pendiente: `cancel.test.ts`/`perf.test.ts` de §14 en Hito 11 (ver nota al final de §15).

> **Nota (v1.10.0, ADR-096, 2026-08-26 — los patrones cubren cómo se escribe el dato, no su forma canónica)**: la categoría `forms` del dataset de referencia (ADR-095 §7) destapó cuatro huecos con el mismo diagnóstico — un patrón escrito para la forma canónica del dato, no para cómo aparece escrito en un documento — y el recall de Regex cayó de un 100 % hueco a un 77 % honesto. **(1) `license-ar`** se reescribe con tres alternativas (el número pelado anclado en la etiqueta `Matrícula Profesional`, el número con separador de miles, el número plano) **y la alternativa vieja se retira**: sobre 11 formas reales medidas acertaba una (`MN12345`), y conservarla junto a las nuevas no aporta ninguna forma que éstas no cubran, solo un falso positivo sobre números de expediente (`"Expediente A-12345"`). **(2)** las patentes `plate-vieja-ar`/`plate-mercosur-ar` cambian su separador de `\s?` a `[\s-]?` —el guión está en la transcripción, no en la chapa— y se agrega **`plate-mercosur-moto-ar`** (1 letra + 3 dígitos + 3 letras, con su propio `maskFormat`, "X XXX XXX", ADR-029 §2), la tercera estructura de patente y la que no estaba cubierta en absoluto. **(3) `iban`** admite el espacio interno con el que ISO 13616 recomienda imprimirlo (`\b[A-Z]{2}\d{2}(?:\s?[A-Z0-9]){10,30}\b`): el patrón de antes solo detectaba la forma que nadie escribe. `checksum` y `normalizer` no se tocan. **(4) `phone-landline-ar`** admite un separador más, adentro del abonado (`"011 4567-8902"`), el mismo lugar donde `phone-mobile-ar` ya lo admitía desde ADR-093. Los cuatro `normalizer` quedan igual; la guarda de corrida de ADR-075 §2 sigue aplicando sin cambios; `phone-mobile-ar` no se toca. Ver la tabla de patrones, §13 caso 33 y §14.

> **Nota (v1.9.0, ADR-093, 2026-08-26 — la característica telefónica no siempre tiene dos dígitos)**: fila "Phone (AR mobile)" de la tabla de patrones. El patrón exigía característica de **exactamente dos dígitos** (`\d{2}[\s-]?\d{4}[\s-]?\d{4}`), pero el plan de numeración argentino tiene característica de 2 dígitos solo en CABA — La Plata, Rosario, Córdoba y Paraná usan 3, y las localidades chicas usan 4; lo invariante es que característica + abonado suman **10 dígitos**. Medido contra los patrones reales: `"+54 11 4567-8900"` (CABA) detectaba, `"+54 221 456-7890"` (La Plata), `"+54 341 456-7890"` (Rosario), `"+54 351 456-7890"` (Córdoba) y `"+54 2954 12-3456"` (Santa Rosa) **no**. Un celular de cualquier ciudad que no sea CABA salía en claro. El patrón nuevo es una alternancia de tres ramas —una por longitud de característica, todas de 10 dígitos— más el `9` opcional del formato de móvil internacional (`+54 9 11 …`). **No es un rango** (`\d{2,4}[\s-]?\d{2,4}[\s-]?\d{3,4}`): medido contra ocho trampas, el rango detecta los mismos 7 teléfonos pero agrega 3 falsos positivos que la alternancia no tiene —tres grupos de una tarjeta, tres de un IBAN y dos números sueltos adyacentes—, porque exigir el total de 10 dígitos exacto por rama es lo que discrimina un teléfono de un tramo de otro identificador. El separador opcional se ata al prefijo de país (`54[\s-]?`, `9[\s-]?`) en vez de quedar suelto antes del `\b`, lo que además corrige el residuo de la v1.6.2 en el origen: sobre `"CUIT 20-12345678-9"` el match crudo ya no arranca en el espacio que precede al número (antes lo hacía y `runPattern` lo recortaba después). El falso positivo del CUIT sigue produciendo el mismo valor (`"20-12345678"`, checksum de CUIT falla, el teléfono de 11 caracteres gana el overlap sobre el DNI embebido): es preexistente, documentado desde v1.6.1, y este cambio no lo introduce ni lo mueve. `phone-landline-ar`, el `normalizer` y el `maskFormat` no se tocan. Ver la tabla de patrones, §13 caso 32 y §14.

> **Nota (v1.11.0, ADR-103, 2026-08-27 — la carátula se reconoce por su contexto, no por su coma)**: `caratula-ar` buscaba `Palabra, Palabra` en **cualquier parte del texto**, y eso produce dos clases de falso positivo que el checksum no puede filtrar porque miran el segundo término: el **adverbio inicial** (`"Finalmente, Alejandro"`) y —la grave— la **enumeración** (`"Abril, Facundo"`), donde **los dos son nombres reales y el patrón los emite como una sola persona**. Encontradas por el humano leyendo el PDF exportado de una pericia real. El match pasa a exigir una **marca de carátula adyacente**: precedido de `caratulado`/`Autos`/`causa`/`Expediente`, o seguido de `c/`/`s/`. Medido: los tres casos legítimos se conservan y los cinco falsos desaparecen, y de yapa cierra el residuo `"Buenos Aires, Argentina"` que la v1.8.0 aceptaba. **Esto revisa el juicio de la v1.8.0**, que descartó el lookbehind con la regla "no cambies un falso positivo por un falso negativo": la regla es correcta cuando hay uno de cada lado, pero un FP que **fusiona dos personas** no es de la misma moneda que uno que se ve y se apaga — el primero es una fuga silenciosa. El costo aceptado es que un `Apellido, Nombre` sin marca cerca (`"el Doctor Pérez, Juan"`) deja de detectarse por este patrón; en el cuerpo lo cubre NER. `checksum`, `normalizer`, `entityType` y `maskFormat` **no cambian**. Ver la tabla de patrones, §13 caso 31 y §14.

> **Nota (v1.8.0, ADR-092, 2026-08-26 — la carátula es un patrón)**: fila trece de la tabla de patrones, `caratula-ar`, tipo `Person`. `"Pérez, Juan"` es la forma canónica de una carátula judicial y salía en claro del exportado (§23c): el modelo la ve —etiqueta `Pérez` con 0,5924 y `Juan` con 0,6991— y el `confidenceThreshold` de 0,7 la remata. Es un **orden invertido de forma fija**, o sea un patrón. `Palabra, Palabra` a secas es inservible (matchea `"Buenos Aires, Argentina"`, `"San Miguel, Tucumán"`, `"Código Civil, Título III"`); con el léxico de nombres de pila como **checksum** —promovido a `@anonly/shared` por ADR-091— pasa de 7/10 a **15/16** sobre 16 casos medidos. El `normalizer` **invierte** a `"Nombre Apellido"`, que es lo que hace que la carátula y el nombre del cuerpo caigan en el mismo grupo — mismo mecanismo que ADR-075 §1 usó para unir la fecha textual con la numérica, salvo que contra una ocurrencia de NER la unión ocurre por el pase **difuso** (0,9 sobre 0,88), porque `normalizeNerValue` no pliega diacríticos (deuda de ADR-088 §3). Residuo aceptado y con test: `"Buenos Aires, Argentina"` matchea, porque "Argentina" **es** un nombre permitido — el lookbehind que lo arregla pierde `"el Doctor Pérez, Juan"`, y cambiar un falso positivo por un falso negativo va en la dirección equivocada para esta herramienta. Ver la tabla de patrones, §13 caso 31 y §14.

> **Nota (v1.7.0, ADR-089, 2026-08-22 — buscar no es agregar)**: la comparación literal deja de ser "palabra entera con la puntuación de borde recortada" y pasa a ser **por sub-token** (corridas maximales de `[\p{L}\p{N}]`), en los dos lados. Motivo (informe de calidad §2.3): dónde queda un borde y dónde el interior de una palabra lo decide el espaciado del PDF, que el usuario no ve — `"Juan" · "Pérez,"` se encontraba y `"Juan" · "Pérez,Juan"` no, y un `canonicalValue` que es un tramo de un identificador más largo (`20-12345678` contra `20-12345678-9`) no podía encontrarse a sí mismo. Con sub-tokens los dos casos caen con un solo mecanismo, y un match puede empezar o terminar **a mitad de palabra** — el `bbox` cubre igual la palabra entera, porque `Word.bbox` es la geometría más fina que existe (ADR-089 §3). **Y las dos entradas dejan de aflojarse igual** (ADR-089 §2): `searchText` acepta que el **último** sub-token de la consulta sea un **prefijo** (`Eta` encuentra `Anabella`, y la lupa encuentra mientras se tipea), `findLiteral` **no** — porque "Agregar como…" barre el documento entero (`ui/Components.md` §5.4c) y ahí un prefijo tapa cada palabra que empiece igual. Comparten la función de matcheo y se distinguen por un parámetro. **El orden sigue siendo exigido**: `"Pérez," · "Juan"` no matchea `"Juan Pérez"`, y eso se arregla en la detección (§23c), no acá. Ver §6, §13 casos 21/22/25/30, §14.

> **Nota (v1.6.2, 2026-08-22 — el valor emitido no se queda con el espacio que el patrón se tragó)**: continuación directa de v1.6.1. Aquella nota arregló la **guarda de corrida** recortando el espacio antes de medir, pero dejó el espacio adentro del `rawValue`, y ese `rawValue` es el `Occurrence.value` y termina siendo el `canonicalValue` del grupo. Medido sobre `qa-stamp.pdf` (`tests/integration/qa-stamp-detection.test.ts`): el grupo del falso positivo de teléfono queda con `canonicalValue === " 20-12345678"`. Un valor que arranca con espacio **no puede encontrarse a sí mismo**: "Ver ocurrencias" (ADR-084 §2) lo empuja al buscador, el matcheo es por palabra entera y el token vacío que produce el espacio no matchea nada. Ahora el recorte ocurre **una sola vez**, en `runPattern`, antes de que el `RawMatch` exista: el `startIndex` se corre por los espacios recortados y `passesRunGuard` vuelve a medir sobre `match.startIndex`/`match.endIndexExclusive` directo, sin recortar por su cuenta. Un espacio nunca es parte de un identificador ni un separador de corrida válido (§6, ADR-075 §2), así que **qué se detecta no cambia** — solo qué dice el valor. Ver §6, §13 caso 29, §14.

> **Nota (v1.6.1, 2026-08-18 — la guarda de corrida no recortaba el espacio que el propio match se traga)**: hallazgo post-mergeo del Hito 10.9, en el escenario 8 de E2E (`text-10p.pdf`, "CUIT 20-12345678-9"). `phone-mobile-ar` tiene un `[\s-]?` opcional **antes** de su `\b` (ADR-022), así que sobre un teléfono precedido por una palabra y un espacio, el match crudo se traga ese espacio (`" 20-12345678"`, `startIndex` apunta al espacio, no al primer dígito). La guarda de corrida (§6, ADR-075 §2) medía adyacencia contra `text[match.startIndex - 1]` sin recortar ese espacio primero — y ese carácter es el que está **antes** del espacio, no después: sobre el caso real, la "T" de "CUIT". La corrida se extendía por error hasta "CUIT", con letras, y la guarda descartaba un teléfono real que no era ningún tramo de nada. `passesRunGuard` ahora recorta el espacio de borde del `rawValue` antes de medir; ningún otro patrón bajo la guarda tiene un separador opcional antes de su `\b`, así que es el único afectado. Ver §6, §13 caso 29, §14.

> **Nota (v1.6.0, ADR-074 + ADR-075, 2026-08-15 — el footprint por línea, y dos cambios en la tabla de patrones)**: tres cosas, ninguna de ellas de contrato público. **(1) `mapSpanToWords` emite `fragments`** (ADR-074 §2): un match cuyas palabras caen en líneas distintas producía **un** bbox envolvente —557,2 × 18,2 pt sobre la pericia real, casi el ancho útil de la página— y la censura destruía las dos líneas enteras. El span se parte en corridas de la misma línea con `sharesVerticalBand` de `@anonly/shared` (la misma primitiva que ya usa `findLiteral`, no una cuarta copia) y se emite un rectángulo por corrida; `bbox` sigue siendo la envolvente, sin cambios. Con una sola corrida el campo **queda ausente** y el resultado es idéntico al previo, byte a byte. El texto rotado no se fragmenta (§3 del ADR: un run a 90° avanza hacia abajo y su envolvente ya es apretada). **(2) Patrón `date-textual-ar`** (ADR-075 §1): `"Quilmes, 07 de julio de 2026"` no se detectaba —`date-ar` es solo numérico— y salía en claro en el export; el normalizador lo lleva a `DD/MM/YYYY`, o sea al mismo `normalizedValue` que la fecha numérica equivalente, así que agrupan por el pase **exacto**. **(3) Guarda de corrida** (ADR-075 §2): un match **sin letras** cuya corrida —extendida a través de `-`, `/` y `.`— **sí** tiene letras se descarta; es lo que hace que `PP-13-00-000000-24/00` deje de producir `[PHONE] "00-000000"`. Ver §2, §6, §10, §13 casos 26-28, §14 y §15 items 20-21.

> **Nota (v1.5.0, ADR-061 §2 segunda errata, 2026-08-15 — puntuación pegada a `Word` por el whitespace-split)**: en uso real, la lupa contaba menos apariciones de un nombre que el pipeline de detección completo (20 contra 28, sobre el mismo documento) — no por la limitación deliberada de "J. Pérez" (§2), sino porque `Page.words` separa por whitespace (ADR-020 §1): un nombre pegado a puntuación sin espacio (`"Gorrister,"`, `"¡Gorrister!"`) queda en un solo `Word` con la puntuación adentro, y `normalizeForComparison` no la saca — el NER, que opera sobre el texto corrido y no sobre `Word`, no tiene este problema. Se agrega `stripEdgePunctuation` (local a `regex-engine`, no promovida a `@anonly/shared`: es un recorte de tokenización propio de este matcheo, no una definición de línea/normalización que otro motor necesite — ver Validación), aplicada a los dos lados de la comparación en `slideWordWindowMatches`/`tokenizeLiteralValue`. Recorta solo el **borde**; la puntuación interna (`"O'Brien"`) queda intacta, y `"J. Pérez"` sigue sin matchear `"José Pérez"` — no es búsqueda difusa. Ver §6 (matcheo exacto), §13 caso 25, §14 y §15 ítem 10d.

> **Nota (v1.4.0, ADR-061 §8 errata, 2026-08-14 — `searchText`: la misma búsqueda, de solo lectura)**: ADR-061 §8 prometía que la lupa del visor era "la misma búsqueda literal, en vez de emitir `ENTITY_FOUND` devuelve los matches". El motor no tenía esa segunda forma: `findLiteral` **solo** expone su resultado emitiendo sobre `ctx.bus`, y exige un `entityType` que una búsqueda de texto no tiene. Cablear `findText` sobre él habría hecho que **tipear en la lupa cree y fusione grupos en la sesión en vivo** — el documento anonimizándose solo mientras el usuario busca. Se agrega `searchText(input): ReadonlyArray<TextMatch>`: **sincrónica** (para que `IPipelineOrchestrator.findText` pueda cumplir su firma sin `Promise`), **sin `EngineContext`** (no emite, no cancela, no loguea la query) y de solo lectura. Y `findLiteral` **se reconstruye encima de la misma función de matcheo por página**, sin cambiar su firma ni su comportamiento: recién con eso la frase de §8 describe el código y no dos matchers que pueden divergir. Ver §6, §7, §12, §13 casos 20-24, §14 y §15 ítem 10c.

> **Nota (v1.3.0, ADR-061 §2 errata, 2026-08-14 — las dos primitivas de `findLiteral` salen de `shared`, no se reimplementan acá)**: ADR-061 §2 pedía que el matcheo multi-palabra usara "la misma agrupación por banda vertical que ADR-058 §5", como **una** primitiva compartida. No era alcanzable: vivía en el façade (`src/line-words.ts`), que ningún motor puede importar (P-2), y **ya estaba duplicada** en `render-engine/src/worker/kernel.ts`. Lo mismo con la normalización NFC, cuya única implementación estaba en `grouping-engine`. Las dos se promueven a `@anonly/shared` —`sharesVerticalBand` y `normalizeForComparison`, `Contracts.md` §6— con el mismo razonamiento que `estimateTokenWidth`: es el único lugar desde el que los tres consumidores llegan sin importarse entre sí. Para este motor el efecto es directo: **las importa** (§4, §6) y el chequeo de banda vertical deja de ser opcional — sin él, un valor que cruza de un renglón al siguiente da un falso positivo y se anonimiza texto que no es la entidad. Ver §13 casos 14-19 y las filas nuevas de §14; el test del corte de línea es el que faltaba y el que protege el fix.

> **Nota (v1.2.0, ADR-066 §6, 2026-08-13 — `bbox.rotation` viaja en la `Occurrence`)**: `BoundingBox` ganó el campo opcional `rotation` (`Contracts.md` §5), y ADR-066 §6 lo justificó diciendo que viajaría solo por la cadena `Word → Occurrence → Replacement` porque *"`mapSpanToWords` une bboxes y el campo viaja con ellos"*. **No viajaba**: la unión construye un `BoundingBox` **nuevo** a partir de min/max escalares, así que el campo se caía en silencio — el `Word` salía con `rotation: 90` y la `Occurrence` sin el campo, y el pintado rotado de ADR-066 §7 nunca se activaba. Se propaga explícitamente, y **solo si todas las palabras del match coinciden en el ángulo**: si discrepan, la envolvente de dos direcciones de avance no tiene un ángulo que la describa y el campo queda ausente (≡ 0), que es el comportamiento previo. Ver §10, §14 y §15 item 19. El mismo defecto y el mismo criterio aplican a la copia adaptada de esta función en `NER_Engine.md`.

> **Nota (v1.1.0, ADR-061, 2026-08-06 — `findLiteral`: agregado manual de entidades)**: este motor gana un método **dedicado** para buscar un valor literal que el usuario escribió o señaló, y emitir sus ocurrencias con `source: DetectionSource.Manual`. Cubre el agujero de que una entidad no detectada no tenía ninguna vía de corrección — y el recall del NER es métrica **informativa** en MVP (`roadmap/MVP.md` §5), o sea que el roadmap ya asume que se escapan. Vive acá, y no en un motor nuevo ni host-side, porque es exactamente la responsabilidad de este motor (encontrar cadenas en un documento y emitir `Occurrence`) y porque `mapSpanToWords` —el bbox unión de un rango de texto, la parte difícil— ya está implementado y testeado acá. **No usa `addPattern`**: ese registro es para patrones que participan de todas las corridas siguientes, y un valor puntual del usuario no debe re-evaluarse contra cada documento futuro; la durabilidad la resuelve el Orchestrator (ADR-061 §5). Búsqueda **exacta**, insensible a mayúsculas y acentos: `"J. Pérez"` **no** matchea `"José Pérez"` — limitación conocida y asertada por un test, con la búsqueda difusa anotada en `roadmap/Future_Ideas.md` §5.1b. Al NER, en cambio, **no se le puede pedir que busque un valor**: es un clasificador de tokens, no un buscador (ADR-061, Contexto §5). Ver §6, §13 y §14.

> **Nota (ADR-029, 2026-07-11)**: cada `Occurrence` emitida lleva `maskFormat` copiado del `RegexPattern.maskFormat` que matcheó (ver §10). Los `maskFormat` de `plate-mercosur-ar`/`plate-vieja-ar` en `default-ar.ts` se corrigen a `XX XXX XX` / `XXX XXX` (la fila Plate de ADR-012 estaba invertida y queda superada). Pendiente de implementación en un PR chico post-Hito 6.

---

## 1. Objetivo

Recorrer el `Document` (con texto ya fusionado PDF+OCR) y emitir `Occurrence[]` para cada patrón matcheado, mapeando el match a `BoundingBox` en la página.

---

## 2. Responsabilidades

- Cargar el catálogo del país activo (`detection.country`, ADR-221) más los formatos universales, sin los apagados por `detection.baseFormats` ni los reemplazados por una copia editada (§6). En la 1.1 el único país es `AR`: los quince patrones de siempre (DNI, CUIT/CUIL, teléfono, email, IBAN, tarjeta, fecha, matrícula, patente, carátula y dirección con palabra clave).
- Aplicar cada patrón a `Page.text` y mapear matches a `Occurrence` con `bbox`, `pageIndex`, `entityType`, y —cuando el match cruza un salto de línea— la descomposición por línea en `fragments` (ADR-074 §2).
- **En una página con `Page.hiddenLayer`** (ADR-245 §4), aplicar además cada patrón a `hiddenLayer.text`, por separado, mapear contra `hiddenLayer.words` y marcar esas ocurrencias con `fromHiddenLayer: true`. Lo mismo en `findLiteral`. No en `searchText`.
- Descartar el match que es un **tramo de un identificador alfanumérico más largo**: sin letras en el match y con letras en su corrida (ADR-075 §2, ver §6).
- Compilar y recorrer en tiempo lineal los formatos del usuario (`detection.userFormats`, `FormatDefinition`), y correr las referencias a otros catálogos (`detection.catalogRefs`) (ADR-220, ADR-221 §5).
- Exponer las funciones puras del generador: `getCatalog`, `validateFormat`, `testFormat` y `compareFormat` (ADR-220 §3).
- Emitir los dos matches de una colisión de tipos distintos cuando uno es propio, y marcar cada `Occurrence` con `formatId`/`formatOrigin` (ADR-222).
- Validar con checksum cuando aplique (CUIT con dígito verificador, tarjeta con Luhn).
- Emitir `ENTITY_FOUND` por ocurrencia (evento **interno**, solo escuchado por Grouping Engine).
- Emitir `REGEX_FINISHED` al final, con `skippedFormats` si algún formato no se aplicó en alguna página (ADR-220 §6).
- Normalizar el `normalizedValue` de cada ocurrencia (sin puntuación redundante, lowercase) para agrupación consistente.

---

## 3. Fuera de alcance

- Detectar personas, organizaciones ni direcciones (es tarea de NER). Dos excepciones, las dos de formato fijo: la carátula judicial (`caratula-ar`, ADR-092) y la dirección con palabra clave (`address-keyword-ar`, ADR-217).
- Agrupar ocurrencias (es tarea de Grouping Engine).
- Renderizar el PDF.
- Conocer React ni UI.
- Persistir nada. Los formatos y tipos los guarda la aplicación (ADR-223 §3).
- Validar tipos propios: `validateUserEntityType` es de `grouping-engine`, dueño de las etiquetas (ADR-219 §2).
- Hacer OCR.

---

## 4. Dependencias permitidas

- `@anonly/shared` — incluidas sus dos funciones puras `sharesVerticalBand` y `normalizeForComparison` (`Contracts.md` §6), que `findLiteral` **consume, no reimplementa**: las dos son compartidas con otros motores y con el façade, y `shared` es el único lugar desde el que los tres las alcanzan (errata de ADR-061 §2).
- Tipos de `core/Contracts.md`: `IEngine`, `EngineContext`, `Document`, `Page`, `Word`, `Occurrence`, `EntityType`, `EntityTypeId`, `DetectionSource`, `BoundingBox`, `TextMatch` (salida de `searchText`, ADR-061 §8), y los de §5.2 para el generador y el catálogo (`FormatDefinition`, `CatalogFormatInfo`, `DetectionConfig`, `FormatValidation`, `FormatComparison` y los demás)
- De `@anonly/shared` (1.1): `alphanumericKey` y `maskByCharacters` (`Contracts.md` §5.2), y las constantes `FORMAT_*` (`Contracts.md` §6)
- `architecture/04_Event_System.md`: `ENTITY_FOUND`, `REGEX_FINISHED`

No requiere dependencias externas: los formatos base usan `RegExp` nativo de JS, y los del generador, un autómata propio (ADR-220 §2).

---

## 5. Dependencias prohibidas

- `react`, `react-dom`, `react/jsx-runtime`
- `apps/react-client`
- Cualquier otro motor
- `pdfjs-dist`, `tesseract.js`, `@huggingface/transformers`, `onnxruntime-web`, `pdf-lib`
- Node builtins, libs de network
- Libs de regex o de autómatas externas (`xregexp`, `re2`, etc.) sin ADR: ADR-220 decidió un recorrido propio

---

## 6. Interfaces públicas

```ts
// Patrones del catálogo (ADR-221 §2). Desde la v2.0.0 ya no vienen del usuario (ADR-220 §7).
export interface RegexPattern {
  readonly id: string;                    // "dni-ar", "cuit-ar", etc.
  readonly entityType: EntityType;
  readonly pattern: RegExp;
  readonly checksum?: (value: string) => boolean;  // validación adicional (CUIT, tarjeta)
  readonly normalizer: (value: string) => string;  // produce normalizedValue
  readonly maskFormat: string;            // "XX.XXX.XXX" — referenciado por Render/Export
}

// ADR-221 §2 y ADR-220 §4: un formato del catálogo. Su vista pública es
// CatalogFormatInfo (Contracts.md §5.2); el RegexPattern es lo que corre
// mientras el usuario no lo edita. RegexEngineConfig se retiró en la v2.0.0:
// la configuración llega en ctx.config.detection (ADR-223 §2).
export interface CatalogFormat {
  readonly info: CatalogFormatInfo;
  readonly pattern: RegexPattern;
}

export interface RegexEngineInput {
  readonly document: Document;
}

export interface RegexEngineOutput {
  readonly documentId: string;
  readonly occurrenceCount: number;
  readonly durationMs: number;
}

export class RegexEngine implements IEngine {
  readonly id = EngineId.Regex;
  init(ctx: EngineContext): Promise<void>;       // compila catálogo y formatos desde ctx.config.detection
  process(input: RegexEngineInput, ctx: EngineContext): Promise<RegexEngineOutput>;
  findLiteral(input: FindLiteralInput, ctx: EngineContext): Promise<RegexEngineOutput>;  // ADR-061 §1
  searchText(input: RegexSearchInput): ReadonlyArray<TextMatch>;                         // ADR-061 §8 errata
  dispose(): Promise<void>;
}

// ADR-061 §1: búsqueda de un valor que el usuario escribió o señaló en el visor.
export interface FindLiteralInput {
  readonly document: Document;
  readonly value: string;
  readonly entityType: EntityTypeId;     // ADR-219 §1: también un tipo propio o del documento
}

// ADR-061 §8 (errata): la misma búsqueda, de solo lectura. Sin entityType
// —no se está clasificando nada— y sin EngineContext (ver semántica abajo).
export interface RegexSearchInput {
  readonly document: Document;
  readonly query: string;
}

// ADR-220 §3 y ADR-221 §2: funciones puras, sin EngineContext. El façade las reexporta.
export function getCatalog(country: CountryCode): ReadonlyArray<CatalogFormatInfo>;
export function validateFormat(definition: FormatDefinition, context: FormatValidationContext): FormatValidation;
export function testFormat(definition: FormatDefinition, sampleText: string): ReadonlyArray<FormatTestMatch>;
export function compareFormat(definition: FormatDefinition, others: FormatComparisonInput): FormatComparison;
```

Semántica de `findLiteral` (ADR-061 §1/§2):

- Busca el `value` en el documento y emite una `Occurrence` por coincidencia, con `source: DetectionSource.Manual`, `confidence: 1.0` y el bbox resuelto por `mapSpanToWords` — el mismo camino que usa `process`.
- **No emite `REGEX_FINISHED`** y **no toca el registro de patrones**: no es una corrida de detección, es una consulta puntual. Los formatos que participan de todas las corridas llegan por `ctx.config.detection` (§6; hasta la v2.0.0, por `addPattern`).
- **Matcheo exacto, normalizado**: NFC + minúsculas + sin diacríticos, mismo criterio que el `normalizedValue` de `Occurrence`. `"JOSE PEREZ"` encuentra `"José Pérez"`. La normalización es **`normalizeForComparison` de `@anonly/shared`** (`Contracts.md` §6), no una función local: los `normalizer` de `RegexPattern` (`stripDots`, `stripDashes`) asumen un dato estructurado y acá el valor es texto libre. Se normaliza **antes** de tokenizar por espacios, así que el colapso de espacios repetidos sale gratis (§13 caso 17).
- **Puntuación de borde recortada, la interna no** (errata de §2, 2026-08-15): `Page.words` separa por whitespace (ADR-020 §1), así que un nombre pegado a puntuación sin espacio (`"Gorrister,"`, `"¡Gorrister!"`) vive en un solo `Word` con la puntuación adentro, y `normalizeForComparison` no la saca. `stripEdgePunctuation` (local a `regex-engine`, no en `@anonly/shared`) recorta **solo el borde** de cada `Word` y de cada token del `value` antes de comparar — `"O'Brien"` no se toca, porque el apóstrofo no está en el borde. Se aplica a los dos lados de la comparación: si solo se recortara la palabra, un resultado con puntuación pegada (`match.text === "Gorrister,"`) dejaría de encontrarse a sí mismo al re-buscarlo vía "Agregar como…" (§8, caso 25).
- **Valores multi-palabra** matchean sobre `Word` contiguas de la misma línea. "Misma línea" es **`sharesVerticalBand` de `@anonly/shared`** (`Contracts.md` §6): cada par consecutivo de la ventana candidata tiene que compartir banda vertical, no alcanza con ser contiguas en `Page.words`. Es la misma definición que usan `render-engine` y el façade — una sola, no tres (errata de ADR-061 §2). Sin ese chequeo, un valor que cruza de un renglón al siguiente da un falso positivo (§13 caso 16).
- **`"J. Pérez"` no matchea `"José Pérez"`.** Limitación deliberada, con test explícito (§14) para que no se implemente por accidente ni se rompa en silencio. La búsqueda difusa de variantes está anotada en `roadmap/Future_Ideas.md` §5.1b.
- Valor ausente del documento → `occurrenceCount: 0`, **sin eventos y sin error**: no es un fallo del Core que el usuario haya escrito algo que no está.
- Funciona igual sobre páginas cuyas palabras vienen de OCR (`Word.source === "ocr"`): opera sobre `Page.words`, que no distingue el origen.

Semántica de `searchText` (ADR-061 §8 y su errata):

- **Es la primitiva, y `findLiteral` se construye encima.** El matcheo —normalización, tokenización, ventana deslizante, banda vertical— vive en **una** función interna **por página**, que las dos entradas recorren. `searchText` devuelve sus `TextMatch`; `findLiteral` los mapea a `Occurrence` (agregando `entityType`, `source: Manual` y `confidence: 1.0`) y los emite. Que encuentren lo mismo no es una coincidencia a mantener a mano: es el mismo código, y hay un test que lo aserta (§14).
- **De solo lectura, y esto es lo importante**: **no emite ningún evento**, no toca el registro de patrones y no muta ningún estado del motor. Emitir `ENTITY_FOUND` desde una búsqueda haría que tipear en la lupa cree y fusione grupos en la sesión en vivo — el modo de falla que la errata de ADR-061 §8 documenta.
- **Sincrónica**, porque el matcheo es cómputo sincrónico sobre el `Document` en memoria (§12) y porque `IPipelineOrchestrator.findText` está declarado sin `Promise` (`Contracts.md` §3.5). `findLiteral` conserva su `Promise<RegexEngineOutput>`: es contrato público ya mergeado.
- **Sin `EngineContext`**: `bus` es justamente lo que no debe tocar; `abortSignal` no significa nada en una llamada sincrónica; y **no loguea** — la query es texto que el usuario busca en un documento sensible, mismo criterio que el `value` de `findLiteral` (`Contracts.md` §3.3). Las guardas de ciclo de vida sí se conservan, y lanzan **sincrónicamente** (§13 caso 24).
- **Orden documental**: página ascendente y, dentro de cada página, orden de lectura de `Page.words`. La lupa navega "siguiente/anterior" sobre ese orden sin re-ordenar nada.
- Query vacía o de solo espacios → **array vacío**, sin error (mismo criterio que §13 caso 14).

Semántica de la **guarda de corrida** (ADR-075 §2), que se aplica a todo match de `process`, venga de un patrón default o de uno custom:

> **Corrida** de un match: su extensión máxima hacia los dos lados a través de caracteres alfanuméricos y de los tres separadores **internos de número** `-`, `/` y `.`. Formalmente, el substring maximal alrededor del match que matchea `[\p{L}\p{N}]+(?:[-./][\p{L}\p{N}]+)*`.
>
> **Guarda**: si el texto del match **no contiene ninguna letra** y su corrida **sí contiene alguna**, el match se descarta — no se emite `ENTITY_FOUND`.

- **"El match no contiene letras" es la condición de aplicabilidad**, y hace que la guarda alcance sola a los seis tipos puramente numéricos (DNI, CUIT, los dos Phone, CreditCard, Date) sin ninguna tabla por tipo. `License`, `Plate`, `IBAN` y `Email` llevan letras **en el match**, así que la guarda no los mira nunca: para ellos la mezcla de letras y dígitos es el formato.
- **Los separadores son exactamente `-`, `/` y `.`**. Los que quedan afuera importan más que los que quedan adentro: con `:` afuera, `"Tel:0221-4567890"` corta la corrida en el `:` y el teléfono se emite; con `,` afuera, `"0221-4567890,0221-4567891"` emite los dos.
- **Se compara la corrida entera, no el carácter vecino**: lo que delata a `"00-000000"` como tramo de otra cosa está tres saltos a la izquierda (`PP`).
- **No reemplaza la prioridad de match más largo** del caso 10 (DNI dentro de un CUIT): ese span no tiene letras en su corrida, así que pasa la guarda y lo sigue descartando el mecanismo de siempre. Son dos filtros para dos problemas distintos.
- **Residuo aceptado y asertado por un test** (ADR-075 §5): un número pegado a una palabra por un punto y sin espacio (`"Tel.0221-4567890"`) queda dentro de una corrida con letras y **no se emite**. De las cuatro formas de escribirlo, es la única que falla; la red de contención es el agregado manual de ADR-061.

Patrones default exportados desde `index.ts`:

```ts
export const DEFAULT_PATTERNS_AR: ReadonlyArray<RegexPattern>;   // los dieciocho; cada uno nuevo va detrás de su par (ADR-275)
export const BASE_CATALOG: ReadonlyArray<CatalogFormat>;          // los mismos, con su CatalogFormatInfo (ADR-221)
```

### Qué corre: catálogo y configuración (ADR-221, ADR-223 §2)

`init` lee `ctx.config.detection` (`Contracts.md` §5.2) y arma la lista que corre, **en este orden**:

1. **Los formatos base del país activo y los universales**, en el orden de `BASE_CATALOG`, que es el de `DEFAULT_PATTERNS_AR` desde siempre. Se saltean:
   - los que `detection.baseFormats` tiene en `enabled: false`;
   - los que tienen una **copia editada prendida y válida**: un `FormatDefinition` de `userFormats` con `basedOn` igual a su id, `enabled: true` y que pasa la validación del paso 3 (ADR-220 §4). La regla vale aunque `baseFormats` no lo apague: así nunca corren el original y su copia a la vez. Una copia que no pasa la validación se descarta como dice el paso 3, y el original corre (decisión del mantenedor, 2026-11-20): un dato no deja de detectarse porque su copia llegó rota.
2. **Las referencias a otros catálogos** (`detection.catalogRefs` con `enabled: true`), en el orden de la configuración. Corren con su `RegexPattern` de origen, control incluido (ADR-221 §5). Una referencia a un id que no existe en otro catálogo, o que apunta al catálogo del país activo, se descarta con `warn` y figura en `skippedFormats` con todas las páginas. **En la 1.1 no hay otro catálogo** (ADR-221 §7), así que toda referencia cae en este caso (§13 caso 51).
3. **Los formatos del generador** (`detection.userFormats` con `enabled: true`), en el orden de la configuración, compilados como dice la sección siguiente. Uno que no pasa `validateFormat` contra `{ userTypes: detection.userTypes, existingFormats: [] }` se descarta con `REGEX_INVALID_PATTERN` y `warn`, y figura en `skippedFormats` con todas las páginas (ADR-220 §6). `existingFormats` va vacío porque el nombre es para la interfaz: dos formatos con el mismo nombre corren los dos.

**`skippedFormats` lo arma `process`**, porque `init` no conoce el documento:

- un formato descartado al `init` (pasos 2 y 3) figura con todas las páginas del documento, de `0` a `pageCount - 1`;
- un formato del generador que falló en una o más páginas figura con esas páginas (caso 48);
- hay una entrada por formato, en el orden de la lista que corre, con sus páginas en orden ascendente;
- un formato sin páginas que listar, como en un documento sin páginas, no figura. Sin entradas, el campo se omite.

`BASE_CATALOG` vive en `patterns/catalog.ts`. Envuelve cada `RegexPattern` de `DEFAULT_PATTERNS_AR` con su `CatalogFormatInfo`: país (`"AR"` o `"universal"`), nombre para la interfaz, tipo, clase y, si es `structure`, su definición equivalente. Las tablas están en «Catálogo». `DEFAULT_PATTERNS_AR` se sigue exportando igual que hoy. `getCatalog(country)` devuelve las `info` de los formatos de ese país y de los universales, en el mismo orden.

Con `DEFAULT_DETECTION_CONFIG`, la lista que corre es exactamente la de la v1.16.0 (§13 caso 37).

### Formatos del generador (ADR-220)

Un `FormatDefinition` **no se ejecuta con `RegExp`**. `init` lo compila a un autómata finito no determinista (construcción de Thompson), y `process` lo recorre con una simulación de estados en paralelo. Cuesta O(caracteres × estados) por página. `FORMAT_MAX_STATES` acota los estados, y `validateFormat` rechaza al crear lo que lo supere.

**Qué reconoce cada pieza**, comparando contra `Page.text`, que ya es NFC:

| Pieza | Reconoce |
|---|---|
| `chars` `digit` | entre `min` y `max` dígitos ASCII `0-9` |
| `chars` `letter` | entre `min` y `max` letras (`\p{L}`) |
| `chars` `upper` / `lower` | entre `min` y `max` letras `\p{Lu}` / `\p{Ll}` |
| `chars` `alnum` | entre `min` y `max` caracteres que son letra (`\p{L}`) o dígito ASCII |
| `text` | cada carácter de `value` contra un carácter de la página con el mismo **pliegue**: NFD, sin marcas combinantes (`U+0300`–`U+036F`) y en minúsculas. `"AR-"` reconoce `ar-` y `Ar-` |
| `separator` | un carácter de `chars`. `" "` reconoce cualquier espacio en blanco (`\s`), como el `[\s-]` de los patrones base, así que un formato puede cruzar un salto de línea (ADR-074) |
| `separator` con `optional: true` | lo mismo, o nada |
| `optional` | sus piezas en orden, o nada |

**Qué devuelve el recorrido:**

- **La coincidencia más a la izquierda y, de las que empiezan ahí, la más larga.** Después sigue desde el final del match, así que no reporta matches solapados de un mismo formato. Es distinto de `RegExp`, que se queda con la primera alternativa que matchea (ADR-220 §2).
- **Bordes.** Un match solo empieza donde el carácter anterior no es letra ni dígito, o donde empieza la página. Solo termina donde el siguiente no es letra ni dígito, o donde termina la página. Los bordes son parte del recorrido, no un filtro posterior: `"12345678A"` con `digit 8..8` no da nada, en vez de dar `"12345678"` y descartarlo.
- **Contexto** (`contextBefore`). Además, el match solo empieza justo después de una de esas palabras, seguida de espacios en blanco y como mucho un `:` (`palabra\s*:?\s*`). La palabra se compara por pliegue, como `text`, y también tiene borde: el carácter anterior a ella no es letra ni dígito. **La palabra no forma parte del match.**

**Después del recorrido, el camino es el de cualquier match:**

- el recorte de espacio de borde (caso 29);
- la guarda de corrida de ADR-075 §2, sin excepción;
- la resolución de solapamientos (abajo);
- `mapSpanToWords`, con `fragments` y `rotation`;
- `ENTITY_FOUND`.

**La `Occurrence` de un formato del generador:**

- **`entityType`**: el de la definición.
- **`normalizedValue`**:
  - bajo un **tipo propio**, `alphanumericKey(value)` (`Contracts.md` §5.2);
  - bajo un **tipo base**, el normalizador de ese tipo, aplicado después de quitar los separadores del generador (espacio, `-`, `.` y `/`). Así, el mismo dato escrito con otros separadores cae en el grupo del formato base: `"34-567-891"` da `"34567891"`, igual que el `"34.567.891"` de `dni-ar` (ADR-220 §5). Los normalizadores por tipo son: DNI, `stripDots`; CUIT, `stripDashes`; Phone, solo dígitos; License, mayúsculas sin guiones; Plate, mayúsculas sin espacios.
- **`maskFormat`**: bajo un tipo base, `maskByCharacters(value)`. Bajo un tipo propio, ausente (ADR-219 §3).
- **`formatId`**: el `id` de la definición, con `formatOrigin: "user"`.

**`formatId` de los demás orígenes:**

- un formato base corre con su `RegExp` y emite su id de catálogo, con `formatOrigin: "base"`;
- una referencia emite el id de la referencia (`ref:…`), con `formatOrigin: "user"`;
- `findLiteral` no emite ninguno de los dos.

### Resolución de solapamientos (caso 10, ADR-222)

Se aplica sobre los matches de una página, ya filtrados por checksum y guarda:

```text
ordenar por: largo desc; formatOrigin "user" antes que "base"; startIndex asc; orden de la lista que corre
aceptados = []
para cada m en ese orden:
  choques = aceptados que se solapan con m
  si choques está vacío, o todo a de choques cumple emitirAmbos(a, m): aceptar m
  si no: descartar m

emitirAmbos(a, m) =
     a.entityType !== m.entityType
  && ninguno contiene estrictamente al otro      // mismo tramo, o se cruzan
  && (a.formatOrigin === "user" || m.formatOrigin === "user")
```

- **Entre dos formatos base no cambia nada.** El origen empata, así que el orden es el de hoy, y `emitirAmbos` es falso. Es el caso 10 de siempre.
- **Contención estricta:** gana el que contiene, sea cual sea el origen.
- **Mismo tipo:** gana el más largo y, con el mismo largo, el propio (ADR-222 §1), por el segundo criterio del orden.
- **Tipos distintos que se cruzan o cubren el mismo tramo, con uno propio:** se emiten los dos, y Grouping arma el conflicto (`Grouping_Engine.md`, ADR-222 §3).

### Funciones puras del generador (ADR-220 §3)

No reciben `EngineContext`, no emiten eventos y no loguean. El façade las reexporta (`Contracts.md` §3.5), y su semántica normativa está en `Contracts.md` §5.2. Lo propio de este motor:

**`testFormat`** usa **el mismo** recorrido que `process` (bordes, contexto, recorte y guarda de corrida) sobre `sampleText`, sin `mapSpanToWords`: devuelve índices sobre el texto. Un test aserta que da los mismos tramos que `process` sobre un documento con ese texto (caso 49).

- **Cuándo devuelve `[]` por inválido** (`Contracts.md` §5.2): cuando `validateFormat` daría algún código de la forma del formato. No cuentan `name_empty`, `name_too_long`, `name_taken`, `variant_name_too_long`, `variant_names_mismatch` (ADR-233), `type_unknown`, `type_not_admitted` ni `id_invalid`, porque no cambian qué se reconoce y `testFormat` no recibe el contexto para revisarlos.
- **`sampleText` se recorre tal como llega**, sin normalizar, y los índices son sobre ese texto. `Page.text` ya llega en NFC, así que un texto de muestra en otra forma puede dar tramos distintos.

**`compareFormat`** responde dos preguntas.

**¿Es idéntico?** Dos formatos son idénticos si tienen la misma forma canónica. La forma canónica sale de `variants` y `contextBefore`; el nombre del formato y `variantNames` (ADR-233) no entran. La forma canónica de una definición:

- ordena y deduplica los `chars` de cada `separator`;
- pliega los `text` y las palabras de contexto;
- ordena y deduplica las palabras de contexto;
- ordena las variantes por su serialización canónica.

No entran `id`, `name`, `entityType`, `basedOn` ni `enabled`. Dos formatos con la misma estructura bajo tipos distintos son idénticos.

**¿Comparten textos?** Depende del formato contra el que se compara:

- **Contra otro formato con autómata** (uno propio, o un `structure` del catálogo): se recorre en anchura el producto de los dos autómatas. El `example` es el texto más corto que los dos reconocen, sin bordes ni contexto.
  - Cada paso usa el carácter de un `text` cuando lo hay, y si no, el representante de la clase que comparten: `1` para `digit`, `A` para `letter`, `upper` y `alnum`, y `a` para `lower`. Un `separator` usa el menor carácter que comparten.
  - Entre los textos más cortos, gana el menor en orden de code units. Así el ejemplo es determinista: `digit 8..8` contra `dni-ar` da `"11111111"`.
- **Contra un formato `control`**: se generan ejemplos del formato nuevo y se pasa cada uno, solo, por el `RegExp` del formato con su checksum y su guarda. Si alguno lo reconoce **entero**, hay solapamiento, y ese es el ejemplo.
  - Para cada variante se generan el ejemplo más corto y el más largo, con y sin cada `optional`.
  - `digit` se llena con `1`, `letter` y `alnum` con `A` (o `a` si es `lower`), y cada `separator` con su primer carácter.
  - Puede pasar por alto un caso. Lo que se escape lo atrapa el conflicto al analizar (ADR-222).

**Contra qué se compara** (`Contracts.md` §5.2):

- **Los formatos base de `others.country` que corren**: los que no están apagados en `baseFormats` y no tienen una copia editada prendida en `userFormats` (§6, «Qué corre»). Si tienen esa copia, se compara contra la copia, que es un formato propio. Acá la copia no se valida: `FormatComparisonInput` no trae `userTypes`. Una copia rota igual se compara, porque está en `userFormats`, y su original no, aunque en el análisis sí correría.
- **Todos los formatos de `userFormats` y todas las referencias de `catalogRefs`**, prendidos o apagados. Uno apagado también bloquea crear uno idéntico.
- **Nunca contra sí mismo**, porque `others` lo excluye.

Un formato idéntico figura solo en `identicalTo`, no también en `overlaps`.

Ante un problema de forma del formato que se compara, con los mismos códigos que vacían `testFormat`, devuelve `{ identicalTo: null, overlaps: [] }`.


---

## 7. Eventos que emite

| Evento | Cuándo | Payload | Sync/Async | Idempotente |
|---|---|---|---|---|
| `ENTITY_FOUND` | por cada ocurrencia detectada | `EntityFound` con `occurrence.source = "regex"`, `confidence = 1.0` | async | sí |
| `REGEX_FINISHED` | al finalizar todas las páginas | `RegexFinished`, con `skippedFormats` si algún formato no se aplicó en alguna página (ADR-220 §6) | async | sí |

Canal: `EventChannel.Regex`.

`findLiteral` emite **solo** `ENTITY_FOUND` (con `source: "manual"`), nunca `REGEX_FINISHED`: no es una corrida de detección (§6). `searchText` **no emite nada** — es la propiedad que hace que la lupa no mute la sesión, y tiene test de contrato propio (§14).

---

## 8. Eventos que consume

No consume eventos.

---

## 9. Entradas

```ts
RegexEngineInput {
  document: Document;   // inmutable, con Page.text y Page.words ya fusionados
}
```

**Restricciones**:
- `document.pages` no vacío (si está vacío, retorna con `occurrenceCount = 0`).
- `Page.text` debe estar normalizado (NFC) por la etapa 3 del pipeline. `hiddenLayer.text` también: lo arma el PDF Engine con la misma regla (`03_Data_Model.md` §4).

**La capa invisible de un escaneo** (ADR-245 §4). En una página con `Page.hiddenLayer`, el motor corre sobre `hiddenLayer.text` todo lo que corre sobre `Page.text`, como si fuera otra página con el mismo `pageIndex`:

- **Por separado**: los dos textos no se concatenan. Un match no puede empezar en uno y terminar en el otro, y la resolución de solapamientos (caso 10, ADR-222) se hace dentro de cada fuente.
- **Lo que sale de la capa** lleva `fromHiddenLayer: true`. `mapSpanToWords` lo mapea contra `hiddenLayer.words`, así que su `wordSpan`, su `bbox` y sus `fragments` son de esas palabras, y la frase alrededor (ADR-105) sale de `hiddenLayer.text`. Todo lo demás (`formatId`, `formatOrigin`, `maskFormat`, `normalizedValue`, checksums, el descarte del caso 23 de ADR-075) es igual.
- **`findLiteral`** también busca en la capa, con la misma marca: un dato agregado a mano se tapa donde la capa lo tiene y el OCR lo leyó mal. El Grouping Engine funde lo que se repite.
- **`searchText`** no busca en la capa: la lupa muestra y resalta lo que se ve, que son las palabras del OCR.
- **Fallos y plazos**: un formato que falla en la capa cuenta como falla en esa página (`skippedFormats`, ADR-220 §6), y el plazo por página cubre los dos textos.
- Sin `hiddenLayer`, nada cambia.

---

## 10. Salidas

```ts
RegexEngineOutput {
  documentId: string;
  occurrenceCount: number;
  durationMs: number;
}
```

Las `Occurrence` individuales no se retornan; se emiten vía `ENTITY_FOUND`. Cada `Occurrence`:

```ts
{
  id: string;                  // UUID v4
  value: string;               // texto matcheado, sin normalizar de presentación
  normalizedValue: string;     // para agrupar (sin puntuación redundante, lowercase)
  bbox: BoundingBox;           // mapeado desde el span en Page.words (ver invariantes abajo)
  fragments?: BoundingBox[];   // un rectángulo por línea, si el match cruza un renglón (ADR-074)
  pageIndex: number;
  source: DetectionSource.Regex;
  confidence: 1.0;
  entityType: EntityTypeId;    // según el patrón o el formato que matcheó (ADR-219 §1)
  maskFormat?: string;         // RegexPattern.maskFormat del patrón que matcheó (ADR-029); de un formato del generador, ver §6
  formatId?: string;           // ADR-222 §2: id del patrón, del formato (fmt:…) o de la referencia (ref:…). Presente en toda Occurrence de process; ausente en las de findLiteral (caso 52)
  formatOrigin?: "base" | "user"; // ADR-222 §2: "base" solo para el catálogo del país activo. Presente y ausente junto con formatId
  wordSpan?: WordSpan;         // referencia a Page.words[startIndex, endIndexExclusive)
}
```

**Invariante de `fragments` (ADR-074 §1-§3)**: `mapSpanToWords` parte las `Word` del match en corridas de la misma línea —`sharesVerticalBand` de `@anonly/shared`, comparando contra la **última** palabra de la corrida en curso, igual que `slideWordWindowMatches`— y emite un rectángulo por corrida, en orden de lectura. Con **una sola** corrida el campo queda **ausente** (≡ `[bbox]`) y la ocurrencia es idéntica a la de antes del ADR: ése es el caso normal. `bbox` no cambia: sigue siendo la envolvente de todo el match, y sigue siendo lo que usan el orden documental de ADR-028 y la detección de solapamiento. `wordSpan` tampoco cambia — sigue cubriendo el rango completo.

**El texto rotado no se fragmenta**: si alguna `Word` del match declara `bbox.rotation` distinta de ausente/`0`, no se emite `fragments`. Un run a 90° avanza hacia abajo, así que cada palabra cae en una banda vertical distinta y fragmentarlo daría un rectángulo por palabra; además su envolvente ya es apretada y el defecto que ADR-074 corrige no existe ahí.

Sin esta propagación el campo se cae en silencio y la censura sigue tapando las dos líneas enteras — es el mismo modo de falla que ADR-066 §6 documentó para `rotation`, en la misma función.

**Invariante de `bbox.rotation` (ADR-066 §6)**: el bbox de la ocurrencia es la **unión** de los bboxes de las `Word` del match, y esa unión construye un `BoundingBox` nuevo. `rotation` se propaga explícitamente y **solo si todas las palabras del match coinciden en el ángulo** — en la práctica lo comparten, porque son tokens del mismo run. Si discrepan, el campo queda **ausente** (≡ 0, `Contracts.md` §5): la envolvente de dos direcciones de avance no tiene un ángulo que la describa, y el reemplazo se pinta horizontal. Para texto horizontal el campo sigue ausente, exactamente como antes del ADR.

Sin esta propagación el campo se cae en silencio y el pintado rotado de ADR-066 §7 nunca se activa — es el defecto que el Hito 10.8 encontró en prueba manual, con todos los tests unitarios en verde.

---

## 11. Errores posibles

| Code | Clase | Cuándo | Recuperable | Acción |
|---|---|---|---|---|
| `REGEX_INVALID_PATTERN` | `RegexInvalidPatternError` | un `FormatDefinition` de `detection.userFormats` que no pasa `validateFormat` al `init` (ADR-220 §6) | no | descartar el formato con `warn`, listarlo en `skippedFormats` con todas las páginas y seguir con los demás |
| `ENGINE_NOT_INITIALIZED` | `EngineNotInitializedError` | `process` antes de `init` | no | bug del caller |
| `ENGINE_DISPOSED` | `EngineDisposedError` | `process` tras `dispose` | no | bug del caller |
| `INVALID_INPUT` | `InvalidInputError` | input null/undefined | no | bug del caller |

Regex es determinista. Un formato que falla, al `init` o en una página, no bloquea a los demás ni al análisis: se saltea y se informa en `REGEX_FINISHED.skippedFormats` (ADR-220 §6). Ese camino nunca lanza hacia el caller.

- **El fallo por página es de los formatos del generador** (ADR-220 §6 habla de su recorrido). Un formato base que lanza sigue como en la v1.16.0: `process` rechaza.
- **El `warn` de un fallo por página** lleva `formatId`, `pageIndex` y `errorName`, el `name` del error. Nunca lleva su `message` ni su `stack`, que pueden arrastrar texto de la página. No lleva `code`, porque no es un error del contrato.
- **El `warn` de un descarte al `init`** es el de siempre: `code: REGEX_INVALID_PATTERN`, `formatId` y los códigos de los problemas. Una referencia descartada (caso 51) lleva `formatId`, sin `code`.

`retryable`: todos `false` (no tiene sentido reintentar un cálculo determinista).

---

## 12. Consideraciones de rendimiento

- **Corre en main thread** (no en Worker). En documentos normales medidos es ligero; un patrón adverso puede bloquearlo, de modo que el porcentaje del pipeline no es una garantía.
- El email default usa el escáner de ADR-181, con costo O(caracteres + matches) en vez del backtracking cuadrático de su `RegExp` de referencia. Los demás formatos base conservan su `RegExp`.
- Memoria: < 10 MB (estructuras de output y autómatas compilados).
- Sin transferencia de buffers (trabaja sobre `Document` en memoria).
- Procesa página por página; entre páginas chequea `abortSignal` para cancelación.
- **Los formatos del generador no usan `RegExp`** (ADR-220 §2). Su recorrido cuesta O(caracteres × estados) por página, con `FORMAT_MAX_STATES` como tope por formato, y no tiene retroceso. **No hay presupuesto por tiempo**: el de 1000 ms por patrón custom se retiró con la API (ADR-220 §7), porque se medía después de terminar y no podía cortar nada.
- Cada formato prendido suma un recorrido por página. **No hay tope de cantidad** (decisión del mantenedor, 2026-11-20, con la medición de `roadmap/mediciones/regex/Formatos_Generador_Costo_Medicion.md`):
  - el costo crece lineal con la cantidad: unos 11 ms por formato cada 100 000 caracteres, igual con 10, 50 y 200 formatos;
  - proyectado al tamaño de R1 (51 páginas, unos 69 500 caracteres), 10 formatos suman 0,08 s, 50 suman 0,4 s y 200 suman 1,5 s;
  - el texto medido es sintético y denso en números; de los documentos reales salen solo los tamaños.
- La especialización de email no añade timeout ni un chequeo intra-página de `abortSignal`; la cancelación de `process` continúa entre páginas. El escáner debe conservar exactamente los spans y el orden global que produciría la expresión de referencia, incluida la `@` tardía y el caso de dos matches separados por un tramo continuo de caracteres permitidos.
- **`searchText` es la única entrada que se invoca de forma interactiva** (ADR-061 §8: la lupa, mientras el usuario tipea). Su costo es O(páginas × palabras) por llamada y es sincrónica, así que **bloquea el main thread** mientras corre — sobre un documento largo, una llamada por tecla se nota. El motor **no** hace debounce ni cachea: es una función de consulta y no retiene nada entre llamadas. Amortiguar la frecuencia es responsabilidad de quien la llama, y para la lupa eso es la UI (`ui/Components.md`, `DocumentSearchBox`). Si la medición sobre documentos reales mostrara que no alcanza, la respuesta es un índice, y eso pide su propio ADR.

---

## 13. Casos límite

1. **Documento vacío (0 páginas)**: retorna `occurrenceCount = 0` sin emitir nada.
2. **Página sin texto**: 0 ocurrencias en esa página.
3. **DNI con y sin puntos (`34.567.891` y `34567891`)**: ambos matchean; `normalizedValue = "34567891"` para ambos → Grouping los unifica.
4. **CUIT inválido (dígito verificador incorrecto)**: el patrón matchea pero `checksum` falla → se descarta el match (no se emite `ENTITY_FOUND`).
5. **Tarjeta con Luhn inválido**: idem.
6. **Email edge case (`a@b.c`)**: el patrón default es RFC 5322 simplificado; requiere al menos `x@y.zz`. `a@b.c` no matchea.
7. **Patente AR vieja (`ABC 123`) vs Mercosur (`AB 123 CD`)**: dos patrones distintos; ambos emitirán `EntityType.Plate`.
8. ~~Patrón custom con regex inválida~~. **Superado en la v2.0.0** (ADR-220 §7): ya no hay patrones del usuario con `RegExp`. Una definición inválida es el caso 47.
9. ~~Patrón custom con catastrophic backtracking~~. **Superado en la v2.0.0** (ADR-220 §2): un formato del generador no tiene retroceso. Ver caso 43.
10. **Overlap entre dos patrones (DNI dentro de un CUIT)**: el CUIT es más específico; el motor prioriza el match más largo en el mismo span. Solo se emite el CUIT.
11. **Cancelación entre páginas**: aborta en < 50 ms (no requiere Worker, basta no iterar más).
12. **`process` tras `dispose`**: lanza `EngineDisposedError`.
13. ~~100 patrones custom activos~~. **Superado en la v2.0.0**: el costo con muchos formatos del usuario se mide con 10, 50 y 200 formatos (§12, arnés opt-in de §14).

Casos de `findLiteral` (ADR-061 §1/§2 y su errata):

14. **Valor vacío o de solo espacios**: `normalizeForComparison` lo deja en `""`, no hay tokens que buscar → `occurrenceCount = 0` sin recorrer el documento, sin eventos y **sin error**. Que el usuario mande un valor vacío es un caso de UI, no un fallo del Core.
15. **Valor ausente del documento** (o escrito con un typo): `occurrenceCount = 0`, sin eventos, sin error (ADR-061 §6).
16. **El valor cruza de una línea a la siguiente**: la última palabra de una línea y la primera de la siguiente son contiguas en `Page.words` pero **no comparten banda vertical**, así que **no matchean** — la secuencia tiene que ser contigua *y* de la misma línea. Es el caso que la errata de ADR-061 §2 destapó: sin el chequeo de banda, "José Pérez" matchearía un "…José" al final de un renglón seguido de un "Pérez…" al principio del siguiente, y se anonimizaría texto que no es la entidad. **Residuo aceptado**: dos *columnas* de la misma línea visual sí comparten banda, así que ese falso positivo queda abierto (errata de ADR-061 §2, punto 7).
17. **Espacios repetidos o de más en el valor** (`"José   Pérez "`): la normalización colapsa y recorta antes de tokenizar, así que matchea igual. La tokenización es por espacios sobre el valor ya normalizado, no sobre el crudo.
18. **Coincidencias solapadas**: buscar `"eta eta"` sobre `"eta eta eta"` emite **una** ocurrencia, no dos. Tras un match el barrido avanza el largo completo de la secuencia; los solapamientos no se reportan. Buscar `"eta"` sobre lo mismo sí emite tres — son matches disjuntos.
19. **`findLiteral` tras `dispose`**: lanza `EngineDisposedError`, igual que `process` (caso 12). Sin `init` previo, `EngineNotInitializedError`.
25. **Puntuación pegada a una palabra por whitespace-split** (errata de §2, 2026-08-15): `"Gorrister,"`, `"¡Gorrister!"` matchean una búsqueda de `"Gorrister"` — el recorte es de borde, no interno (`"O'Brien"` buscado como `"OBrien"` **no** matchea, caso guarda). Y el recorte es simétrico: buscar el propio `"Gorrister,"` (el texto que devolvería un match anterior) también encuentra la palabra — si no, "Agregar como…" sobre un resultado con puntuación pegada no encontraría nada.

Casos de `searchText` (ADR-061 §8 y su errata):

20. **La búsqueda no muta nada**: `searchText` no emite ningún evento, ni siquiera cuando encuentra coincidencias. Es el caso que protege contra la regresión de la errata de ADR-061 §8 — si emitiera `ENTITY_FOUND`, tipear en la lupa crearía y fusionaría grupos en la sesión en vivo y el documento se anonimizaría solo. Tiene test de contrato con bus espía (§14).
21. **`searchText` y `findLiteral` divergen en una sola cosa, y es deliberada** (ADR-089 §2/§4): sobre una consulta que coincide **sub-token a sub-token** encuentran las mismas coincidencias, con los mismos `pageIndex`, `bbox` y `wordSpan`; la lupa encuentra **además** las que coinciden por prefijo en el último sub-token. Siguen compartiendo la función de matcheo por página y se distinguen por un parámetro, no por dos implementaciones — el test de §14 es lo que impide que alguien las separe del todo, y el otro test de §14 es lo que impide que alguien las vuelva a igualar sin querer.
22. **Query vacía, de solo espacios o de solo puntuación**: array vacío, sin recorrer el documento y sin error (mismo criterio que el caso 14). Desde ADR-089 §1 los tres caen por el mismo camino: ninguno produce sub-tokens.
23. **Orden de los resultados**: página ascendente, y dentro de la página el orden de lectura de `Page.words`. Es el orden sobre el que la lupa navega "siguiente/anterior"; si no fuera estable, la navegación saltaría.
24. **`searchText` tras `dispose`**: lanza `EngineDisposedError` **sincrónicamente**, no como promesa rechazada — es una función sincrónica (§6). Sin `init` previo, `EngineNotInitializedError`, igual.

Casos de fragmentos y de la tabla de patrones (ADR-074, ADR-075):

26. **Un match que cruza un salto de línea** (ADR-074 §2): un teléfono partido entre dos renglones emite **una** `Occurrence` con `fragments.length === 2` —un rectángulo por línea, en orden de lectura— y `bbox` como envolvente de los dos. Un match de una sola línea, de una o de varias palabras, **no lleva el campo** y su `bbox` es idéntico al de antes del ADR: es la no-regresión del caso normal. Un match rotado tampoco lo lleva (§10). **`findLiteral` nunca produce fragmentos**: exige banda vertical compartida entre palabras consecutivas (caso 16), así que sus matches son de una línea por construcción — y por eso `TextMatch` no gana el campo.
27. **Fecha escrita en texto** (ADR-075 §1): `"Quilmes, 07 de julio de 2026"` emite una `Occurrence` de `Date` con `normalizedValue === "07/07/2026"` — el **mismo** que produce `"7/7/2026"`, así que Grouping las unifica por el pase exacto, sin depender del difuso (que ADR-073 §2 le retira a `Date`). Matchean también `"1º de julio de 2026"`, `"1° …"`, `"… del 2026"`, `"setiembre"` y la línea entera en mayúsculas. **No** matchean, deliberadamente, `"julio de 2026"` (sin día: identifica poco y aparece en frases que no son fechas) ni `"7 de julio de 26"` (año de dos dígitos). `"45 de julio de 2026"` matchea el patrón y lo descarta `validateDateRange`, igual que en el patrón numérico.
28. **Un tramo de un número de expediente no es un teléfono** (ADR-075 §2): sobre `"PP-13-00-000000-24/00"` no se emite ninguna ocurrencia — el match `"00-000000"` no tiene letras y su corrida sí (`PP`). Los casos que **sí** siguen emitiendo, y que son la mitad que protege contra la fuga: `"Tel: 0221-4567890."` (puntuación de oración alrededor), `"Tel:0221-4567890"` (la corrida corta en el `:`), `"0221-4567890,0221-4567891"` (dos ocurrencias, la coma no extiende) y `"34.567.891/2024"` (corrida sin letras ⇒ la guarda no aplica). El único que se pierde es `"Tel.0221-4567890"` (§6, residuo aceptado). **Corrección (2026-08-18, hallazgo de la revisión del Hito 10.9)**: este caso y las dos filas de §14 citaban `"4567-8900"`/`"4567-8901"`, que no matchean ningún patrón de teléfono real (verificado); ver la nota de ADR-075, Decisión §5.
30. **El mismo valor con distinta puntuación pegada agrupa junto** (ADR-115 §1): `normalizedValue` sale de `normalizeEntityValue`, que recorta los **bordes** no alfanuméricos, así que `“SUAREZ,`, `SUAREZ` y `Suarez.` dan la misma clave (`suarez`) y caen en un solo grupo. Los `value` conservan lo impreso — es lo que la UI muestra. La puntuación **interna** no se toca: `A.C.` → `a.c`, un CUIT con guiones queda igual. **Divergencia abierta**: `ner-engine` normaliza con su propia función, que recorta bordes pero **no saca diacríticos**, así que `maría` (NER) y `maria` (manual) todavía se parten — ver ADR-115, "Lo que este ADR NO cierra".
29. **Un teléfono precedido por una palabra y un espacio sigue emitiendo, y su valor no lleva el espacio** (v1.6.1 + v1.6.2): sobre `"CUIT 20-12345678-9"`, `phone-mobile-ar` matchea `" 20-12345678"` con el espacio adentro (su `[\s-]?` inicial es opcional y ese espacio cae ahí). `runPattern` recorta el espacio de borde y corre el `startIndex` **antes** de construir el `RawMatch`, así que (a) la guarda de corrida mide desde el primer dígito y no extiende la corrida hasta `"CUIT"` —el teléfono se emite igual que en v1.6.1—, y (b) la `Occurrence` sale con `value === "20-12345678"`, sin el espacio, con lo que el grupo puede encontrarse a sí mismo desde "Ver ocurrencias". Es el caso real de `text-10p.pdf` (escenario 8 de E2E) y de `qa-stamp.pdf`.
30. **La comparación literal es por sub-token, y se afloja distinto de cada lado** (ADR-089): `"Juan Pérez"` encuentra `"Juan" · "Pérez,Juan"` (puntuación interna) y `"20-12345678"` encuentra `"20-12345678-9"` (prefijo de identificador) en las **dos** entradas, con `bbox` de la palabra entera. `searchText("Eta")` encuentra además `"Anabella"`; `findLiteral` con `"Eta"` **no** la toca. **No** matchean, deliberadamente: `"Juan Pérez"` contra `"Pérez," · "Juan"` (orden invertido — es §23c, un problema de detección) y `"J. Pérez"` contra `"José Pérez"` (ADR-061 §2: no es búsqueda difusa). `"O'Brien"` se sigue encontrando por su propio texto: los dos lados se parten igual.
31. **Una carátula judicial es una entidad, un topónimo no** (ADR-092): `"Pérez, Juan"`, `"López, María Fernanda"` y `"Echeverria, Marta"` emiten `Person` con `confidence: 1.0`; `"San Miguel, Tucumán"`, `"Mar del Plata, Buenos Aires"`, `"La Plata, Buenos Aires"` y `"Código Civil, Título III"` **no** emiten. **Dos compuertas, las dos obligatorias** (ADR-092 + ADR-103): que el nombre de pila esté en `GENDER_LEXICON`, y —desde ADR-103— que haya una **marca de carátula adyacente**, sea la palabra que la introduce antes (`caratulado`/`Autos`/`causa`/`Expediente`, más las marcas de firma y de perito) o las partículas que separan a las partes después (`c/`, `s/`). La segunda es la principal: sin ella `Palabra, Palabra` aparece en prosa normal todo el tiempo, y el checksum no puede filtrarla porque mira el segundo término, donde sí hay un nombre. `"El actor, Juan Pérez"` tampoco emite, y no por la compuerta: ya está en el orden correcto y no es una carátula. **El apellido es una palabra**: sin la coma como ancla un apellido compuesto no se distingue de un topónimo, y de `"Ríos de Paz Alberti, Marta"` entra solo la última. **Los nombres de pila son varios o uno según si la carátula CIERRA** (ADR-122 §2): con `s/`/`c/` detrás el tramo llega a 3, sin cierre queda en 1. El límite de uno solo venía de que nada frenaba al cuantificador por la derecha — medido sobre la firma de la pericia, `"Echeverria, Marta Date"` cruzaba al run vecino y hacía **desaparecer** el grupo de Fecha por solapamiento (el mecanismo de ADR-088 §1); donde hay `s/` ese freno existe y es explícito, y ahí el límite deja de hacer falta. El costo aceptado sobrevive solo sin cierre: `"perito a López, María Fernanda,"` produce `"López, María"`. **La rama con cierre va primero en la alternancia**, o el match corto de la rama de marca trunca el nombre. **Caja alta** (ADR-122 §1): los dos lados aceptan `\p{Lu}\p{L}+` y el separador puede venir en alta, incluidos el `8/` y el `$/` que el OCR devuelve en lugar de `S/`. Sin eso, `"SUAREZ, BARTOLOME ARTURO S/ RECURSO"` daba **0 matches en 20 páginas**. **Residuo cerrado por ADR-103**: `"Buenos Aires, Argentina"` **ya no** emite — el checksum lo dejaba pasar porque "Argentina" es un nombre permitido del registro, pero sin marca de carátula cerca el match no ocurre. La v1.8.0 lo aceptaba con el criterio "no cambies un falso positivo por un falso negativo"; ADR-103 revisó ese juicio, porque la clase de falso positivo resultó mucho mayor (adverbio inicial, y sobre todo la **enumeración** `"Abril, Facundo"`, que **fusiona dos personas reales en una sola** — eso no es un destildado, es una fuga silenciosa). **El costo aceptado ahora es el inverso**: un `Apellido, Nombre` sin marca cerca (`"el Doctor Pérez, Juan"`) deja de detectarse por este patrón; en el cuerpo lo cubre NER.
32. **La característica telefónica no siempre tiene dos dígitos** (ADR-093): `"11 4567-8900"` (CABA, característica de 2), `"221 456-7890"` (La Plata, 3), `"341 456-7890"` (Rosario, 3), `"351 456-7890"` (Córdoba, 3) y `"2954 12-3456"` (Santa Rosa, 4) emiten `Phone`, con y sin el prefijo `+54`; `"+54 9 11 4567-8900"` también (el `9` del formato de móvil internacional). Antes de este ADR solo detectaba el primero. **No** matchean, deliberadamente, formas cuyo total de dígitos contiguos (separados solo por espacio o guion) no suma exactamente 10 por rama: tres grupos de una tarjeta (`"4532 1234 5678"`), tres de un IBAN (`"1234 5678 9012"`), dos números sueltos adyacentes (`"expediente 1234 5678"`) y el tramo de un expediente (`"PP-13-00-000000-24/00"`, caso 28) siguen sin emitir Phone — es la propiedad que distingue la alternancia enumerada de un rango laxo (ADR-093 §1). `phone-landline-ar` no se toca: `"0221-4567890"` lo sigue tomando ese patrón, no el móvil. El falso positivo preexistente del CUIT (caso 29 y ADR-093 §2) sigue produciendo el mismo valor, `"20-12345678"` — este ADR no lo introduce ni lo mueve.
33. **Los patrones cubren cómo se escribe el dato, no su forma canónica** (ADR-096): cuatro cambios, un mismo diagnóstico. **Matrícula**: las 11 formas reales medidas —`"MN 12345"`, `"MP 23456"`, `"MN 45.318"`, `"MP 9.328"`, `"M.P. 34567"`, `"M.N. 56789"`, `"MN12345"`, `"MP-12345"`, `"M.P.-34567"`, `"Matrícula Profesional 40097"` (número pelado anclado en la etiqueta) y `"Matrícula profesional: MP 61852"`— emiten `License`; `"Expediente A-12345"` **no** emite — es el falso positivo que se retira junto con la alternativa vieja, y antes de este ADR solo `"MN12345"` matcheaba. **Patente**: las 8 formas medidas —las tres estructuras (vieja 3+3, Mercosur auto 2+3+2, Mercosur moto 1+3+3) con los tres separadores (espacio, guión, ninguno), incluidas `"A 123 BCD"` y `"A456EFG"`— emiten `Plate`; los motovehículos no tenían cobertura antes de este ADR. **IBAN**: `"ES05 7068 9876 9644 6251 9569"` (el formato impreso en grupos de cuatro que recomienda ISO 13616) emite `IBAN`; la misma secuencia con el dígito verificador incorrecto no — la red del checksum mod-97 sigue puesta. Antes de este ADR el patrón no admitía espacios internos y solo detectaba la forma que nadie escribe. **Teléfono fijo**: `"011 4567-8902"` (abonado partido por un espacio) emite `Phone`; `"0221-4567890"` sigue emitiendo (no regresión) — este caso apareció solo, en la corrida del evaluador, no en ninguna lista de formas enumerada a mano. **Las siete trampas duras que no deben emitir ninguno de los cuatro tipos**: `"Ley 24.240"`, `"Art. 1234"`, `"CP B1900ABC"`, `"Resolución 45/2024"`, `"Foja 1234"`, `"N° 123456"` y `"Decreto 1023/2001"` — referencias legales/administrativas que un patrón más laxo podría confundir con una matrícula, una patente, un IBAN o un teléfono.

---

34. **Email default con costo acotado y salida idéntica** (ADR-181): el escáner examina tramos alrededor de cada `@` con índices monótonos, sin volver a intentar el patrón desde cada carácter del prefijo. Sobre texto sin `@` y texto con `@` tardía, duplicar longitud no debe cuadruplicar el trabajo del email. Su lista ordenada de spans/valores es exactamente la del `RegExp` de referencia en corpus de prueba acotados: puntos múltiples, TLD inválido, dígito o `_` pegado al TLD, vecinos Unicode, puntuación y dos emails separados por un tramo continuo que exige respetar `lastIndex` y `\b`. Desde la v2.0.0 no hay patrones del usuario con id libre: un formato tiene id `fmt:…` y nunca toma la ruta del email default. Normalización, bbox, overlaps y eventos permanecen iguales.
35. **Email leído con `Q` en texto de OCR** (ADR-211). Segunda búsqueda del email default, después de la de ADR-181 y sin alterarla:
    - **Forma**, sin flags y con `\b` ASCII como el patrón de referencia: `\b(?:[a-z0-9._%+-]*[a-z0-9]\. ){0,2}[a-z0-9._%+-]*[a-z0-9]Q[a-z0-9][a-z0-9.-]*\.[a-z]{2,}\b`. Todo en minúsculas y dígitos salvo una `Q` mayúscula, con letra o dígito a cada lado. El grupo inicial admite hasta dos tramos «nombre, punto, **un** espacio» antes del resto. Entre coincidencias posibles rige la semántica de esa expresión en JavaScript (la más a la izquierda, codiciosa).
    - **Solo OCR**: la coincidencia se acepta únicamente si **todas** las `Word` de su span tienen `source: "ocr"`. Si alguna es `"pdf"`, no hay ocurrencia.
    - **Un email con `@` gana**: se descarta la coincidencia que se superpone con un match de la búsqueda normal de email.
    - **Salida**: `entityType: Email`, `source: Regex`, `confidence: 1.0`, mismo `maskFormat`. `value` es el texto del span tal como está en `Page.text`. `normalizedValue` se obtiene quitando el espacio de cada «punto, espacio» del grupo inicial, cambiando esa `Q` por `@` y pasando a minúsculas: `contacto. estudioQexample.org` → `contacto.estudio@example.org`.
    - **Costo**: anclada en cada `Q`, con índices monótonos y costo O(caracteres + coincidencias), como el caso 34. Sin reintentar desde cada carácter del prefijo.
    - **Solo el default**: ningún formato del usuario gana esta búsqueda (misma regla de identidad del caso 34).
    - El resto del camino es el de cualquier match: guarda de corrida, resolución de overlaps, mapeo a palabras, `fragments`, `rotation` y eventos.
    - Fuera de alcance, a propósito: mayúsculas en el nombre o el dominio, un espacio sin punto, un tercer tramo, y el espacio tras el punto en un email leído con `@`.
36. **Dirección con palabra clave** (ADR-217). Patrón `address-keyword-ar`, tipo `Address`. Las piezas, en orden:
    - **Inicio de palabra**: el carácter anterior no es letra ni dígito (`(?<![\p{L}\p{N}])`).
    - **Palabra clave**, sin distinguir mayúsculas de minúsculas. Una de dos clases:
        - *de vía*, que **forma parte del match**: `calle`, `avenida`, `pasaje`, `boulevard`, `diagonal`, y `av`, `avda`, `pje` y `bv` con punto final opcional;
        - *de domicilio*, que **no forma parte del match** (va en un lookbehind): `domicilio en`; `domicilio` más una de `real`, `legal`, `procesal`, `especial`, `constituido`, más `en`; `domiciliado en`; `domiciliada en`; `sito en`; `sita en`. Entre sus palabras, uno o dos espacios en blanco.
    - **Nombre**: de una a seis palabras, separadas entre sí y de la palabra clave por uno o dos espacios en blanco. Cada palabra es una de:
        - `\p{Lu}[\p{L}'’]*\.?` — empieza con mayúscula; **esta pieza sí distingue mayúsculas**;
        - `\d{1,4}[°º]?`;
        - un conector, sin distinguir mayúsculas: `de`, `del`, `la`, `las`, `los`, `y`, `e`.
    - El nombre es **perezoso**: toma la menor cantidad de palabras que llegue a una altura.
    - **Altura**, obligatoria: el «número candidato» de `NER_Engine.md` caso 34 (ADR-212 punto 2), sin cambios: `\s{1,2}(?:(?:N[°º]|No\.|nro\.?|n[úu]mero|al)\s{0,2})?\d{1,5}(?!\d|\/|[.,\-‐‑–—]\d)`, con los conectores sin distinguir mayúsculas.
    - **Salida**: `entityType: Address`, `source: Regex`, `confidence: 1.0`, `maskFormat: "XXXXXX XXX"` (ADR-012). `value` es el texto del match en `Page.text`: desde la palabra de vía, o desde la primera palabra del nombre si la clave es de domicilio, hasta el último dígito de la altura. `normalizedValue` es `normalizeEntityValue(value)`, de `@anonly/shared`: la misma función que usa `ner-engine` para una dirección, de modo que el mismo tramo detectado por los dos motores tenga la misma identidad.
    - **Costo**: anclado en la palabra clave y con el nombre acotado a seis palabras. Sobre texto adverso, duplicar la longitud no cuadruplica el trabajo.
    - El resto del camino es el de cualquier match: guarda de corrida (que no lo alcanza: el match tiene letras), prioridad del match más largo (caso 10), mapeo a palabras, `fragments`, `rotation` y eventos. Por el caso 10, una patente contenida en la dirección («MAR 450» en «AVENIDA DEL MAR 450») no se emite.
    - **Escritura normal**: `La calle estuvo cortada 3 horas` no coincide, porque `estuvo` no empieza con mayúscula.
    - **Todo en mayúsculas, costo aceptado** (ADR-217, «Lo que se tapa de más»): `LA CALLE ESTUVO CORTADA 3 HORAS` da `CALLE ESTUVO CORTADA 3`, y `DOMICILIO PROCESAL EN LA CALLE TUCUMÁN 1650` da `LA CALLE TUCUMÁN 1650`.
    - Fuera de alcance, a propósito: una dirección sin altura, una calle sin palabra clave antes, `ruta`, el piso y el departamento que siguen a la altura, y un nombre de más de seis palabras.

Casos del catálogo, los formatos del generador y las colisiones (v2.0.0; ADR-220, ADR-221, ADR-222):

37. **Con `DEFAULT_DETECTION_CONFIG`, la detección es la de la v1.16.0** (ADR-221, «Lo que no cambia»). Mismos formatos, mismo orden, y mismos spans, valores y eventos en todos los casos anteriores de esta sección. Lo único nuevo es que cada `Occurrence` de `process` lleva `formatId`, el id del patrón, y `formatOrigin: "base"`.
38. **Un formato base apagado no corre** (ADR-223 §2). Con `baseFormats: [{ formatId: "phone-landline-ar", enabled: false }]`, `"0221-4567890"` no emite `Phone`, y el resto del catálogo sigue igual.
39. **La copia editada reemplaza al original** (ADR-220 §4). Con un `FormatDefinition` prendido y `basedOn: "dni-ar"`, `dni-ar` no corre aunque `baseFormats` no lo apague. Los DNI que la copia reconoce salen con su `formatId` y `formatOrigin: "user"`. Si la copia se apaga, vuelve a correr el original. Si la copia está prendida pero no pasa `validateFormat`, también corre el original, y la copia figura en `skippedFormats` con todas las páginas.
40. **Las piezas del generador** (ADR-220 §1 y §2), con formatos de un tipo propio «CBU»:
    - **Contexto.** Con `digit 22..22` y `contextBefore: ["CBU"]`, `"CBU: 0170099220000067797370"` y `"cbu 0170099220000067797370"` emiten los 22 dígitos, sin la palabra. Los mismos 22 dígitos sin «CBU» antes no emiten, y `"CBU0170099220000067797370"` tampoco, por el borde.
    - **Texto fijo.** `text "AR-"` más `digit 6..6`: `"ar-123456"` y `"AR-123456"` emiten, con el texto fijo adentro del match.
    - **Parte opcional.** `digit 4..4` más `optional[separator ["/"], digit 4..4]`: `"1234/2024"` y `"1234"` emiten.
    - **Separadores.** `digit 2..2`, `separator [" ", "-"]` opcional y `digit 8..8`: emiten `"20 12345678"`, `"20-12345678"` y `"2012345678"`.
    - **Variantes.** Con dos variantes, cualquiera de las dos emite.
41. **Bordes.** Con `digit 8..8`, no emiten `"X12345678"`, `"12345678Y"` ni `"123456789"`. Sí emiten `"(12345678)"` y `"12345678."`.
42. **Más a la izquierda y más larga.** Con las variantes `digit 4..4` y `digit 4..4, separator ["-"], digit 4..4`, `"1234-5678"` emite **un** match, `"1234-5678"`, y no `"1234"` más `"5678"`.
43. **Tiempo lineal** (ADR-220 §2). Ocho piezas `digit 1..8` pegadas, sobre una página de 100 000 dígitos, terminan con un costo proporcional al largo: duplicar el texto no cuadruplica el trabajo. Es el formato que con `RegExp` dispararía retroceso catastrófico, y por eso reemplaza al caso 9.
44. **La guarda de corrida alcanza a los formatos del generador** (ADR-075 §2, ADR-220 §2). Con `digit 2..2, separator ["-"], digit 6..6`, `"PP-13-00-000000-24/00"` no emite.
45. **Normalización y máscara de un formato propio** (ADR-220 §5):
    - bajo un tipo propio, `"0170-0994 11"` da `normalizedValue: "0170099411"` y no lleva `maskFormat`;
    - bajo `DNI`, `"34-567-891"` da `normalizedValue: "34567891"`, el mismo que `dni-ar` da para `"34.567.891"`, y `maskFormat: "XX-XXX-XXX"`.
46. **Colisiones** (ADR-222):
    - **Tipos distintos, mismo tramo.** Un formato propio de tipo «CBU» con `digit 8..8`, y `dni-ar`, sobre `"34567891"`: se emiten **los dos**, uno de cada tipo.
    - **Contención.** Un formato propio de tipo «Legajo» con `digit 4..4, separator ["/"], digit 8..8`, sobre `"2024/34567891"`: se emite solo el legajo. `dni-ar` matchea `"34567891"` adentro y pierde por contención.
    - **Mismo tipo, mismo largo.** Un formato propio bajo `Phone` con `text "0", digit 3..3, separator ["-"], digit 7..7`, y `phone-landline-ar`, sobre `"0221-4567890"`: un solo match, el propio.
    - **Dos formatos base** siguen resolviéndose como hoy (caso 10).
47. **Un formato inválido al `init`** (ADR-220 §6). Un `FormatDefinition` sin pieza `chars`, o que apunta a un tipo propio que no está en `userTypes`, se descarta con `REGEX_INVALID_PATTERN` y un `warn`, y figura en `skippedFormats` con todas las páginas. El resto corre.
48. **Un formato que falla en una página** (ADR-220 §6). Si el recorrido de un formato lanza en la página 3:
    - ese formato no emite nada en esa página;
    - los demás formatos sí emiten en esa página, y el que falló sigue corriendo en las siguientes;
    - `REGEX_FINISHED.skippedFormats` lo lista con `[3]`;
    - el `warn` lleva el id del formato, la página y el `name` del error, y **ningún texto de la página**: ni el `message` ni el `stack` del error (§11).
49. **Funciones puras** (ADR-220 §3):
    - **`validateFormat`** devuelve cada código de `FormatIssueCode` en su caso, con `variantIndex` y `pieceIndex` cuando corresponden, y `ok: true` sin issues sobre un formato válido.
    - **Nombres de variante** (ADR-233). `variant_name_too_long` lleva el `variantIndex` del nombre largo; `variant_names_mismatch` va sin `variantIndex` cuando `variantNames` no tiene el largo de `variants`. Sin el campo, con nombres vacíos, de espacios (de cualquier largo) o repetidos, ninguno de los dos. Los nombres que sobran después de la última variante no se miden: alcanza con `variant_names_mismatch`. `testFormat` da los mismos tramos con y sin nombres, también con un nombre demasiado largo.
    - **`compareFormat` y los nombres de variante** (ADR-233). Dos formatos que solo difieren en `variantNames` dan `identicalTo`.
    - **`testFormat`** da los mismos tramos que `process` sobre un documento de una página con el mismo texto.
    - **`compareFormat`, identidad.** Dos formatos con las mismas piezas, en otro orden de separadores y de variantes y con textos en otras mayúsculas, son idénticos.
    - **`compareFormat` contra un autómata.** `digit 8..8` contra `dni-ar`, que es `structure`, da solapamiento con un ejemplo de 8 dígitos, el más corto que reconocen los dos.
    - **`compareFormat` contra un `control`.** `letter 3..10, text "@", letter 3..10, text ".com"` contra `email` da solapamiento por ejemplos.
50. **Equivalencia de los formatos `structure`** (ADR-220 §4). Las definiciones de `dni-ar`, `phone-landline-ar` y las tres patentes en `BASE_CATALOG` dan los mismos tramos que su `RegExp` sobre todos los textos de esta sección y de la línea de base de calidad. Se compara lo que emite `process` con el formato base solo contra lo que emite con su copia sola, así los dos lados pasan por la guarda y el recorte. Son dos tests:
    - el del paquete usa los textos de esta sección, y fija las diferencias de borde que quedan fuera del corpus («Definiciones equivalentes»): `"_12345678"` emite con la definición de `dni-ar` y no con su `RegExp`, y `"ÑABC 123"` emite con el `RegExp` de `plate-vieja-ar` y no con su definición;
    - el de `tests/quality` usa las páginas de `buildReferenceDocSpecs()` (`tests/fixtures/generate.ts`), de donde sale la línea de base de calidad. Un paquete no importa de `tests/`, por eso va aparte y en su propio commit.
51. **Referencias en la 1.1** (ADR-221 §7). No hay otro catálogo, así que una `CatalogFormatRef` en la configuración se descarta con `warn` y figura en `skippedFormats`, sin romper el análisis.
52. **`formatId` y `formatOrigin`** (ADR-222 §2). Están presentes, y juntos, en toda `Occurrence` de `process`. Faltan en las de `findLiteral`.
53. **Una página con `hiddenLayer`** (ADR-245 §4): un DNI en `Page.text` y un correo en `hiddenLayer.text` dan dos ocurrencias; la del correo lleva `fromHiddenLayer: true` y su `wordSpan` apunta a `hiddenLayer.words`. La del DNI no lleva el campo.
54. **El mismo dato en las dos fuentes** da dos ocurrencias, una de cada una. Las funde el Grouping Engine, no este motor.
55. **Un dato partido entre las dos fuentes** (el principio al final de `Page.text` y el resto al principio de `hiddenLayer.text`) no se encuentra: las fuentes no se concatenan.
56. **`findLiteral` con la capa**: encuentra el literal en `hiddenLayer.text` con la marca. `searchText` con la misma consulta no lo encuentra en la capa.
57. **Sin `hiddenLayer`**: la salida es idéntica a la de la v2.1.0, sin el campo en ninguna ocurrencia.
58. **Montos** (ADR-275 §1): «$ 12.345.678,50», «U$S 12.345.678», «12.345.678 pesos» y «12.345.678,50» no emiten `DNI`. «DNI 12.345.678, 30 años» y «12.345.678, de» sí. Una copia del usuario de `dni-ar` no pasa por esta guarda.
59. **Citas de normas** (ADR-275 §1): «LEY 123», «ART 245» y «LCT 245» no emiten `Plate`. «dominio ART 245» y «ABC 123» sí.
60. **Formas nuevas** (ADR-275 §2 y §3). Emiten, con el mismo `normalizedValue` que su forma canónica: «CUIT 20-12.345.678-6» (con dígito válido), «DNI 12 345 678», «D.N.I. 12.345. 678», «Tel. (011) 4567-8901», «(0351) 15 422 7788», «05.03.2021», «1ro de marzo de 2021», «14 días del mes de julio de 2022» y «14 de julio del año 2022». Las matrículas «Matrícula N° 12345», «Mat. 12345», «MP N° 12345» y «T° 45 F° 123» emiten `License`. No emiten: «son 12 345 678», «art. (12) 2020», «1.2.2020.4», «12.345.2021».
61. **Carátulas** (ADR-275 §2 y §3): «Gómez Paz, Ana c/», «Gómez, Ana Y OTRO C/», «Firmado: GOMEZ, ANA», «DE LA CRUZ, JUAN C/» y «GOMEZ ANA MARIA C/» emiten `Person` con el nombre entero, y `normalizedValue` con los nombres adelante. «Firmado: GOMEZ, ANA JUEZA» no incluye el cargo, ni «En Autos Gómez, Ana c/» las palabras «En Autos», ni «Señor Juez Gómez, Ana c/» el tratamiento, ni «EN AUTOS GOMEZ ANA C/». «causa Gómez, Ana María» da «Gómez, Ana»: sin cierre se toma un solo nombre (caso 31). «ANA MARIA GOMEZ C/» y «DE LA CRUZ JUAN C/» también emiten. «BANCO SANTA FE C/» no emite.

---

## 14. Casos de prueba

| Test | Archivo | Tipo | Descripción |
|---|---|---|---|
| `emits ENTITY_FOUND per match` | `contract.test.ts` | contract | invariante |
| `emits REGEX_FINISHED after all pages` | `contract.test.ts` | contract | invariante |
| `occurrence.source === "regex"` | `contract.test.ts` | contract | invariante |
| `occurrence.confidence === 1.0` | `contract.test.ts` | contract | invariante |
| `DNI with and without dots normalizes to same` | `unit.test.ts` | unit | caso 3 |
| `CUIT with invalid checksum is discarded` | `edge.test.ts` | edge | caso 4 |
| `Credit card with invalid Luhn is discarded` | `edge.test.ts` | edge | caso 5 |
| `invalid email does not match` | `edge.test.ts` | edge | caso 6 |
| `default email scanner matches reference spans and values` | `unit.test.ts` | unit | caso 34, ADR-181: diferencial de lista ordenada en corpus generado con semilla fija y casos manuales acotados; regex anterior solo como oráculo del test |
| `default email scanner keeps events, normalization and bbox` | `contract.test.ts` | contract | caso 34, ADR-181: misma salida pública, incluidos orden y overlaps |
| `long no-at and late-at text use linear email scan` | `tests/perf/regex-worst-case.ts` | perf opt-in | caso 34, ADR-181: curva de 2–160 KiB y cancelación; no gate temporal absoluto |
| `email read with Q is detected in OCR words only` | `unit.test.ts` | unit | caso 35, ADR-211: mismas palabras con `source: "ocr"` dan una ocurrencia `Email`; con `source: "pdf"`, o mezcladas, ninguna |
| `email read with Q requires the strict lowercase shape` | `edge.test.ts` | edge | caso 35: `ProQuest.com`, `BanQ.com.ar`, `JUAN.PEREZQGMAIL.COM` y una `Q` sin letra o dígito a cada lado no coinciden; `juanQgmail.com` sí |
| `email read with Q normalizes to the real address and keeps the read value` | `unit.test.ts` | unit | caso 35: `value` como se leyó; `normalizedValue` con `@`, sin el espacio y en minúsculas; igual al de la misma dirección leída bien |
| `email read with Q includes up to two dot-space name segments` | `edge.test.ts` | edge | caso 35: uno y dos tramos «nombre. » se incluyen; un tercero queda afuera; dos espacios o un espacio sin punto no extienden |
| `email read with Q yields to an overlapping regular email` | `edge.test.ts` | edge | caso 35: gana el match con `@` |
| `regular emails are unchanged by the Q search` | `contract.test.ts` | contract | caso 35: sobre texto de OCR y de PDF, los matches con `@` (spans, valores, orden, eventos) son los mismos que sin la segunda búsqueda; `palabra. nombre@dominio` no se extiende |
| `Q email search stays linear on adversarial text` | `tests/perf/regex-worst-case.ts` | perf opt-in | caso 35: texto largo con muchas `Q` y tramos locales largos; duplicar la longitud no cuadruplica el trabajo |
| `keyword address is detected after a street-type word` | `unit.test.ts` | unit | caso 36, ADR-217: `Av. Corrientes 1980`, `avenida Pueyrredón 1999`, `calle Tucumán 1650`, `Avda. Rivadavia 4520`, `pasaje Rauch 742`, `Pje. Güemes 315`, `boulevard Oroño 1260`, `Bv. Gálvez 2150` y `diagonal Norte 615`; el `value` incluye la palabra de vía; las abreviaturas valen con y sin punto |
| `keyword address after a domicile phrase starts at the street name` | `unit.test.ts` | unit | caso 36: `con domicilio en Maipú 1434`, `domiciliada en Sarmiento 742`, `domiciliado en Belgrano 1950`, `con domicilio real en Lavalle 385`, `sito en Mitre 1985`, `sita en Alsina 455` y `domicilio legal en Viamonte 867`; el `value` no incluye la frase |
| `keyword address is detected in all-caps text with and without accents` | `unit.test.ts` | unit | caso 36: las formas de las dos filas anteriores en mayúsculas con tildes y sin tildes dan el mismo tramo |
| `keyword address takes multi-word, date-like and numbered street names` | `edge.test.ts` | edge | caso 36: `Av. Presidente Roque Sáenz Peña 1234`, `calle Fray Justo Santa María de Oro 2745` (seis palabras), `avenida del Mar 450`, `calle 25 de Mayo 350`, `calle 1° de Mayo 480`, `domicilio en 12 de Octubre 1575`, `calle 50 N° 889`, `calle 7 número 1240`, `Av. O'Higgins 250`; un nombre de siete palabras no coincide |
| `keyword address stops at the first street number` | `edge.test.ts` | edge | caso 36: `Maipú 1434, torre 2, piso 8` termina en `1434`; `calle Lavalle 385, piso 3` termina en `385` |
| `keyword address requires capitalized name words` | `edge.test.ts` | edge | caso 36: en escritura normal no emiten `La calle estuvo cortada 3 horas`, `Los vecinos de la avenida reclamaron 15 veces`, `El pasaje costó 4500 pesos`, `Trabaja en la calle desde 1998`, `La diagonal del terreno mide 120 metros`, `Sobre la avenida circulaban 2 camiones`, `su domicilio en 2019 ni después` ni `El cambio de domicilio en 30 días` |
| `keyword address over-covers a common-noun street word in all-caps text` | `edge.test.ts` | edge | caso 36, costo aceptado de ADR-217, fijado en un test para que sea conocido: `LA CALLE ESTUVO CORTADA 3 HORAS` emite `CALLE ESTUVO CORTADA 3`; `DOMICILIO PROCESAL EN LA CALLE TUCUMÁN 1650` emite `LA CALLE TUCUMÁN 1650`; `SU DOMICILIO EN 2019 NI DESPUÉS` no emite |
| `keyword address needs a street number` | `edge.test.ts` | edge | caso 36: no emiten `Av. Corrientes y Maipú`, `calle Lavalle esquina Callao`, `calle Balcarce sin número`, `calle 13 entre 44 y 45` ni `ruta 205 kilómetro 54` |
| `keyword address number follows the NER street number shape` | `edge.test.ts` | edge | caso 36: los conectores `N°`, `Nº`, `No.`, `nro.`, `número` y `al`; un número seguido de otro dígito, de una barra, o de punto, coma o guion con dígito no es una altura; seis dígitos tampoco |
| `keyword address does not start inside a word` | `edge.test.ts` | edge | caso 36: `Bocacalle Mitre 100` (la palabra clave no empieza palabra) y `Pasajero Mitre 100` (no la sigue un espacio) no emiten |
| `keyword address emits Address with regex source, full confidence and the shared normalization` | `contract.test.ts` | contract | caso 36: `entityType`, `source`, `confidence`, `maskFormat`, y `normalizedValue === normalizeEntityValue(value)` |
| `a plate inside a keyword address yields to the address` | `edge.test.ts` | edge | caso 36 + caso 10: sobre `CON DOMICILIO EN AVENIDA DEL MAR 450` se emite la dirección y no la patente `MAR 450`; sobre `EL DOMINIO MAR 450` la patente se emite como antes |
| `keyword address search stays linear on adversarial text` | `tests/perf/regex-worst-case.ts` | perf opt-in | caso 36: texto largo con muchas palabras clave y corridas largas de palabras con mayúscula sin altura; duplicar la longitud no cuadruplica el trabajo |
| `AR plate vieja and Mercosur both match as Plate` | `edge.test.ts` | edge | caso 7 |
| `DNI inside CUIT only emits CUIT` | `edge.test.ts` | edge | caso 10 |
| `cancel between pages within 50ms` | `cancel.test.ts` | cancel | caso 11; SLA — pendiente, diferido a Hito 11 (mismo tratamiento que PDF Engine, `MVP.md` §4 Hito 2). Comportamiento funcional (chequeo de `abortSignal` entre páginas) sí cubierto en `edge.test.ts` desde Hito 4 |
| `throws EngineDisposedError after dispose` | `edge.test.ts` | edge | caso 12 |
| `empty document returns 0 occurrences` | `edge.test.ts` | edge | caso 1 |
| `textless page returns 0 occurrences` | `edge.test.ts` | edge | caso 2 |
| `findLiteral emits ENTITY_FOUND with source "manual" and correct bbox` | `contract.test.ts` | contract | ADR-061 §1 |
| `findLiteral emits no REGEX_FINISHED and does not touch the pattern registry` | `contract.test.ts` | contract | ADR-061 §1 — no es una corrida de detección |
| `findLiteral matches case- and accent-insensitively` | `unit.test.ts` | unit | ADR-061 §2 |
| `findLiteral matches a multi-word value over contiguous words of the same line` | `unit.test.ts` | unit | ADR-061 §2 |
| **`findLiteral does NOT match a value whose words fall on different lines`** | `unit.test.ts` | unit | ADR-061 §2 errata, caso 16 — el chequeo de `sharesVerticalBand`. Las palabras tienen que ser contiguas **y** compartir banda vertical; sin este test la banda se pierde en silencio y vuelve el falso positivo del corte de renglón |
| **`findLiteral does NOT match "J. Pérez" for "José Pérez"`** | `unit.test.ts` | unit | ADR-061 §2 — asertar la **limitación** deliberada: protege contra implementarla por accidente y contra romperla en silencio (`Future_Ideas.md` §5.1b) |
| `findLiteral with a value absent from the document returns 0 and emits nothing` | `edge.test.ts` | edge | ADR-061 §6 — caso 15 |
| `findLiteral with an empty or whitespace-only value returns 0 without error` | `edge.test.ts` | edge | ADR-061 §6 — caso 14 |
| `findLiteral does not report overlapping matches` | `unit.test.ts` | unit | caso 18: `"eta eta"` sobre `"eta eta eta"` emite una, no dos |
| `findLiteral throws EngineDisposedError after dispose` | `edge.test.ts` | edge | caso 19 — mismo tratamiento que `process` (caso 12) |
| `findLiteral matches a word with trailing punctuation glued on (no space)` | `unit.test.ts` | unit | ADR-061 §2 errata (2026-08-15), caso 25 |
| `every occurrence of the same word shares normalizedValue, whatever punctuation is glued on` | `unit.test.ts` | unit | ADR-115 §1, caso 30 — falla si el call site vuelve a `normalizeForComparison` |
| `findLiteral matches a word with leading punctuation glued on (inverted exclamation)` | `unit.test.ts` | unit | ADR-061 §2 errata (2026-08-15), caso 25 |
| `findLiteral finds a word by its own punctuated text (round-trip via searchText)` | `unit.test.ts` | unit | ADR-061 §2 errata (2026-08-15), caso 25 — el recorte también del lado del token, no solo de la palabra |
| **`findLiteral does NOT treat internal punctuation as optional`** | `unit.test.ts` | unit | ADR-061 §2 errata (2026-08-15) — guarda contra sobre-recortar: el recorte es de borde, no interno |
| `findLiteral works over OCR-sourced words` | `edge.test.ts` | edge | ADR-061 §1 |
| **`searchText emits no events at all`** | `contract.test.ts` | contract | ADR-061 §8 errata, caso 20 — bus espía, cero emisiones sobre una query **con** coincidencias. Si este test se cae, buscar texto anonimiza el documento |
| `searchText does not touch the pattern registry or any engine state` | `contract.test.ts` | contract | caso 20 — dos llamadas con el mismo input dan el mismo resultado |
| **`searchText and findLiteral find the same matches`** | `unit.test.ts` | unit | ADR-061 §8 errata, caso 21 — mismos `pageIndex`/`bbox`/`wordSpan`. Es el test de que hay **un solo matcher**; sin él las dos entradas pueden divergir en silencio |
| `searchText returns matches in document order` | `unit.test.ts` | unit | caso 23 |
| `searchText with an empty or whitespace-only query returns an empty array` | `edge.test.ts` | edge | caso 22 |
| `searchText throws EngineDisposedError synchronously after dispose` | `edge.test.ts` | edge | caso 24 — sincrónico, no promesa rechazada |
| `propagates rotation from the matched words to the occurrence bbox` | `unit.test.ts` | unit | ADR-066 §6: `mapSpanToWords` arma un bbox nuevo y el campo se caía en silencio |
| `propagates rotation when every word of a multi-word match agrees` | `unit.test.ts` | unit | ADR-066 §6: unión de varias palabras del mismo run |
| `omits rotation when the words of a match disagree on the angle` | `unit.test.ts` | unit | ADR-066 §6: la envolvente de dos avances no tiene ángulo que la describa |
| `leaves rotation absent for horizontal text` | `unit.test.ts` | unit | ADR-066 §6: no regresión (ausente ≡ 0) |
| **`a match whose words fall on two lines emits one occurrence with two fragments`** | `unit.test.ts` | unit | caso 26 (ADR-074 §2) — **el test que define el ADR** de este lado: `fragments.length === 2`, un rectángulo por línea, y `bbox` sigue siendo la envolvente de los dos |
| `a single-line match carries no fragments and its bbox is unchanged` | `unit.test.ts` | unit | caso 26 — **no-regresión**: el caso normal no cambia ni un byte |
| `three lines produce three fragments in reading order` | `unit.test.ts` | unit | caso 26 (ADR-074 §2) |
| `a rotated match carries no fragments and keeps its rotation` | `unit.test.ts` | unit | caso 26 (ADR-074 §3) — la interacción con ADR-066 §6 |
| `bbox is the exact envelope of fragments, which never overlap` | `contract.test.ts` | contract | ADR-074 §1 — junto con `union(fragments) ⊆ bbox`, es lo que aserta que fragmentar **no puede** filtrar nada |
| **`"Quilmes, 07 de julio de 2026" is detected as a Date`** | `unit.test.ts` | unit | caso 27 (ADR-075 §1) — la línea literal de la pericia |
| `textual and numeric dates produce the same normalizedValue` | `unit.test.ts` | unit | caso 27 — la propiedad que las agrupa |
| `ordinal day, "del", "setiembre" and uppercase all match` | `unit.test.ts` | unit | caso 27 (ADR-075 §1) |
| **`"julio de 2026" and "7 de julio de 26" do NOT match`** | `edge.test.ts` | edge | caso 27 — asertar las **limitaciones** deliberadas, mismo criterio que el `"J. Pérez"` de ADR-061 §2 |
| `"45 de julio de 2026" is discarded by validateDateRange` | `edge.test.ts` | edge | caso 27 |
| **`"PP-13-00-000000-24/00" emits no Phone occurrence`** | `unit.test.ts` | unit | caso 28 (ADR-075 §2) — la cadena literal de la pericia |
| **`phone, DNI, CUIT, card and date with sentence punctuation still emit`** | `unit.test.ts` | unit | caso 28 — **no-regresión**, y es la mitad que protege contra convertir la guarda en una fuga |
| `"Tel:0221-4567890" and "0221-4567890,0221-4567891" still emit` | `unit.test.ts` | unit | caso 28 — los separadores que **no** extienden la corrida |
| `"34.567.891/2024" still emits the DNI` | `unit.test.ts` | unit | caso 28 — corrida sin letras ⇒ la guarda no aplica |
| `License and Plate are never touched by the run guard` | `unit.test.ts` | unit | caso 28 — el match tiene letras |
| **`a phone-mobile-ar match preceded by a word and a space still emits (leading separator inside the match)`** | `unit.test.ts` | unit | caso 29 (v1.6.1) — el caso real de `text-10p.pdf`; sin este test, el espacio que `[\s-]?` se traga hace que la corrida llegue hasta la palabra anterior y la guarda descarte un teléfono real |
| **`finds a name split by internal punctuation`** | `unit.test.ts` | unit | caso 30 — `"Pérez,Juan"` pegado sin espacio; el recorte de borde de ADR-061 §2 no lo alcanzaba |
| **`finds a prefix of a longer identifier, in both entries, covering the whole word`** | `unit.test.ts` | unit | caso 30 — el caso que sale del propio repo, y el `bbox` de palabra entera de ADR-089 §3 |
| **`does not find a name whose order is inverted in the document`** | `unit.test.ts` | unit | caso 30 — la limitación en un test, para que sea conocida (mismo criterio que `"J. Pérez"`) |
| **`searchText matches a prefix but findLiteral does not`** | `unit.test.ts` | unit | caso 21/30 — **la** asimetría de ADR-089 §2; sin este test, alguien vuelve a igualar las dos entradas y "Agregar como…" empieza a tapar de más |
| **`a judicial caption is detected as a person`** | `unit.test.ts` | unit | caso 31 — las carátulas medidas |
| **`captures one given name, and leaves a second one to NER`** | `unit.test.ts` | unit | caso 31 — la limitación deliberada |
| **`does not swallow a capitalized word that follows the given name`** | `unit.test.ts` | unit | caso 31 — la regresión que fijó el límite: sin él la ocurrencia cruza al run vecino y borra su grupo |
| **`toponyms and legal references are not captions`** | `unit.test.ts` | unit | caso 31 — las trampas; sin este test el patrón matchea media Argentina |
| **`the caption and the body name end up in the same group`** | `unit.test.ts` | unit | caso 31 — el `normalizer` invertido, que es la razón de que se agrupen |
| `an all-caps caption from a scanned header is detected` | `unit.test.ts` | unit | caso 31 — ADR-122 §1: el formato del sello, que daba 0/20 |
| `several given names are captured only when a s/ or c/ closes the caption` | `unit.test.ts` | unit | caso 31 — ADR-122 §2: los dos casos van juntos porque es el MISMO nombre y lo único que cambia es el cierre. Revertir el orden de las ramas lo rompe |
| `tolerates the two glyphs the OCR puts in place of the S` | `unit.test.ts` | unit | caso 31 — ADR-122 §3: `8/` y `$/`, sin ellos 18/20 |
| `an all-caps caption normalizes to the same key as the body name` | `unit.test.ts` | unit | caso 31 — ADR-122 §2: la inversión toma TODOS los nombres, o la carátula y el cuerpo caen en dos grupos |
| **`"Buenos Aires, Argentina" ya no emite: no hay marca de carátula cerca`** | `edge.test.ts` | edge | caso 31 — el residuo que ADR-103 cerró, fijado en un test para que no vuelva a abrirse |
| **`still finds a name with internal punctuation by its own text`** | `unit.test.ts` | unit | caso 30 — `"O'Brien"`, la no regresión de ADR-061 §2 |
| **`searchText with a punctuation-only query returns an empty array`** | `edge.test.ts` | edge | caso 22 |
| **`the emitted value never carries the edge whitespace the pattern swallowed`** | `unit.test.ts` | unit | caso 29 (v1.6.2) — el `value` y el `wordSpan` arrancan en el primer dígito; sin este test, el grupo vuelve a quedar con un `canonicalValue` que no se puede buscar |
| `"Tel.0221-4567890" does not emit (accepted residue)` | `edge.test.ts` | edge | caso 28 (ADR-075 §5) — la limitación documentada en un test, para que sea conocida y no una sorpresa |
| **`"11 4567-8900"/"221 456-7890"/"341 456-7890"/"351 456-7890"/"2954 12-3456" match, with and without "+54"`** | `unit.test.ts` | unit | caso 32 (ADR-093 §1) — los cinco ejemplos literales del Contexto del ADR, uno por longitud de característica |
| **`"+54 9 11 4567-8900" matches (international mobile format)`** | `unit.test.ts` | unit | caso 32 (ADR-093 §1) — el `9` opcional |
| **`"0221-4567890" is still matched by phone-landline-ar, unchanged`** | `unit.test.ts` | unit | caso 32 — no regresión del patrón que ADR-093 §3 no toca |
| **`"CUIT 20-12345678-9" still produces the same preexisting false positive, unchanged (ADR-093 §2)`** | `unit.test.ts` | unit | caso 32 — mismo valor que antes del ADR, para que quede registrado que este cambio no lo introdujo ni lo movió |
| **`the eight measured traps — seven that must not emit Phone`** | `unit.test.ts` | unit | caso 32 (ADR-093 §1) — expediente, DNI, tarjeta, fecha, IBAN, paginación y dos números sueltos adyacentes; la octava trampa es el CUIT de la fila anterior |
| **`the 11 measured license forms emit License`** | `unit.test.ts` | unit | caso 33 (ADR-096 §1) — las 11 formas reales de la Validación del ADR, una por variante de prefijo/separador |
| **`"Expediente A-12345" does NOT emit License (retired false positive)`** | `unit.test.ts` | unit | caso 33 (ADR-096 §1) — el falso positivo que se retira junto con la alternativa vieja; sin este test vuelve a colarse |
| **`the 8 measured plate forms emit Plate, including both motorcycle forms`** | `unit.test.ts` | unit | caso 33 (ADR-096 §2) — las tres estructuras con los tres separadores |
| `AR plate motovehículo Mercosur matches and carries its own maskFormat` | `unit.test.ts` | unit | caso 33 (ADR-096 §2) — `maskFormat` propio ("X XXX XXX"), mismo criterio que ADR-029 §2 |
| **`valid IBAN printed with spaces (ISO 13616 grouping) matches`** | `unit.test.ts` | unit | caso 33 (ADR-096 §3) — la forma en la que un IBAN aparece en cualquier documento |
| `IBAN printed with spaces but invalid checksum is discarded` | `unit.test.ts` | unit | caso 33 (ADR-096 §3) — la red del checksum mod-97 sigue puesta con espacios internos |
| **`"011 4567-8902" emits Phone`** | `unit.test.ts` | unit | caso 33 (ADR-096 §4) — el caso que apareció solo, en la corrida del evaluador |
| `"0221-4567890" still emits Phone (no regression)` | `unit.test.ts` | unit | caso 33 (ADR-096 §4) — no regresión del separador que ya funcionaba |
| **`the seven hard traps do not emit License, Plate, IBAN or Phone`** | `edge.test.ts` | edge | caso 33 (ADR-096) — ley, artículo, código postal, resolución, foja, numeral y decreto; la mitad de la medición que protege contra convertir un patrón más laxo en una fuga |
| `default detection config emits the same occurrences as v1.16 plus base format ids` | `contract.test.ts` | contract | caso 37 |
| `getCatalog returns the AR and universal formats in run order` | `unit.test.ts` | unit | ADR-221 §2 |
| `a disabled base format does not run` | `unit.test.ts` | unit | caso 38 |
| `an enabled edited copy replaces its base format` | `unit.test.ts` | unit | caso 39 |
| `an invalid edited copy does not replace its base format` | `edge.test.ts` | edge | caso 39: la copia rota se descarta y el original corre (v2.0.2) |
| `user format pieces: context, fixed text, optional part, separators and variants` | `unit.test.ts` | unit | caso 40 |
| `user format matches only at alphanumeric boundaries` | `edge.test.ts` | edge | caso 41 |
| `user format takes the leftmost longest match` | `unit.test.ts` | unit | caso 42 |
| `user format with adjacent variable pieces runs in linear time` | `edge.test.ts` | edge | caso 43: cuenta pasos del autómata, no tiempo de reloj |
| `user format scan stays linear on long adversarial pages` | `tests/perf/regex-worst-case.ts` | perf opt-in | caso 43 |
| `cost with 10, 50 and 200 user formats` | `tests/perf/regex-worst-case.ts` | perf opt-in | `roadmap/Plan_1.1.md` §7: la medición que decide si hace falta un tope |
| `a user format is subject to the run guard too` | `edge.test.ts` | edge | caso 44; renombra el test de ADR-075 §4 |
| `user format normalizes like its type and masks by characters` | `unit.test.ts` | unit | caso 45 |
| **`a user format and a base format of different types on the same span are both emitted`** | `unit.test.ts` | unit | caso 46: la colisión que llega al panel |
| `a user format that contains a base match wins without conflict` | `unit.test.ts` | unit | caso 46 |
| `same type and same length: the user format wins` | `unit.test.ts` | unit | caso 46 |
| **`two crossing base formats resolve as before`** | `unit.test.ts` | unit | caso 46: no regresión del caso 10 |
| `an invalid user format at init is skipped and reported` | `edge.test.ts` | edge | caso 47 |
| **`a user format that throws on a page is skipped on that page and reported without page text`** | `edge.test.ts` | edge | caso 48 |
| `validateFormat reports each issue code` | `unit.test.ts` | unit | caso 49 |
| `variant names do not change what testFormat finds` | `unit.test.ts` | unit | caso 49 (ADR-233) |
| `compareFormat ignores variant names` | `unit.test.ts` | unit | caso 49 (ADR-233) |
| **`testFormat finds the same spans as process`** | `unit.test.ts` | unit | caso 49: un solo recorrido para las dos entradas |
| `compareFormat detects identical structure regardless of order and case` | `unit.test.ts` | unit | caso 49 |
| `compareFormat gives the shortest shared text against an automaton format` | `unit.test.ts` | unit | caso 49 |
| `compareFormat finds overlap with a control format by examples` | `unit.test.ts` | unit | caso 49 |
| **`structure definitions match their RegExp on the regex corpus`** | `unit.test.ts` | unit | caso 50: los textos de §13 y las diferencias de borde |
| **`structure definitions match their RegExp on the quality reference pages`** | `tests/quality/structure-equivalence.test.ts` | unit | caso 50: las páginas de la línea de base de calidad (v2.0.2); va en su propio commit |
| `a catalog reference is skipped in 1.1` | `edge.test.ts` | edge | caso 51 |
| `every process occurrence carries formatId and formatOrigin, findLiteral none` | `contract.test.ts` | contract | caso 52 |
| `REGEX_FINISHED omits skippedFormats when every format ran` | `contract.test.ts` | contract | ADR-220 §6: ausente ≡ ninguno |
| `occurrences found in the hidden layer are marked and point to its words` | `contract.test.ts` | contract | casos 53 y 54 (ADR-245 §4) |
| `a match never spans the page text and the hidden layer` | `edge.test.ts` | edge | caso 55 |
| `findLiteral searches the hidden layer and searchText does not` | `unit.test.ts` | unit | caso 56 |
| `pages without a hidden layer give the same output as before` | `unit.test.ts` | unit | caso 57 |
| `an amount of money is not a DNI` | `unit.test.ts` | unit | caso 58 (ADR-275 §1) |
| `a user copy of dni-ar skips the context guard` | `unit.test.ts` | unit | caso 58 |
| `a law or article citation is not a plate` | `unit.test.ts` | unit | caso 59 |
| `alternative spellings give the canonical normalized value` | `unit.test.ts` | unit | caso 60 |
| `alternative spellings do not match without their cue` | `unit.test.ts` | unit | caso 60 |
| `captions carry the whole name and nothing else` | `unit.test.ts` | unit | caso 61 |
| `the ADR-275 patterns stay fast on hostile text` | `edge.test.ts` | edge | ADR-275: páginas de 100 000 caracteres de espacios, dígitos y mayúsculas |
| `snapshot of occurrences for text-10p.pdf stable` | `snapshot.test.ts` | snapshot | fixture; desde la v2.0.0 cada ocurrencia suma `formatId`/`formatOrigin` y nada más |

Fixtures: `tests/fixtures/text-10p.pdf` (con DNIs, CUITs, emails, teléfonos conocidos).

> **Filas retiradas en la v2.0.0** (ADR-220 §7): `custom invalid regex throws and is discarded` (caso 8, reemplazada por las del caso 47), `custom catastrophic regex times out and is discarded` (caso 9, reemplazada por las del caso 43), `100 custom patterns complete within perf budget` (caso 13, reemplazada por el arnés de 10/50/200 formatos), `custom pattern named email uses custom path` y `custom pattern named email does not get the Q search` (ya no hay patrones del usuario con id libre). `a custom pattern is subject to the run guard too` pasa a llamarse `a user format is subject to the run guard too`. Los tests con esos nombres se borran o se renombran en el mismo commit que retira la API (§15 ítem 25).

> **Filas `perf opt-in`.** Las filas cuyo archivo es un script de `tests/perf/` y cuyo tipo es `perf opt-in` describen **qué tiene que cubrir el arnés**; no son tests de Vitest ni identificadores de Playwright, así que su texto no se exige como nombre literal. Esos arneses se corren a mano (`tests/perf/README.md`), no forman parte de `pnpm test` y no son gate. Las demás filas sí son nombres exactos de test.

---

## 15. Checklist de implementación

- [ ] 1. Crear paquete `packages/anonymization-core/regex-engine/`.
- [ ] 2. Definir `types.ts` con `RegexPattern`, `RegexEngineInput`, `RegexEngineOutput` (`RegexEngineConfig` se retiró en la v2.0.0, ítem 25).
- [ ] 3. Definir `errors.ts` con `RegexInvalidPatternError`.
- [ ] 4. Implementar `DEFAULT_PATTERNS_AR` en `patterns/default-ar.ts` con todos los patrones y sus `checksum`/`normalizer`/`maskFormat`.
- [ ] 5. Implementar `regex.engine.ts` respetando `IEngine` y la firma pública de §6.
- [ ] 6. Implementar `init` (compilar al cargar los patrones del catálogo y los formatos de `ctx.config.detection`, §6).
- [ ] 7. Implementar `process` recorriendo páginas, aplicando patrones, mapeando matches a `bbox` vía `Word` positions, emitiendo `ENTITY_FOUND` por match, `REGEX_FINISHED` al final.
- [ ] 8. Implementar priorización de match más largo en overlap (caso 10).
- [x] 9. ~~Implementar timeout por patrón custom (1000 ms).~~ Retirado en la v2.0.0 (ADR-220 §7, ítem 25).
- [x] 10. ~~Implementar `addPattern`/`removePattern`.~~ Retirado en la v2.0.0 (ADR-220 §7, ítem 25).
- [x] 10b. (Hito 10.7, PR 2 — ADR-061 §1/§2 y su errata) Implementar `findLiteral`: matcheo sobre secuencias de `Word` contiguas **y de la misma línea**, `Occurrence` con `source: Manual` y bbox por `mapSpanToWords`. **Sin emitir `REGEX_FINISHED` y sin tocar el registro de patrones.** Valor ausente o vacío → `occurrenceCount: 0` sin eventos ni error. Las dos primitivas —`sharesVerticalBand` y `normalizeForComparison`— se **importan de `@anonly/shared`** (§4, `Contracts.md` §6); reimplementarlas acá es exactamente lo que la errata de ADR-061 §2 vino a impedir, y el PR de `shared` que las declara (Hito 10.7 PR 1c) es precondición de éste. Dos tests son parte del entregable, no un extra: que `"J. Pérez"` **no** matchea `"José Pérez"`, y que un valor cuyas palabras caen en **líneas distintas** tampoco (§13 caso 16). Los casos 14-19 de §13 y sus filas de §14 entran completos en este PR.
- [x] 10c. (Hito 10.7, PR 3c — ADR-061 §8 errata) Extraer el matcheo de `findLiteral` a una función interna **por página** (`collectPageTextMatches(page, queryTokens): TextMatch[]`) y construir las **dos** entradas encima: `searchText(input)` la recorre y devuelve; `findLiteral(input, ctx)` la recorre, mapea cada `TextMatch` a `Occurrence` y emite. **Por página y no por documento a propósito**: `findLiteral` conserva así su chequeo de `abortSignal` entre páginas, que un núcleo por documento habría borrado en silencio. `searchText` es **sincrónica, sin `EngineContext`, sin emitir y sin loguear la query** (§6, §12). `findLiteral` **no cambia de firma** —`Promise<RegexEngineOutput>`, contrato ya mergeado (R-2)— ni de comportamiento observable: los tests de §14 que ya existen son la no regresión. Exportar `RegexSearchInput` desde `index.ts`. Casos 20-24 de §13 y seis filas de §14.
- [x] 10d. (Hito 10.7, errata de §2 post-aprobación, 2026-08-15) `stripEdgePunctuation`: recorta puntuación de **borde** (`^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$`) de cada `Word.text` normalizado y de cada token del `value`/`query` en `slideWordWindowMatches`/`tokenizeLiteralValue`, sin tocarla en `normalizeForComparison` de `@anonly/shared` (queda local a `regex-engine`, no es una primitiva de línea/normalización compartida — ver Validación). Corrige el gap por el que `searchText`/`findLiteral` no encontraban ocurrencias cuyo `Word` viene pegado a puntuación por el whitespace-split de `pdf-engine`/`ocr-engine` (ADR-020 §1). Caso 25 de §13, cuatro filas de §14.
- [ ] 11. Implementar `dispose` (limpia lista de patrones, sin recursos externos que liberar).
- [ ] 12. Escribir `contract.test.ts` con todos los tests contractuales.
- [ ] 13. Escribir `unit.test.ts` con cobertura ≥ 85%.
- [ ] 14. Escribir `edge.test.ts` con todos los casos límite.
- [ ] 15. Escribir `snapshot.test.ts` con occurrences de `text-10p.pdf`.
- [ ] 16. Ejecutar `pnpm lint && pnpm typecheck && pnpm test` verde.
- [ ] 17. Verificar que `index.ts` exporta solo lo de §6: `RegexEngine`, sus tipos, `DEFAULT_PATTERNS_AR`, `BASE_CATALOG`, `getCatalog`, `validateFormat`, `testFormat`, `compareFormat` y los errores.
- [ ] 18. Verificar imports sin dependencias prohibidas.
- [x] 19. (Hito 10.8 — ADR-066 §6) `mapSpanToWords`: propagar `bbox.rotation` a la `Occurrence`, solo si **todas** las palabras del match coinciden en el ángulo; si discrepan, el campo queda ausente (§10). **No** tocar la geometría de la unión (`x`/`y`/`width`/`height`) ni el `wordSpan`. Cuatro filas nuevas en §14.
- [x] 20. (Hito 10.9, PR 5 — ADR-074 §2/§3) `mapSpanToWords`: partir las `Word` del match en corridas de la misma línea con `sharesVerticalBand` de `@anonly/shared` (§4, `Contracts.md` §6 — **importada, no reimplementada**, mismo criterio que la errata de ADR-061 §2) y emitir un rectángulo por corrida en `Occurrence.fragments`. Con una sola corrida, **no emitir el campo**. Con `rotation` presente en alguna palabra, tampoco. **No** tocar `bbox` (sigue siendo la envolvente), ni `wordSpan`, ni la propagación de `rotation` del item 19. El PR de `shared` que declara el campo (Hito 10.9 PR 4) es precondición. Caso 26 de §13, cinco filas de §14.
- [x] 21. (Hito 10.9, PR 13 — ADR-075 §1/§2) Dos cambios en la tabla de patrones, en el mismo PR porque son el mismo archivo: **(a)** `date-textual-ar` con su `normalizeTextualDate` (→ `DD/MM/YYYY`, el mismo `normalizedValue` que la fecha numérica) y `checksum: validateDateRange`; **(b)** la guarda de corrida de §6, aplicada a todo match de `process` incluidos los custom, calculada sobre `Page.text` alrededor del span. **No** tocar los `\b` de ADR-022, los checksums, ni la prioridad de match más largo del caso 10. Casos 27-28 de §13, once filas de §14.
- [x] 22. (Hito 11, ADR-181) Especializar solo el objeto del email default con el escáner lineal por `@` descrito en el ADR. Conservar la expresión como oráculo de tests, la ruta `runPattern`/presupuesto de todo custom, el `RawMatch` y todos los filtros/eventos posteriores. Añadir diferencial exacto de spans/valores, contrato de salida y casos límite de §14; repetir el banco opt-in y R1/R2 reales antes de cerrar el punto.
- [x] 23. (1.0.x, Confianza — **ADR-211**) Segunda búsqueda del email default para la forma con `Q` del caso 35: solo sobre palabras de OCR, forma estricta en minúsculas, hasta dos tramos «nombre. », descarte ante un email con `@` superpuesto, `value` como se leyó y `normalizedValue` restituido, costo lineal anclado en cada `Q`, y sin tocar la búsqueda de ADR-181 ni los patrones custom. Los ocho tests de §14 con sus nombres exactos (el de peores casos vive en `tests/perf` y va en su propio commit). Cobertura del módulo ≥ 85 %.
- [ ] 24. (1.0.x, cierre de Confianza — **ADR-217**) Patrón `address-keyword-ar` del caso 36 en la tabla de defaults: palabra clave de vía dentro del match o de domicilio en lookbehind, nombre perezoso de una a seis palabras con la regla de mayúscula inicial, altura con la forma del caso 34 de `NER_Engine.md`, `normalizeEntityValue` de `@anonly/shared` como normalizador y `maskFormat` de ADR-012. Sin tocar los demás patrones, la guarda de corrida ni la prioridad del match más largo. Los trece tests de §14 con sus nombres exactos (el de peores casos vive en `tests/perf` y va en su propio commit). Si `snapshot.test.ts` cambia, se reporta qué ocurrencias entran antes de actualizarlo. Cobertura del módulo ≥ 85 %.

- [x] 25. (1.1, frente F1 — **ADR-220**, ADR-221 §2) **Generador.**
    - Compilar `FormatDefinition` a autómata (Thompson), con `FORMAT_MAX_STATES`.
    - Recorrido más a la izquierda y más largo, con bordes y contexto integrados.
    - `validateFormat`, `testFormat` y `compareFormat`: forma canónica, producto de autómatas y ejemplos contra los `control`.
    - `BASE_CATALOG` en `patterns/catalog.ts`, con la `CatalogFormatInfo` de cada patrón de «Catálogo», en el orden de `DEFAULT_PATTERNS_AR` (que no cambia), y las definiciones `structure` de «Definiciones equivalentes». Es solo dato: lo que corre de base no cambia. Y `getCatalog`.
    - **Cableado mínimo de los formatos del generador:**
      - `init` compila los de `ctx.config.detection.userFormats` con `enabled: true` y descarta con `REGEX_INVALID_PATTERN` y `warn` los que no pasan `validateFormat` (§6, «Qué corre», paso 3, sin `skippedFormats`).
      - `process` los corre después de los patrones base, que siguen siendo los de `DEFAULT_PATTERNS_AR`, todos y en su orden. Usa la resolución de solapamientos de siempre (caso 10: largo, `startIndex` y orden de la lista, sin el criterio de origen).
      - Su `Occurrence` lleva `entityType`, `normalizedValue`, `maskFormat`, `formatId` y `formatOrigin: "user"`, como dice §6.
    - Retirar `RegexEngineConfig`, `addPattern`, `removePattern`, `runCustomPatternWithBudget` y `CUSTOM_PATTERN_BUDGET_MS`, con sus tests (filas retiradas de §14).
    - Sin librerías nuevas (R-12).
    - Casos 40 a 45, 47 sin `skippedFormats`, y 49. El test de `getCatalog`.
    - Los arneses opt-in del caso 43 y de 10/50/200 formatos van en su propio commit.
    - Cobertura del módulo ≥ 85 %.
- [x] 26. (1.1, frente F2 — **ADR-221**, ADR-223 §2) **Catálogo.**
    - `init` arma la lista entera que corre (§6): base sin los apagados ni los reemplazados por una copia válida, después las referencias y después los formatos. Una copia inválida no reemplaza al original.
    - Casos 37 a 39, 50 y 51. La parte del caso 50 sobre la línea de base de calidad vive en `tests/quality` y va en su propio commit.
    - Si `snapshot.test.ts` cambia por algo más que `formatId` y `formatOrigin`, se para y se reporta.
- [x] 27. (1.1, frente F2 — **ADR-222**) **Colisiones.** `formatId` y `formatOrigin` en cada `Occurrence` de los formatos base y de las referencias (los del generador los llevan desde el ítem 25), y la resolución de solapamientos de §6 (origen en el orden y `emitirAmbos`). Casos 46 y 52. Con el origen en el orden, el test del caso 40 vuelve a los literales del spec: en F1 usa otros largos, porque `"20 12345678"` empata con `phone-mobile-ar` y `digit 8..8` con `dni-ar`, y con la resolución de siempre gana el base.
- [x] 28. (1.1, frente F2 — **ADR-220 §6**) **Fallos.** Fallo por página (solo formatos del generador) y por definición: saltear el formato, `warn` sin texto (§11) y `REGEX_FINISHED.skippedFormats`, armado en `process` como dice §6 (ausente si no hay). El caso 47 completo, con su `skippedFormats`, y el 48.
- [x] 29. (1.2 — **ADR-245 §4**) `process` y `findLiteral` recorren `hiddenLayer.text` por separado, mapean contra `hiddenLayer.words` y marcan `fromHiddenLayer`; `searchText` no cambia. El campo de `Occurrence` en `@anonly/shared` es precondición. Casos 53-57 de §13 y sus filas de §14.
- [x] 30. (1.3.2 — **ADR-275**) Guarda de contexto en `src/context-guard.ts`, formas nuevas y tres formatos. Casos 58 a 61.

> **Estado Hito 4**: items 1–18 implementados, incluyendo el comportamiento funcional de cancelación
> cooperativa (chequeo de `abortSignal` entre páginas) y de timeout por patrón custom (1000 ms).
> **Pendiente**: los archivos de test dedicados `cancel.test.ts` (SLA < 50 ms) y `perf.test.ts` (100
> patrones custom) de la tabla §14 quedan diferidos a Hito 11 — mismo tratamiento que
> `stress.test.ts`/`cancel.test.ts` del PDF Engine (`core/PDF_Engine.md` §14, `roadmap/MVP.md` §4
> Hito 2).

---

## Patrones default (especificación exacta)

### Catálogo (ADR-221 §2, ADR-220 §4)

| Id | Nombre en la interfaz | País | Clase |
|---|---|---|---|
| `dni-ar` | DNI | AR | `structure` |
| `dni-label-ar` | DNI con rótulo | AR | `control`: rótulo delante |
| `cuit-ar` | CUIT/CUIL | AR | `control`: dígito verificador |
| `phone-mobile-ar` | Celular | AR | `control`: ver la nota |
| `phone-landline-ar` | Teléfono fijo | AR | `structure` |
| `phone-paren-ar` | Teléfono con paréntesis | AR | `control`: característica entre paréntesis |
| `email` | Email | universal | `control`: escáner de ADR-181 y búsqueda de ADR-211 |
| `iban` | IBAN | universal | `control`: ISO 13616 |
| `credit-card` | Tarjeta | universal | `control`: Luhn |
| `date-ar` | Fecha | universal | `control`: rango de día y mes |
| `date-textual-ar` | Fecha en texto | universal | `control`: lista de meses |
| `license-ar` | Matrícula profesional | AR | `control`: ver la nota |
| `plate-vieja-ar` | Patente (formato anterior) | AR | `structure` |
| `plate-mercosur-ar` | Patente Mercosur | AR | `structure` |
| `plate-mercosur-moto-ar` | Patente Mercosur de moto | AR | `structure` |
| `caratula-ar` | Carátula (Apellido, Nombre) | universal | `control`: léxico de nombres |
| `caratula-mayusculas-ar` | Carátula en mayúsculas | universal | `control`: léxico de nombres |
| `address-keyword-ar` | Dirección con palabra clave | universal | `control`: palabras de vía |

El orden de la tabla es el orden en que corren.

> **Celular y matrícula pasan a `control`** al escribir este spec (2026-10-19), por la regla de ADR-220 §4: «si un formato muestra una diferencia que no se puede eliminar, pasa a `control` y se informa». ADR-220 los contaba entre los siete de pura forma, pero el generador no los puede expresar:
>
> - **`phone-mobile-ar`** necesita nueve variantes (tres prefijos por tres ramas), contra `FORMAT_MAX_VARIANTS = 8`. Además tiene un `\b` en el medio, entre el `9` opcional y el número.
> - **`license-ar`** mezcla una alternativa anclada en «Matrícula Profesional» (un contexto) con dos que no lo están, y el contexto es del formato entero, no de una variante.
>
> Quien necesite otra forma de celular o de matrícula la crea como formato propio bajo ese tipo. Quedan cinco formatos `structure`.

### Definiciones equivalentes de los formatos `structure` (ADR-220 §4)

Son las `CatalogFormatInfo.definition` que el generador abre para editar. El caso 50 aserta que dan los mismos tramos que su `RegExp`.

| Id | Piezas de su única variante |
|---|---|
| `dni-ar` | `digit 1..2`, `separator ["."]` opcional, `digit 3..3`, `separator ["."]` opcional, `digit 3..3` |
| `phone-landline-ar` | `text "0"`, `digit 1..4`, `separator [" ", "-"]` opcional, `digit 3..4`, `separator [" ", "-"]` opcional, `digit 4..4` |
| `plate-vieja-ar` | `upper 3..3`, `separator [" ", "-"]` opcional, `digit 3..3` |
| `plate-mercosur-ar` | `upper 2..2`, `separator [" ", "-"]` opcional, `digit 3..3`, `separator [" ", "-"]` opcional, `upper 2..2` |
| `plate-mercosur-moto-ar` | `upper 1..1`, `separator [" ", "-"]` opcional, `digit 3..3`, `separator [" ", "-"]` opcional, `upper 3..3` |

- Las cinco tienen una sola variante y ningún contexto.
- Su `entityType` y su `name` son los de la tabla anterior.
- Su `id` es `fmt:base:<id del patrón>`, y sirve solo como referencia: la definición del catálogo nunca entra en `userFormats`. Al editarla, la aplicación crea la copia con un id `fmt:<uuid>` nuevo y `basedOn` igual al id del patrón.
- `upper` es `\p{Lu}`, y el patrón dice `[A-Z]`. La diferencia, una mayúscula no ASCII, no aparece en el corpus. Si un caso real la mostrara, ese formato pasa a `control` por la misma regla.
- **El borde tampoco es el mismo.** El generador corta en «letra o dígito» (`[\p{L}\p{N}]`, §6). El `\b` del `RegExp`, sin flag `u`, corta en `[A-Za-z0-9_]`. Después de la guarda de corrida quedan dos diferencias, y ninguna aparece en el corpus:
  - un dato pegado a `_`: la copia lo emite y el original no. Por ejemplo, `"_12345678"` con `dni-ar`;
  - un dato con letras pegado a una letra no ASCII: el original lo emite y la copia no. Por ejemplo, `"ÑABC 123"` con `plate-vieja-ar`. Un dato sin letras pegado a una letra lo descarta la guarda en los dos casos.

  El caso 50 las fija, y si un caso real mostrara una, ese formato pasa a `control` por la misma regla.

Los patrones exactos viven en `patterns/default-ar.ts` y son parte del contrato público. Resumen:

| Tipo | Pattern (resumen) | Checksum | Normalizer |
|---|---|---|---|
| DNI (AR) | `\b\d{1,2}\.?\d{3}\.?\d{3}\b` | – | strip dots → "34567891" |
| CUIT/CUIL (AR) | `\b\d{2}-?\d{8}-?\d\b` | algoritmo módulo 11 | strip dashes → "20123456789" |
| Phone (AR mobile) | `(?:\+?54[\s-]?)?(?:9[\s-]?)?\b(?:\d{2}[\s-]?\d{4}[\s-]?\d{4}\|\d{3}[\s-]?\d{3}[\s-]?\d{4}\|\d{4}[\s-]?\d{2}[\s-]?\d{4})\b` | – | strip no-digit → "541112345678" |
| Phone (AR landline) | `\b0\d{1,4}[\s-]?\d{3,4}[\s-]?\d{4}\b` | – | strip no-digit |
| Email | `\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b` | – | lowercase |
| Email leído con `Q` (solo palabras de OCR, ADR-211) | `\b(?:[a-z0-9._%+-]*[a-z0-9]\. ){0,2}[a-z0-9._%+-]*[a-z0-9]Q[a-z0-9][a-z0-9.-]*\.[a-z]{2,}\b` | todas las `Word` del span con `source: "ocr"`; sin superposición con un email con `@` | quita el espacio de «punto, espacio», `Q` → `@`, lowercase |
| IBAN | `\b[A-Z]{2}\d{2}(?:\s?[A-Z0-9]){10,30}\b` | ISO 13616 check | uppercase, strip spaces |
| CreditCard | `\b(?:\d[ -]*?){13,19}\b` | Luhn | strip non-digit |
| Date (AR) | `\b\d{1,2}[/-]\d{1,2}[/-]\d{2,4}\b` | validación rango (día 1-31, mes 1-12) | normaliza a "DD/MM/YYYY" |
| Date (AR, en texto) | `\b(\d{1,2})\s*[°º]?\s+de\s+(enero\|febrero\|marzo\|abril\|mayo\|junio\|julio\|agosto\|septiembre\|setiembre\|octubre\|noviembre\|diciembre)\s+del?\s+(\d{4})\b` con flags `gi` | misma validación de rango | normaliza a "DD/MM/YYYY" — **el mismo `normalizedValue` que la fila anterior**, que es lo que las agrupa |
| License (AR) | `(?<=[Mm]atr[íi]cula\s+[Pp]rofesional\s*:?\s*)\d{3,8}\b\|\bM\.?[NP]\.?[\s-]*\d{1,3}(?:\.\d{3})+\b\|\bM\.?[NP]\.?[\s-]*\d{3,8}(?:-\d)?\b` con flags `gu` (matrícula profesional; tres alternativas — número pelado anclado en la etiqueta, número con separador de miles, número plano) | – | uppercase, strip dashes |
| Plate (AR vieja) | `\b[A-Z]{3}[\s-]?\d{3}\b` | – | uppercase, strip spaces |
| Plate (AR Mercosur) | `\b[A-Z]{2}[\s-]?\d{3}[\s-]?[A-Z]{2}\b` | – | uppercase, strip spaces |
| Plate (AR Mercosur moto) | `\b[A-Z][\s-]?\d{3}[\s-]?[A-Z]{3}\b` | – | uppercase, strip spaces |
| Persona (carátula AR) | `\b(\p{Lu}\p{Ll}+),\s+(\p{Lu}\p{Ll}+)\b` con flag `u` | **el primer nombre de pila está en `GENDER_LEXICON`** (ADR-091) | **invierte** a `"Nombre(s) Apellido"` + `normalizeForComparison` — es lo que la agrupa con el nombre del cuerpo |
| Dirección con palabra clave (AR, ADR-217) | palabra de vía (`calle`, `avenida`, `pasaje`, `boulevard`, `diagonal`, `av.`, `avda.`, `pje.`, `bv.`) dentro del match, o palabra de domicilio (`domicilio … en`, `domiciliado/a en`, `sito/a en`) en lookbehind; nombre perezoso de 1 a 6 palabras con mayúscula inicial, número o conector; altura con la forma del caso 34 de `NER_Engine.md`. Piezas exactas en §13 caso 36 | – | `normalizeEntityValue` de `@anonly/shared`, la misma que usa NER |

La implementación debe respetar estos patrones y checksums. Cualquier cambio requiere ADR nuevo.

**Los dieciocho patrones pasan además por la guarda de corrida de §6** (ADR-075 §2): un match sin letras
cuya corrida alfanumérica sí las tiene no se emite. La guarda no está en ningún `pattern` de la
tabla porque no es una propiedad de los patrones sino del **contexto** del match, y por eso alcanza
también a los formatos del generador (ADR-220 §2). En la práctica solo alcanza a los seis tipos puramente
numéricos (§6): License, Plate (las tres variantes), IBAN y la dirección con palabra clave llevan letras en el match, así que la
guarda no los mira nunca.

### Patrones de ADR-275

Reemplazan las filas CUIT, Date, Date en texto, License y Persona (carátula) de la tabla, y agregan tres formatos. Es el código del
ensayo, comprobado con los casos 60 y 61; los nombres de las constantes son libres.

```js
const M="enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|setiembre|octubre|noviembre|diciembre";
const ac=w=>[...w].map(c=>c.toUpperCase()===c?c:`[${c}${c.toUpperCase()}]`).join("");
const alt=a=>a.map(ac).join("|");
const W=String.raw`\p{Lu}[\p{L}'’]{1,30}`;
const NOLEAD=`(?!(?:${alt(["autos","causa","expediente","caratulado","caratulada","caratulados","caratuladas","firmado","firmada","firma","perito","suscribe","suscriben","que","los","el","contra","juicio","demanda"])})(?!\\p{L}))`;
const NOROLE=`(?!(?:${alt(["abogado","abogada","juez","jueza","fiscal","perito","secretario","secretaria","defensor","defensora","escribano","escribana","doctor","doctora","dni","cuit","cuil","argentino","argentina","contra","sobre"])})(?!\\p{L}))`;
const GIVEN=`${NOROLE}${W}`;
const SUR=`${NOLEAD}${W}(?:[ \\t]{1,3}${NOLEAD}${W}){0,2}`; // cada palabra, no solo la primera
const OTROS=`(?:\\s{1,3}[Yy]\\s{1,3}[Oo][Tt][Rr][OoAa][Ss]?)?`;
const LBL=`(?<=(?:[Cc]aratulad[oa]s?|[Aa]utos|[Cc]ausa|[Ee]xpediente|[Ff]irmad[oa]|[Ff]irma|[Pp]erito|[Ss]uscriben?)\\s{0,3}[:,]?\\s{0,3}(?:a\\s{1,3})?)`;
const S=String.raw`(?<![\p{L}\p{N}])`;
export const R={
 dniLabel:new RegExp(`(?<=${S}(?:[Dd]\\.?\\s?[Nn]\\.?\\s?[Ii]\\.?|${alt(["documento"])}|[Ll]\\.?[EeCc]\\.?)\\s{0,3}(?:[Nn][°ºRr][Oo]?\\.?)?\\s{0,3}:?\\s{0,3})\\d{1,2}[. ]{1,2}\\d{3}[. ]{1,2}\\d{3}(?![\\d]|[.,]\\d)`,"gu"),
 cuit:/\b\d{2}[- ]?(?:\d{8}|\d{2}\.\d{3}\.\d{3})[- ]?\d\b/g,
 phoneParen:/\(0?\d{2,4}\)[ -]?(?:15[ -]?)?\d{2,4}[ -]?\d{4}\b/g,
 date:/\b(?:\d{1,2}[/-]\d{1,2}[/-]\d{2,4}|(?<![\d.])\d{1,2}\.\d{1,2}\.(?:19|20)\d{2}(?!\.?\d))\b/g,
 dateText:new RegExp(`\\b\\d{1,2}\\s{0,3}(?:[°º]|[Ee]?[Rr][Oo]|[Ee][Rr])?\\s{1,3}(?:d[ií]as?\\s{1,3}del\\s{1,3}mes\\s{1,3})?de\\s{1,3}(?:${M})\\s{1,3}(?:del?\\s{1,3}(?:a[ñn]o\\s{1,3})?)\\d{4}\\b`,"gi"),
 lic:new RegExp([String.raw`(?<=${S}[Mm]atr[íi]cula(?:\s{1,3}[Pp]rofesional)?\s{0,3}(?:[Nn][°º]|[Nn]ro\.?)?\s{0,3}:?\s{0,3})\d{1,3}(?:\.\d{3})+\b`,String.raw`(?<=${S}[Mm]atr[íi]cula(?:\s{1,3}[Pp]rofesional)?\s{0,3}(?:[Nn][°º]|[Nn]ro\.?)?\s{0,3}:?\s{0,3})\d{3,8}\b`,String.raw`${S}Mat\.\s{0,3}(?:[Nn][°º]\s{0,3})?\d{3,8}\b`,String.raw`\bM\.?[NP]\.?[\s-]{0,5}(?:[Nn][°º]\.?\s{0,3})?(?:\d{1,3}(?:\.\d{3})+|\d{3,8}(?:-\d)?)\b`,String.raw`${S}(?:T[°º]|[Tt]omo|TOMO)\s{0,3}\d{1,4}\s{0,3}[,-]?\s{0,3}(?:F[°º]|[Ff]olio|FOLIO)\s{0,3}\d{1,4}\b`].join("|"),"gu"),
 car:new RegExp(`${S}${SUR},(?:\\s{1,3}${GIVEN}){1,3}(?=${OTROS}\\s{1,3}(?:[cs]\\/|[CS8$]\\/))|${LBL}${SUR},\\s{1,3}${GIVEN}(?!\\p{L})`,"gu"),
 carMay:new RegExp(`${S}${NOLEAD}\\p{Lu}{2,}(?:[ \\t]{1,3}\\p{Lu}{2,}){1,3}(?=${OTROS}\\s{1,3}(?:[cs]\\/|[CS]\\/))`,"gu"),
};
```

`dniLabel` es `dni-label-ar`, `cuit` es `cuit-ar`, `phoneParen` es `phone-paren-ar`, `date` es `date-ar`, `dateText` es `date-textual-ar`,
`lic` es `license-ar`, `car` es `caratula-ar` y `carMay` es `caratula-mayusculas-ar`.

- **`NOLEAD`** se aplica a cada palabra del apellido, salvo `los` y `el`, que solo se excluyen en la primera («DE LOS SANTOS, JUAN C/» sale entero), y en `caratula-mayusculas-ar` a cada palabra. A su lista se suman `en`, `por`, `se`, `visto`, `vistos`, `señor`, `señora`, `sr`, `sra`, `dr`, `dra`, `doctor`, `doctora`, `juez` y `jueza`.
- **Normalizadores**: `cuit-ar`, `dni-label-ar` y `phone-paren-ar` dejan solo los dígitos. `date-ar` acepta también el punto. `license-ar` suma quitar los espacios.
- **`caratula-mayusculas-ar`**: las palabras anteriores a la primera que está en `GENDER_LEXICON` pasan al final, en su orden («gomez ana maria» → «ana maria gomez»; «ana maria gomez» queda igual). Después, la primera del resultado tiene que estar en el léxico. No emite si alguna palabra es de una organización: `banco`, `provincia`, `municipalidad`, `estado`, `nacion`, `empresa`, `sociedad`, `asociacion`, `cooperativa`, `sindicato`, `obra`, `clinica`, `sanatorio`, `hospital`, `consorcio`, `sa`, `srl`, `sas`.
- **Guarda de corrida** en `dni-label-ar`, `phone-paren-ar` y `license-ar`: mira solo hacia la derecha (ADR-275 §5). «Tel.(011) 4567-8901» y «DNI Nº12 345 678» emiten.
- **Guarda de contexto** (`src/context-guard.ts`): corre junto a `passesRunGuard`, con el id del formato base. Las reglas y las listas son las de ADR-275 §1.

> El patrón "Phone (AR mobile)" fue corregido en la versión 1.0.1 del spec agregando límites de
> palabra (`\b`) en ambos extremos, consistente con los otros patrones de la tabla. Ver
> `adr/ADR-022-Regex-Phone-AR-Word-Boundaries.md` para el detalle del problema (rompía el caso
> límite 3, §13) y la decisión.

> El patrón "Date (AR, en texto)" entró en la versión 1.6.0 del spec: la forma escrita es cómo se
> fecha un escrito judicial argentino —encabezado y pie de firma— y no la cubría ningún patrón, así
> que la fecha del documento se exportaba en claro. Ver
> `adr/ADR-075-Fechas-En-Texto-Y-Tramos-De-Identificadores.md` §1 para las decisiones finas (día
> obligatorio, año de cuatro dígitos, `setiembre`, ordinal, `del`) y por qué el normalizador es la
> mitad importante del patrón.

> El patrón "Phone (AR mobile)" pasó a una alternancia de tres ramas en la versión 1.9.0 del spec: la
> característica telefónica argentina no siempre tiene dos dígitos (CABA sí; La
> Plata/Rosario/Córdoba/Paraná tienen 3; las localidades chicas, 4), así que el patrón de característica
> fija dejaba en claro a cualquier celular que no fuera de CABA. Ver
> `adr/ADR-093-La-Caracteristica-Telefonica-No-Siempre-Tiene-Dos-Digitos.md` §1 para la medición contra
> ocho trampas que descarta simplificar la alternancia a un rango `\d{2,4}`.

> Cuatro filas de la tabla cambian en la versión 1.10.0 del spec, las cuatro por el mismo diagnóstico:
> el patrón cubría la forma canónica del dato, no cómo aparece escrito en un documento. "License (AR)"
> se reescribe con tres alternativas y **la alternativa vieja se retira** —medida contra 11 formas
> reales acertaba una, y conservada junto a las nuevas no aportaba ninguna forma que éstas no cubran,
> solo un falso positivo sobre números de expediente. "Plate (AR vieja)" y "Plate (AR Mercosur)" pasan
> su separador de `\s?` a `[\s-]?` (el guión está en la transcripción, no en la chapa) y se agrega
> "Plate (AR Mercosur moto)", la tercera estructura de patente, sin cobertura hasta ahora. "IBAN" admite
> el espacio interno con el que ISO 13616 recomienda imprimirlo. "Phone (AR landline)" admite un
> separador más adentro del abonado, en el mismo lugar donde "Phone (AR mobile)" ya lo admitía desde la
> versión 1.9.0. Ver `adr/ADR-096-Los-Patrones-Cubren-Como-Se-Escribe-El-Dato.md` para la medición
> completa de cada cambio.

---

## Referencias

- `architecture/06_Pipeline.md` §6 (etapa 4, Regex)
- `03_Data_Model.md` §7 (Occurrence), §16 (DetectionSource)
- `04_Event_System.md` §5 (eventos `ENTITY_FOUND`, `REGEX_FINISHED`)
- `adr/ADR-011-Grouping-First.md` (por qué Regex emite a Grouping, no a UI)
- `adr/ADR-012-Replacement-Modes.md` (maskFormat por tipo)
- `adr/ADR-022-Regex-Phone-AR-Word-Boundaries.md` (corrección del patrón Phone AR mobile, v1.0.1)
- `adr/ADR-211-El-Email-Tolera-La-Arroba-Leida-Como-Q-En-Texto-De-OCR.md` (v1.15.0: segunda búsqueda del email para texto de OCR)
