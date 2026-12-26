<!-- CONTEXT: scope=adr | dependencias=adr/ADR-040-Done-Equivalente-Operativo-Ready-Reanalyze.md,adr/ADR-061-Agregado-Manual-De-Entidades.md,adr/ADR-243-El-Word-Se-Limpia-Al-Entrar-Y-El-Word-Limpio-Sale-De-Ese-Paquete.md,adr/ADR-244-El-PDF-Con-Texto-Lleva-Solo-El-Texto-Que-Se-Ve.md,core/Contracts.md,core/Orchestrator.md,architecture/06_Pipeline.md | audiencia=humanos+IA | fase=1.3.2 -->

# ADR-277 — Exportar mal no traba la revisión, y un análisis cortado no se da por bueno

- **Estado**: Aceptado.
- **Fecha**: 2026-12-25.
- **Alcance**: façade (`Orchestrator`). Cambia la precondición de `addManualEntity` (`Contracts.md` §3.5) y quién emite `EXPORT_FAILED`. Sin tipos, eventos ni códigos nuevos.

## Contexto

`Failed` junta dos cosas distintas: un análisis que se cortó y una exportación que no salió.

- Si falla una exportación, la revisión queda trabada: desaparece «Exportar» y la pestaña dice «No se pudo abrir», aunque el documento y
  las ediciones siguen en memoria. Solo tres errores vuelven a la etapa anterior (ADR-243 §5, ADR-244 §7).
- `addManualEntity` acepta `Failed` y termina en `Ready`. Un documento cuyo análisis se cortó pasa a verse como listo para exportar, con
  páginas que nadie revisó.
- `addManualEntity` rechaza `Done`: después de exportar no se puede agregar un dato olvidado, aunque `reanalyze` sí lo admite (ADR-040).

## Decisión

### 1. Una exportación que falla devuelve el documento a su etapa

Cualquier falla de `runExport`, haya empezado o no el Export Engine, devuelve el documento a la etapa que tenía (`Ready` o `Done`). No emite
`PIPELINE_FAILED` ni agrega un error al estado. Los tres errores de ADR-243 y ADR-244 dejan de ser una excepción.

**Siempre sale un `EXPORT_FAILED`, y uno solo.** Si el Export Engine no llegó a emitirlo, porque falló la preparación, lo emite el
Orchestrator con el error serializado: sin eso la interfaz esperaría para siempre. Cancelar sigue sin emitirlo. Los exports que esperaban
detrás siguen su curso.

### 2. `addManualEntity` acepta `Ready` y `Done`

Con `Done` se comporta como `reanalyze`: el documento vuelve a `Ready`, porque lo exportado ya no incluye ese cambio. Con `Failed` lanza
`InvalidInputError` sin tocar nada. Desde §1, `Failed` solo quiere decir que el análisis se cortó, y de ahí se sale volviendo a analizar o
cerrando el documento.

## Alternativas rechazadas

| Alternativa | Por qué no |
|---|---|
| Aceptar `Failed` y volver a `Failed` | El dato se agrega a un documento que igual no se puede exportar |
| Aceptar `Failed` y marcar el análisis como incompleto | Pide un estado nuevo, y la salida segura ya existe: volver a analizar |
| Un estado propio para la exportación fallida | El documento está listo: no le pasó nada |

## Validación

`Orchestrator.md` §13, casos 9, 24 y 68 a 70, y sus filas de §14.
