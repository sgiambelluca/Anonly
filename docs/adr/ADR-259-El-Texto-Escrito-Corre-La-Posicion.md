<!-- CONTEXT: scope=adr | dependencias=adr/ADR-066-Texto-De-Anotaciones-Y-Reemplazo-Rotado.md,adr/ADR-102-El-Flujo-De-Glifos-Es-Continuo-Por-Pagina.md,adr/ADR-245-Un-Escaneo-Con-Capa-Invisible-Se-Lee-Con-OCR-Al-Importar.md | audiencia=humanos+IA | fase=1.3 -->

# ADR-259: El texto escrito corre la posición, y un formulario aplica su matriz

- Estado: Aceptado. Enmendado el 2026-12-24; falta que el mantenedor lea la enmienda
- Fecha: 2026-12-22
- Alcance: `pdf-engine` (`parsePage`)
- Relacionados: [ADR-066](ADR-066-Texto-De-Anotaciones-Y-Reemplazo-Rotado.md) (§2, precisado),
  [ADR-102](ADR-102-El-Flujo-De-Glifos-Es-Continuo-Por-Pagina.md),
  [ADR-245](ADR-245-Un-Escaneo-Con-Capa-Invisible-Se-Lee-Con-OCR-Al-Importar.md)

## Contexto

Al escribir `readLayout` (ADR-257 §5) se encontró que el recorrido del operator list de `parsePage` ubicaba mal los
glifos y las imágenes en tres casos. Se reprodujeron con PDF escritos a mano. Afectan a las versiones publicadas.

| Caso | Esperado | Obtenido |
|---|---|---|
| `(Juan ) Tj (Perez Gomez) Tj`: `Perez` | x = 79,4 | x = 50, encima de `Juan` |
| Imagen dentro de un Form con `/Matrix` | x = 120, y = 90 | x = 20, y = 412,5 |
| Texto de un sello con `/Matrix` | x = 310, y = 475 | x = 301,5, y = 492 |

El primero deja **la caja del reemplazo corrida y el dato a la vista** en el PDF exportado. Con el segundo, la región
que se manda a OCR es otra, y el texto de la imagen no se lee. Con el tercero, la palabra puede caer fuera del
rectángulo de la anotación y se descarta (ADR-066 §3): tampoco se detecta.

## Decisión

1. **Todo `showText` o `showSpacedText` corre `Tm`** por el avance de lo que escribió (PDF 32000-1 §9.4.4), en la
   página y dentro de una anotación. Es la misma cuenta por glifo del flujo (ADR-102, ADR-108): ancho, espaciado de
   carácter, `Tw` donde corresponde, ajustes de `TJ` y escalado horizontal. `Tlm` no cambia: `Td` y `T*` siguen
   partiendo del comienzo del renglón.
2. **`paintFormXObjectBegin` guarda el estado gráfico y aplica la matriz del Form**, y `paintFormXObjectEnd` lo
   restaura. Es lo que hace el renderer de pdf.js. Vale para los glifos y para las imágenes.
3. **La cadena de una anotación suma `/Matrix`**: `textMatrix × transformInterno × matrix × beginAnnotation.transform
   × CTM`. Ausente, es la identidad.

## Consecuencias

- Las palabras quedan sobre su tinta en los tres casos.
- No cambia ningún tipo, evento ni error code, ni el texto que se detecta, salvo el que antes se perdía.
- La escritura vertical sigue sin contemplarse en el avance, como antes.

## Enmienda del 2026-12-24

La revisión de la rama encontró siete casos más en que `parsePage` ubica mal el texto. Se reprodujeron con PDF escritos a mano. El
primero lo hace visible §1 de este ADR; los otros vienen de versiones publicadas. En todos, la caja del reemplazo queda corrida o
chica, o la palabra se descarta, y el dato puede quedar a la vista.

1. **Una anotación empieza sin espaciado.** `beginAnnotation` pone en cero `Tc`, `Tw`, `Ts` y `TL`, y vuelve a 1 el tamaño y la escala horizontal.
2. **Una anotación parte de la matriz base de la página**, no de la que dejó el contenido. Es lo que hace el renderer de pdf.js.
3. **El ancho de un glifo usa la escala de su fuente** (`fontMatrix`), no siempre 1/1000. Pesa en las Type3.
4. **`/UserUnit` se aplica al alto y al ancho de cada palabra**, no solo a su origen.
5. **`Ts` sube o baja el glifo** sin correr lo que sigue en el renglón.
6. **Dentro de una anotación, cada palabra se ubica por el avance de sus glifos**, con su espaciado y sus ajustes de `TJ`. Antes se
   repartía el ancho del renglón en proporción a las letras.
7. **La caja de una palabra llega hasta la tinta de su última letra**: suma los ajustes de `TJ` que tiene adentro, y no descuenta un
   espaciado negativo después de la última letra.

`readLayout` ya cumplía §1, §2 y §3. No cambia ningún tipo, evento ni error code.
