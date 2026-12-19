<!-- CONTEXT: scope=producto | dependencias=roadmap/Plan_1.2.md | audiencia=humanos+IA | fase=0 -->

# Anonly — Visión del Proyecto

> Documento raíz del producto. Todo otro documento referencia a este para entender el "qué" y el "por qué". El "cómo" vive en `architecture/01_Technical_Architecture_Document.md`.

---

## 1. Objetivo

**Anonly** es una aplicación de escritorio para anonimizar documentos en la computadora del usuario (ADR-130). Detecta y agrupa datos personales para que el usuario revise los reemplazos antes de compartir una copia. La lectura, la conversión y la exportación se hacen localmente.

En la [versión 1.2](./roadmap/Plan_1.2.md) se pueden abrir PDF, imágenes, Word, Excel y PowerPoint. Todos admiten salida en PDF/A de imagen o con texto. Un Word compatible también puede salir como documento editable. El usuario revisa qué quedó visible y decide si es seguro compartirlo.

La unidad mínima de operación es el **grupo de ocurrencias**: todas las apariciones de un mismo dato sensible se tratan como una sola entidad de reemplazo. No se anonimiza ocurrencia por ocurrencia.

---

## 2. Filosofía

| Principio | Implicación |
|---|---|
| **Local-first** | El procesamiento ocurre en el dispositivo del usuario. Ningún byte del documento sale de la computadora. |
| **Core desacoplado del cliente** | React es solo un cliente. El `anonymization-core` no conoce React ni ningún framework de UI. |
| **Copia independiente** | El PDF se reconstruye desde las páginas anonimizadas. El Word se genera a partir de un paquete limpio con los reemplazos aplicados. Cada salida tiene su propia verificación. |
| **Agrupación obligatoria** | Toda operación de reemplazo se define a nivel de grupo, nunca de ocurrencia individual. |
| **Transparencia incremental** | El usuario ve resultados a medida que se procesan, no al final. |
| **Determinismo donde sea posible** | Regex y agrupación son deterministas. NER y síntesis de valores usan seed configurable para reproducibilidad. |
| **Documentación como contrato** | Cada motor está definido por un spec autocontenido. Un modelo económico puede implementarlo leyendo solo ese archivo + `core/Contracts.md`. |

---

## 3. Problema que resuelve

Compartir documentos que contienen datos personales (DNI, CUIT, nombres, direcciones, teléfonos, cuentas) —ya sea para análisis, demostraciones, capacitación de modelos, publicaciones, auditorías o compliance— requiere eliminar esa información **sin perder la estructura y legibilidad del documento**.

Las soluciones existentes presentan una o más de estas limitaciones:

- **Servicios online**: suben el documento a un servidor. Inaceptable para documentos confidenciales, legales o médicos.
- **Redacción visual manual**: tapan con cajas negras pero el texto sigue embebido en el PDF y puede recuperarse.
- **Herramientas de escritorio pesadas**: costo, instalación, mantenimiento, sin trazabilidad.
- **Sin agrupación**: anonimizan cada aparición por separado, generando inconsistencias (un mismo DNI aparece como tres valores distintos).
- **Sin vista previa del resultado**: el usuario no puede comparar el original y el resultado antes de exportar.

Anonly resuelve todo esto en una sola aplicación de escritorio, local y con agrupación por defecto.

---

## 4. Casos de uso

| # | Actor | Escenario |
|---|---|---|
| UC-1 | Abogado / escribano | Anonimizar escrituras y expedientes antes de compartirlos con peritos o colegas. |
| UC-2 | Hospital / clínica | Remover PHI de historias clínicas para estudios o capacitación de personal. |
| UC-3 | RRHH | Limpiar CVs y contratos antes de un proceso de selección interno. |
| UC-4 | Equipos de datos / ML | Generar datasets de documentos sintéticos para entrenar modelos, preservando formato. |
| UC-5 | Auditor / compliance | Sanitizar reportes antes de circulación externa o publicación. |
| UC-6 | Periodismo | Proteger fuentes y datos sensibles en documentos antes de publicación. |
| UC-7 | Educación | Preparar material docente sin exponer datos reales de alumnos o pacientes. |
| UC-8 | Soporte / CX | Limpiar tickets y capturas antes de subir a bases de conocimiento o foros. |

---

## 5. Público objetivo

- **Primario**: profesionales que manejan documentos confidenciales (legal, salud, RRHH, compliance, periodismo).
- **Secundario**: equipos de datos e investigación que necesitan datasets anonimizados preservando estructura.
- **Terciario**: usuarios técnicos que valoran la privacidad por defecto y quieren una herramienta sin registro ni envío de datos.

No es público objetivo: anonimización en volumen masivo (millones de documentos en batch server-side) — eso corresponde a una futura versión server del Core (ver `roadmap/Future_Ideas.md`).

---

## 6. Alcance (MVP y v1.0)

### 6.1 En alcance

- Procesamiento de archivos **PDF** (texto y escaneados con OCR).
- Detección por:
  - **Regex determinístico** (DNI, CUIT/CUIL, teléfono, email, IBAN, tarjeta, fecha, matrícula, patente).
  - **NER local** (persona, organización, dirección) vía Transformers.js + ONNX Runtime Web.
