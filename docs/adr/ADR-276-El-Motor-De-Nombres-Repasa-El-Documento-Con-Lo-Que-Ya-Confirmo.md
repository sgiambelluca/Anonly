<!-- CONTEXT: scope=adr | dependencias=adr/ADR-074-Una-Entidad-Partida-En-Varias-Lineas.md,adr/ADR-245-Un-Escaneo-Con-Capa-Invisible-Se-Lee-Con-OCR-Al-Importar.md,adr/ADR-274-Las-Dudas-Se-Deciden-Con-Todo-El-Documento-Leido.md,core/NER_Engine.md,roadmap/rendimiento/Propuestas_Conversor_Y_Deteccion_2026-12-23.md | audiencia=humanos+IA | fase=1.3.2 -->

# ADR-276 — El motor de nombres repasa el documento con lo que ya confirmó

- **Estado**: Aceptado.
- **Fecha**: 2026-12-25.
- **Alcance**: `ner-engine`. No cambia contratos ni agrega trabajo del modelo.
- **Cubre**: D8 y D11 de las [propuestas](../roadmap/rendimiento/Propuestas_Conversor_Y_Deteccion_2026-12-23.md).

## Contexto

El modelo encuentra «Hugo Molina» en un párrafo y se saltea «MOLINA, HUGO» en la carátula del mismo escrito. También junta dos datos en uno
(«Córdoba. Dirección») y marca como dato un tratamiento suelto («Sr», «Dra.», «D.N.I.»).

## Decisión

### 1. Buscar los nombres completos ya confirmados

`processPages`, después de la última página y antes de `NER_FINISHED`, busca en el texto de esas páginas cada **persona confirmada**: una
ocurrencia `Person` con `confidence >= confidenceThreshold` y entre dos y cinco palabras, al menos dos de tres letras o más.

- **Se busca el nombre entero**, sin distinguir mayúsculas ni tildes, y también con el apellido adelante, con o sin coma: cualquier giro
  de sus palabras. «Ana María Gómez» encuentra «GÓMEZ, ANA MARÍA» y «Gómez Ana María». No encuentra «Gómez» ni «Ana Gómez».
- **Antes de buscar se quitan los tratamientos** del nombre («Dr. Hugo Molina» busca «Hugo Molina»). El `normalizedValue` sigue siendo el de
  la ocurrencia original.
- **Cada palabra de tres letras o más tiene que empezar con mayúscula** en el texto, salvo las partículas `del`, `los`, `las`, `von` y `van`.
  Entre palabra y palabra solo puede haber espacios y, en todo el nombre, a lo sumo una coma. Ni otra palabra ni un punto, salvo el de una
  inicial, que es parte de ella («Hugo R. Molina»).
- **Se saltea lo que ya está cubierto** por una ocurrencia `Person` confirmada del motor en ese lugar.
- Si dos coincidencias se pisan, gana la más larga y, a igual largo, la que está en el orden original.
- Una página que falló (`NER_PAGE_FAILED`) no se repasa: ya se avisa como incompleta.
- Lo encontrado se emite como `ENTITY_FOUND` de NER, con la `confidence` y el `normalizedValue` del nombre que lo originó: así entra a su
  grupo. `value` es el texto como está escrito. Suma a `occurrenceCount` de `NER_FINISHED` y a la salida de su página.
  `NER_PAGE_FINISHED` ya salió y no se repite.
- El texto de la capa invisible (ADR-245) se busca aparte y su ocurrencia lleva `fromHiddenLayer`.

**Un apellido suelto se busca solo con una pista.** Lo decidió el mantenedor el 25 de diciembre. El apellido de una persona confirmada es lo
que va antes de la coma o, sin coma, su última palabra. Se emite una duda si aparece con mayúscula inicial, sin cubrir, y además:

- la palabra de antes es un tratamiento o un rol de una lista cerrada (`Sr.`, `Dra.`, `actor`, `demandada`, `testigo`, `perito`…); o
- está en un renglón formado solo por apellidos de personas confirmadas, como en una firma.

Sale con `SURNAME_CUE_CONFIDENCE` (0,5), por debajo del umbral: el agrupador la sugiere con «?» (ADR-274 §3) y nunca la tapa sola, salvo que
ese mismo valor ya esté en un grupo confirmado. Si la palabra siguiente también empieza con mayúscula y no termina ahí el renglón ni hay
puntuación en el medio, no se emite: «Sr. Molina Campos» puede ser otra persona. «Finca Molina» y «Barrio Molina» no tienen pista.

### 2. Partir lo que cruza un fin de oración

Un span se parte donde hay un punto seguido de espacio y mayúscula, si la palabra antes del punto tiene cuatro letras o más y no es una
abreviatura de una lista cerrada (`Avda.`, `Gral.`, `Excma.`, `Prof.`, `Pcia.`, `Depto.`…). «Dr. Paz» y «Sur S.A. Rosario» no se parten. Todo
tratamiento abreviado de §3 es también una abreviatura (`Cdor.`, `Abog.`), igual que `Hosp.`. Cada
parte conserva el tipo y la confianza. Se parte antes de extender las direcciones.

### 3. Un tratamiento o un rótulo solo no es un dato

Se descarta una ocurrencia si **todas** sus palabras son tratamientos o rótulos de una lista cerrada (`sr`, `sra`, `srta`, `dr`, `dra`, `don`,
`doña`, `lic`, `ing`, `dni`, `cuit`, `cuil`, `domicilio`, `dirección`, `teléfono`), o si tiene menos de dos letras o dígitos en total. Vale
también para «D.N.I.». Las iniciales de una persona («J. P.», «M. A. G.») **se conservan**: suelen nombrar a un menor. Al sacar un
tratamiento no se destapa nada: el dato va al lado, en su propia ocurrencia.

## Alternativas consideradas

| Alternativa | Por qué no |
|---|---|
| Buscar desde el Orchestrator con `findLiteral` | Emite como agregado manual y pide un contrato nuevo |
| Buscar apellidos sueltos sin una pista | Taparía palabras comunes y a otras personas |
| Cortar los lotes en el fin de oración (D7) | Medido: encontró menos nombres que el corte fijo |

## Consecuencias

- Dos personas con el mismo nombre completo quedan en el mismo grupo, como ya pasa cuando el modelo ve las dos.
- Un reanálisis de algunas páginas repasa solo esas, con los nombres hallados en ellas.
- `ner-wasm-v1.txt` fija detecciones que esta decisión corrige: se actualiza en el mismo cambio, revisando cada diferencia.

## Validación

Los casos 41 a 44 de `NER_Engine.md` §13 y el corpus de `tests/quality/suggestions`.
