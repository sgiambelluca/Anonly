# Anonly — Guía para agentes (Claude Code)

Aplicación de escritorio (Electron, ADR-130) de anonimización documental **100% local**. Monorepo pnpm:

- `packages/anonymization-core/`: el Core. Ocho motores desacoplados (el octavo, `convert-engine`, desde la 1.2: ADR-239) que se comunican solo por eventos, más el façade/Orchestrator en `src/`.
- `apps/react-client`: la UI.
- `apps/desktop-shell`: el contenedor Electron. Tiene el protocolo `app://`, la CSP y el actualizador.

**Este archivo indexa; las reglas viven en `docs/`.** Ante cualquier duda, gana el doc citado.

## Antes de tocar código (lectura obligatoria, en orden)

1. `docs/core/Contracts.md`: tipos, eventos y error codes. Completo.
2. `docs/core/<Engine>_Engine.md`: el spec del motor asignado (`Orchestrator.md` para el façade, `OOXML.md` para `@anonly/ooxml`). Completo.
3. `docs/ai/Code_Standards.md`: estándares de TypeScript estricto.
4. `docs/ai/AI_Development_Guide.md`: reglas de trabajo R-1 a R-22.

Dónde está el estado real:

- Cómo está ordenada la carpeta del roadmap: `docs/roadmap/README.md`.
- Qué es la 1.0, con sus mediciones y limitaciones conocidas: `docs/roadmap/Version_1.0.md`.
- Qué sigue y en qué orden: `docs/roadmap/Roadmap_1.x.md`. Es el documento que manda para planificar.
- Cómo se llegó hasta la 1.0, hito por hito: `docs/roadmap/MVP.md` §4 y `docs/roadmap/hardening/Revision_Por_Bloques_Hardening.md`. Son registro histórico.
- Mediciones: `docs/roadmap/mediciones/<motor>/`. Cómo correr los arneses: `tests/perf/README.md`.

## Arquitectura en una pantalla

Flujo de un documento (`docs/architecture/06_Pipeline.md`):
convert (solo si entra una imagen o un Office: arma el PDF intermedio) → pdf → ocr (páginas sin texto) → normalización (`shared`) → regex → ner → grouping (agrupación y conflictos) → render (vista previa) → export (PDF nuevo, o el Word limpio).

- `shared` tiene los tipos, los enums y los error codes. `event-system` tiene el bus tipado.
- Cada motor corre en un pool de Web Workers por tipo, con cancelación, timeouts y colas (`docs/architecture/05_Worker_Architecture.md`).
- La UI habla con el Core solo por `apps/react-client/src/core-adapter`, que usa un store de Zustand.
- El shell (`apps/desktop-shell`) tiene el `main` y el `preload` de Electron, la seguridad y el actualizador.

## Reglas duras (violarlas = PR rechazado)

- **Un commit = un módulo.** Nunca tocar dos motores en el mismo commit (R-1, R-5).
  - Es para que no queden cambios mezclados. Un PR puede tocar varios módulos, si cada commit toca uno (ADR-124).
  - El commit que cambia un contrato es la excepción, y lleva su ADR.
  - La higiene de datos va en commit propio (R-22).
- **Nunca** romper contratos públicos de `docs/core/Contracts.md`. Un cambio de contrato va primero como ADR y docs, y después como código (R-2, R-19).
- **Nunca importar un motor desde otro motor**, ni React desde `packages/`, ni `@anonly/event-system` directo desde un motor (P-1, P-2; para `@anonly/event-system`, `ai/Code_Standards.md` §12).
  - ESLint lo bloquea con los patrones `@anonly/*-engine` y `@anonly/event-system` en `no-restricted-imports`, salvo en los `__tests__` de cada paquete.
  - Solo el façade `packages/anonymization-core/src/` importa motores. Los motores usan el `IEventBus` que reciben por `ctx`.
  - Un motor sí puede importar un paquete puro que no es motor, como `@anonly/ooxml` (ADR-243 §2, `core/OOXML.md`) o `@anonly/pdf-text` (`core/PDF_Text.md`).
