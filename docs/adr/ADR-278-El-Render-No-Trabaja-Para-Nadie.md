<!-- CONTEXT: scope=adr | dependencias=adr/ADR-043-RenderEngine-Reparto-Host-Worker-Kernel.md,adr/ADR-156-El-Preview-No-Guarda-Los-Pixeles-Que-Nadie-Lee.md,core/Render_Engine.md,architecture/05_Worker_Architecture.md | audiencia=humanos+IA | fase=1.3.2 -->

# ADR-278 — El render no manda píxeles que nadie lee ni recarga lo que ya está cargado

- **Estado**: Aceptado.
- **Fecha**: 2026-12-25.
- **Alcance**: Render Engine y el `WorkerPool` del façade. Cambia el §2 de ADR-156 (solo lo que dice del export) y el §5 de ADR-043 (a quién
  se le envía el re-priming). Sin tipos públicos, eventos ni códigos nuevos.

## Contexto

- ADR-156 sacó los píxeles crudos del viaje del worker al host en el preview, y los dejó en el export. El host también los descarta ahí:
  solo usa la imagen codificada. A 300 dpi son unos 35 MB por página.
- Cuando el pool crea un worker, el motor reenvía **todos** los documentos abiertos a **todos** los workers. Los que ya los tenían vuelven a
  copiar y abrir cada PDF. Con cuatro workers y varios documentos grandes, el trabajo se multiplica sin que cambie nada.

## Decisión

### 1. El kernel no devuelve píxeles en ningún modo

`KernelRenderResult` pierde `imageData`. El decoder deja de aceptarlo como parte de la forma. `RenderPageOutput.imageData` queda como está:
opcional y siempre ausente (ADR-156 §3). El cálculo de la imagen codificada no cambia.

### 2. El re-priming va solo al worker nuevo

`WorkerPoolOptions.onWorkerCreated` recibe una función que envía un mensaje de control **a ese worker** y espera su respuesta.
`reprimeWorkers` la usa en lugar de `broadcast`. El worker nuevo sigue recibiendo todos los documentos vigentes, con su contraseña, antes de su
primer trabajo. Los demás no reciben nada.

Si el worker nace mientras un `broadcast` ya enviado espera respuesta, también lo recibe: no estaba entre los destinatarios, y el motor no lo
retiene hasta que termina de cargar.

Lo que se conserva de `broadcast`: el envío cuenta como control en vuelo, así que ningún trabajo entra a ese worker ni el pool se libera
mientras tanto; y un fallo se registra sin impedir que el worker trabaje.

`loadDocument` y `unloadDocument` siguen yendo a todos.

## Consecuencias

- Exportar deja de copiar los píxeles de cada página al host, y crear un worker deja de recargar los que ya estaban.
- La mejora se mide antes y después. La salida tiene que ser idéntica.
