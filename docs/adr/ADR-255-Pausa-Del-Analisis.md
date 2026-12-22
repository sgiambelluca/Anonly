<!-- CONTEXT: scope=pausa | dependencias=adr/ADR-252-Documentos-En-Pestanas-Y-Analisis-En-Cola.md,core/Contracts.md | audiencia=humanos+IA | fase=1.3 -->

# ADR-255 — Pausa del análisis en curso

**Estado** Aceptada para la lógica de 1.3. La interfaz une los dos controles en
un solo botón ([ADR-256](./ADR-256-La-Interfaz-De-Varios-Documentos.md) §4).

`pauseQueue` conserva su significado de impedir el próximo turno. Para detener
el actual, el adaptador ofrece `pauseAnalysis(tab, paused)` y registra el pedido
en `pausedAnalysis`. Ambos controles son independientes. Reanudar una pestaña
conserva la posición del resto de la cola y la pausa entre turnos.

El Core acepta `setAnalysisPaused(documentId, paused)` solo para la importación
activa. Devuelve si aceptó el pedido, incluso si ya estaba en ese estado. La
espera es cooperativa. Se comprueba antes de extraer, al terminar la extracción,
antes de OCR y detección, antes de pedir otra imagen de OCR y antes de cada
lote de inferencia. Se dejan terminar las operaciones ya despachadas, incluidos
la conversión de Office, el análisis PDF y los reconocimientos en paralelo.
Puede avanzar el contador e incluso finalizar el último trabajo. La pausa
conserva el turno y la memoria. No exige reiniciar ni serializar el documento.

`EngineContext.waitForResume` permite esperar en el hilo coordinador fuera de
los temporizadores de los trabajos. La función queda fuera de los mensajes
a workers. Cancelar aborta antes de despertar la espera. Cerrar, terminar,
fallar o destruir el Core también la liberan. Cuando se pide contraseña, el
adaptador descarta la pausa y la propia solicitud conserva el turno. No se
admiten pedidos desde otra pestaña, durante la lectura inicial del archivo
o mientras se cancela. Revisar y exportar documentos listos sigue disponible.
