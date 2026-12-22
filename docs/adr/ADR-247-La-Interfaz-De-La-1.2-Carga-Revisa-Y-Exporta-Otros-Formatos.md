<!-- CONTEXT: scope=adr | dependencias=roadmap/Plan_1.2.md,adr/ADR-238-El-Formato-De-Origen-Se-Reconoce-Por-El-Contenido-Y-La-Salida-Se-Elige-Al-Exportar.md,adr/ADR-239-Una-Imagen-Suelta-Entra-Como-Un-PDF-Armado-Por-Un-Motor-Nuevo.md,adr/ADR-240-Word-Excel-Y-PowerPoint-Entran-Por-Un-LibreOffice-Compilado-Por-Nosotros.md,adr/ADR-242-Un-Office-Con-Contrasena-Se-Descifra-Antes-De-Convertir.md,adr/ADR-243-El-Word-Se-Limpia-Al-Entrar-Y-El-Word-Limpio-Sale-De-Ese-Paquete.md,adr/ADR-244-El-PDF-Con-Texto-Lleva-Solo-El-Texto-Que-Se-Ve.md,adr/ADR-245-Un-Escaneo-Con-Capa-Invisible-Se-Lee-Con-OCR-Al-Importar.md,adr/ADR-246-PDF-A-Sale-Del-Fork-De-Pdf-Lib-Que-Reemplaza-Al-Original.md,ui/Components.md,ui/UX_Guidelines.md,ui/React_Client.md | audiencia=humanos+IA | fase=1.2 -->

# ADR-247 — La interfaz de la 1.2 carga, revisa y exporta otros formatos

- **Estado**: Aceptado por el mantenedor el 2026-12-11, con el lienzo
  aprobado el mismo día.
- **Enmendado por ADR-250** (2026-12-17, interfaz sin ruido): §2: los chips de formato llevan el ícono de documento en su color, sale la línea «PDF, Word, Excel, PowerPoint o una imagen…», y el paso 3 de «Cómo funciona» pasa a «Exportás una copia limpia». Ver ADR-250 §2.
- **Enmendado por ADR-256** (2026-12-22, varios documentos): §3: los avisos se resumen en un botón que abre el globo, también con uno solo.
- **Fecha**: 2026-12-11.
- **Decidido por**: el mantenedor aprobó el lienzo «Anonly 1.2 — UI de
  otros formatos», en claro y en oscuro, y respondió las cuatro preguntas
  que dejaba abiertas:
  1. los textos de los avisos de carga van como están en el lienzo (§2);
  2. la revisión de un Word avisa si trae una marca de agua o un WordArt
     (§3);
  3. la salida elegida no se recuerda entre exportaciones (§5);
  4. si el Word limpio no sale por datos sin ubicar, el botón principal
     exporta el PDF de imagen, y «Elegir otra salida» vuelve al diálogo (§5).

  Al pasarlo a este ADR, el planificador sumó cinco cosas que el lienzo no
  tenía, y que el mantenedor puede cambiar:
  - el texto del aviso de la marca de agua o el WordArt y su globo (§3);
  - «N avisos» cuando la ranura del encabezado tiene más de uno (§3);
  - el texto del separador del texto que no se ve, que el lienzo
    describía con «un encabezado que no se usa», algo que `cleanDocx` borra
    al entrar (§3);
  - el texto de `IMAGE_TOO_LARGE` con `reason: "side"` (§2);
  - «El documento ya tenía texto» en el paso «Leyendo» (§2).
- **Enmienda**: con este ADR, el mismo día, ADR-243 (§10), ADR-245 §1 y
  ADR-246 §2.
- **Origen**: `Plan_1.2.md` §7, que dejaba pendiente el diseño del diálogo
  de exportar, y §10, que pedía la interfaz de carga y de exportar en
  `Components.md` y `UX_Guidelines.md`.

## Contexto

Los ADR-238 a 246 deciden qué entra, cómo se convierte y qué sale. Fijan
algunos textos (los avisos de ADR-238 §4 y de ADR-239 §6) y dejan para la
interfaz cómo se ve cada cosa. Este ADR lo fija, con el lienzo como fuente
visual. Lo que no nombra queda como en la 1.1.

## Decisión

### 1. Alcance

Cuatro momentos, como las cuatro páginas del lienzo: la entrada (§2), la
revisión (§3), el diálogo de exportar (§5) y Configuración (§6). Todo vale en
claro y en oscuro (§7). Ningún componente nuevo cambia de alto según su
contenido: los avisos van en ranuras fijas o en globos flotantes
(`UX_Guidelines.md`, reglas fijas de la 1.1).

