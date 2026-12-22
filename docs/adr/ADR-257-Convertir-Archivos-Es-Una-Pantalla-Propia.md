<!-- CONTEXT: scope=adr | dependencias=roadmap/Plan_1.3.md,adr/ADR-240-Word-Excel-Y-PowerPoint-Entran-Por-Un-LibreOffice-Compilado-Por-Nosotros.md,adr/ADR-246-PDF-A-Sale-Del-Fork-De-Pdf-Lib-Que-Reemplaza-Al-Original.md,adr/ADR-250-La-Interfaz-Sin-Ruido-Saca-Lo-Que-No-Suma.md,core/Convert_Engine.md,core/PDF_Engine.md,core/OOXML.md,core/Contracts.md,ui/Interfaz_Sin_Ruido.md | audiencia=humanos+IA | fase=1.3 -->

# ADR-257 — Convertir archivos es una pantalla propia

- **Estado**: Aceptado por el mantenedor el 2026-12-22, con el lienzo aprobado el
  mismo día y las tres acciones de §6 que pidió sumar.
- **Fecha**: 2026-12-22.
- **Ampliado por**: [ADR-258](./ADR-258-Convertir-Archivos-Suma-Comparar-Limpiar-Y-El-Clic-Derecho.md), que suma
  acciones y opciones, y reemplaza el orden de §7.
- **Alcance**: `apps/react-client`, el façade, `convert-engine`, `pdf-engine` y
  `@anonly/ooxml`. Cambia contratos: ver §8.

## Contexto

Anonly ya abre PDF, imágenes y Office, arma PDF, lee escaneos y escribe Word.
Con esas piezas puede hacer también lo que muchas personas resuelven subiendo
documentos sensibles a un sitio web: pasar de un formato a otro, unir, separar.
El mantenedor pidió que la 1.3 lo ofrezca como sustituto local de esos sitios,
en una pantalla propia y no en un diálogo.

## Decisión

### 1. Primero el archivo, después el menú

En Inicio, debajo de «Ver y editar los formatos», una tarjeta «Convertir
archivos» abre la pantalla. Ahí se suelta uno o varios archivos. Anonly los abre
y recién entonces pregunta «¿Qué querés hacer?», con lo que sirve para ellos:

| Qué se cargó | Qué se ofrece |
|---|---|
| Un PDF | Pasar a Word, a Excel o a imágenes; ordenar, girar o borrar páginas, separar, recortar los márgenes, numerar; achicar, preparar para archivar, marca de agua, contraseña |
| Un PDF escaneado | Lo mismo y «Hacer que se pueda buscar» |
| Varios PDF | Unir, pasar a Word, a Excel o a imágenes; achicar, preparar para archivar, marca de agua, contraseña |
| Un Office | Pasar a PDF |
| Varios Office, o tipos mezclados | Pasar a PDF, unir en un solo PDF |
| Imágenes | Pasar a PDF, cambiar el formato y, si son varias, unir |

Si hay una sola acción posible, se entra directo a su detalle. Agregar o quitar
archivos vuelve a armar el menú.

A la izquierda queda el archivo: la grilla de páginas con un solo PDF, o la
lista. A la derecha, el menú y después el detalle de la acción. Lo que se puede
ver antes de aplicarlo se ve sobre las páginas: el orden, los cortes, los
números, el recorte y la marca de agua.

### 2. Convertir no anonimiza

El archivo sale con todo su contenido. La pantalla lo dice una vez, en la zona
de carga: «Se convierten con todo su contenido. Para ocultar datos, abrí el
documento desde Inicio.»

Por eso un Office **no** pasa por el camino de ADR-240 §5 y ADR-243 §1, que
quita comentarios y cambios. Pasa por uno fiel, con estas opciones:

| Tipo | Opción | Al abrir |
|---|---|---|
| Word | Incluir los comentarios, como notas del PDF (ver la nota de abajo) | No |
| Word | Mostrar los cambios sin aceptar | Sí |
| Excel | Cada hoja en una sola página | No |
| PowerPoint | Incluir las notas del orador | No |

