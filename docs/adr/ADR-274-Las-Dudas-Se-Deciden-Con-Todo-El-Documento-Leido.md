<!-- CONTEXT: scope=adr | dependencias=adr/ADR-094-Lo-Que-El-Detector-Duda-No-Se-Tira-En-Silencio.md,adr/ADR-116-Un-Valor-Que-El-Documento-Ya-Confirmo-No-Se-Descarta.md,adr/ADR-117-Una-Ocurrencia-Contenida-No-Aporta-Tinta.md,adr/ADR-245-Un-Escaneo-Con-Capa-Invisible-Se-Lee-Con-OCR-Al-Importar.md,core/Grouping_Engine.md,roadmap/rendimiento/Propuestas_Conversor_Y_Deteccion_2026-12-23.md | audiencia=humanos+IA | fase=1.3.2 -->

# ADR-274 — Las dudas se deciden con todo el documento leído

- **Estado**: Aceptado. El mantenedor contestó las preguntas de producto el 2026-12-25.
- **Fecha**: 2026-12-25.
- **Alcance**: `grouping-engine`. No cambia contratos. Enmienda ADR-094 §1 y §2 y ADR-116.
- **Cubre**: D1, D2, D3, D9 y D10 de las [propuestas](../roadmap/rendimiento/Propuestas_Conversor_Y_Deteccion_2026-12-23.md).

## Contexto

Una detección del modelo entre 0,50 y 0,70 de confianza se sugiere con «?»: queda apagada hasta que el usuario decide (ADR-094).
El agrupador lo decide apenas llega, sin saber qué viene después. Eso falla de dos maneras:

- **Sobran «?».** «calle Belgrano 123» queda tapada, y «Belgrano», dudoso como organización, suma una fila que no aporta nada.
- **Falta tapar.** Si «Suarez» llega dudoso y después seguro, solo se tapa el segundo. Al revés, se tapan los dos.

Además, a una organización o una dirección dudosa le alcanza con la confianza, y a un nombre con el apellido adelante se lo descarta.

## Decisión

### 1. Las dudas esperan al final

Una ocurrencia de NER por debajo de `confidenceThreshold` que pasa el dedup, la supresión y la contención de ADR-117 **no se procesa al
llegar**: se guarda en la sesión, sin evento. `finishSession` las decide después de fundir la capa invisible (ADR-245 §4) y antes de
inferir géneros y renumerar, **en orden documental** y no de llegada. Los empates se ordenan por tipo y después por valor.

El usuario no ve la diferencia: la pantalla de análisis dura hasta que termina (ADR-150). Si el análisis se cancela o falla antes, las
dudas no se muestran. Al cancelar un reanálisis sí se deciden: el documento vuelve a estar listo. `dropOccurrences` también saca las guardadas que alcanza su filtro, y la copia de sesión para deshacer las incluye.

### 2. Qué se hace con cada una

En este orden, y termina en el primero que se cumple:

1. **Dedup, supresión y contención** (ADR-038, ADR-171, ADR-117), otra vez: pudo entrar algo después de que llegó.
2. **Ya está tapada.** Si una ocurrencia registrada de **cualquier tipo**, de un grupo con `enabled: true`, la contiene entera
   (`fragmentsContain`, que cuenta como contenidas a dos cajas iguales), se descarta con un `debug`, sin conflicto. Si el usuario apaga
   después ese grupo, no se vuelve a ofrecer: vio ese texto y decidió dejarlo a la vista. Es el criterio de ADR-117 para una detección.
   Si lo que se va es la ocurrencia que la tapaba (`dropOccurrences`, por ejemplo al apagar el detector de nombres), la duda vuelve a la espera.
3. **Coincide exacto con un grupo de su tipo.** Como hoy: conflicto `low_confidence`, y entra al grupo (ADR-116).
4. **Coincide exacto con un grupo de otro tipo** de texto libre. Entra a ese grupo, con el mismo conflicto. Primero se busca entre los
   confirmados (`enabled: true` y `needsReview: false`) y después entre los sugeridos; en cada caso gana el primero en orden de creación.
   No enciende un grupo sugerido, no agrega nada a `absorbedTypes`, y el registro conserva el tipo del detector (ADR-082 §3).
   Un grupo que el usuario apagó no cuenta.
5. **Se parece a un grupo de su tipo**, sin ser igual. Conflicto `low_confidence` y se descarta, como hoy.
6. **Se sugiere**, si pasa §3. Si no, se descarta con el `warn` de siempre.

**La capa invisible y las dudas del OCR.** La fusión de ADR-245 §4 mira también las dudas del OCR guardadas, con la misma regla de superposición:

- las dos son dudas: la de la capa se descarta y queda la del OCR;
- la de la capa es segura y **dice lo mismo o cubre al menos el 90 % del área de la duda**: se registra, y la duda del OCR se descarta. Es el mismo dato, y
  así queda tapado y no como «?»;
- la de la capa es segura y cubre menos: se registran las dos por separado, cada una por su camino. «Juan» en la capa no borra «Juan Pérez
  Etcheverry» del OCR.

