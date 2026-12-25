<!-- CONTEXT: scope=propuestas-1.3 | dependencias=roadmap/Plan_1.3.md,roadmap/Plan_Deteccion.md,roadmap/mediciones/transversal/Conversor_2026-12-23.md,core/Orchestrator.md,core/OCR_Engine.md,core/Convert_Engine.md,core/Grouping_Engine.md,core/NER_Engine.md,core/Regex_Engine.md | audiencia=humanos+IA | fase=1.3 -->

# Propuestas para el conversor y la detección

**23 de diciembre de 2026 · Propuesta. Nada de esto está implementado.**

Junta en un solo lugar lo que se encontró al revisar el código para dos campañas: hacer más rápido «Convertir archivos» y
mejorar la detección. Cada cambio que se elija sigue su camino normal: medición, ADR si toca un contrato o una regla,
spec y código.

## 1. Resumen

- **Conversor.** Hay diecisiete mejoras candidatas, ordenadas por riesgo (§3). La mayor parte del tiempo de un escaneo se va en
  leer las letras; lo que más promete es leer menos veces y no hacer en fila lo que puede ir a la vez.
- **Detección.** Hay fallas que se corrigen sin cambiar de modelo ni gastar más memoria (§5). Conviene empezar por el
  agrupador, que hoy decide cada detección dudosa apenas llega.
- **El punto de partida del conversor ya está medido** en la Mac de 8 GB con los documentos de la campaña (§2).
- **Las cuatro decisiones de producto** de la detección ya están tomadas (§8).

### Cuánto vale cada afirmación

| Marca | Qué significa |
|---|---|
| **Código** | Se comprobó leyendo el código. Cuánto se gana no está medido |
| **Reproducido** | Se corrió el código del producto con ejemplos inventados y falló así |
| **Hipótesis** | Razonable, sin comprobar |

Los números de línea son del 23 de diciembre y se van a correr.

## 2. Reglas de la campaña del conversor

Decididas por el mantenedor el 23 de diciembre:

1. El punto de partida se mide siempre con los mismos documentos, C1 a C8.
2. No se optimiza nada hasta tener esa base.
3. Después se va por riesgo: bajo, medir; medio, medir; alto, medir.
4. Los números de la PC con Windows no se comparan con los de la Mac.
5. WebGPU queda para la 1.3.2: por ahora no hay dónde probarlo.
6. Los ADR 261 a 269 y la enmienda de ADR-190 se aprobaron el 24 de diciembre.

**Preparar la Mac:** reiniciarla, enchufarla, cerrar el navegador y terminar las descargas. Después, compilar el cliente
con `VITE_E2E=1` y correr `tests/perf/convert-files.spec.ts`. Los pasos están en `tests/perf/README.md`, sección «Convertir archivos».

**El punto de partida ya está medido**, con las lecturas separadas por tipo:
[Conversor · Punto de partida en una Mac de 8 GB](../mediciones/transversal/Conversor_Base_Mac_8GB_2026-12-23.md). Cambia el orden
de §4: ver «Qué cambia en el orden de las mejoras» en ese informe.

## 3. Conversor: qué se puede mejorar

`file-tools` es `packages/anonymization-core/src/file-tools.ts`. Todo lo de esta sección es **Código**, salvo donde se aclara.

### Riesgo bajo

| # | Qué pasa hoy | Cambio | Qué mejora |
|---|---|---|---|
| B1 | Convertir otra vez el mismo escaneo lo vuelve a leer entero | Guardar las palabras leídas mientras el archivo está abierto | **Hecho** ([ADR-267](../../adr/ADR-267-Un-Escaneo-Abierto-Se-Lee-Una-Sola-Vez.md)): la segunda conversión pasó de unos 30 s a menos de 1 |
| B2 | `readScans` cierra los lectores al terminar cada archivo (`file-tools:980`) | Cerrarlos al final de la corrida | **Descartado.** Con cuatro escaneos de 4 hojas: 32,0 y 31,4 s hoy, 30,5 y 31,4 s sin recargar |
| B3 | La primera vez, `pageThumbnail` dibuja la página dos veces: una para conocer su tamaño (`file-tools:334`) | Tomar el tamaño del PDF, y frenar las miniaturas mientras convierte | **Descartado.** Dibujar es el 5 % o menos del trabajo, y la página repetida, una parte chica: décimas de segundo |
| B4 | `drawPage` pide cada dibujo por separado (`file-tools:999`) y cada pedido dibuja la página entera a 220 ppp | Dibujar una vez y recortar todos | **Descartado.** En 110 PDF con texto, el que más tiene lleva 8 dibujos en una página |
| B5 | `exclusive` cierra LibreOffice al terminar cada corrida (`file-tools:586`) | Dejarlo abierto unos segundos | **Descartado** por el mantenedor: la segunda conversión de un Word bajaba de 2,0 a 0,4 s, pero costaba 385 MiB por si acaso. Queda como estaba: se abre una vez por tanda y se cierra al terminarla |
| B6 | Hay hasta cuatro procesos que dibujan, cada uno con su copia del PDF | Usar menos al convertir | **Descartado.** En C2, con dos en vez de cuatro: 30,7 y 30,8 s contra 31,2 y 31,3, y el pico no bajó (1.886 y 1.933 MiB contra 1.700 y 1.903) |

