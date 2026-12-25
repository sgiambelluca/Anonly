<!-- CONTEXT: scope=adr | dependencias=adr/ADR-038-Reanalisis-Parcial-Preservando-Ediciones.md,adr/ADR-081-El-Patch-Combinado-De-Reanalyze-Se-Rechaza.md,adr/ADR-245-Un-Escaneo-Con-Capa-Invisible-Se-Lee-Con-OCR-Al-Importar.md,adr/ADR-249-La-UI-Lee-El-Resumen-Del-Documento-Con-Un-Getter.md,core/Contracts.md,core/Orchestrator.md | audiencia=humanos+IA | fase=1.3.2 -->

# ADR-279 — Lo que no se pudo analizar se sabe por página, y se reintenta

- **Estado**: Aceptado.
- **Fecha**: 2026-12-25.
- **Alcance**: façade (`Orchestrator`). `PageOverview` gana `unread` y `namesNotSearched`; `ReanalyzeConfigPatch` gana `retryIncomplete` (`Contracts.md` §3.5). Sin eventos ni códigos nuevos.

## Contexto

Una página cuya lectura o cuya búsqueda de nombres falla no corta el análisis: el documento llega a `Ready` igual. Hoy la interfaz lo sabe
contando trabajos fallidos, y eso tiene tres problemas:

- No sabe **qué páginas** son, así que no puede ofrecer ir a ellas ni taparlas antes de exportar.
- Un trabajo que falló y salió bien en el reintento también cuenta, y el aviso no se va cuando el problema se resolvió.
- La única salida es recargar la aplicación, que cierra todo. `reanalyze` con la misma configuración no hace nada.

## Decisión

### 1. El façade lleva la cuenta por página

Dos campos nuevos en `PageOverview`, con la regla de sus pares: ausentes cuando no aplican.

- `unread: true`: se mandó a leer con OCR, entera o por regiones, y alguna de esas lecturas no terminó bien.
- `namesNotSearched: true`: se mandó a buscar nombres y no terminó. Nunca está con los nombres apagados.

La cuenta es de lo **pendiente**: sube al mandar la página y baja con cada `OCR_PAGE_FINISHED` o `NER_PAGE_FINISHED`. Lo que queda sin
bajar es lo que falta, haya fallado o se haya cancelado un reanálisis a mitad de camino. Un reintento interno que sale bien no deja rastro.

Mientras el análisis corre, los dos campos describen lo que todavía no terminó. La interfaz los lee con cada llegada a `Ready`, como el resto
del resumen (ADR-249 §2), y también con `PIPELINE_CANCELLED` de un reanálisis.

**Lo descartado también cuenta.** Un reanálisis descarta las ocurrencias de una página antes de volver a detectarla. Si se cancela en el
medio con los nombres apagados, la página sigue como `unread` hasta que un reintento termine: si no, sus datos quedarían a la vista sin
ningún aviso (agregado en la revisión del 2026-12-25).

**Límites.** Dos fallas no quedan marcadas, porque el motor de nombres no las informa por página: que falle la búsqueda en la capa
invisible de un escaneo cuyo texto visible sí se analizó, y que se cancele el repaso de nombres de ADR-276.

### 2. `reanalyze(documentId, { retryIncomplete: true })`

Vuelve a intentar **solo lo que falta**. Va solo en el patch: con `ner` u `ocr` se rechaza con `InvalidInputError`, por el mismo motivo que
ADR-081. No cambia la configuración. Sin nada pendiente no hace nada y no emite. Con el documento en `Failed` se rechaza: ese análisis se
cortó antes de tener qué reintentar.

1. Las páginas `unread` se leen de nuevo, con sus regiones si las tiene, y sus ocurrencias se descartan antes, igual que con un cambio de
   idioma (`Orchestrator.md` §13, caso 20).
2. Regex corre sobre el documento completo: el dedup de identidad descarta lo que ya estaba.
3. Los nombres se buscan en las páginas `namesNotSearched` y en las que se leyeron de nuevo.
4. Se vuelven a aplicar los datos agregados a mano.

Las ediciones del resto del documento no se tocan. Si algo vuelve a fallar, sigue marcado.

## Alternativas rechazadas

| Alternativa | Por qué no |
|---|---|
| Un evento `NER_PAGE_FAILED` | No alcanza con saber qué falló: también importa lo que se canceló, y el resumen ya se lee al llegar a `Ready` |
| Que `reanalyze` con la misma configuración rehaga todo | Pierde ediciones de páginas que estaban bien, y repite minutos de trabajo |
| Reintentar solo, sin que nadie lo pida | Los motores ya reintentan; insistir sin límite traba el equipo |

## Validación

`Orchestrator.md` §13, casos 71 a 74, y sus filas de §14.
