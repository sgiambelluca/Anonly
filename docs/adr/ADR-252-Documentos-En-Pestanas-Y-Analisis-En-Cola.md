<!-- CONTEXT: scope=cola-1.3 | dependencias=roadmap/Roadmap_1.x.md,core/Orchestrator.md,ui/React_Client.md | audiencia=humanos+IA | fase=1.3 -->

# ADR-252 — Documentos en pestañas y análisis en cola

**Estado** Aceptado por el mantenedor el 2026-12-24 e implementado. **Enmendado por ADR-256** (2026-12-22): §1 y §4: las pestañas se
ven desde el primer análisis, y la × de cada una cierra el documento.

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

## 5. Orden y cancelación individual

El adaptador acepta como origen y destino dos pestañas pendientes. Mueve
el origen al índice que ocupaba el destino, actualiza la cola y la lista
de pestañas juntas y conserva las posiciones ajenas a la espera. Una
referencia que salió de la cola durante el gesto deja de ser válida.

Cancelar un pendiente lo quita sin leerlo. Si la lectura ya empezó, su
resultado tardío se descarta. Cuando el Core ya recibió el documento,
la cancelación se dirige a su id y el turno sigue reservado hasta que
termine la operación y se cierre la sesión. Si el turno espera contraseña,
se puede cerrar en el acto. La pausa se respeta. Ninguna de estas acciones
afecta el resultado en revisión ni su exportación.
