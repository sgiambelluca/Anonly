<!-- CONTEXT: scope=cola-1.3 | dependencias=roadmap/Roadmap_1.x.md,core/Orchestrator.md,ui/React_Client.md | audiencia=humanos+IA | fase=1.3 -->

# ADR-252 — Documentos en pestañas y análisis en cola

**Estado** En desarrollo, 2026-12-19.

## 1. Decisión de producto

Cada archivo tiene su propia pestaña. El análisis del siguiente empieza en
cuanto termina el anterior. El usuario puede revisar, editar y exportar un
resultado mientras avanza la cola. Cambiar de pestaña conserva las decisiones
y el historial. Exportar y cerrar son acciones independientes de la cola.

## 2. Una instancia del Core

El adaptador lee un archivo por turno. Reutiliza el Core y sus workers. El
orquestador libera el turno de importación al llegar a `Ready`, además de
las salidas por fallo, cancelación y cierre. Conserva las sesiones por
`documentId` hasta su cierre. Sigue rechazando una segunda importación
durante el análisis, incluso mientras espera una contraseña, y un id repetido.
No cambian las firmas ni los eventos. La cola espera también el retorno de
la operación, para que termine la limpieza de la etapa anterior.

## 3. Aislamiento en el cliente

La pestaña seleccionada y la que se analiza pueden diferir. Cada pestaña
tiene sus propios stores de documento, entidades, reglas, visor, progreso,
advertencias e historial. El bus entrega los eventos por id, incluidos los
de las pestañas en segundo plano. La carga del modelo pertenece al turno
de análisis. Las preferencias son de la aplicación. Se conserva el Core
hasta cerrar la última pestaña. La contraseña se pide para el id que la
solicitó, aunque se esté revisando otro archivo.

## 4. Alcance inicial

Los pendientes conservan una referencia a File y se leen al llegar su turno.
Los Office se convierten dentro del turno de cada uno. La pausa entre
documentos deja terminar el actual. Los resultados residen en memoria y
se liberan al cerrar su pestaña. La cola no se guarda en disco.
Antes de publicar se medirán la memoria por perfil y el costo de solapar
exportación y análisis, y se evaluará la conversión previa de Office de
`Roadmap_1.x.md` §6. La pausa dentro de una etapa sigue pendiente.
