<!-- CONTEXT: scope=adr | dependencias=adr/ADR-130-El-Contenedor-De-Escritorio-Fija-El-Motor.md,adr/ADR-132-El-Shell-Tiene-Su-Propio-Modelo-De-Seguridad.md,adr/ADR-197-La-Actualizacion-Se-Instala-Al-Cerrar-Y-Se-Recupera-Si-Se-Corta.md,architecture/08_Security_Model.md,ui/React_Client.md | audiencia=humanos+IA | fase=1.3.2 -->

# ADR-280 — La ventana cuida el trabajo sin exportar

- **Estado**: Aceptado.
- **Fecha**: 2026-12-25.
- **Alcance**: `apps/desktop-shell` y su puente con el renderer (`window.anonlyShell`). Sin cambios en el Core.

## Contexto

Los documentos y las ediciones viven solo en memoria. Hoy se pierden sin aviso al cerrar la ventana, y también con Ctrl+R, porque la app
usa el menú que Electron trae de fábrica, en inglés y con «Reload». Además, la interfaz da por exportado un archivo cuando se aprieta el
botón, aunque la ventana de guardar se haya cancelado. Y si el proceso de la pantalla se cae, queda una ventana en blanco.

## Decisión

`anonlyShell` gana los mensajes del cierre y del guardado. Ninguno lleva rutas ni contenido.

### 1. Cerrar pregunta si hay algo sin exportar

- El renderer avisa con `setUnsavedWork(boolean)` si hay documentos abiertos.
- Con `true`, cerrar la ventana o salir se frena, y el contenedor pide confirmar por `onCloseRequest`. Si
  hay documentos revisados cuya última versión no se guardó, el renderer muestra el diálogo; si no, contesta que sí. La respuesta va por
  `answerClose(boolean)`. Con `true` sigue lo que se había pedido, cerrar o salir; con `false` no pasa nada.
- Esta guarda corre **antes** que la instalación al cerrar de ADR-197: la actualización no arranca mientras la pregunta está abierta.
- «Reiniciar» para actualizar pregunta en el renderer, antes de pedir la instalación. Después, el cierre no vuelve a preguntar.
- Si la ventana no responde o su proceso se cayó, se cierra sin preguntar: nadie podría contestar.

### 2. Guardado es cuando el archivo se guardó

El contenedor escucha `will-download` y, al terminar, manda `{ url, state, name }`: la dirección `blob:` que inició la descarga, si se
completó, se canceló o se cortó, y el nombre elegido, sin la carpeta. Fuera de Electron el clic cuenta como guardado.

Para guardar varios (ADR-281 §3), `chooseSaveFolder()` pide una carpeta y devuelve solo su nombre. Hasta `endSaveFolder()`, las copias
van ahí sin preguntar por cada una, y nunca pisan un archivo: «X (2).pdf».

### 3. Menú propio, en español y sin recargar

Archivo, Edición, Ver y Ventana, con las funciones del sistema. No existe «Recargar» en ninguna versión, y las herramientas de desarrollo
aparecen solo sin empaquetar. En macOS se conservan el menú de la aplicación y los de Edición, que ahí hacen falta para copiar y pegar.

### 4. Si la pantalla se cae, vuelve sola

Con `render-process-gone` el contenedor carga la aplicación de nuevo con `?recovered=1`, y el renderer lo cuenta: los documentos que estaban
abiertos se cerraron. Si se cae otra vez en menos de un minuto, muestra un error y termina: no entra en un bucle.

Un error de dibujo que no tira el proceso lo ataja la interfaz (ADR-281 §7), sin perder nada.

## Alternativas rechazadas

| Alternativa | Por qué no |
|---|---|
| `beforeunload` en el renderer | En Electron frena el cierre sin mostrar nada, y no dice qué documentos son |
| Guardar el trabajo en disco para recuperarlo | Contradice que nada del documento quede guardado; es otra decisión |
| Escribir la carpeta desde el renderer | Tendría que leer la copia por `fetch`, y `connect-src 'self'` no admite excepciones |
| Un cuadro nativo del sistema | No puede listar los documentos con el aspecto del resto de la app |

## Validación

Pruebas unitarias de la guarda, el menú y la política de caídas, y un E2E que cierra con trabajo sin exportar.
