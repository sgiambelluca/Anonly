<!-- CONTEXT: scope=adr | dependencias=adr/ADR-257-Convertir-Archivos-Es-Una-Pantalla-Propia.md,adr/ADR-238-El-Formato-De-Origen-Se-Reconoce-Por-El-Contenido-Y-La-Salida-Se-Elige-Al-Exportar.md,roadmap/Plan_1.3.md,roadmap/Roadmap_1.x.md,ui/Interfaz_Sin_Ruido.md | audiencia=humanos+IA | fase=1.3 -->

# ADR-258 — Convertir archivos suma comparar, limpiar, firmar y el clic derecho

- **Estado**: Aceptado por el mantenedor el 2026-12-22, con el lienzo aprobado el
  mismo día (§10).
- **Fecha**: 2026-12-22.
- **Alcance**: la pantalla de ADR-257 y, para el clic derecho,
  `apps/desktop-shell` y el instalador. Cambia contratos: van primero, un paso
  por vez, igual que en ADR-257 §8.

## Contexto

ADR-257 definió qué ofrece «Convertir archivos». Después se recorrió iLovePDF,
que es la referencia del mantenedor, para ver qué faltaba. De sus 32 funciones,
unas 20 ya estaban hechas o en el plan. Este ADR suma casi todo lo que se puede
hacer sin red y con las piezas que ya tiene Anonly.

## Decisión

### 1. Acciones nuevas

| Acción | Con qué archivos | Qué hace |
|---|---|---|
| Limpiar datos ocultos | Uno o varios PDF | §2 |
| Extraer las imágenes | Uno o varios PDF | Guarda cada foto suelta. «Pasar a imágenes» sigue guardando la página entera |
| Pasar a Markdown o a texto | Uno o varios PDF | Usa la lectura de PDF a Word (ADR-257 §5) |
| Reparar | Un PDF que no abre | §3 |
| Pasar al formato actual | `.doc`, `.xls` y `.ppt` | Da `.docx`, `.xlsx` y `.pptx`. Se suma a pasar a PDF |
| Comparar | Uno o dos PDF | §4 |
| Completar y firmar | Un PDF | §8 |
| Pasar a PowerPoint | Uno o varios PDF | §6 |

### 2. Limpiar datos ocultos

Saca del PDF lo que no se ve en la página: autor, título y demás metadatos,
comentarios, archivos adjuntos, código, capas apagadas y texto invisible. Los
objetos sacados no pueden quedar dentro del archivo, solo sin referencia: es la
misma regla de `Convert_Engine.md` §6.6.

- **No anonimiza.** Lo que se ve en la página queda igual, y el detalle lo dice.
- **El texto invisible de un escaneo** es lo que permite buscar en él. Si el PDF
  es un escaneo con texto, sacarlo es una opción aparte y el detalle explica que
  se pierde la búsqueda.

### 3. Reparar

No aparece en el menú de un archivo sano. Cuando un PDF no abre por estar
dañado, su fila ofrece «Intentar repararlo». Al terminar se dice cuántas páginas
se recuperaron. Si no se recupera ninguna, no se guarda nada.

### 4. Comparar

Con dos PDF cargados, el menú ofrece «Comparar los dos». Con uno solo ofrece
«Comparar con otro PDF» y pide el que falta: si no, nadie se enteraría de que la
acción existe. El usuario indica cuál es el original. Anonly compara el texto y marca, sobre las páginas de los dos, lo que
se agregó, lo que se sacó y lo que cambió.

- Un cambio de renglón o de página no es una diferencia: se compara el texto
  seguido, no la posición.
- Un escaneo pasa antes por el OCR, y un error de lectura puede aparecer como
  una diferencia. El detalle lo avisa.
- Una foto, un sello o una firma que cambió también es una diferencia, aunque el
  texto sea el mismo. Se compara la imagen de la página y se marca la zona. Decir
  «son iguales» mirando solo el texto sería falso.

Las dos versiones se ven lado a lado, con la lista de diferencias a la derecha.
Cada una dice con palabras si algo cambió, se agregó o se quitó: el color no es la
única señal. Comparar no genera un archivo.

### 5. Opciones nuevas en acciones que ya estaban

| Acción | Opción |
|---|---|
| Separar | Por peso máximo: «que cada parte pese menos de 10 MB». Si una sola página pesa más, sale en su archivo y se avisa |
| Ordenar páginas | Insertar páginas de otro PDF |
| Imágenes a PDF | Tamaño de la hoja (el de la imagen o A4), orientación y margen |
| Excel a PDF | Ajustar al ancho de la página. Queda junto a «Cada hoja en una sola página»: se elige una u otra, o ninguna |
| Comprimir | Que no pase de cierto peso, además de «Equilibrado» y «Lo más liviano posible». Baja la calidad de las fotos solo lo necesario. Si no llega, dice hasta cuánto llegó. Al terminar muestra cuánto pesaba y cuánto pesa |
| Poner contraseña | Impedir imprimir y copiar. Es un pedido que el lector de PDF puede ignorar, y el detalle lo dice |

