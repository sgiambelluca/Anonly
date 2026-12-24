/**
 * @anonly/shared — Constantes nombradas de nivel de sistema.
 *
 * Fuente de verdad: docs/core/Contracts.md §6 ("Constantes nombradas").
 *
 * A diferencia de otras constantes documentadas en esa tabla
 * (`GROUPING_SIMILARITY_THRESHOLD`, `NER_CONFIDENCE_THRESHOLD`,
 * `CANCEL_SLA_MS`, `MAX_QUEUE_PER_POOL`, `PREVIEW_CACHE_PAGES`,
 * `WORDS_CACHE_PAGES`), que son valores default horneados directamente en
 * `packages/anonymization-core/src/config.ts` para campos de `EngineConfig`,
 * `MAX_RENDER_SCALE` y `PREVIEW_CACHE_MAX_BYTES` (ADR-037 §2/§3) NO son
 * campos de `RenderConfig` — el ADR decidió explícitamente no agregarlos a
 * una config total para evitar el churn de fixtures documentado en
 * ADR-035 §4. `render-engine` los consume directamente como guard/límite,
 * sin pasar por `EngineConfig`, por lo que necesitan existir como
 * constantes exportadas en runtime (no solo documentadas).
 *
 * Mismo criterio para `REPLACEMENT_FONT_HEIGHT_RATIO`, `AVG_GLYPH_ADVANCE_RATIO`
 * (ADR-057 §5) y `DEGRADED_FONT_RATIO` (ADR-058 §7): no son campos de
 * `RenderConfig` ni de `GroupingConfig` — `grouping-engine` y `render-engine`
 * las consumen directo (la primera pareja también respalda `estimateTokenWidth`,
 * ver `estimate-token-width.ts`).
 */

import { EntityType } from "./enums.js";
import type { DetectionConfig } from "./types.js";

/**
 * Tope de una imagen suelta, en píxeles, por imagen o por página de un TIFF
 * (ADR-239 §3, decisión del mantenedor del 2026-11-23). Se mide en la
 * cabecera, antes de decodificar.
 */
export const IMAGE_MAX_PIXELS = 50_000_000;

/**
 * ADR-243 §11 (medido el 2026-12-19): a partir de cuántos
 * caracteres del texto del paquete limpio se cierra LibreOffice antes de
 * alinear un Word. Con `0`, todo Word lo cierra.
 */
export const DOCX_CLOSE_WORKER_CHARS = 0;

/** ADR-260 §3: un Word más pesado no entra al lote y se convierte en su turno. */
export const WORD_BATCH_MAX_FILE_BYTES = 5 * 1024 * 1024;
/** ADR-260 §3: cuántos Word se convierten con una sola apertura de LibreOffice. */
export const WORD_BATCH_MAX_FILES = 20;
/** ADR-260 §3: lo que pueden pesar los resultados en espera. Al superarlo, el lote se cierra. */
export const WORD_BATCH_MAX_HELD_BYTES = 64 * 1024 * 1024;

/**
 * ADR-243 §3 y §11 (medido el 2026-12-19): el
 * techo del Word limpio, en caracteres del texto del paquete limpio. Por
 * encima, el documento entra con `docxUnavailable: "too-large"`.
 */
export const DOCX_MAX_CHARS = 4_000_000;

/**
 * Tope del lado más largo de una imagen suelta (ADR-239 §3): el límite de los
 * canvas de Chromium; pasarlo da una página en blanco sin error.
 */
export const IMAGE_MAX_SIDE = 16_384;

/**
 * Rango válido de `RenderRequested.scale` / `RenderPageInput.scale`:
 * `0 < scale <= MAX_RENDER_SCALE` (ADR-037 §2). Margen sobre el zoom máximo
 * de UI (3x) y protección de límites de canvas/memoria (A4 a 4x ≈ 32 MB RGBA).
 */
export const MAX_RENDER_SCALE = 4;

/**
 * Límite adicional por bytes del cache LRU de previews de `render-engine`,
 * además de `RenderConfig.cachePages` (ADR-037 §3).
 */
export const PREVIEW_CACHE_MAX_BYTES = 200 * 1024 * 1024; // 200 MB