### Riesgo medio

| # | Qué pasa hoy | Cambio | Qué mejora |
|---|---|---|---|
| M1 | Los archivos se leen de a uno (`file-tools:458`). Con diez escaneos de una hoja trabaja un solo lector | Una sola cola de lectura con las hojas de todos | Tandas de escaneos cortos |
| M2 | Las fotos se sacan antes de leer, y el archivo se arma después | Hacer las dos cosas mientras se lee | Hasta cerca del 20 % (ver abajo) |
| M3 | Antes de cada lectura corre la detección del giro | Leer primero y buscar el giro solo si la lectura no es segura | Unos 0,3 s de procesador por hoja, y memoria |
| M4 | Con 8 GB se leen dos hojas a la vez | Probar tres al convertir | Al anonimizar, el paso de dos a tres bajó el OCR de 31,7 a 25,1 s ([medición](../mediciones/ocr/Reconocedores_OCR_Medicion.md)) |
| M5 | La segunda lectura busca texto de costado hacia los dos lados, siempre | Leer hacia el segundo lado solo lo que el primero no resolvió | Menos lecturas chicas |
| M6 | Una hoja girada se rota en color y se pasa a PNG (`ocr-engine/src/worker/kernel.ts:1044`) | Mandarla en grises | Tiempo y memoria en hojas giradas. Puede mover algo del texto |
| M7 | **Hecho** ([ADR-268](../../adr/ADR-268-Una-Foto-No-Se-Gira-Al-Convertir.md)). Una foto se lee en los cuatro ángulos y una vez más, y después va como imagen | No probar los otros ángulos y mantener la segunda lectura. Solo al convertir | C4 a Word, de 140,5 a 73 s. Ver «Sobre M7» |
| M8 | **Hecho** ([ADR-269](../../adr/ADR-269-Un-Al-Reves-Dudoso-Se-Lee-Primero-Derecho.md)). Si el detector dice «al revés», se lee entera así y después derecha | Si lo dice con poca seguridad, leer primero derecha y terminar ahí si se lee bien | 9 % de la lectura en C2, 4 % en C5 y 3 % en C6, con el mismo texto. Ver «Sobre M8» |

**Sobre M7.** La primera idea era separar las fotos antes de leer, solo por el tono: más del 25 % de la hoja oscura. **Se descartó**: con
otros documentos de la campaña, 12 de 31 hojas oscuras distintas tenían 10 palabras claras o más, y una, 658.

La regla que queda pide las tres cosas: más del 25 % oscuro, sin respuesta del detector del giro, y dos palabras claras o menos en la
primera lectura. Una palabra clara tiene tres letras o más y confianza de 0,8 o más.

- Con esas 12 hojas con texto no corta ninguna.
- Giradas a propósito 90, 180 y 270 grados, corta 2 de 36. Las dos son la misma hoja, de 23 palabras claras y mal leída aun derecha.
- Las hojas salen de 9 documentos: es una muestra chica.

**Cuánto texto se pierde.** En C3, C4 y C5, que suman 11.066 palabras claras, la regla corta 51 hojas:

| Qué se deja de hacer en esas hojas | C3 | C4 | C5 | Palabras claras que se pierden |
| --- | --: | --: | --: | --- |
| Los otros ángulos y la segunda lectura | −3 % | −68 % | −6 % | 13: 8 en C3, 3 en C4 y 2 en C5 |
| Solo los otros ángulos | −2 % | −50 % | −3 % | 3, todas en C4 |

Las 8 de C3 son de una sola hoja, y las encuentra la segunda lectura. Por eso se eligió la segunda opción.

**Medido con el cambio.**