### 6. PDF a PowerPoint

Va último. La lectura de la página ya la resuelve PDF a Word. Falta armar una
diapositiva por página y escribir el `.pptx`, con el texto en cuadros editables
y las fotos en su lugar. Ubicarlos es más simple que en Word, porque una
diapositiva admite posiciones fijas y el texto no corre de una hoja a otra.

Lo que no se recupera: los gráficos quedan como dibujo, sin sus datos; las
viñetas, como texto; y no hay animaciones ni plantilla.

Es parte de la 1.3 (decisión del mantenedor, 2026-12-22).

### 7. Clic derecho en Windows

El menú del explorador suma «Convertir con Anonly» para los tipos que la
pantalla acepta. Abre «Convertir archivos» con lo elegido ya cargado.

- **Lo registra el instalador** y lo borra el desinstalador. No cambia el
  programa con que se abre cada tipo de archivo.
- **En Windows 11 aparece dentro de «Mostrar más opciones».** El primer menú
  exige un paquete firmado, y Anonly no tiene certificado.
- **Con varios archivos**, Windows puede abrir el programa una vez por archivo.
  Anonly los junta en una sola ventana. Hoy el shell no controla que haya una
  sola instancia, así que hay que sumarlo.
- **Con documentos abiertos**, la conversión no arranca: ADR-257 §4 evita que
  compita con un análisis. Anonly pasa al frente y avisa que los archivos se van a
  abrir al volver a Inicio.
- **La ruta** la recibe y la lee el shell. El Core sigue sin acceso al disco, y el
  renderer recibe el contenido y el nombre, no la ruta.

### 8. Completar y firmar

> **Ampliado por ADR-272 §1**: pasa a ser «Editar y firmar».

Para el formulario que hoy se imprime, se llena a mano, se firma y se escanea.
Con un solo PDF, el usuario puede:

- **Llenar los casilleros** que el PDF ya trae: texto, casillas, opciones y
  listas.
- **Escribir encima** de la página donde no hay casilleros, y poner una tilde, una
  cruz o la fecha.
- **Poner su firma**, dibujada o desde una foto, y ubicarla con el tamaño que
  quiera.

Reglas:

- **La firma es una imagen.** No es una firma digital con certificado, y el
  detalle lo dice.
- **La firma no se guarda en el disco.** Dura mientras la pantalla está abierta. Es
  una cuestión de seguridad: la aplicación no guarda nada de un documento
  (`08_Security_Model.md`). Confirmado por el mantenedor el 2026-12-22.
- **Lo agregado queda fijo en la página** al guardar, también los casilleros:
  quien recibe el archivo no los puede cambiar con un clic. No es una protección
  contra alguien que quiera editarlo.
- **No tapa datos.** Escribir encima no borra lo que hay debajo, así que no se
  ofrece un rectángulo que parezca una tachadura.
- **Un PDF firmado digitalmente** pierde esa firma, con el aviso de ADR-257 §4.

> **Precisión (2026-12-23)**: `files.formFields` devuelve también el tamaño en puntos de cada página, y `files.compare`, el
> de las páginas de los dos archivos. Sin él, la pantalla no puede ubicar los casilleros ni las diferencias sobre el dibujo.

Crear casilleros nuevos para que los llene otra persona queda afuera.

### 9. Orden de implementación

Reemplaza la lista de ADR-257 §7. El paso 1 ya está implementado.

1. La pantalla con Office e imágenes a PDF, y unir.
2. PDF a Word, a Excel, y a Markdown o texto.
3. Las páginas y el archivo: lo de ADR-257, más insertar páginas, separar por
   peso, extraer imágenes, limpiar datos ocultos y las opciones de §5.
4. «Hacer que se pueda buscar», comprimir, PDF/A, reparar y los formatos viejos.
5. Completar y firmar.
6. Comparar.
7. Clic derecho en Windows.
8. PDF a PowerPoint.

Todo entra en la 1.3.

### 10. La pantalla

El mantenedor aprobó el lienzo «Convertir archivos» con todas las acciones el
2026-12-22, salvo el botón para agregar archivos, que se rehízo.

- **El menú de un PDF** tiene cuatro grupos: «Pasar a», con un botón por formato;
  «Páginas»; «Completar y proteger» («Editar y proteger» desde ADR-272), y «Archivo». Van en dos columnas para que
  entren sin desplazarse en una ventana de 720 px de alto.
- **El panel derecho** pasa de 352 a 456 px, y la pantalla usa todo el ancho de la
  ventana. El menú y el detalle miden lo mismo, así que nada se mueve al elegir.
- **Agregar archivos** es, debajo de la lista, una zona punteada como la de carga:
  se arrastra ahí o se hace clic. Con muchos archivos, la lista se desplaza y la
  zona queda siempre a la vista. Con un solo PDF es un botón de color en el
  encabezado.
- **Dos nombres de ADR-257 cambian**, porque no se entendían: «Achicar el archivo»
  es «Comprimir», y «Preparar para archivar» es «Pasar a PDF/A». El detalle de
  PDF/A explica para qué sirve y que, si nadie lo pidió, no hace falta. Las páginas
  que quedaron como imagen se avisan al terminar.

