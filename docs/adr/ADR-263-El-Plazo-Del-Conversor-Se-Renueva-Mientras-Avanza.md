<!-- CONTEXT: scope=adr | dependencias=adr/ADR-257-Convertir-Archivos-Es-Una-Pantalla-Propia.md,adr/ADR-261-Los-Lienzos-Se-Sueltan-Apenas-Se-Usan.md | audiencia=humanos+IA | fase=1.3 -->

# ADR-263: El plazo del conversor se renueva mientras avanza

- Estado: Aceptado por el mantenedor el 2026-12-24
- Fecha: 2026-12-23
- Alcance: `convert-engine`
- Relacionados: [ADR-257](ADR-257-Convertir-Archivos-Es-Una-Pantalla-Propia.md),
  [ADR-261](ADR-261-Los-Lienzos-Se-Sueltan-Apenas-Se-Usan.md)

## Contexto

`pdf-tool` y `layout-to-file` tienen 120 segundos **por archivo**. Un archivo de cientos de hojas escaneadas, en una
computadora más lenta que la de desarrollo, puede necesitar más sin que nada esté trabado: armar el Word de una hoja
escaneada tarda unos 140 ms acá, y achicar una foto, varios cientos. El trabajo fallaba al final, después de haber leído
todas las hojas.

El plazo existe para cortar un trabajo que se colgó, no uno largo.

## Decisión

1. En `pdf-tool` y `layout-to-file`, los 120 segundos cuentan **desde el último avance**. Avanzar es terminar una página,
   una foto o una fuente: los mismos puntos en los que el trabajo mira si lo cancelaron.
2. El valor, el error (`CONVERT_TIMEOUT`, con `details: {}`) y los reintentos no cambian.
3. `layoutToFile` pasa a ceder el turno entre páginas. De paso, cancelar corta en la página siguiente y no al final.
4. `office-to-pdf` no cambia: LibreOffice convierte el documento entero de una vez y no avisa por dónde va.

## Consecuencias

- Un archivo largo termina en una computadora lenta. Uno colgado se corta igual, a los 120 segundos de quedarse quieto.
- El plazo ya no acota la duración total. La acota el usuario, que ve el avance y puede cancelar.

## Descartado

- **Un plazo más largo por archivo**: habría que elegir para qué computadora, y uno colgado tardaría más en cortarse.
- **Un plazo proporcional a las páginas**: el peso está en las fotos, que no se conocen antes de abrir el archivo.