| Documento | A Word, base | A Word, ahora | Lecturas | Texto |
| --- | --: | --: | --: | --- |
| C4, solo para probar fotos | 140,5 s | 73,8 y 72,8 s | 267 → 120 | Word idéntico; en el texto, 4.090 → 3.938 palabras |
| C6 | 108,1 s | 100,5 y 101,6 s | 188 → 178 | Word idéntico; en el texto, 8.733 → 8.639 palabras |
| C5 | 241,0 s | 235,1 s | 260 → 257 | idéntico |
| C3 | 38,7 s | 39,7 s | 57 → 54 | idéntico |
| C2 y C7, sin fotos | 31,1 y 29,7 s | 31,6 y 29,6 s | iguales | idéntico |
| C8, sin OCR, de control | 0,9 s | 0,9 s | 0 | idéntico |

La base es la mediana de tres vueltas, y lo de ahora, una o dos: en C2, C3, C5 y C7 la diferencia es ruido. C4 se repitió sin el cambio, con
la misma aplicación: 139,1 s y el mismo texto que la base.

Lo que cambia en el texto de C4 y C6 son casi todo restos de una a tres letras, signos y números cortos: lo que el OCR cree ver en una
foto. Las palabras de cuatro letras o más que aparecen también en otros documentos son 6 menos y 7 nuevas en C4, y 1 menos y 2 nuevas
en C6. Es una cuenta aproximada: el archivo de texto no guarda la confianza de cada palabra.

**Sobre M8.** A Word, contra la medición con M7 ya hecho, una vuelta de cada uno:

| Documento | Antes | Ahora | Trabajo de lectura | Texto |
| --- | --: | --: | --: | --- |
| C2 | 31,6 s | 28,6 s | 53,7 → 48,6 s | idéntico |
| C5 | 235,1 s | 226,8 s | 411,4 → 394,9 s | idéntico |
| C6 | 100,5 s | 98,1 s | 177,0 → 171,6 s | idéntico |
| C3, C7 y C8 | 39,7, 29,6 y 0,9 s | 39,2, 29,7 y 0,9 s | mismas lecturas | idéntico |

**Sobre M2.** En la prueba sintética de 20 hojas a Word, de 32,8 s, sacar las fotos llevó 4,2 s y armar el archivo 2,9 s.
Es una corrida del medidor en la Mac con otras cosas abiertas: orienta, no es punto de partida. El
[informe del conversor](../mediciones/transversal/Conversor_2026-12-23.md) ya había descartado leer la forma de las páginas
durante el OCR, porque ahorraba cerca de un 4 % en el perfil Bajo de Windows y las dos cosas pedían memoria a la vez. Hay
que volver a medirlo acá, con el pico de memoria, antes de decidir.

### Riesgo alto

| # | Cambio | Qué mejora | Qué puede salir mal |
|---|---|---|---|
| A1 | Usar el modelo chico de Tesseract | Puede ser la mayor ganancia (**Hipótesis**) | Leer peor. Hay que bajarlo |
| A2 | Leer en español y releer con español e inglés solo lo dudoso | Parte del 34 % que ahorraba leer solo en español | Esa prueba perdió el 8,5 % del texto en la peor hoja |
| A3 | Usar el texto que algunos escaneos ya traen, si coincide con una muestra leída | Casi toda la lectura en esos archivos | Una capa mala copia texto equivocado (ADR-245) |

> **Trampa para probar A1.** `createWorker` no configura `cacheMethod` (`ocr-engine/src/worker/kernel.ts:207`), y
> tesseract.js guarda el modelo en IndexedDB por nombre. Si solo se cambia el archivo, una instalación o un perfil ya usado
> puede seguir con el modelo viejo, y la medición también. Primero hay que atar la caché a la versión del modelo. Está
> visto en el código de la biblioteca; no se reprodujo en la aplicación.

### Ideas menores

- Empezar a cargar el OCR al abrir un PDF sin texto. Mejora la espera, y gasta memoria si después no se convierte.
- Probar primero el giro de las hojas anteriores cuando la detección no da un resultado.
- Al comparar dos PDF, no leer dos veces una hoja idéntica.
- Reducir copias del PDF: la del archivo abierto, la del motor de dibujo, una por proceso y una por trabajo.
- `sureWords` (`convert-engine/src/scan-pictures.ts:59`) crece mal en hojas muy cargadas, pero pesa poco: 41 ms con 1.500
  palabras inventadas en el peor caso probado.

### Para más adelante: escaneos malos