### 11. Precisiones de los pasos 3 a 8 (2026-12-23)

Los contratos están en `Contracts.md` §3.6, y el detalle, en `Convert_Engine.md` §6.12 a §6.20, `Orchestrator.md` §6.1,
`OOXML.md` §6.9 y `PDF_Text.md`. Lo que cambia o aclara lo de arriba:

- **Una hoja que no se puede leer va como foto** (decisión del mantenedor, 2026-12-23). Antes, una sola hacía fallar el
  documento. Vale también para la que se leyó con muy poca confianza. En los formatos que no llevan fotos, el texto
  falta y la pantalla dice en qué páginas.
- **Comparar (§4) mira cada foto, sello, firma y dibujo por separado**, no la imagen de la página: un párrafo nuevo corre
  todo lo demás, y la página entera sería distinta. Un cambio que es solo de tipografía, color o lugar no se informa, y
  el detalle lo dice.
- **Limpiar (§2)** no promete encontrar un texto blanco sobre blanco. Saca también la ubicación que una cámara guarda
  adentro de una foto.
- **OpenDocument** (`.odt`, `.ods` y `.odp`) también pasa al formato actual, por el mismo camino que `.doc`. Las macros no
  pasan.
- **Reparar (§3)** es una opción de `open`: una vez reparado, el archivo sirve para cualquier otra acción.
- **Un paquete puro nuevo**, `@anonly/pdf-text`, con código que ya existía en el Export Engine.

### 12. El clic derecho, por dentro

Es del shell; el Core no cambia.

- **Registro**: el instalador escribe, por cada extensión de la lista, `HKCU\Software\Classes\SystemFileAssociations\.ext\shell\AnonlyConvert`
  con el texto, el ícono, `MultiSelectModel=Player` y el comando `"Anonly.exe" --convert "%1"`. El desinstalador
  borra solo esas claves. No escribe `UserChoice` ni el tipo por defecto. Una actualización las vuelve a escribir.
  Límite: si se instala «para todos» con las credenciales de otra persona, el menú queda en la cuenta de esa persona.
- **Una sola instancia**: `requestSingleInstanceLock`. La segunda pasa sus argumentos y termina. La primera junta los que
  llegan con menos de 400 ms entre uno y otro, hasta 100 archivos.
- **Qué se acepta**: solo lo que sigue a `--convert`, con ruta absoluta, que sea un archivo común y con una extensión de la
  lista. Lo demás se ignora. Si un archivo no se puede leer, se avisa con su nombre.
- **Hacia la pantalla**: el `main` lee cada archivo cuando el renderer lo pide y manda `{ name, bytes }`, nunca la ruta. El
  `preload` expone `anonlyShell.onConvertFiles(listener)` y `anonlyShell.readConvertFile(token)`; el token es de un solo uso
  y no sirve para otro archivo.
- **Con un documento abierto**: la ventana pasa al frente, y un aviso dice que los archivos se abren al volver a Inicio.
  Quedan esperando en memoria, solo como tokens.
- **macOS y Linux** no tienen este menú en la 1.3.

### 13. Agregar páginas a la vista, y zoom (2026-12-24)

> **Corregido por ADR-272 §5**: arriba vuelve «Agregar archivos», y las páginas de otro PDF van en el panel. El zoom queda.

El mantenedor probó la pantalla: insertar páginas de otro PDF costaba de encontrar, porque estaba adentro de
«Ordenar, girar o borrar», y en la grilla no se distinguían las páginas. Aprobó el lienzo «Agregar páginas y zoom».
Con un solo PDF:

- **«Agregar ▾» reemplaza a «Agregar archivos»** en el encabezado (§10), con dos opciones: «Páginas de otro PDF» y
  «Otros archivos».
- **«Páginas de otro PDF» lleva a «Ordenar, girar o borrar»** con las páginas nuevas a la vista. El botón de ese panel se va.
- **No hay otra entrada en la grilla.** El lienzo tenía una hoja punteada después de la última página, y el mantenedor la
  sacó al verla: repetía lo que el menú ya ofrece (F-7).
- **Dos lupas agrandan y achican las hojas.** El tamaño de siempre es el mínimo, y hay cuatro más, hasta 4 veces.

## Consecuencias

- No hay dependencias nuevas ni acceso a la red. PDF/A se valida con veraPDF, que es una herramienta de desarrollo.
- PDF a Markdown no reemplaza la exportación a `.md` de la 1.4
  (`Roadmap_1.x.md` §7.1): esa sale anonimizada; esta, con todo su contenido.
- Falta probar con archivos variados que nuestro LibreOffice escriba bien
  `.docx`, `.xlsx` y `.pptx`, y cuánto se recupera de un PDF dañado.

## Alternativas descartadas

Decisión del mantenedor, 2026-12-22:

- **Página web a PDF** y **pedir firmas por correo**: necesitan internet.
- **Escanear con el celular**: necesita otra aplicación.
- **Resumir y traducir con IA**: en forma local piden modelos de varios GB.