### 2. La entrada

**La zona de carga** (`LoadScreen`, `DropZone`):

- dice «documento», no «PDF»: «Arrastrá un documento acá», «Elegir archivo»,
  y debajo «PDF, Word, Excel, PowerPoint o una imagen. Se abre en tu
  computadora.», con un chip por formato;
- arrastrando encima, «Soltalo para abrirlo»; abriendo, «Abriendo
  &lt;archivo&gt;…»;
- el paso 3 de «Cómo funciona» dice «Un PDF armado desde cero o, si
  cargaste un Word, el mismo Word limpio.».

**Un archivo que no entra** vuelve a la zona de carga con su aviso, en el
estado de error de la `DropZone`, como el error de importación de la 1.1.
Cada aviso lleva un título corto, el nombre del archivo y un texto que dice
qué hacer. Los textos, aprobados como están en el lienzo:

| Código | Título | Texto |
|---|---|---|
| `FORMAT_UNSUPPORTED`, `unknown` | Anonly no puede abrir este archivo | Anonly no puede abrir este archivo. Acepta PDF, Word, Excel, PowerPoint e imágenes. |
| `FORMAT_UNSUPPORTED`, `office-legacy` | Es un Office de una versión vieja | Es un archivo de una versión vieja de Office. Abrilo en Office y guardalo como .docx, .xlsx o .pptx. |
| `FORMAT_UNSUPPORTED`, `office-variant` | Tiene macros o es una plantilla | Este archivo de Office tiene macros o es una plantilla. Abrilo en Office y guardalo como documento normal: .docx, .xlsx o .pptx. |
| `FORMAT_UNSUPPORTED`, `opendocument` | Es un archivo de OpenDocument | Anonly no abre archivos de OpenDocument. Guardalo como .docx, .xlsx o .pptx y cargalo de nuevo. |
| `FORMAT_UNSUPPORTED`, `google-shortcut` | Es un acceso directo de Google | Es un acceso directo de Google, no el documento. Abrilo en Google, descargalo con Archivo → Descargar como Word, Excel o PowerPoint, y cargá ese archivo. |
| `FORMAT_UNSUPPORTED`, `heic` | Es una foto HEIC | Anonly no abre fotos HEIC, el formato del iPhone. Pasala a JPEG o PNG y cargala de nuevo. Para que el iPhone saque las fotos en JPEG: Ajustes → Cámara → Formatos → Más compatible. |
| `FORMAT_UNSUPPORTED`, `office-encryption` | Tiene una protección que Anonly no abre | Este archivo usa un tipo de protección que Anonly no abre. Abrilo en Office, guardalo sin contraseña y cargalo de nuevo. |
| `IMAGE_TOO_LARGE`, `pixels` | La imagen es demasiado grande | La imagen es demasiado grande: tiene N megapíxeles y Anonly abre hasta 50. Achicala y cargala de nuevo. |
| `IMAGE_TOO_LARGE`, `side` | La imagen es demasiado grande | La imagen es demasiado grande: uno de sus lados pasa los 16.384 píxeles que abre Anonly. Achicala y cargala de nuevo. |
| `IMAGE_TOO_LARGE`, `pages` | Tiene demasiadas páginas | El archivo tiene demasiadas páginas. |
| `IMAGE_DECODE_FAILED` | No se pudo leer la imagen | No se pudo leer la imagen. Puede estar dañada o en una variante que Anonly no abre. Probá guardarla de nuevo como PNG o JPEG. |
| `OFFICE_CONVERT_FAILED` | No se pudo abrir el documento | Anonly no pudo abrir este &lt;Word, Excel o PowerPoint&gt;. Probá abrirlo en Office, guardarlo de nuevo y cargarlo. |
| `CONVERT_TIMEOUT` | Tardó demasiado en abrirse | El documento tardó demasiado en abrirse. Si es muy grande, probá separarlo en archivos más chicos. Con una imagen: «La imagen tardó demasiado en abrirse.» |

`OFFICE_CONVERT_FAILED` no dice «dañado»: el archivo puede estar sano y ser
el conversor el que no lo abre (ADR-240 §8). El de `side` no estaba en
el lienzo: lo agrega este ADR, porque ADR-239 §6 no le da texto. Los textos viven en
`pipelineErrorPresentation.ts`, como los de la 1.1.

**La espera** (`ScanScreen`, `ScanSteps`) mantiene los cuatro pasos fijos de
la 1.1, dibujados igual. Convertir es parte de «Abriendo»: el paso cambia su
descripción según el formato, y no se suma un paso.