**Contención sin importar el orden.** ADR-117 descarta una ocurrencia contenida en otra del mismo tipo solo si llega después. En
`finishSession`, antes de decidir las dudas y otra vez después, también se saca la que llegó antes: si está contenida entera en otra del mismo tipo, las dos
son de detectores y sus dos grupos están activos, sale de su grupo como en `dropOccurrences`. Una manual no se saca nunca,
ni una de un grupo donde el usuario ya decidió algo: lo editó, lo prendió o apagó, lo fusionó o dividió, resolvió un conflicto suyo o le
puso una regla propia. **La que sale vuelve** si `dropOccurrences` saca la que la contenía, por ejemplo al apagar el detector
de nombres: el dato no puede quedar a la vista por eso.

**Lo mismo vale para la fusión de la capa invisible** (precisa ADR-245): lo que la fusión descarta porque otra detección lo pisa queda
guardado junto a esa, y vuelve si `dropOccurrences` la saca. Sin esto, un correo que solo se leía bien en la capa quedaba a la vista al
apagar el detector de nombres. No se guarda lo que cae por una decisión del usuario, como eliminar un grupo: ahí decidió él. Tampoco se
guarda lo que ADR-117 descarta al llegar: Regex corre antes que NER, y ningún recorrido saca solo lo de Regex. Si el usuario elimina un grupo
después de guardada, puede volver: tapa de más y nunca de menos.

### 3. Qué forma tiene que tener una sugerencia

Siguen las dos primeras compuertas de ADR-094 §2: tipo de texto libre y confianza de 0,50 o más. La tercera pasa a depender del tipo.
Las palabras se comparan con `normalizeForComparison`.

**`Person`**: alcanza con una.

- La primera palabra está en `GENDER_LEXICON`. Es la regla de hoy.
- **Todas sus palabras de tres letras o más están en una persona confirmada** del documento. «Gómez» se sugiere si «Ana Gómez» está
  confirmada. Tienen que estar todas en la misma persona, y cuentan todas sus escrituras. No se tapa solo: puede ser otra persona.
- **Apellido adelante**: tiene dos palabras o más, una que no es la primera está en el léxico, y además el valor tiene una coma o
  `context.before` termina en un tratamiento o un rótulo de nombre (`Dr.`, `Sra.`, `Firmado:`, `Apellido y nombre:`, `actora`…).

**`Address`**: tiene un número o una palabra de domicilio (`calle`, `avenida`, `av`, `ruta`, `barrio`, `piso`, `esquina`…). Una ciudad
suelta, como «Rosario», es ruido.

**`Organization`**: tiene alguna palabra de tres letras o más que empieza con mayúscula, y **no es un organismo público genérico**, como
«Juzgado Civil N° 3» o «Ministerio de Salud». Si nombra a una persona (alguna palabra después del nombre del organismo está en
`GENDER_LEXICON`, o hay un tratamiento), se sugiere igual. Los ordinales no cuentan como nombre: «segunda» está en el léxico, y «Juzgado
de Segunda Instancia» es genérico.

Las listas (tratamientos y rótulos, palabras de domicilio, organismos y lo que puede ir delante de un organismo) son constantes cerradas y con nombre en un archivo propio.

### 4. Lo que no cambia

- `confidenceThreshold` y `MIN_SUGGESTION_CONFIDENCE`. Subir el piso baja el contador de «?», y también puede esconder datos.
- Lo que el detector marca **con seguridad**, incluidas ciudades y organismos.
- La promoción de ADR-094 §3 sigue haciendo falta: `reopenSession` conserva las sugerencias de la pasada anterior.
- Una coincidencia solo difusa se sigue descartando (ADR-116).

## Alternativas consideradas

| Alternativa | Por qué no |
|---|---|
| Decidir al llegar y corregir después | Haría aparecer y desaparecer filas, y obliga a deshacer grupos ya emitidos |
| Tapar solo un apellido suelto | Dos personas pueden compartirlo. El mantenedor eligió sugerirlo |
| Volver a ofrecer lo cubierto si se apaga su contenedor | Guarda estado para reponer una sugerencia sobre un texto que el usuario ya decidió |
| Pedir forma también a lo seguro | Cambiaría qué se tapa. Esta ronda solo toca lo dudoso |

## Consecuencias

- **Puede taparse más que antes**: una duda igual a un valor confirmado entra a su grupo aunque haya llegado primero o sea de otro tipo.
  La etiqueta puede no ser la justa; el texto queda tapado.
- **Un domicilio dudoso escrito sin número ni palabra de domicilio deja de sugerirse.** Es el costo de sacar las ciudades sueltas.
- `ENTITY_GROUP_CREATED` de una sugerencia sale todo junto, justo antes de `GROUPING_FINISHED`.

## Validación

Los tests de `Grouping_Engine.md` §14, casos 107 a 120, y la comparación antes y después sobre el dataset de referencia: menos «?»
inútiles, sin perder ninguna aparición tapada.
