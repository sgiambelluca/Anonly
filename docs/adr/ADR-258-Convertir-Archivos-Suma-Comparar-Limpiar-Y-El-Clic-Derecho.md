<!-- CONTEXT: scope=adr | dependencias=adr/ADR-257-Convertir-Archivos-Es-Una-Pantalla-Propia.md,adr/ADR-238-El-Formato-De-Origen-Se-Reconoce-Por-El-Contenido-Y-La-Salida-Se-Elige-Al-Exportar.md,roadmap/Plan_1.3.md,roadmap/Roadmap_1.x.md,ui/Interfaz_Sin_Ruido.md | audiencia=humanos+IA | fase=1.3 -->

# ADR-258 — Convertir archivos suma comparar, limpiar, firmar y el clic derecho

- **Estado**: Alcance aceptado por el mantenedor el 2026-12-22. Las pantallas
  nuevas necesitan su prototipo aprobado antes del código.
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
| Comparar | Dos PDF | §4 |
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

Con dos PDF cargados, el menú ofrece «Comparar». El usuario indica cuál es el
original. Anonly compara el texto y marca, sobre las páginas de los dos, lo que
se agregó, lo que se sacó y lo que cambió.

- Un cambio de renglón o de página no es una diferencia: se compara el texto
  seguido, no la posición.
- Un escaneo pasa antes por el OCR, y un error de lectura puede aparecer como
  una diferencia. El detalle lo avisa.
- Una diferencia que está solo en una foto o en un dibujo no se detecta con el
  texto. El prototipo tiene que decidir cómo se muestra, porque decir «son
  iguales» sería falso.

La pantalla lleva su propio prototipo.

### 5. Opciones nuevas en acciones que ya estaban

| Acción | Opción |
|---|---|
| Separar | Por peso máximo: «que cada parte pese menos de 10 MB». Si una sola página pesa más, sale en su archivo y se avisa |
| Ordenar páginas | Insertar páginas de otro PDF |
| Imágenes a PDF | Tamaño de la hoja (el de la imagen o A4), orientación y margen |
| Excel a PDF | Ajustar al ancho de la página. Queda junto a «Cada hoja en una sola página»: se elige una u otra, o ninguna |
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
- **La firma no se guarda en el disco.** Dura mientras la pantalla está abierta. La
  aplicación no guarda nada de un documento (`08_Security_Model.md`), y una firma
  es un dato muy sensible.
- **Lo agregado queda fijo en la página** al guardar, también los casilleros:
  quien recibe el archivo no los puede cambiar con un clic. No es una protección
  contra alguien que quiera editarlo.
- **No tapa datos.** Escribir encima no borra lo que hay debajo, así que no se
  ofrece un rectángulo que parezca una tachadura.
- **Un PDF firmado digitalmente** pierde esa firma, con el aviso de ADR-257 §4.

Crear casilleros nuevos para que los llene otra persona queda afuera.

### 9. Orden de implementación

Reemplaza la lista de ADR-257 §7. El paso 1 ya está implementado.

1. La pantalla con Office e imágenes a PDF, y unir.
2. PDF a Word, a Excel, y a Markdown o texto.
3. Las páginas y el archivo: lo de ADR-257, más insertar páginas, separar por
   peso, extraer imágenes, limpiar datos ocultos y las opciones de §5.
4. «Hacer que se pueda buscar», «Achicar», «Preparar para archivar», reparar y
   los formatos viejos.
5. Completar y firmar.
6. Comparar.
7. Clic derecho en Windows.
8. PDF a PowerPoint.

Todo entra en la 1.3. El menú de un PDF pasa a tener más de quince acciones: un
solo prototipo muestra el menú completo y todas las pantallas nuevas, y se
aprueba antes de escribir el código del paso 2.

## Consecuencias

- No hay dependencias nuevas ni acceso a la red.
- PDF a Markdown no reemplaza la exportación a `.md` de la 1.4
  (`Roadmap_1.x.md` §7.1): esa sale anonimizada; esta, con todo su contenido.
- Falta probar con archivos variados que nuestro LibreOffice escriba bien
  `.docx`, `.xlsx` y `.pptx`, y cuánto se recupera de un PDF dañado.

## Alternativas descartadas

Decisión del mantenedor, 2026-12-22:

- **Página web a PDF** y **pedir firmas por correo**: necesitan internet.
- **Escanear con el celular**: necesita otra aplicación.
- **Resumir y traducir con IA**: en forma local piden modelos de varios GB.