/**
 * Fracción de `bbox.height` que el render usa como tamaño de fuente del
 * reemplazo. Deja de ser número mágico de `fontForMode` (ADR-057 §5).
 *
 * **Bajó de 0,7 a 0,64 en ADR-109 §4, y no cambió de significado**: cambió la
 * caja. Hasta ADR-109 `bbox.height` de una palabra de PDF era el **cuerpo**
 * de la fuente; desde ADR-109 es su **alto de tinta**, `(ascent + |descent|) ×
 * cuerpo`, que sobre el corpus relevado (10 documentos, 4266 items) vale
 * 1,101 pesado por items. `0,70 / 1,101 = 0,636` es entonces la recalibración
 * que deja todo igual a la vista: el token se dibuja del mismo tamaño y el
 * detector de degradación de ADR-086 mide contra la misma referencia, porque
 * el producto `ratio × height` se conserva.
 *
 * No es una decisión tipográfica. Si el token debería medir lo mismo que el
 * texto que lo rodea —hoy sale ~30 % más chico por construcción— sigue abierto
 * en `roadmap/hitos/Post_Hito10.8_Pendientes.md` §25.
 */
export const REPLACEMENT_FONT_HEIGHT_RATIO = 0.64;

/**
 * Avance medio de glifo como fracción del tamaño de fuente, para estimar
 * ancho sin canvas (ADR-057 §5).
 */
export const AVG_GLYPH_ADVANCE_RATIO = 0.6;

/**
 * Umbral del aviso de degradación (`AnnotationKind.Degraded`): se marca cuando
 *
 * ```
 * anchoDisponible / anchoNatural < DEGRADED_FONT_RATIO
 * ```
 *
 * donde `anchoNatural` es lo que el texto de reemplazo mediría a su tamaño de
 * referencia (`boxHeight × REPLACEMENT_FONT_HEIGHT_RATIO`). O sea: **cuánto más
 * angosto que su ancho natural quedó**.
 *
 * Sigue siendo una razón y no un tamaño en píxeles, que es el principio de
 * ADR-058 §7. Lo que cambió con **ADR-086** es qué razón: antes comparaba
 * `tamañoEfectivo / tamañoNatural`, o sea el encogido VERTICAL de la fuente, y
 * eso es exactamente la compresión que en una caja de cuerpo de texto no puede
 * ocurrir — los dos términos chocaban contra el piso de fuente mínima y el
 * cociente daba 1,00 por construcción. Lo que arruina la legibilidad es el
 * aplastado HORIZONTAL de `fillText(..., maxWidth)`, y es lo que ahora se mide.
 * (Las dos compresiones no son independientes: su producto se simplifica
 * exactamente a esta razón, porque el tamaño final se cancela.)
 *
 * **El valor bajó de 0,6 a 0,5 en el mismo cambio, y no es cosmético**: el 0,6
 * viejo medía otra magnitud. Aplicado a la razón de anchos marcaría
 * placeholders normales en cajas apretadas —`[PERSONA 01]` da 0,579— que se
 * renderizan perfectamente bien. Sobre-marcar erosiona la única señal que el
 * usuario tiene: una señal que aparece de más deja de ser señal (ADR-058 §7,
 * ADR-062 "Alternativas"). Ante la duda, no se marca.
 *
 * Invariante a la escala de render, ahora sí de forma **exacta** (ADR-086 §2):
 * el tamaño de referencia no tiene piso ni redondeo, y el piso de dibujo escala
 * con el render. Por eso el veredicto del preview vale para el PDF exportado.
 */
export const DEGRADED_FONT_RATIO = 0.5;

/**
 * Prueba de visibilidad del PDF con texto (ADR-244 §3): un píxel cambia si su
 * luma (Rec. 601, 0 a 255) difiere en **más** de este valor entre el dibujo
 * con texto y el dibujo sin texto. Constante del kernel de Render, no config.
 */
export const TEXT_VISIBILITY_LUMA_DELTA = 6;

/**
 * Prueba de visibilidad (ADR-244 §3): mínimo de píxeles que cambian en el área
 * que se mira, a 150 dpi. Constante del kernel de Render.
 */
export const TEXT_VISIBILITY_MIN_PIXELS = 2;

/**
 * Prueba de visibilidad (ADR-244 §3): mínimo de píxeles que cambian, como
 * fracción del área que se mira. Se piden los dos mínimos. Constante del
 * kernel de Render.
 */
export const TEXT_VISIBILITY_MIN_AREA_RATIO = 0.01;

