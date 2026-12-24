<!-- CONTEXT: scope=adr | dependencias=adr/ADR-121-El-Sello-Rotado-Vive-En-El-Margen.md,adr/ADR-162-Solo-Una-Franja-Visualmente-Blanca-Se-Saltea.md,adr/ADR-165-Una-Franja-Ya-Explicada-No-Se-Reconoce.md,adr/ADR-190-Una-Pagina-Con-Tinta-No-Sale-Vacia-En-Silencio.md | audiencia=humanos+IA | fase=1.3 -->

# ADR-264: El OCR lee una segunda vez, solo la tinta que faltó

- Estado: Aceptado por el mantenedor el 2026-12-24
- Fecha: 2026-12-23
- Alcance: `ocr-engine` y un campo opcional de `OcrPagePayload` (`Contracts.md` §7.1)
- Relacionados: [ADR-121](ADR-121-El-Sello-Rotado-Vive-En-El-Margen.md),
  [ADR-162](ADR-162-Solo-Una-Franja-Visualmente-Blanca-Se-Saltea.md),
  [ADR-165](ADR-165-Una-Franja-Ya-Explicada-No-Se-Reconoce.md),
  [ADR-190](ADR-190-Una-Pagina-Con-Tinta-No-Sale-Vacia-En-Silencio.md)

## Contexto

Dos cosas se pierden hoy en una hoja escaneada, y una cuesta de más.

1. **El texto claro.** Tesseract separa la tinta del papel con un solo corte para toda la hoja. Un pie de página gris, una
   fotocopia con una parte lavada o un sello pálido quedan del lado del papel: no salen mal leídos, no salen. En una
   herramienta que tapa datos eso es una fuga callada.
2. **El costo de los márgenes.** ADR-121 lee cada franja del margen a 90° y a 270°. ADR-162 y ADR-165 la saltean si está
   vacía o ya explicada, pero alcanza una mancha del escáner para pagar las dos lecturas de la franja entera: entre 0,6 y
   0,8 s por hoja, casi siempre para nada.
3. **Ese costo se paga en cada ángulo.** En una hoja sin veredicto de orientación se prueban los cuatro, y cada intento
   lee también sus márgenes.

Leer la hoja entera de nuevo con cortes por zona recupera el texto claro, pero suma entre 30 y 60 % de tiempo en todas.

## Decisión

1. **Cada intento de la cadena de ADR-190 hace solo la pasada principal.** Elegido el ángulo, hay **una** segunda lectura.
2. La segunda lectura borra de la hoja las palabras ya leídas con confianza de 60 o más y mira la tinta que queda:
   - los **renglones claros**: tinta más clara que el corte de la hoja, sin nada oscuro en su celda, más ancha que alta;
   - los **grupos de costado**: tinta más alta que ancha en el 20 % de cada lado.
3. Esos pedazos se juntan en una imagen y se leen de una vez, con cortes por zona (`thresholding_method` 1). Los grupos
   grandes de costado —fotos, marcos— van con el corte único: por zonas cuestan el doble y no dan más.
4. Entra una palabra con confianza de 80 o más si es un renglón claro, y de 60 o más si está de costado (el piso de
   ADR-121). Si dos se pisan queda la más segura. Una palabra dudosa de la primera lectura se va si una nueva
   le tapa la mitad o más.
5. La segunda lectura **no decide nada**: ni el ángulo, ni la confianza de la hoja. Si falla, queda la primera.
6. El trabajo es el mismo `ocr-page`, con un campo opcional: `known`, las palabras ya leídas.

Reemplaza las franjas de ADR-121 §1 y las compuertas de ADR-162 y ADR-165: sin tinta de sobra no hay nada que leer. De
ADR-121 quedan el margen del 20 %, el piso de 60 y el descarte de lo que pisa una palabra ya leída.

### Enmienda (2026-12-24)

- **Un párrafo claro también se lee.** Tres renglones claros seguidos forman un grupo alto, y se descartaba como si fuera una
  foto: se perdía entero y sin aviso. Un grupo alto es un párrafo si su tinta se corta en renglones (`OCR_Engine.md`, caso 53).
- **Una palabra dudosa se va solo si la nueva le tapa la mitad o más.** Con un punto en común se perdía un número bien leído.
- **Cambiar el modo de lectura tiene el plazo y la cancelación de una lectura.** Sin eso, la hoja siguiente a una cancelada podía
  quedar esperando a la lectura vieja.

## Medición

Hojas escaneadas a 200 dpi, con Tesseract 7 y seis lecturas a la vez. «Palabras reales» son las de tres letras o más que
aparecen también en otra parte, o son números.

| Hojas | Palabras claras nuevas (90 o más) | Reales | Márgenes antes | Segunda lectura |
| --- | --- | --- | --- | --- |
| 58 con partes flojas | 279 | 99 % | 47 s | 61 s |
| 31 al azar | 138 | 97 % | 20 s | 39 s |
| 52 sin veredicto de orientación | 221 | 97 % | 40 s, por ángulo | 65 s, una vez |

En la pasada principal, las palabras con 90 o más son reales en un 70 a 87 % con la misma cuenta. Entre 80 y 90 las claras
bajan a 64 a 79 %, y por debajo a menos de la mitad: de ahí el piso. Buscar la tinta que queda lleva unos 25 ms por hoja.

De las palabras de costado que hoy salen, se pierden 14 de 135, la mayoría de tres letras y con menos de 80 de confianza.

## Consecuencias

- Aparece texto que hoy no se ve, y se puede tapar.
- Una hoja derecha tarda entre 0,2 y 0,6 s más de una lectura sola; una sin veredicto, bastante menos.
- La hoja se decodifica una vez más, en grises: 4 MB a 200 dpi. El lienzo es de 256 filas, así que la hoja entera en
  color no se arma.
- El margen ya no cuenta como lectura fiable en la cadena de ADR-190: una hoja que solo tiene texto de costado prueba los
  otros ángulos.

## Descartado

- **La hoja entera por zonas, siempre**: 30 a 60 % más de tiempo para lo mismo.
- **Buscar lo de costado en toda la hoja**: los sellos se pegan al texto de al lado y se pierden 23 palabras en lugar de 4.
- **`thresholding_method` 2**: no recupera nada que el 1 no traiga.
