<!-- CONTEXT: scope=adr | dependencias=roadmap/Plan_1.2.md,roadmap/formatos/OCR_Al_Importar_2026-12-03.md,roadmap/formatos/Texto_Preservado_R3_2026-11-25.md,roadmap/formatos/Texto_Preservado_R4_2026-11-25.md,adr/ADR-065-OCR-Por-Region.md,adr/ADR-117-Una-Ocurrencia-Contenida-No-Aporta-Tinta.md,adr/ADR-244-El-PDF-Con-Texto-Lleva-Solo-El-Texto-Que-Se-Ve.md,core/Contracts.md,core/PDF_Engine.md,core/Regex_Engine.md,core/NER_Engine.md,core/Grouping_Engine.md,core/Orchestrator.md | audiencia=humanos+IA | fase=1.2 -->

# ADR-245 — Un escaneo con capa invisible se lee con OCR al importar

- **Estado**: Aceptado por el mantenedor el 2026-12-03, entero, con §6.
  Pasado a los contratos y los specs el mismo día. Los nombres quedaron
  como los propone §3 a §5. El paso de una página de un estado al otro es
  la función pura `applyHiddenLayerOption` del PDF Engine, y la fusión se
  hace en `finishSession` del Grouping Engine. **Enmendado el 2026-12-11**
  (§1 y §5): la opción viene apagada.
- **Enmendado en la 1.3** (2026-12-24): [ADR-270](ADR-270-Un-Escaneo-Con-Un-Sello-Se-Lee-Con-OCR.md) enmienda §2, §4 y §5.
- **Fecha**: 2026-12-03.
- **Decidido por**: el mantenedor eligió leer esas páginas con OCR al
  importar, detectar con la capa y con el OCR a la vez, y que sea una
  opción que viene prendida (enmendado el 2026-12-11: viene apagada, §1).
  El planificador propone cómo (§2 a §7).
- **Origen**: el hallazgo de `Plan_1.2.md` §6.4, que pasa desde la 1.0, y
  las mediciones de §8.10 y §8.11.
- **Enmienda**: ADR-244 §4, en cómo se reconoce la página y en qué texto
  lleva en el PDF con texto (§6).

## Contexto

Muchos escáneres y apps de celular le agregan a la foto una capa de texto
invisible, leída por su propio OCR. El PDF Engine la toma como texto nativo,
porque lo es: la página tiene palabras, así que `requiresOCR` es `false` y la
app nunca la lee con su OCR. **Los detectores buscan datos en esa capa, no
en lo que muestra la foto.**

Si la capa está bien, no pasa nada. Si está mal, o es de otro documento, los
datos de la foto quedan sin detectar y salen **destapados**, también en el
PDF imagen. Lo midieron las rondas 3 y 4 del spike del texto preservado,
con 40 páginas sintéticas y 677 datos plantados:

| La app lee | Capa buena | Capa con 5 % de letras mal | Con 15 % | Capa falsa |
|---|---|---|---|---|
| La capa (como hoy) | 100 % | 77,7 % | 44,9 % | 3,8 % |
| El OCR de la imagen | 93,1 % | 93,1 % | 93,1 % | 93,1 % |
| Las dos juntas | 100 % | 98,1 % | 94,1 % | 92,6 % |

- El OCR solo pierde correos: lee mal la `@` en 45 de 107. Con las dos
  juntas, la capa los recupera.
- Leer las dos juntas, con una capa falsa, tapa el 4,55 % de la hoja donde
  no hay dato, contra el 1,83 % del OCR solo. Tapar de más no expone nada.

La medición de `formatos/OCR_Al_Importar_2026-12-03.md` (`Plan_1.2.md`
§8.11) midió cómo reconocer esas páginas al importar y cómo agrupar las
detecciones de dos fuentes.

## Decisión

### 1. Qué hace la app

Al importar, una página que es un escaneo con capa invisible **pasa por el
OCR de la app, como un escaneo sin capa**. Los detectores buscan datos en
las dos fuentes: en el OCR y en la capa.