En una hoja mal escaneada el OCR entiende muy poco. Queda para después de la velocidad
revisar qué texto sale de ahí y si conviene avisarlo. Las mejoras que pueden cambiar la lectura (M6 y A1 a A3) tienen que comparar
también el texto de esas hojas.

### Lo que rinde poco

Preparar la hoja es cerca del 9 % del tiempo y ya se adelanta (ADR-266). Mandar la imagen sin PNG o usar la foto original
del PDF daría poco.

### Lo que ya se probó y no quedó

No repetirlo igual: leer solo en español; no repasar letras blancas sobre fondo oscuro; decidir el giro con un recorte en
todas las hojas; leer la hoja entera dos veces por zonas; buscar texto de costado en toda la hoja; dibujar sin la placa de
video. El motivo de cada uno está en el [informe del conversor](../mediciones/transversal/Conversor_2026-12-23.md).

## 4. Orden propuesto para el conversor

> **Cerrado para la 1.3 el 24 de diciembre**, por decisión del mantenedor, con B1, M7 y M8 hechos. M1 a M6 y A1 a A3 van en
> versiones siguientes.

1. Separar los tipos de lectura en el medidor y tomar el punto de partida. **Hecho.**
2. B1 a B6, y medir. **Hecho:** queda B1. Las demás se descartaron.
3. M1 y M2, que tocan el mismo recorrido, y medir. Después M3 a M6, de a uno. **M7 y M8, hechos** antes que el
   resto.
4. A1 a A3, cada uno con una comparación del texto leído y no solo del tiempo.

En un documento largo y solo, lo que más puede rendir es A1 y A2. En tandas de archivos cortos, M1.

## 5. Detección: qué falla hoy

`grouping` es `grouping-engine/src/grouping.engine.ts`, `ner` es `ner-engine/src/ner.engine.ts`, `kernel` es
`ner-engine/src/worker/kernel.ts` y `regex` es `regex-engine/src/patterns/default-ar.ts`, dentro de
`packages/anonymization-core/`. Todos los ejemplos son inventados.

### En el agrupador

| Falla | Estado | Dónde |
|---|---|---|
| **Un dato queda a la vista según el orden.** «Suarez» dudoso y después seguro: solo se tapa el segundo. Al revés, se tapan los dos | Reproducido | `handleLowConfidence` (`grouping:4025`); `finishSession` (`grouping:1548`) no lo recupera |
| **«?» sobre texto ya tapado.** Con «calle Belgrano 123» tapada, «Belgrano» dudoso como organización crea un «?» | Reproducido | La baja confianza (`grouping:3943`) se decide antes que la superposición, y `findContainingRecord` (`grouping:4157`) pide el mismo tipo |
| **El mismo valor con otro tipo da dos filas.** «San Miguel» confirmado como dirección y dudoso como organización | Código | `findMatchingGroup` (`grouping:4340`) filtra por tipo |
| **El apellido primero se descarta sin aviso.** «Ana Gomez» dudoso da un «?»; «Gomez Ana» no da nada | Reproducido | `isSuggestable` (`grouping:4017`) busca la primera palabra en un léxico de nombres de pila |
| **A organizaciones y direcciones dudosas les alcanza con 0,50.** No hay ningún control de forma | Código | `isSuggestable` |

### En los patrones

Todo **Reproducido** con los patrones por defecto. Los falsos positivos se comprobaron además contra la guarda de corrida
(`run-guard.ts`), que no los frena.

| Texto | Qué sale hoy |
|---|---|
| «$ 12.345.678,50» | DNI, tapado de entrada |
| «LEY 123», «ART 245», «LCT 245» | Patente, tapada de entrada |
| «CUIT 20-12.345.678-6» | Solo el centro, como DNI |
| «DNI 12 345 678», «D.N.I. 12.345. 678» | Nada |
| «Tel. (011) 4567-8901» | Nada |
| «05.03.2021», «1ro de marzo de 2021» | Nada |
| «Matrícula N° 12345», «MP N° 12345», «T° 45 F° 123» | Nada |
| «GOMEZ ANA MARIA C/ …», «Gómez, Ana Y OTRO C/ …», «Firmado: GOMEZ, ANA» | Nada |
| «Gómez Paz, Ana c/ …» | «Paz, Ana»: falta la mitad del apellido |
| «causa Gómez, Ana María» | «Gómez, Ana»: falta el segundo nombre |

«Nada» habla solo de los patrones: el modelo puede encontrar algunos de esos nombres.

### En lo que recibe el modelo