| Formato | «Abriendo» | Texto de la barra | Debajo de la barra |
|---|---|---|---|
| PDF | Carga el archivo | Abriendo el documento… | — |
| Word | Pasa el Word a páginas | Convirtiendo el Word en páginas… | Un Word grande puede tardar unos segundos. |
| Excel | Pasa las hojas a páginas | Convirtiendo el Excel en páginas… | Cada hoja sale como la imprimiría Excel. |
| PowerPoint | Pasa cada diapositiva a una página | Convirtiendo el PowerPoint en páginas… | Un PowerPoint grande puede tardar unos segundos. |
| Imagen o TIFF | Arma una página por imagen | Abriendo las imágenes… | Después se leen como un escaneo. |

- **Un Office lleva una barra indeterminada**: LibreOffice no avisa por
  página (ADR-240 §7).
- **Una imagen o un TIFF cuenta «página N de M»** (ADR-239 §2).
- Los otros tres pasos no cambian: «Leyendo» (Saca el texto de cada
  página), «Escaneando» (Busca datos sensibles) y «Ordenando» (Agrupa lo
  encontrado). «Leyendo» se marca terminado sin OCR, como en la 1.1, con
  «El documento ya tenía texto» en lugar de «El PDF ya tenía texto».

**Un Office con contraseña** usa el `PasswordDialog` del PDF (ADR-242):
título «El documento tiene contraseña», texto «Escribí la contraseña de
&lt;archivo&gt; para abrirlo. Anonly la usa solo para abrir el archivo y no
la guarda.», y con una contraseña equivocada «La contraseña no es correcta.
Probá de nuevo.». Botones «Cancelar» y «Abrir». Las reglas de seguridad del
diálogo no cambian.

### 3. La revisión

- **Cada página se dibuja con su proporción real**: hoja apaisada,
  diapositiva 16:9, carta, una sección apaisada en un Word. Deja de
  estirarse a A4 (`Plan_1.2.md` §4). La etiqueta de la página la nombra
  («Página 3 de 14 · diapositiva 16:9»).
- **El encabezado nombra el formato** («contrato_locacion.docx · Word · 9
  páginas»), y el botón pasa de «Exportar PDF» a «Exportar».

**Las páginas del texto que no se ve** (`Page.origin: "unseen-text"`,
ADR-243 §4) van al final, como las pone el Core:

- antes de la primera, un separador de ancho completo con el título «Texto
  del Word que no se ve en sus páginas» y el texto «Anonly lo encontró
  adentro del archivo, en un cuadro, una forma o un campo que no se ve
  entero en las páginas. Revisalo como el resto. Lo que tapes acá se
  reemplaza en su lugar del Word limpio. Estas páginas no van en el PDF.»;
- cada una con borde punteado, la marca «No va en el PDF» y la etiqueta
  «Texto que no se ve · 1 de N»;
- el encabezado cuenta «9 páginas y 1 de texto que no se ve»;
- en el panel de entidades, un dato que aparece solo ahí lleva la etiqueta
  «Solo en texto que no se ve» y la explicación «La marca punteada avisa que
  el dato está solo en esas páginas: en el PDF no aparece, y en el Word
  limpio se reemplaza en su lugar.»;
- se revisan, se tapan y se editan como cualquier página.

**La ranura de avisos del encabezado** es la de la 1.1: la del análisis
incompleto y los formatos que no se aplicaron (ADR-229 §7). Tiene ancho y
alto fijos, y sin avisos dice «Análisis completo». La 1.2 suma dos avisos:

- **Escaneos leídos con el texto del escáner** (ADR-245 §7), con la opción
  de §6 apagada: «N páginas se leyeron con el texto del escáner, no desde la
  imagen. Revisalas.», con «Ir a la página N». La etiqueta de cada una de
  esas páginas suma la marca «Leída con el texto del escáner».
- **Marca de agua o WordArt** (`Document.figureText`, ADR-243 §10.2): «Este
  Word tiene una marca de agua o un WordArt, y Anonly no busca datos ahí.»,
  con «Qué hacer», que abre un globo flotante: «Si tiene un dato, sacalo en
  Word y cargá el archivo de nuevo. En el PDF sale tal como se ve.» No lleva
  «Ir a la página»: el Core no dice en qué página está.

Los dos no coinciden nunca: uno es de un PDF y el otro de un Word. Si
coincide uno de ellos con un aviso de la 1.1, la ranura dice «N avisos» con
«Ver avisos», que abre un globo flotante con cada aviso y su botón. Así la
ranura nunca cambia de tamaño.