> **Enmienda del 2026-12-11, decisión del mantenedor.** La opción **viene
> apagada**. Quien la quiera la prende en Configuración, donde se llama
> «Leer también la imagen de los escaneos que ya traen texto» y explica el
> riesgo y el costo sin nombrar el OCR (ADR-247 §6).
>
> El motivo es que la mayoría de los usuarios no tiene escaneos con una capa
> mala, y el costo de 0,6 a 1,7 s por página se pagaría en todos. El
> mantenedor acepta el riesgo que pesaba en la alternativa descartada
> «Opción apagada por defecto»: con la opción apagada, un dato que la capa
> leyó mal sale destapado, también en el PDF imagen, como hasta la 1.1. Lo
> mitigan los avisos de §7, que con la opción apagada se ven en cada
> documento que tiene esas páginas.
>
> Lo que sigue en esta sección vale igual, con la opción en la posición que
> el usuario elija.

- **Es una opción.** Desde la enmienda de arriba viene apagada. Quien
  procesa escaneos de una fuente poco confiable la prende en la
  configuración.
- **Con la opción apagada**, la página se analiza como hoy, solo con la
  capa, y la app avisa cuántas páginas se analizaron así (§7).
- **Cuesta lo mismo que un escaneo sin capa**: de 0,6 a 1,7 s por página
  en la app, según el documento y el equipo (`Version_1.0.md` y
  `mediciones/ocr/Costo_RC_Aislado_2026-10-10.md`). Es al importar; el
  export no cambia.

### 2. Cómo se reconoce la página

El PDF Engine ya recorre la lista de operaciones de cada página y ya calcula
el rectángulo de cada imagen. En esa misma pasada mira también cómo está
escrito el texto. **Una página es un escaneo con capa invisible si se
cumplen las dos cosas:**

1. una imagen cubre al menos el **60 %** de la página;
2. al menos un carácter de su texto nativo no se ve por cómo está escrito:
   - en modo de dibujo invisible (`Tr 3`) o de solo recorte (`Tr 7`);
   - con opacidad de relleno 0, o de trazo 0 si el modo es de trazo;
   - o dibujado antes de una imagen que cubre al menos el 50 % de la página
     y tapa el punto donde empieza.

**Lo medido** (`Plan_1.2.md` §8.11):

- Caen todas las páginas con capa de las rondas 2 y 3 (170 de 170) y todas
  las armadas con la capa escrita de otras formas: `Tr 3`, `Tr 7`, opacidad
  0, texto debajo de la imagen, capa en media página, e imagen al 60, 70 y
  79 % (160 de 160).
- No cae ninguna página nativa del corpus (0 de 221), ni un fondo a página
  completa con texto visible, ni una foto grande con texto visible, ni un
  escaneo sin capa con un sello tipeado (0 de 120).
- Caen 8 de 12 páginas nativas con una palabra escondida a propósito sobre
  una imagen. Está bien que caigan: hay texto que no se ve sobre una imagen.
- Cuesta 0,14 ms por página, sobre una lista de operaciones que el motor ya
  pide.
- **Por qué con el 60 %**: con el 80 % no caían las páginas con la imagen al
  60-79 %, y con el 60 % no cae ninguna página de más, porque la regla
  también pide texto que no se ve. Por debajo del 60 % no se midió.
- **Por qué no la prueba de visibilidad** (la que dibuja la página dos
  veces): da lo mismo en todo lo medido, no ve una palabra escondida sobre
  texto visible, y cuesta 350 ms por página. Al importar, además, no hay un
  dibujo de la página donde correrla.

**Lo que no se reconoce, y sigue como hoy** (la capa es la única fuente de
la detección en esa página):

- **El texto blanco escrito encima de la foto.** No está escondido por cómo
  está escrito, y declararlo escondido haría caer las páginas de fondo
  oscuro con letras blancas. Ninguna regla medida lo cierra.