- **Cortes fijos** cada 256 palabras, sin mirar dónde termina la oración (`ner:335`). Un nombre puede quedar partido. Código.
- **Un apellido solo en mayúsculas** no se convierte: hacen falta dos palabras seguidas (`kernel:190`). «Ana GOMEZ» llega
  así a un modelo que lee mal las mayúsculas. Código; cuánto se pierde es Hipótesis.
- **Al convertir un título en mayúsculas** también cambian «DE», «LA» y «EN». Puede ser parte de la basura que sale de los
  títulos. Hipótesis.

## 6. Detección: qué se propone

| # | Cambio | Qué mejora | Qué puede empeorar | Riesgo |
|---|---|---|---|---|
| D1 | Guardar las detecciones dudosas y decidirlas al final, con todo el documento a la vista | Recupera datos y el orden deja de importar | Los «?» aparecen al terminar | Medio |
| D2 | No crear un «?» si otro grupo activo ya tapa ese texto | Menos «?» | Si ese grupo se apaga, hay que volver a ofrecerlo | Bajo |
| D3 | Sumar la dudosa al grupo del mismo valor, aunque sea de otro tipo | Menos filas y más texto tapado | La etiqueta puede ser la equivocada | Bajo |
| D4 | No tomar montos como DNI ni leyes y artículos como patente | Menos basura tapada | Una patente vieja que empiece igual: pedir contexto | Bajo |
| D5 | Reconocer los formatos y carátulas de §5 | Datos que hoy no se ven | Más falsos positivos si no se pide una palabra cercana | Bajo a medio |
| D6 | Convertir un apellido suelto en mayúsculas junto a un nombre o una coma, y dejar los conectores en minúscula | Apellidos, y menos basura en títulos | Siglas leídas como nombres | Medio |
| D7 | Cortar el lote en el fin de oración más cercano | Menos nombres partidos, casi sin trabajo extra | Cambia el contexto | Medio |
| D8 | Buscar en todo el documento los nombres completos ya confirmados | Apariciones que el modelo no vio | Dos personas con el mismo nombre | Medio |
| D9 | Sugerir personas con el apellido primero si hay una firma, un tratamiento o una coma | Nombres que hoy se descartan | Más «?» | Medio |
| D10 | Controlar la forma de organizaciones y direcciones dudosas | Menos «?» | Puede esconder un dato real | Medio |
| D11 | Partir una detección que cruza un punto, una celda o una columna | Límites correctos | Cortar «Dr. Paz» o «S.A.» | Medio |

D1, D2 y D3 comparten código: conviene un solo ADR. Ninguna de D1 a D5 ni de D8 a D10 agrega trabajo del modelo.

**Lo que no se recomienda:** subir el piso general de confianza. Baja el contador de «?», y también puede esconder datos.

### Orden

1. Ampliar la medición (§7).
2. D1, D2 y D3.
3. D4 y D5.
4. D6 y D7, midiendo cada una por separado.
5. D8 a D11, con las decisiones de §8 tomadas.
6. Otro modelo, solo si quedan errores que las reglas no resuelven.

### Estado al 25 de diciembre

- **D1, D2, D3, D9 y D10**: hechas en el agrupador ([ADR-274](../../adr/ADR-274-Las-Dudas-Se-Deciden-Con-Todo-El-Documento-Leido.md)).
- **D4 y D5**: hechas en los patrones ([ADR-275](../../adr/ADR-275-Montos-Y-Leyes-No-Son-Datos-Y-Mas-Formas-De-Escribir-Uno.md)).
- **D6: no se hace.** Con el modelo real sobre escritos inventados, convertir el apellido suelto pasó de 49 a 50 nombres sobre 62, con los
  mismos falsos positivos. Dejar los conectores en minúscula dio 50, con tres falsos positivos más.
- **D7: no se hace.** Cortar en el fin de oración encontró 307 nombres sobre 408, contra 312 del corte fijo, con las mismas llamadas.
- **D8 y D11**: hechas en el motor de nombres ([ADR-276](../../adr/ADR-276-El-Motor-De-Nombres-Repasa-El-Documento-Con-Lo-Que-Ya-Confirmo.md)).
  De D11 se hizo el corte en el punto; partir por celda o columna queda pendiente. Se sumaron los apellidos sueltos con una pista.

Sobre el corpus de 12 escritos inventados, con 105 datos:

| | Tapados antes | Tapados ahora | Perdidos antes | Perdidos ahora |
| --- | --- | --- | --- | --- |
| Con texto | 89 | 95 | 15 | 9 |
| Escaneado | 88 | 93 | 17 | 11 |