### 4. Lo que no cambia

Los estados de la 1.1 (sin documento, escaneando, revisando, exportando, con
error), el panel de entidades, los modos de reemplazo, la búsqueda, la
selección y los atajos quedan como están. Un Excel o un PowerPoint se
revisan en el mismo visor, como páginas impresas (`Plan_1.2.md` §3).

### 5. El diálogo de exportar

**El nombre y la salida van en una fila**: el campo «Nombre del archivo»
tiene solo el nombre, sin extensión (por defecto «&lt;nombre&gt;-anonimizado»),
y pegado a su derecha va un desplegable que muestra la extensión y el nombre
de la salida. Al exportar, el nombre es el del campo más
`exportExtension(output)`.

**Las salidas** son las de `exportOutputsFor(document.sourceFormat)`: tres
con un Word y dos con todo lo demás. Cada una con su nombre y una línea que
dice qué cambia:

| Salida | Extensión | Nombre | Línea |
|---|---|---|---|
| `docx` | .docx | Word limpio | El mismo Word, con los datos reemplazados. Sin comentarios, cambios guardados ni datos del autor. |
| `pdf-image` | .pdf | PDF de imagen | Cada página es una imagen. Lo que no se detectó se ve, pero no se puede copiar. |
| `pdf-text` | .pdf | PDF con texto | La misma imagen, con el texto que se ve para buscar y copiar. También se copia lo que no se detectó. |

- **Viene elegida la del formato que entró** (`defaultExportOutput`, ADR-238
  §5): el Word limpio con un Word, el PDF de imagen con todo lo demás. **No
  se recuerda la última elegida**: cada exportación empieza de nuevo.
- **Con `Document.docxUnavailable`**, el Word limpio se ve en la lista,
  deshabilitado, con «No disponible para este documento.», y viene elegido
  el PDF de imagen. Arriba del formulario, un aviso informativo con el título
  «El Word limpio no está disponible para este documento» y el motivo:
  - `too-large`: «Es demasiado grande para rearmar el Word dentro del límite
    de memoria de Anonly. Podés exportarlo en PDF.»;
  - `align-failed`: «No se pudo preparar el Word limpio al abrir el
    documento. Podés exportarlo en PDF.».
- **La tarjeta de resumen** dice, con el Word limpio, «Formato: Igual al
  original, con su diseño, estilos y tablas»; con un PDF, las páginas de la
  copia, y si hay páginas del texto que no se ve, que no van.

**PDF/A no se ve ni se elige** (enmienda de ADR-246 §2): el cliente manda
`pdfA: true` con `pdf-image` y `pdf-text`, y `false` con `docx`. Ningún texto
de la app nombra PDF/A.

**La casilla «Agregar una página con la referencia de marcadores»** se
ofrece con las tres salidas (enmienda de ADR-243, §10.1). Su descripción:

- con un PDF: «Explica qué significa cada marcador. Solo los tipos: nunca
  los datos originales.»;
- con el Word limpio: «Una tabla al final del Word que explica qué significa
  cada marcador. Solo los tipos: nunca los datos originales.».

**Debajo, una ranura de alto fijo** (62 px) con una de tres cosas:

1. Con el Word limpio y páginas del texto que no se ve: «Antes de exportar,
   revisá la página N: junta texto del Word, como cuadros o formas, que no
   aparece en las demás páginas pero sí va en el Word limpio.», con «Ir a la
   página N», que cierra el diálogo y lleva al visor. Es un aviso, no
   bloquea.
2. Con el Word limpio sin esas páginas: «El Word limpio sale sin
   comentarios, control de cambios, datos del autor, texto oculto, macros ni
   vínculos a otros archivos.»
3. Con un PDF: «El PDF sale sin los datos del archivo original: ni el autor,
   ni el programa, ni las fechas, ni los comentarios.»

**Escaneos leídos con el texto del escáner** (ADR-245 §7): con la opción de
§6 apagada, el diálogo lo repite arriba del formulario, con «Páginas 2, 3 y
5» y «Ir a la página 2»:

- con el PDF con texto: «3 páginas van a salir sin texto» y «Son escaneos
  que ya traían texto, y se leyeron solo con ese texto, porque en
  Configuración está apagado leer también la imagen. En el PDF con texto
  salen solo como imagen.»;
- con las otras salidas: «3 páginas se leyeron con el texto del escáner» y
  «Son escaneos que ya traían texto, y se leyeron solo con ese texto, porque
  en Configuración está apagado leer también la imagen. Un dato que se ve en
  la imagen puede no estar detectado.».

