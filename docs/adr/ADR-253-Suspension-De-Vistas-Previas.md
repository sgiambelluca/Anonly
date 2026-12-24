<!-- CONTEXT: scope=memoria-1.3 | dependencias=adr/ADR-252-Documentos-En-Pestanas-Y-Analisis-En-Cola.md,core/Orchestrator.md,ui/React_Client.md | audiencia=humanos+IA | fase=1.3 -->

# ADR-253 — Suspensión de vistas previas

**Estado** Aceptado por el mantenedor el 2026-12-24 e implementado. La suspensión de las pestañas que no se están mirando
queda siempre, en cualquier equipo: cuidar la memoria del usuario no depende de una medición.

## Qué conservar

Aunque la caché de Render tenga un límite, cada sesión puede retener sus propias
URL de imágenes y copias del PDF en los workers. El visor activo y los trabajos
en curso necesitan sus recursos. Al cambiar de pestaña se conserva como máximo
la última vista inactiva usada (LRU), si sus imágenes estimadas caben en
64 MiB, para cambiar rápido entre dos documentos. Se estima ancho × alto × escala² × 4 por imagen. Esta cuenta
orienta la expulsión y no mide la memoria del proceso.

## Ciclo de vida

- Al importar en segundo plano se difiere la vista. OCR conserva acceso a
  Render durante el análisis. Al terminar el turno se libera esa carga.
- Suspender revoca las URL de vista, invalida geometrías, cancela dibujos y
  descarga el PDF de Render. Se conservan en RAM la entrada para restaurar,
  las palabras y posiciones, los grupos, las decisiones, el historial y el
  estado de lectura. Las exportaciones tienen un ciclo independiente.
- Al volver se espera la descarga pendiente. El Core carga Render y prepara
  las sustituciones vigentes antes de montar el visor. Este pide las páginas
  visibles. Un fallo permite reintentar sin perder el documento.
- No se añade persistencia de sesiones, ni siquiera temporal. La necesidad de
  hibernación en disco se evaluará con mediciones de memoria y una revisión
  de privacidad independiente.