- **Una imagen que cubre menos del 60 %**, o una foto partida en tiras.
- **Texto en Type3, con máscaras suaves o con patrones de mosaico**: no se
  probó.

### 3. Qué queda en el modelo

Con la opción prendida, la página va por el camino del OCR de página entera,
como un escaneo sin capa: sale en `textlessPages` y con `requiresOCR: true`.
Sus palabras nativas no se tiran: pasan a un campo propio, que solo leen los
detectores.

- **`Page.words` y `Page.text`** son las del OCR, como en cualquier escaneo.
  Es lo que muestran la vista previa y la lupa, y lo que lleva el PDF con
  texto (§6).
- **La capa** queda en un campo nuevo de `Page`, con sus palabras y su
  texto, que no lee ningún motor salvo los detectores. Nombre propuesto:
  `Page.hiddenLayer?: { readonly words: ReadonlyArray<Word>; readonly text:
  string }`. Presente solo con la opción prendida y en una página de §2.
- **Con la opción apagada**, la página queda como hoy, con la capa en
  `Page.words`, y lleva una marca para el aviso de §7. Nombre propuesto:
  `Page.hiddenLayerInWords?: true`.
- **`DocumentParsed.sourceKind`** cuenta esas páginas como escaneadas con la
  opción prendida, porque lo son.

### 4. La detección con dos fuentes

- **El Regex Engine y el NER Engine** recorren, además de `Page.text`, el
  texto de `Page.hiddenLayer` de cada página que lo tiene. Lo recorren por
  separado: un dato no puede empezar en una fuente y terminar en la otra.
  Marcan esas ocurrencias. Nombre propuesto: `Occurrence.fromHiddenLayer?:
  true`. Su `wordSpan` apunta a las palabras de `hiddenLayer`.
- **El Grouping Engine funde las dos fuentes antes de agrupar.** Una
  ocurrencia de la capa y una del OCR, de la misma página y del mismo tipo,
  que se pisan en al menos el 50 % del área de la más chica, son el mismo
  dato: **queda la del OCR**, con su valor. No importa el orden en que
  llegan: si la de la capa ya entró a un grupo, la del OCR la reemplaza.
- **Por qué queda la del OCR**: con la capa buena da igual (99,7 % del valor
  exacto contra 99,3 %). Con la capa mala, el valor exacto sube del 65,3 al
  93,6 %, y salen menos grupos sin dato, porque el OCR leyó lo que la capa
  tenía mal.
- **Por qué hace falta fundir**: sin fundir, el Grouping descarta solo la
  mayoría de los pares, por la regla de la ocurrencia contenida (ADR-117).
  Pero con la capa buena quedan 197 lugares con dos miembros en el mismo
  grupo, que se pintarían dos veces, y con la capa mala una misma entidad
  se parte en dos grupos (56 y 83 veces). Fundiendo, quedan 0 miembros
  dobles y las entidades partidas de una sola fuente.
- **Una ocurrencia que está solo en la capa se queda**, con el valor de la
  capa. Es como el OCR recupera los correos.
- **Dos ocurrencias de distinto tipo sobre el mismo texto** siguen siendo un
  conflicto, como hoy. Con la capa buena pasan de 2 a 11 en las 40 páginas.

### 5. La opción

- **En el cliente**, es un campo nuevo de las preferencias guardadas
  (`SettingsSlice`), que `settingsToEngineConfig` pasa al Core. **Por la
  enmienda de §1 (2026-12-11), su default es `false`.**
- **En el Core**, es un campo nuevo de `OcrConfig`. Nombre propuesto:
  `readHiddenLayer: boolean`. Su default en `mergeConfig` también pasa a
  `false`, para que el Core y el cliente digan lo mismo.
- **Cambiarla con un documento abierto** se aplica re-analizando, como los
  idiomas del OCR: se suma a `ReanalyzeConfigPatch.ocr`. Sin re-analizar,
  vale para el próximo documento.

### 6. El PDF con texto