Los falsos positivos bajaron de 64 a 60 con texto y de 64 a 58 escaneado.

### Cambios que esto le haría al plan de detección

Sobre [`Plan_Deteccion.md`](../Plan_Deteccion.md):

- Empezar por D1 a D3 antes de calibrar la confianza: parte de los «?» no es un problema de confianza.
- Probar el corte en la oración (D7) antes que los fragmentos solapados, que cuestan más trabajo del modelo.
- Sumar los falsos positivos de los patrones, que el plan no menciona.
- Dejar la segunda lectura de los dudosos para el final: es de lo poco que suma tiempo.

### Otros modelos

El actual es `Xenova/bert-base-multilingual-cased-ner-hrl`, en CPU. Ninguna alternativa entra directo. Los datos son de sus
propias fichas y no se comprobaron acá.

| Modelo | A favor | En contra |
|---|---|---|
| [AymurAI](https://huggingface.co/aymurai/anonymizer-beto-cased-flair) | Entrenado con fallos penales argentinos. Licencia MIT | No detecta organizaciones. Usa Flair: hay que adaptarlo |
| [MAPA legal](https://huggingface.co/Pangeanic/mapa-es-legal) | Español jurídico. Apache 2.0 | Hay que adaptarlo |
| [beto-pii](https://huggingface.co/gpancardo/beto-pii) | Entraría en 8 GB. MIT | Datos sintéticos de uso académico: calidad y licencia dudosas |
| [GLiNER multi PII](https://huggingface.co/urchade/gliner_multi_pii-v1) | Incluye español. Apache 2.0 | Más pesado y funciona de otra manera |
| [OpenAI Privacy Filter](https://huggingface.co/openai/privacy-filter) | Apache 2.0 | Pesa unos 800 MB y es sobre todo para inglés: descartable en 8 GB |

Si hace falta, compararía primero AymurAI fuera de la aplicación.

## 7. Cómo medir la detección

Lo que falta en `tests/quality/`:

- **Cuenta los «?», pero no dice si eran útiles.** Hace falta marcar cada uno como dato, basura, tipo equivocado o mal cortado.
- **Compara por valor y página.** Si un nombre aparece dos veces y se tapa una, lo da por cubierto. Hay que contar cada aparición.
- **`ner-wasm-v1.txt` no es una referencia de calidad.** Fija también errores, como «Córdoba. Dirección» o «Martín 1240». Una
  mejora la rompe.
- **El medidor de `tests/measure/` saltea los grupos apagados** e identifica cada archivo por su nombre. Hay que cambiarlo por
  identificadores neutros antes de usarlo.

Un atajo para la Mac: guardar una vez las detecciones con su confianza.
Con eso se prueban D1, D2, D3, D9 y D10 sin volver a correr el modelo.

Qué mirar: «?» inútiles por cada 100 páginas, porcentaje de «?» útiles, apariciones tapadas, sugeridas y perdidas, en qué
etapa se perdió cada una, y falsos positivos tapados. Por tipo, y separando texto propio de OCR.

Casos sintéticos para sumar: firmas con cargo, carátulas con «y otros», sellos, tablas, dos columnas, nombres sobre el
corte de 256, guion de fin de renglón, montos y citas de leyes. Reservar plantillas enteras para la evaluación final.

## 8. Decisiones del mantenedor

Contestadas el 25 de diciembre. Las aplica [ADR-274](../../adr/ADR-274-Las-Dudas-Se-Deciden-Con-Todo-El-Documento-Leido.md), solo sobre lo
que el detector marca con dudas:

1. **Un apellido suelto de alguien ya confirmado** se sugiere, no se tapa solo.
2. **Una ciudad sola**, como «Rosario», es ruido: no se sugiere.
3. **Un organismo público genérico**, como un juzgado o un ministerio, no se sugiere. Jueces, peritos y abogados se detectan como
   cualquier persona.
4. **Los «?» aparecen al terminar el análisis.** No cambia lo que se ve, porque la pantalla de análisis dura hasta ese momento.

## 9. Qué queda de la 1.3 aparte de esto

No falta ninguna función. Falta comprobar:

- el PDF/A del conversor con veraPDF, que tiene la prueba escrita y nunca corrió con el validador;
- los resultados abiertos en Word, Excel y PowerPoint de Microsoft;
- el clic derecho en Windows con el instalador puesto.


Al armar la versión: `pnpm run version`, `releaseNotes.ts` y el `CHANGELOG`.