- **Prohibiciones de código** (R-6 a R-11):
  - sin `any`;
  - sin `@ts-ignore` que no tenga issue;
  - sin `console.*` en `packages/` (P-4; ESLint lo bloquea);
  - sin `export default`;
  - sin red ni filesystem desde el Core;
  - todo dato público es inmutable (`readonly`).
- **Dependencias y specs:** ninguna dependencia externa nueva sin ADR (R-12). Los specs de motor no se editan desde la mano que implementa (R-21).
- **Tests:** todo PR trae contract, unit y edge (y snapshot si aplica), con los **nombres exactos de §14 del spec** y cobertura ≥ 85% de líneas del módulo (R-13).
- **Commits:**
  - Conventional Commits **sin scope** (R-17).
  - Encabezado de **100 caracteres como máximo**: commitlint lo rechaza, y los archivos que quedaron en stage se cuelan en el commit siguiente.
  - `git commit` y `git push` **nunca** sin autorización explícita del humano (I-9).
  - Los PRs van a `develop`; `main` es la rama estable (`RELEASING.md`).
  - Los docs, los commits y los mensajes van en español.
- **Datos reales:** los documentos reales **solo** entran por variables de entorno (`ANONLY_REAL_DOC_*`).
  - Nunca se escriben en el repo, ni en un reporte, fixture o ZIP, sus rutas, nombres, contenido ni datos del caso.
  - Los informes llevan solo IDs neutros, hashes y agregados.

## Ambigüedad: detenerse, no improvisar

Si el spec no cubre un caso, si dos docs se contradicen, o si un tipo, evento o error code referenciado no existe:

1. **Detener la tarea.**
2. Reportar archivo, sección, cita textual y una pregunta concreta (`ai/AI_Development_Guide.md` §5).
3. No elegir entre los dos docs, aunque la contradicción parezca menor.

Antes de publicar un ADR, buscar con grep cada tipo, evento y error code que cita contra `Contracts.md` y `shared/src/enums.ts`. Precedentes: ADR-013, ADR-014 y ADR-015.

**Un test no se acomoda para esconder un defecto del producto.** Si un fixture necesita más texto, otra geometría o datos "más fáciles" para pasar, eso es un hallazgo que se reporta al planificador. Precedentes: la densidad de OSD en las rondas A y B, que terminó en ADR-190.

## Comandos

- Setup: `pnpm install` y después `pnpm assets:mirror`. Los modelos y los binarios de OCR no se versionan: se bajan y se verifican contra `assets.lock.json`. Sin este paso la app arranca, pero no detecta nombres ni lee escaneados.
- App en desarrollo: `pnpm dev` (el renderer de `apps/react-client`).
- No hace falta `pnpm build` para desarrollar ni para testear: los paquetes del workspace resuelven a `src/` (el `dist/` es solo para publicar).
- Un solo test:
  - `pnpm test regex-engine` filtra por ruta (filtro posicional, ADR-033);
  - `pnpm vitest run <ruta/al/archivo.test.ts> -t "<nombre exacto de §14>"` corre un caso.
- Un solo módulo con todos sus gates: `pnpm gates --module packages/anonymization-core/<motor>`.
- Suites acotadas: `test:integration`, `test:security` y `test:cancel` (una carpeta de `tests/` cada una), y `test:snapshot` (los `snapshot.test.ts`).

## Gates

**Subset mínimo antes de dar una tarea por lista** (el mismo de `07_Performance_Strategy.md` §11.4 y de R-16). CI los cubre: `format:check` dentro del job Lint, y los tests de contrato dentro de `pnpm test`.

```bash
pnpm lint && pnpm typecheck && pnpm test && pnpm test:contract && pnpm format:check
```

- **`pnpm gates`** corre esa misma cadena e imprime una línea por gate, con el detalle solo de lo que falla. La salida completa queda en `.gates-logs/`.
  - Corta en la primera falla, como `&&`. Con `--keep-going` los corre todos.
  - `pnpm gates --module <ruta>` es la versión acotada a un paquete: eslint, typecheck, vitest y prettier.
  - Es lo que corren los agentes, para no cargar la salida entera en su contexto.