**Los comentarios no van en el margen**, como decía el lienzo: al probarlo en la
app, nuestro LibreOffice falla con cualquier comentario. Quedan como notas del
PDF, al lado del texto comentado y con su autor. El ícono de la nota puede tapar unas
letras; en un lector de PDF se puede mover.

El resultado de una conversión nunca entra solo al flujo de anonimizar, ni al
revés.

### 3. El resultado

Al terminar, el panel ofrece «Guardar», «Hacer otra cosa con este archivo» y
«Elegir otros archivos». Con varios archivos, uno que falla muestra su motivo en
la fila y los demás siguen. Cancelar vuelve al detalle con las opciones puestas.

El original no se modifica nunca.

### 4. Lo que el lienzo no muestra

- **PDF firmado.** Cambiar un PDF invalida su firma digital. Si algún archivo
  está firmado, el detalle lo dice: «Este PDF está firmado. El archivo nuevo sale
  sin la firma digital.» El sello que se ve en la página queda. La firma rota no
  se copia.
- **PDF con contraseña.** Al abrirlo se pide con el diálogo de siempre. En lugar
  de «Poner contraseña», el menú ofrece «Quitar la contraseña». El resultado de
  cualquier otra acción conserva la que tenía, salvo unir: ese PDF sale sin
  contraseña y el detalle lo avisa. Anonly no intenta averiguarla.
- **PDF que se abre, pero restringe la edición.** Se pide la contraseña de
  permisos. Sin ella, la acción no se ofrece.
- **Guardar varios.** Se elige una carpeta una sola vez. Si ya hay un archivo con
  ese nombre, el nuevo lleva un número: nunca se pisa uno existente.
- **Con documentos abiertos.** La pantalla se abre desde Inicio, que se ve cuando
  no hay ninguno. Una conversión no compite por memoria con un análisis.

### 5. PDF a Word

LibreOffice no sirve para esto: importa el PDF en Draw, deja cada renglón en su
propio cuadro, y nuestro binario no trae Draw. Se reconstruye el documento con
código propio, sin dependencias nuevas:

1. El PDF Engine lee cada página: textos con su lugar, tipografía y color,
   trazos e imágenes.
2. `@anonly/ooxml` arma renglones, párrafos, tablas y encabezados, y escribe el
   `.docx`.
3. Una página sin texto pasa antes por el OCR.

