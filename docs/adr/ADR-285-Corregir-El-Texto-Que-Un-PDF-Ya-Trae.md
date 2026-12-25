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
y PDFium trae BSD-3-Clause y Apache-2.0. Corre en un worker propio, sin red, y se carga al
entrar a «Editar y firmar».

### 2. Una sola pantalla, sin modos

La primera versión separaba «Agregar» de «Corregir el texto». El mantenedor lo descartó: editar tiene que permitir las dos cosas.

- Sin una herramienta elegida, un clic en un texto lo deja corregir ahí mismo. Con una elegida, el clic agrega.
- Al escribir, Enter hace un renglón nuevo; un clic afuera o Ctrl+Enter confirma, y Escape lo deja como estaba.
- Lo corregido y lo agregado se manejan igual: arrastrar o las flechas mueven, la cruz o Suprimir sacan, y el color y el tamaño
  se eligen en «Cómo sale». Hay un solo «Deshacer», en el orden en que se hizo todo.

La hoja se dibuja con los cambios ya puestos: lo que se ve es lo que se guarda. Al guardar, primero PDFium cambia el texto y
después lo agregado va encima, con el camino de siempre.

### 3. Párrafos

Un PDF guarda renglones sueltos. Los que forman un párrafo se reconocen por la letra, la separación y el borde, y se corrigen
como un solo texto:

- las palabras pasan al renglón siguiente, y se respeta si estaba justificado o si un título estaba centrado;
- los renglones que vuelven a caer igual no se tocan, y lo que no se cambió conserva su letra, su negrita y su cursiva;
- si el párrafo crece, lo de abajo se corre, con sus tablas y sus enlaces. El pie de página queda en su lugar;
- si no hay lugar, o abajo hay un casillero o una nota, no se corre nada y se avisa. **El texto no pasa a otra página**;
- si el párrafo se achica, lo de abajo no sube.

### 4. Letras

Un PDF suele traer solo las letras que usó. Si falta alguna, esa palabra va con otra letra y se avisa. Se cubren las comunes en
documentos, con las que ya vienen en el conversor de Word, sin sumar peso al instalador:

| En el PDF                             | Se usa                             |
| ------------------------------------- | ---------------------------------- |
| Arial, Helvetica, Times New Roman     | Helvetica o Times, las del lector  |
| Calibri, Cambria                      | Carlito, Caladea: miden lo mismo   |
| Arial Narrow, Courier New             | Liberation: miden lo mismo         |
| Verdana                               | DejaVu Sans, parecida              |
| Segoe UI, Open Sans, Roboto, Aptos    | Noto Sans, parecida                |
| Cualquier otra                        | La que más se parezca de las de arriba |

Cuando la letra se incluye, el PDF crece unos 200 a 300 KB.

No se ofrecen, y se avisa: los textos de una página en la que escribir cambia algo que nadie tocó, los que están dentro de un
bloque reutilizado del PDF y los que se leen de derecha a izquierda. Un escaneo no tiene texto que corregir.

### 5. Lo borrado no queda en la página

El archivo se escribe entero de nuevo, sin el texto anterior; una prueba lo busca en todo el archivo. **No es una anonimización**:
el mismo dato puede seguir en otros renglones, en los marcadores o en las propiedades. Para eso está el camino de anonimizar.

## Qué se midió

Se agregó una frase larga a un párrafo de la primera página de 53 PDF públicos o inventados. En los que son como una carta, un
contrato o un artículo, el texto se reacomoda bien. Los casos que no:

- uno con transparencias cambia en otras partes: lo detecta el control de §4;
- el texto vertical, y el que trae letras con códigos propios, puede cambiar de letra o leerse mal después;
- un renglón con superíndices no conserva bien la altura de cada parte.

## Antes de publicarlo

- Confirmar qué bibliotecas lleva compiladas PDFium y sumar sus licencias (ADR-196).
- Resolver los PDF con letras Type 3, o no ofrecer esos renglones.
- Probar un PDF con contraseña.
- Pasar por `ui/Components.md` y por el revisor.

## Alternativas

- **MuPDF**: edita bien, pero es AGPL o pago.
- **Tapar el renglón y escribir encima**: el texto viejo queda en el archivo. En Anonly no es aceptable.