- La **tabla canónica completa** de gates está en `docs/architecture/07_Performance_Strategy.md` §11.4, y es la única fuente de verdad (ADR-149).
- La cobertura se aplica por paquete, con thresholds en `vitest.config.ts`. Al implementar un motor o un módulo puro nuevo, agregar su glob en el mismo PR.
- Los tests globales de `tests/` resuelven motores con `resolve.alias` en `vitest.config.ts` y `paths` espejo en `tests/tsconfig.json`. Los scripts `test:<dir>` usan filtro posicional, nunca `--dir` (ADR-033).
- **Suites pesadas:** `test:e2e`, `test:perf`, `test:leak`, `test:stress`, `test:export-verification` y las `test:tab-*`.
  - Corren sobre la app Electron empaquetada: necesitan `pnpm assets:mirror` y el build del renderer y del shell (ver `package.json`).
  - En una revisión se corre **solo el spec afectado**, de a uno.
  - **Nunca** en paralelo con una medición: compiten por CPU y ensucian los números.
- CI (`.github/workflows/ci.yml`) corre en Linux y macOS, no en Windows. Windows se cubre con los gates locales.

## Roles y agentes

El modelo de trabajo es planificador, implementador y revisor (`ai/AI_Development_Guide.md` §1, ADR-017).

- **Planificador** (la sesión principal, Opus):
  - decide y escribe el ADR y los docs **antes** que el código;
  - audita el spec antes de cada hito;
  - es el único que edita `docs/core/*`;
  - diseña e implementa la UI (abajo, «La UI»);
  - pide al humano las decisiones de producto (umbrales, UX, costos aceptados) y no las infiere.
- **`.claude/agents/implementador.md`** (Sonnet, con caché de 1 hora): implementa **un** motor de `packages/`, o el façade, desde su spec.
- **`general-purpose` con `model: "sonnet"`**: para el código que no es UI ni un solo motor, como `tests/`, scripts, el shell o una ronda que toca varios módulos.
  - Se le dan las reglas de `implementador.md`.
  - Los cambios de cada módulo se reportan por separado, para poder partir los commits.
- **`.claude/agents/revisor.md`**: valida contra el spec y las reglas, y da el veredicto APPROVED o REJECTED. No modifica archivos.
  - **Sonnet** si el diff no cambia contratos. **Opus** si los cambia.
  - Un cambio de contrato es el que toca `Contracts.md`, las «Interfaces públicas» de un spec, o los tipos, eventos y error codes que exportan `shared` y `event-system`.
  - Si una parte del lote cambia un contrato, un solo revisor en Opus revisa el lote entero.

**La UI (`apps/react-client`)** se hace en la sesión principal, nunca en un subagente:

1. Primero, un prototipo del diseño en un artifact, para que el humano lo recorra y lo comente. Sigue `docs/ui/Interfaz_Sin_Ruido.md`.
2. Nada de código hasta que el humano apruebe ese prototipo.
3. Con el diseño aprobado, la sesión principal escribe los docs que correspondan y lo implementa.
4. Antes del revisor, le muestra al humano capturas de la app real, en claro y en oscuro.

**Cuándo no delegar.** Cada subagente arranca en frío y vuelve a leer los docs. La sesión principal hace directo:

- la UI, los docs, los ADR, los specs y todo lo de git, CI y PRs;
- las preguntas, y las búsquedas o lecturas que se resuelven en pocas llamadas;
- un cambio chico de código cuyo contexto ya tiene cargado, como sumar un método de lectura al façade. Lleva igual sus tests y su commit por módulo.

Se delega la implementación de un spec con sus tests, el trabajo de código sobre archivos que la sesión principal no leyó, y la revisión.

Cómo se coordinan:

- **Nunca más de un sub-agente a la vez**, tampoco en segundo plano: en paralelo gastan demasiado uso del plan. El siguiente se lanza cuando el anterior entregó su informe.
  - **Única excepción: los investigadores**, agentes con `model: "haiku"` que solo buscan en internet o en documentación y devuelven lo que encontraron con su fuente. Pueden ser varios, y correr mientras trabaja otro agente. No editan nada.
  - El ciclo es implementador, después revisor, de nuevo implementador, y así hasta APPROVED.
  - Un skill que lanza varios agentes, como `deep-research`, entra en la excepción solo si los lanza con `haiku`. Si no, se le avisa al humano y se espera su OK.
  - Tope: si el mismo bloqueante sigue en el tercer REJECTED, el ciclo se corta y deciden el planificador o el humano. Suele ser una ambigüedad del spec o un límite del modelo.
- **Todo `Agent` lleva `model` explícito**: `sonnet` para implementar, para las tareas de apoyo y para revisar sin cambio de contrato; `opus` solo para revisar un cambio de contrato; `haiku` para los investigadores.
  - Los integrados Explore y Plan no toman el modelo por defecto de los subagentes: también llevan `model`.
- **Se retoma el mismo agente** con `SendMessage` entre rondas y tras un corte (límite de uso, fin de sesión), en vez de lanzar uno nuevo.
  - Al retomar, lo primero es `git status` y `git diff` para no rehacer trabajo.
  - Excepción: la caché de los subagentes dura 5 minutos (la del implementador, 1 hora). Retomarlo después de que venció reescribe todo su contexto. Después de una espera larga y con un contexto grande, un agente nuevo con un brief del delta puede salir igual o más barato.
- **El planificador cuida su contexto.**
  - Las lecturas grandes que no va a editar (barridos de docs, un spec completo para ubicar una sección) se delegan a un investigador con `haiku` que devuelve citas `archivo:línea`.
  - Compacta o traspasa a una sesión nueva en un corte natural, como el cierre de una ronda o un APPROVED. Todavía no hay un umbral fijo.
- **El revisor se lanza por lote**: cuando todas las tareas de la ronda están listas, no después de cada tanda del implementador.
- **Antes de aceptar un APPROVED**, el planificador comprueba dos cosas:
  - que la huella del veredicto coincida con la del estado que se va a commitear (el comando está en `revisor.md`); si no coincide, se revisa de nuevo;
  - que el revisor haya leído lo que le tocaba. Lo que el brief le pide leer va como lista cerrada, no como índice, y el veredicto dice qué leyó.
- **El planificador lleva la ronda hasta el final sin que el humano tenga que avisar.** El aviso de finalización de cada sub-agente reanuda la sesión: ahí lee el informe y lanza el paso siguiente. Solo se detiene cuando termina la ronda o hace falta una decisión humana.
  - Cada sub-agente entrega su resultado al planificador al terminar. La espera usa avisos de finalización, sin consultar repetidamente el estado ni el avance de comandos largos.
- **Los sub-agentes corren los gates en modo síncrono**, nunca en background ni con Monitor: nada los reanuda si el turno termina antes.
- **Ningún sub-agente edita `docs/` ni commitea.** Si un hallazgo pide cambiar un spec o un contrato, primero escribe el planificador y después se toca código.

Para otras herramientas, los prompts equivalentes están en `docs/ai/Prompting_Guide.md`.

## Entorno

Requiere Node ≥ 22 y pnpm ≥ 9.

- **Windows**: corre **nativo**, sin WSL.
  - Se usa Git Bash o PowerShell; los `node_modules` de la copia de Windows son binarios de Windows.
  - Los scripts que definen variables de entorno usan `cross-env` (ADR-186).
  - `.gitattributes` fija LF en la copia de trabajo aunque `core.autocrlf=true`. Si un archivo aparece con CRLF, hay que renormalizar (`tests/perf/README.md`).
  - Ni los gates ni los commits van por WSL: leer esta copia desde `/mnt/c/...` es muy lento, y sus binarios no son de Linux.
- **macOS y Linux**: corren directo en la shell nativa.
- **Hooks**: husky con lint-staged (ESLint y Prettier sobre lo que está en stage) y commitlint.
  - `git commit` corre los hooks.
  - `git push` no tiene hook.
