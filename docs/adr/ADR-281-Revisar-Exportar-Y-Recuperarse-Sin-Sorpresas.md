<!-- CONTEXT: scope=adr | dependencias=adr/ADR-253-Suspension-De-Vistas-Previas.md,adr/ADR-277-Exportar-Mal-No-Traba-La-Revision-Y-Un-Analisis-Cortado-No-Se-Da-Por-Bueno.md,adr/ADR-279-Lo-Que-No-Se-Pudo-Analizar-Se-Sabe-Por-Pagina-Y-Se-Reintenta.md,adr/ADR-280-La-Ventana-Cuida-El-Trabajo-Sin-Exportar.md,ui/Components.md,ui/React_Client.md | audiencia=humanos+IA | fase=1.3.2 -->

# ADR-281 — Revisar, exportar y recuperarse sin sorpresas

- **Estado**: Aceptado. El mantenedor aprobó el prototipo el 2026-12-25.
- **Fecha**: 2026-12-25.
- **Alcance**: `apps/react-client`. Los textos y las medidas están en `ui/Components.md` §13f.

## Contexto

Después de la 1.3.1, la detección marca con «?» lo que no puede asegurar. Falta una forma corta de revisarlos. Además, exportar varios
documentos obliga a entrar en cada uno, y hay fallas que la interfaz esconde: un análisis incompleto se avisa sin decir dónde, y una
exportación cancelada figura como hecha.

## Decisión

1. **Recorrido de sugerencias.** Con al menos un «?», una tarjeta sobre la lista dice cuántos quedan y los recorre de a uno. «Ocultar» lo
   confirma y «No es un dato» lo descarta. Las dos son ediciones comunes: se deshacen. Un filtro «Sugeridas» los junta.
2. **Agregar varios datos de una vez.** «Agregar entidad» acepta un dato por renglón, todos del mismo tipo. Es una sola edición para
   deshacer, y los choques se resuelven juntos.
3. **Exportar varios.** Desde «Documentos» se eligen varios y una carpeta, y salen de a uno. Un documento con conflictos sin resolver o en
   análisis no se puede elegir, y se dice por qué. Uno que falla no frena a los demás. La salida es PDF: es la que sirve para todos.
4. **Antes de exportar** se avisa si hay páginas donde no se buscaron nombres, y se listan las que no se pudieron leer para taparlas. Se
   puede volver a analizar solo esas (ADR-279 §2). No bloquea: decide quien exporta.
5. **«Exportado» quiere decir guardado.** `pipeline.store` guarda `savedVersion`, la versión cuyo archivo se guardó (ADR-280 §2). De ahí
   salen el tilde de la pestaña y el aviso de cierre. `exportedVersion` sigue siendo la versión del archivo en memoria.
6. **Una exportación que falla o se cancela** ofrece «Reintentar», que repite la misma, y «Cambiar opciones».
7. **Ningún mensaje pide recargar la aplicación.** Si el Core no arranca, la pantalla de inicio lo dice y reintenta. Un error de dibujo muestra
   «Volver al documento», y los documentos siguen abiertos porque viven fuera de la pantalla.

## Alternativas rechazadas

| Alternativa | Por qué no |
|---|---|
| Confirmar cada «?» en un diálogo | Tapa el documento, que es donde se decide |
| Bloquear la exportación con páginas ilegibles | Una página puede ser una foto sin datos; la decisión es de quien la mira |
| Una salida distinta por documento al exportar varios | Suma una decisión por archivo a una pantalla que existe para ahorrarlas |
| Un aviso si el nombre del archivo tiene un dato | El mantenedor lo descartó |

## Validación

Pruebas de los módulos puros, y E2E de guardado, reintento y exportación de varios.
