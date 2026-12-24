<!-- CONTEXT: scope=adr | dependencias=adr/ADR-258-Convertir-Archivos-Suma-Comparar-Limpiar-Y-El-Clic-Derecho.md,adr/ADR-257-Convertir-Archivos-Es-Una-Pantalla-Propia.md,core/Contracts.md,core/Convert_Engine.md,ui/Components.md | audiencia=humanos+IA | fase=1.3 -->

# ADR-272 — Editar un PDF, y más opciones al numerar, marcar y separar

- **Estado**: Aceptado por el mantenedor el 2026-12-24, con el lienzo aprobado el mismo día.
- **Fecha**: 2026-12-24.
- **Alcance**: la pantalla «Convertir archivos». Cambia `Contracts.md` §3.6. Reemplaza parte de ADR-258 §8 y §13.

## Contexto

El mantenedor comparó la pantalla con iLovePDF antes de publicar la 1.3. Estaban casi todas las herramientas, pero con menos
opciones: la marca de agua era solo un texto, el número iba en dos lugares, separar no admitía rangos, y sobre la página solo se
podía escribir, tildar y firmar.

## Decisión

### 1. Editar y firmar

Reemplaza a «Completar y firmar», y conserva todo lo que hacía (ADR-258 §8). Suma:

- **Agregar**: una imagen.
- **Dibujar y marcar**: resaltar, lápiz, línea, flecha, recuadro y círculo.
- **Cómo sale**: color, letra (Helvetica, Times o Courier), tamaño, negrita y grosor.

Reglas:

- **No cambia el texto que el PDF ya trae.** Un PDF guarda dónde va cada letra y no párrafos, y muchas veces solo las letras que
  usa. Para corregir un texto se pasa a Word y se vuelve a PDF.
- **No hay figuras rellenas.** El recuadro y el círculo son solo el borde, y el resaltado deja leer lo de abajo: nada parece una
  tachadura, porque lo de abajo sigue en el archivo (ADR-258 §8).
- **Las letras son las que todo lector de PDF ya tiene.** No se incrusta ninguna, y no hay dependencias nuevas.

### 2. Numerar

Seis lugares, tres márgenes, letra, tamaño, color, qué páginas y en qué número empezar. El texto es «1», «1 de 14» o «Página 1».
Para imprimir doble faz, el número queda del lado de afuera: en las páginas pares se espeja.

**«Empezar en» es el número de la primera página numerada**, no el de la primera del archivo. Así, dejar la tapa afuera y que la
segunda diga 1 son dos opciones, y no hace falta «Dejar la primera sin número», que se va.

### 3. Marca de agua

Un texto o una imagen; en diagonal, horizontal o vertical; una vez o repetida; con su tamaño, su transparencia, su color, y qué
páginas. Va encima o debajo de lo que tiene la página. Debajo de un escaneo no se ve, porque la foto ocupa toda la hoja: la pantalla
lo dice.

### 4. Separar

«Por rangos» saca solo las páginas elegidas, un PDF por rango o todos juntos en uno. «Cada tantas páginas» reemplaza a «Una página
por archivo», que es lo mismo con 1.

### 5. Agregar

Corrige ADR-258 §13. Arriba vuelve «Agregar archivos», y «Agregar páginas de otro PDF» es una opción más del panel, en «Páginas».

### 6. Lo que se ve es lo que sale

Dónde cae un número o una marca lo calculan funciones puras de `@anonly/shared` (`page-marks.ts`), y las usan la pantalla y el motor.

## Consecuencias

- `number-pages`, `watermark-pdf`, `PdfSplit` y `PdfStamp` cambian de forma. La 1.3 no se publicó, así que no hay compatibilidad que cuidar.
- Sin eventos, códigos de error ni trabajos nuevos.

## Alternativas descartadas

- **Encadenar herramientas** y **crear casilleros**: el mantenedor las dejó afuera el 2026-12-24.
- **Corregir el texto existente**: §1.