**Decidido por el mantenedor el 2026-12-03**: con la opción prendida, esas
páginas llevan en el PDF con texto el texto del OCR, como cualquier escaneo.

- Es el texto de `Page.words`, que sale de la tinta, con las mismas reglas y
  la misma verificación que un escaneo sin capa (ADR-244 §2, §5 y §7).
- **La capa nunca llega al PDF con texto**: está en `Page.hiddenLayer`, que
  el export no lee.
- **Con la opción apagada**, esas páginas salen sin texto, como decidió el
  mantenedor el 2026-11-25 (ADR-244 §4).
- **Enmienda a ADR-244 §4**: la página se reconoce con la regla de §2, que
  reemplaza a la de la prueba de visibilidad. La decisión de que una página
  con la capa en `Page.words` sale sin texto no cambia.

### 7. Los avisos

- **Con la opción apagada**, la revisión y el diálogo de exportar avisan
  cuántas páginas se analizaron con el texto del escáner y no con la imagen, y
  que esas páginas salen sin texto en el PDF con texto.
- **Con la opción prendida**, no hace falta aviso: esas páginas son
  escaneos.
- Cómo se ven los avisos lo fija ADR-247 §3 y §5. Desde la enmienda de §1
  son los avisos de lo que viene por defecto: hablan del «texto del
  escáner», no del texto oculto.

## Consecuencias

Cambian, después de que el mantenedor acepte:

- `Contracts.md`: `Page.hiddenLayer`, `Page.hiddenLayerInWords`,
  `Occurrence.fromHiddenLayer`, `OcrConfig.readHiddenLayer` y
  `ReanalyzeConfigPatch.ocr`. Los nombres se fijan en ese pase. Ningún
  código de error nuevo.
- `03_Data_Model.md`: los dos campos de `Page` y sus invariantes.
- `PDF_Engine.md`: la regla de §2 en el recorrido de la lista de
  operaciones; mover la capa a `hiddenLayer` con la opción prendida, y
  `fuseOcrPage`, que la conserva.
- `Regex_Engine.md` y `NER_Engine.md`: recorrer `hiddenLayer` por separado y
  marcar sus ocurrencias.
- `Grouping_Engine.md`: la fusión de §4.
- `Orchestrator.md`: pasar la opción y el re-análisis.
- `ui/React_Client.md`: la preferencia nueva.
- ADR-244 §4, por §6.

La 1.0 tenía este hueco sin saberlo: con la opción prendida, se cierra para
todo escaneo que la regla de §2 reconoce.

## Alternativas consideradas

| Alternativa | Por qué no |
|---|---|
| Seguir detectando solo sobre la capa | Con una capa falsa encuentra el 3,8 % de los datos de la foto, y el resto sale destapado, también en el PDF imagen |
| Detectar solo con el OCR | Pierde los correos que el OCR lee mal: 93,1 % con la capa buena, contra 100 % con las dos |
| Usar la capa solo si coincide con el OCR | Separa bien en páginas limpias, pero con escaneos reales el OCR trae errores propios y el corte se movería. Las dos juntas no necesitan ese corte |
| OCR al exportar, solo para el PDF con texto | No arregla la detección, que es lo que deja datos destapados, y carga el OCR al exportar |
| Siempre, sin opción | El mantenedor prefirió dar la salida a quien procesa escaneos de una fuente confiable |
| Opción apagada por defecto | Casi nadie cambia lo que viene por defecto: el hueco quedaría para casi todos. **Elegida por el mantenedor el 2026-12-11** (enmienda de §1), con ese riesgo aceptado |
| Reconocer la página solo porque una imagen cubre el 80 % | Cae en todo fondo a página completa, toda foto grande y todo escaneo con un sello visible: OCR de más |
| Reconocerla con la prueba de visibilidad | Da lo mismo, no ve una palabra escondida sobre texto visible, cuesta 350 ms por página y al importar no hay dibujo |
| Fundir dejando el valor de la capa | Con la capa mala pierde lo que el OCR leyó bien: 65,3 % del valor exacto contra 93,6 % |