No bloquea la exportación, como las páginas ilegibles (ADR-190).

**Cuando el Word limpio no sale**, el diálogo cambia a un estado de error,
con el mismo alto, «Cerrar» y un botón principal «Exportar en PDF de imagen»:

- `EXPORT_DOCX_UNLOCATED`: título «No se pudo armar el Word limpio»; texto
  «Estos N datos se ven en las páginas, pero Anonly no los encontró adentro
  del archivo de Word, así que no puede reemplazarlos ahí. Para no sacar un
  Word con un dato a la vista, no lo generó. El PDF sí los tapa, porque se
  arma con las páginas que revisaste.»; una fila por dato, con su tipo, su
  valor, su página e «Ir a la página N». El error trae solo la página y la
  caja de cada reemplazo (`details.replacements`); el tipo y el valor los
  pone la UI con la aparición de esa caja, y nunca salen a un log; y «Elegir otra salida», que vuelve al
  formulario con el PDF de imagen elegido.
- `EXPORT_DOCX_VERIFY_FAILED` y `EXPORT_PDF_TEXT_VERIFY_FAILED`: título «El
  archivo no pasó el control final y no se guardó»; texto «Antes de guardar,
  Anonly vuelve a leer el archivo terminado y comprueba que no quede ningún
  dato que reemplazaste. Esta vez algo no dio bien, así que no guardó nada:
  es preferible a sacar un archivo con un dato a la vista. El PDF de imagen
  se arma de otra forma y se puede exportar. Si vuelve a pasar, avisanos
  desde «Reportar un problema», sin adjuntar el documento.»

Los dos errores dejan el documento en su etapa (ADR-243 §9, punto 8).

### 6. Configuración

`OcrConfig.readHiddenLayer` (ADR-245 §5) es una **casilla**, no un
interruptor, en la sección «Análisis», debajo de los idiomas, con el
subtítulo «Escaneos que ya traen texto»:

- etiqueta: «Leer también la imagen de los escaneos que ya traen texto»;
- ayuda: «Ese texto lo puso el escáner y puede estar mal leído: un nombre
  mal leído queda sin tapar. Marcala para que Anonly también lea la imagen.
  Tarda de 1 a 2 segundos más por página.»;
- **viene destildada** (enmienda de ADR-245 §1);
- con un documento abierto, al guardar se vuelve a analizar, como con los
  idiomas: «Al guardar se vuelve a analizar el documento abierto. Tus
  ediciones se conservan.», en una ranura fija.

Ningún texto de la app dice «OCR» ni «capa oculta»: el usuario la conoce
como «el texto del escáner».

### 7. Modo oscuro

Cada pantalla de este ADR tiene su versión oscura en el lienzo, con los
tokens de `Components.md` §10.2. No hay colores nuevos. El papel de la página
y las muestras de tema quedan fijos, como en la 1.1. La marca de cada
formato (los chips y el ícono del archivo) usa el mismo color en los dos
temas.

## Consecuencias

- `ui/Components.md`: una sección nueva, «Componentes de la 1.2», con las
  piezas de §2 a §6 y notas en `LoadScreen`, `ScanScreen`,
  `PasswordDialog`, `ExportDialog` y `SettingsDialog`.
- `ui/UX_Guidelines.md`: los flujos de carga, revisión y exportación con
  otros formatos, y los textos de §2 y §5.
- `ui/React_Client.md`: la preferencia `readHiddenLayer` apunta a §6 (ya
  pasado con la enmienda de ADR-245).
- `Plan_1.2.md` §7 queda resuelto.

## Alternativas consideradas

| Alternativa | Por qué no |
|---|---|
| Un paso más en la espera para convertir | Cambia los cuatro pasos fijos de la 1.1, y para un PDF quedaría vacío |
| La extensión escrita en el campo del nombre | El usuario podía borrarla o escribir otra que no coincida con la salida |
| PDF/A como casilla o como salida | El usuario no distingue un PDF/A de uno común; cuesta unos 4 KB y menos de 1 ms (enmienda de ADR-246 §2) |
| Recordar la última salida | Un Word exportado una vez en PDF haría que el siguiente Word saliera en PDF sin que el usuario lo note |
| Volver al formulario cuando el Word no sale | Un clic más para lo que casi siempre se quiere, que es el PDF de imagen. «Elegir otra salida» lo deja a mano |
| No avisar de la marca de agua o el WordArt | Es la única limitación de la 1.2 que deja un dato a la vista sin que el usuario lo sepa |
| Un aviso por ranura, sin agrupar | Dos avisos a la vez harían crecer el encabezado |
