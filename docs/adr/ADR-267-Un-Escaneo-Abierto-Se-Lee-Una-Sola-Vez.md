<!-- CONTEXT: scope=adr | dependencias=adr/ADR-257-Convertir-Archivos-Es-Una-Pantalla-Propia.md,adr/ADR-258-Convertir-Archivos-Suma-Comparar-Limpiar-Y-El-Clic-Derecho.md | audiencia=humanos+IA | fase=1.3 -->

# ADR-267: Un escaneo abierto se lee una sola vez

- Estado: Aceptado por el mantenedor el 2026-12-24
- Fecha: 2026-12-23
- Alcance: `packages/anonymization-core/src/file-tools.ts`. Sin cambios de contrato
- Relacionados: [ADR-257](ADR-257-Convertir-Archivos-Es-Una-Pantalla-Propia.md),
  [ADR-258](ADR-258-Convertir-Archivos-Suma-Comparar-Limpiar-Y-El-Clic-Derecho.md)

## Contexto

En «Convertir archivos», pasar un escaneo a Word y después a texto lo lee entero dos veces. Leer es casi todo el tiempo: en un
documento de 62 hojas, la segunda conversión tarda 101 s y la primera 108. Las dos lecturas dan las mismas palabras, porque
salen de la misma hoja, a la misma resolución y con los mismos idiomas.

## Decisión

1. **Las palabras leídas de cada hoja se guardan mientras el archivo está abierto**, en su entrada de `files`. Las usan todos
   los caminos que leen escaneos: pasar a otro formato, hacer que se pueda buscar, PDF/A y comparar.
2. **Al OCR van solo las hojas que faltan.** El progreso cuenta solo esas. Si no falta ninguna, no se carga el OCR.
3. **Una hoja que no se pudo leer no se guarda**: se intenta de nuevo en la conversión siguiente. Si vuelve a fallar, el archivo sale
   igual con las demás. Solo falla si no hay ninguna hoja leída.
4. **Se sueltan en `close` y en `dispose`.** No van a disco. Son las mismas palabras que ya pasaban por memoria, y el PDF abierto ya
   está ahí.
5. Reparar un PDF lee antes de que el archivo esté abierto: no guarda nada, porque las hojas del PDF reparado pueden medir otra cosa.

## Medición

Mac de 8 GB, perfil Intermedio. El documento pasa a Word y después, sin cerrarlo, a texto. Una vuelta, contra la primera vuelta del
[punto de partida](../roadmap/mediciones/transversal/Conversor_Base_Mac_8GB_2026-12-23.md).

| Documento | A Word | A texto | Pico al pasar a texto |
| --- | --- | --- | --- |
| C2, 11 hojas | 31,1 → 31,1 s | 28,5 → 0,9 s | 1.824 → 1.317 MiB |
| C3, 19 hojas | 39,2 → 39,2 s | 33,6 → 0,4 s | 1.874 → 1.258 MiB |
| C7, 20 hojas | 29,6 → 29,6 s | 24,0 → 0,9 s | 1.547 → 1.110 MiB |

El texto de las dos salidas es idéntico al del punto de partida en los tres.

## Consecuencias

- La segunda conversión del mismo escaneo no espera al OCR.
- La primera tarda lo mismo.
- Cancelar a mitad de una lectura no guarda las hojas ya leídas: `processSession` entrega todas juntas al final.
- Cuesta memoria mientras el archivo está abierto. Son palabras y sus posiciones, no imágenes.