- **Agrupación obligatoria** de ocurrencias por valor canónico y tipo.
- 4 modos de reemplazo por grupo: `mask` (censura con formato), `synthetic` (valor sintético válido), `placeholder` (`[DNI 01]`), `redact` (bloque negro).
- Vista previa del resultado: **original vs. anonimizado**, alternando en un mismo visor (§8).
- Panel de entidades agrupadas por tipo, con checkbox y contador de ocurrencias.
- Panel de reglas a nivel grupo / tipo / global.
- Exportación a **PDF nuevo** reconstruido (no redacción in-place).
- Procesamiento 100% local, dentro de la aplicación de escritorio, mediante Web Workers (ADR-130).
- Soporte de cancelación en cualquier etapa del pipeline.

### 6.2 Fuera de alcance (MVP y v1.0)

- Formatos distintos a PDF (Word, imágenes, Excel, PowerPoint) — incorporados en la [1.2](./roadmap/Plan_1.2.md).
- Backend de procesamiento. No existe. Los datos no salen del dispositivo.
- Persistencia de documentos en servidor. No se almacena nada remotamente.
- Cuentas de usuario, autenticación ni multi-tenant en el MVP.
- NER entrenado específicamente para Argentina / jerga legal — previsto en `roadmap/Future_Ideas.md`.
- Colaboración en tiempo real entre varios usuarios sobre el mismo documento.
- Redacción de metadatos embebidos en imágenes dentro del PDF (XMP, EXIF) más allá del strip de metadatos del PDF.

---

## 7. Métricas de éxito

| Métrica | Objetivo MVP | Objetivo v1.0 |
|---|---|---|
| Tasa de detección (recall) sobre dataset de referencia | ≥ 90% en Regex | ≥ 85% en NER |
| Precisión de detección | ≥ 98% en Regex | ≥ 90% en NER |
| Falsos negativos post-anonimización en export | 0 en campos Regex | < 1% en NER |
| Recuperabilidad de información original en el PDF exportado | 0% | 0% |
| Tiempo de procesamiento de un PDF de 10 páginas con texto | < 8 s | < 5 s |
| Tiempo de procesamiento de un PDF de 10 páginas escaneadas (OCR) | < 60 s | < 40 s |
| Pico de memoria para 50 páginas | < 512 MB | < 320 MB |
| Tamaño del bundle inicial (sin modelos IA) | < 800 KB gz | < 600 KB gz |
| Cancelación efectiva | < 200 ms desde input hasta cese de CPU | idem |

Las métricas son contractuales y se validan en `architecture/07_Performance_Strategy.md` y en la estrategia de testing de cada motor.

---

## 8. Layout de producto

> **Reescrito por ADR-087 §1 (post-Hito 10.9).** La versión anterior dibujaba cuatro paneles
> simultáneos —Entidades + Reglas a la izquierda, PDF original + anonimizado a la derecha—. Se
> retira: la UI trataba "cargar", "revisar" y "exportar" como el mismo momento, así que todo
> competía por la misma pantalla y nada podía priorizarse. El detalle y la evidencia están en
> `ADR-087` y en `ui/UX_Guidelines.md` §2.

El producto tiene **tres momentos**, y solo el del medio es una pantalla de trabajo:

```
① Cargar  ──────►  ②a Escanear  ──────►  ②b Revisar  ──────►  ③ Exportar
  pantalla           pantalla de           la aplicación         diálogo
  completa           progreso              propiamente dicha     confirmatorio
```

En **②b**, la barra lateral muestra el árbol de **entidades** y nada más; el área de documento
muestra **un solo visor** con un toggle `Original | Anonimizado`.

```
┌──────────────────────────────────────────────────────────┐
│  Toolbar (estado del pipeline, exportar, settings)        │
├──────────────────┬───────────────────────────────────────┤
│  Todo el doc  ▾  │   ( Original | Anonimizado )    ⊖ ⊕   │
├──────────────────┼───────────────────────────────────────┤
│  ▾ Personas (3)▾ │                                       │
│    ☑ Juan (14)   │            UN SOLO VISOR              │
│    ☑ María (6)   │            (todo el ancho)            │
│  ▾ DNI (3)    ▾  │                                       │
│    ☑ 34.567.891  │                                       │
└──────────────────┴───────────────────────────────────────┘
```

El panel de Entidades lista **grupos**, nunca ocurrencias individuales. Cada grupo muestra su valor
canónico, el contador de ocurrencias, un checkbox de habilitación y un selector de modo de
reemplazo. El **modo de reemplazo se elige en tres niveles** —documento, tipo y grupo—, que es la
precedencia `group > type > global` que el Grouping Engine ya implementa; por eso no hay un panel
de reglas aparte. El detalle de `UX_Guidelines.md` y `ui/Components.md` define el resto.

---

## 9. Referencias

| Documento | Qué contiene |
|---|---|
| `architecture/01_Technical_Architecture_Document.md` | El "cómo" técnico. Bloques 1–3 + índice de los 12. |
| `architecture/03_Data_Model.md` | `EntityGroup` y los demás modelos. |
| `adr/ADR-002-No-Backend.md` | Por qué no hay backend. |
| `adr/ADR-011-Grouping-First.md` | Por qué la agrupación es obligatoria. |
| `adr/ADR-012-Replacement-Modes.md` | Por qué hay 4 modos de reemplazo. |
| `roadmap/Version_1.0.md` | Qué es la versión 1.0: qué trae, mediciones y limitaciones conocidas. |
| `roadmap/Roadmap_1.x.md` | Qué sigue después de la 1.0 y en qué orden. |
| `roadmap/MVP.md` | Registro histórico de cómo se llegó a la 1.0. |