/**
 * Prueba de visibilidad (ADR-244 §3): una palabra con la caja más baja que
 * esto, en puntos, no entra. Constante del kernel de Render.
 */
export const TEXT_VISIBILITY_MIN_HEIGHT_PT = 2;

/**
 * Prueba de visibilidad, área propia (ADR-244 §3): cuánto se ensanchan por
 * lado las cajas de las otras palabras, a 150 dpi, redondeando hacia afuera.
 * Constante del kernel de Render.
 */
export const TEXT_VISIBILITY_OWN_AREA_MARGIN_PX = 2;

/**
 * Escaneo con capa invisible (ADR-245 §2, condición 1): fracción de la página
 * que cubre una imagen. Constante del PDF Engine, no es un campo de config.
 */
export const HIDDEN_LAYER_MIN_IMAGE_COVERAGE = 0.6;

/**
 * Escaneo con capa invisible (ADR-245 §2, condición 2): una imagen de al menos
 * esta fracción de la página, dibujada después del texto, lo tapa. Constante
 * del PDF Engine.
 */
export const HIDDEN_LAYER_COVERING_IMAGE_COVERAGE = 0.5;

/**
 * Fusión de las dos fuentes de un escaneo con capa invisible (ADR-245 §4):
 * fracción del área de la caja más chica en que se pisan. La usan el Grouping
 * Engine y el PDF Engine.
 */
export const HIDDEN_LAYER_FUSION_MIN_OVERLAP = 0.5;

/**
 * La misma fusión (ADR-270 §5): cuántas veces más grande que la del OCR puede
 * ser la caja de la capa. La de una marca en diagonal contiene renglones ajenos.
 */
export const HIDDEN_LAYER_FUSION_MAX_AREA_RATIO = 4;

/**
 * Escaneo con poco texto (ADR-270 §1): con menos caracteres nativos que estos
 * sobre una imagen de página, son un sello o una marca y no el contenido.
 */
export const SPARSE_SCAN_MAX_CHARS = 200;

/**
 * Puntos de restauración del estado de edición (sesión de Grouping + literales
 * manuales retenidos) que el Core guarda por documento (ADR-172 §1). Al
 * pasarse, se descarta el más viejo. No es un campo de ninguna config: es un
 * límite fijo, como los demás de esta tabla.
 */
export const MAX_EDIT_CHECKPOINTS = 50;

// ─── Formatos propios y tipos propios (1.1, Contracts.md §6) ───

/** Variantes de un `FormatDefinition` (ADR-220 §1). */
export const FORMAT_MAX_VARIANTS = 8;

/** Piezas por variante, contando las de adentro de un `optional` (ADR-220 §1). */
export const FORMAT_MAX_PIECES = 16;

/** `max` de una pieza `chars` (ADR-220 §1). */
export const FORMAT_MAX_REPEAT = 64;

/** Caracteres de un texto fijo, de una palabra de contexto y del nombre de un formato (ADR-220 §1). */
export const FORMAT_MAX_TEXT = 40;

/** Palabras de contexto de un formato (ADR-220 §1). */
export const FORMAT_MAX_CONTEXT = 5;

/** Estados del autómata compilado de un formato (ADR-220 §2). */
export const FORMAT_MAX_STATES = 1024;

/** Caracteres del nombre de un tipo propio (ADR-219 §2). */
export const USER_TYPE_NAME_MAX = 40;

/** Letras o dígitos de una versión corta escrita a mano (ADR-219 §2). */
export const USER_TYPE_SHORT_LABEL_MAX = 8;

/**
 * ADR-220 §5: los únicos tipos base que admiten formatos propios
 * (Contracts.md §5.2). Vive acá y no en `types.ts` porque es un valor y
 * `types.ts` es solo de tipos.
 */
export const FORMAT_ADMITTING_BASE_TYPES: ReadonlySet<EntityType> = new Set<EntityType>([
  EntityType.DNI,
  EntityType.CUIT,
  EntityType.Phone,
  EntityType.License,
  EntityType.Plate,
]);

/**
 * ADR-223 §2: Argentina, todos los formatos base prendidos y nada propio. Es
 * exactamente la detección de la 1.0.2, y lo que recibe un `createCore` sin
 * override de `detection`.
 */
export const DEFAULT_DETECTION_CONFIG: DetectionConfig = {
  country: "AR",
  baseFormats: [],
  userTypes: [],
  userFormats: [],
  catalogRefs: [],
};
