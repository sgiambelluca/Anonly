<!-- CONTEXT: scope=adr | dependencias=adr/ADR-258-Convertir-Archivos-Suma-Comparar-Limpiar-Y-El-Clic-Derecho.md,adr/ADR-272-Editar-Un-PDF-Y-Mas-Opciones-De-Pagina.md,adr/ADR-196-Las-Licencias-Del-Software-De-Terceros-Viajan-Con-El-Instalador.md,ui/Components.md | audiencia=humanos+IA | fase=sin versión -->

# ADR-285 — Corregir el texto que un PDF ya trae

- **Estado**: Propuesto. El mantenedor pidió una versión de prueba el 2026-12-25 para ver cómo queda.
- **Fecha**: 2026-12-25.
- **Alcance**: «Editar y firmar», en la pantalla «Convertir archivos». Suma una dependencia. No cambia `Contracts.md` ni toca la
  anonimización.

## Contexto

«Editar y firmar» pone cosas encima de un PDF: textos, firmas, dibujos. Lo que el PDF ya trae no se puede cambiar. `pdf-lib`, que
hace ese trabajo, no sabe leer ni reescribir el texto de una página.

## Decisión

### 1. PDFium cambia el texto

Se suma `@embedpdf/pdfium` 2.15.1 exacta: PDFium, el motor de PDF de Chrome, compilado a WebAssembly (4,6 MB). El envoltorio es MIT
y PDFium trae BSD-3-Clause y Apache-2.0. Corre en un worker propio, sin red, y se carga recién cuando el usuario elige «Corregir el texto».

### 2. Cómo se usa

«Editar y firmar» tiene dos modos: «Agregar», que es lo de siempre, y «Corregir el texto». En el segundo:

- un clic en un renglón lo deja escribir ahí mismo; Enter lo confirma y Escape lo deja como estaba;
- arrastrarlo o usar las flechas lo mueve, y Suprimir lo borra;
- del renglón marcado se cambian el color y el tamaño;
- Ctrl+Z deshace.

La hoja se dibuja con los cambios ya puestos: lo que se ve es lo que se guarda. Al guardar, primero PDFium cambia el texto y
después lo agregado va encima, con el camino de siempre.

### 3. Se toca lo menos posible

- Dentro del renglón, solo se reescribe la parte que cambió. Lo demás conserva su letra, y lo que sigue se corre.
- **El texto no pasa de un renglón a otro.** Si el nuevo es más largo, se sale por la derecha; si se sale de la hoja, se avisa.
- Un PDF suele traer solo las letras que usó. Si falta alguna, esa palabra va con Helvetica, Times o Courier, la que más se
  parezca, y se avisa.
- Si al escribir una página cambia algo que nadie tocó, su texto no se ofrece y se avisa.
- Un escaneo no tiene texto que cambiar. Tampoco se cambia el que está metido en un bloque reutilizado del PDF.

### 4. Lo borrado no queda en la página

El archivo se escribe entero de nuevo, sin el texto anterior; una prueba lo busca en todo el archivo. **No es una anonimización**:
el mismo dato puede seguir en otros renglones, en los marcadores o en las propiedades. Para eso está el camino de anonimizar.

## Qué se midió

Se probaron dos cambios por renglón en la primera página de 53 PDF públicos o inventados. En la mayoría, el texto nuevo se lee
bien y no cambia nada fuera del renglón. Los casos que no:

- uno con transparencias cambia en otras partes: lo detecta el control de §3;
- uno con letras hechas a mano (Type 3) cambia de letra en todo lo que se reescribe, y a veces pierde texto al releerlo.

## Antes de publicarlo

- Confirmar qué bibliotecas lleva compiladas PDFium y sumar sus licencias (ADR-196).
- Resolver los PDF con letras Type 3, o no ofrecer esos renglones.
- Unir los renglones de un párrafo, para que el texto se reacomode, si el mantenedor lo quiere.
- Un solo «Deshacer» para los dos modos: hoy cada uno deshace lo suyo.
- Pasar por `ui/Components.md` y por el revisor.

## Alternativas

- **MuPDF**: edita bien, pero es AGPL o pago.
- **Tapar el renglón y escribir encima**: el texto viejo queda en el archivo. En Anonly no es aceptable.