La idea y varias reglas siguen a [pdf2docx](https://github.com/ArtifexSoftware/pdf2docx)
(MIT) y [exactdoc](https://github.com/ebt55/exactdoc) (Apache 2.0). Los dos son
de Python y no se incluyen. Si se porta código, su licencia entra al aviso de
terceros (ADR-196).

Un ensayo del 2026-12-22 con cuatro PDF reales, 81 páginas en total, dio esto:

| Muestra | Páginas | Palabras conservadas |
|---|---:|---:|
| R1, escaneo | 20 | Sin texto: necesita OCR |
| R2 | 5 | 97,3 % |
| R3 | 5 | 98,4 % |
| R4 | 51 | 99,96 % |

Se midió sobre el texto del Word. En las páginas miradas, la forma se parece
al original. Quedó por resolver:

- los pies y encabezados entraron como texto común, y empujaron R4 de 51 a 102
  páginas;
- el texto girado de los márgenes se perdió;
- un código de barras hecho con una tipografía salió como letras;
- apareció un texto que en el original no se ve. El color y la visibilidad se
  tienen que respetar;
- la muestra no tenía tablas con líneas, así que no se probaron;
- el escaneo no se probó con OCR.

**PDF a Word es parte de la 1.3** (decisión del mantenedor, 2026-12-22): la
pantalla tiene que ofrecer el mayor soporte posible, y la versión no sale sin
esta acción. Antes de publicarla se resuelven los cuatro primeros puntos y se
prueban las tablas y el escaneo. Su detalle dice qué se conserva y qué conviene
revisar.

### 6. Excel, recorte y PDF/A

- **Pasar a Excel** usa la misma lectura de tablas que §5. Pasan solo las tablas:
  una hoja por tabla, o todas en una. Si el PDF no tiene ninguna, se dice y no se
  guarda un archivo vacío.
- **Recortar los márgenes** ajusta al contenido o saca la misma medida de los
  cuatro lados. Cambia el área visible de la página y no borra nada: el detalle lo
  avisa, porque alguien podría usarlo para esconder un dato.
- **Preparar para archivar** da un PDF/A. Un PDF ajeno puede no traer sus
  tipografías, y PDF/A las exige: esa página pasa a ser una imagen con texto que
  se puede buscar. PDF/A no admite contraseña, así que el resultado sale sin ella y
  el detalle lo dice. El nivel que se declara se verifica con un validador antes de
  publicar la acción.

**Formatos viejos.** `.doc`, `.xls`, `.ppt` y OpenDocument quedaron afuera de la
1.2 (ADR-238). Nuestro LibreOffice trae sus lectores y la prueba del 2026-12-22
salió bien: los seis se convirtieron a PDF con el mismo texto que su par moderno,
cada uno en unos 3 s. Entran en esta pantalla, solo para convertir. El flujo de
anonimizar no cambia. Eran archivos sintéticos de una línea: falta probar otros
con formato y fotos. Se suman después del paso 1, con su cambio de contrato para
reconocerlos por el contenido.

### 7. Orden de implementación

> El orden vigente está en ADR-258 §9.

1. La pantalla con Office e imágenes a PDF, y unir.
2. PDF a Word (§5) y a Excel (§6). Va temprano porque es lo más difícil y la 1.3
   lo necesita.
3. Las páginas de un PDF: ordenar, girar, borrar, separar, recortar, numerar,
   marca de agua, contraseña y pasar a imágenes.
4. «Hacer que se pueda buscar», «Achicar el archivo» y «Preparar para archivar».

Los cuatro pasos entran en la 1.3. Durante el desarrollo, el menú solo muestra
lo que ya funciona.

### 8. Dónde vive cada parte

| Parte | Módulo |
|---|---|
| Abrir, elegir el camino, avance y cancelación | Façade: un puerto nuevo, `files`, separado de `orchestrator` |
| Office a PDF fiel, imágenes, y todo lo que cambia un PDF | `convert-engine`, que ya tiene `@cantoo/pdf-lib` y LibreOffice |
| Leer la forma de una página | `pdf-engine` |
| Miniaturas y páginas como imagen | `render-engine`, con `rasterizePage`, sin cambios |
| Texto de un escaneo | `ocr-engine`, sin cambios |
| Escribir el Word y el Excel | `@anonly/ooxml` |

El puerto `files` no crea un `Document`, no toca la etapa del pipeline y no emite
los eventos de un documento: la cola y las sesiones de ADR-252 no se enteran. Un
archivo abierto ahí se libera al quitarlo o al salir de la pantalla.

Los tipos, los eventos y los error codes van primero a `core/Contracts.md` y a
cada spec, un paso de §7 por vez, antes de su código (R-2, R-19).

## Consecuencias

- El motor de conversión suma un segundo camino para Office. El de anonimizar no
  cambia, y un test tiene que probar que un Word con comentarios sigue saliendo
  limpio por ahí.
- La pantalla necesita sus propios tests de punta a punta, en claro y en oscuro.
- La capa de texto invisible la escribe hoy el Export Engine. Al llegar al paso 4
  hay que moverla a un paquete puro, porque un motor no importa a otro.
- No hay dependencias nuevas.

## Alternativas descartadas

- **Tarjetas de herramientas primero**: fue el primer prototipo. Obligaba a saber
  el nombre de la herramienta antes de mostrar el archivo.
- **Un diálogo sobre Inicio**: no entran la grilla de páginas y las opciones.
- **LibreOffice para PDF a Word**: §5.
- **[pdf_oxide](https://github.com/yfedoseev/pdf_oxide)** (WASM, MIT): suma 54 MB
  y pone cada tramo de texto en un marco fijo. Se ve igual, pero cuesta editarlo.
- **MuPDF y PyMuPDF**: licencia AGPL.
- **Nutrient y Aspose**: pagos.
- **HEIC**: sigue afuera (ADR-238).
