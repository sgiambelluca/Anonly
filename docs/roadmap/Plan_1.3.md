<!-- CONTEXT: scope=plan-1.3 | dependencias=roadmap/Roadmap_1.x.md,adr/ADR-252-Documentos-En-Pestanas-Y-Analisis-En-Cola.md,ui/React_Client.md,core/Orchestrator.md | audiencia=humanos+IA | fase=1.3 -->

# Anonly 1.3 · Análisis de varios documentos

**En desarrollo sobre 1.2** · 19 de diciembre de 2026

El objetivo es poder revisar el primer documento mientras Anonly analiza
los siguientes. Cada archivo conserva sus propios datos. Una decisión sobre
un nombre o un DNI en una pestaña solo afecta a ese archivo, aunque dos
documentos tengan el mismo nombre o contenido.

## Recorrido acordado

Al soltar tres archivos juntos, Anonly empieza con la pantalla de análisis
habitual. Cuando termina el primero, abre su editor y muestra las tres pestañas.

| Pestaña | Qué ve el usuario | Qué puede hacer |
|---|---|---|
| Informe.pdf | Listo | Revisar, editar, deshacer, exportar o cerrar |
| Anexos.pdf | Reloj y avance, por ejemplo «Página 15 de 72» | Esperar a que se habilite. Si el motor aún desconoce el total, se muestra la etapa |
| Contrato.pdf | Reloj y «En espera» | Dejarlo en cola o quitarlo antes de que empiece |

Al terminar Anexos, su pestaña queda habilitada y empieza Contrato. El
editor sigue en Informe. El usuario elige cuándo cambiar de pestaña.
La cola avanza aunque todavía no se haya exportado ningún documento.

## Primera implementación

- La selección y el arrastre admiten varios archivos. El botón «Agregar
  documentos» suma archivos al final, también desde un documento individual.
- Un turno comprende la lectura, la conversión si corresponde y el análisis.
  La pausa permite terminar el archivo en curso y detiene el inicio del siguiente.
- El adaptador permite reordenar pendientes y cancelar un archivo por vez.
  La conexión de estos controles a las pestañas queda para el trabajo de interfaz.
- Los resultados y las ediciones se conservan en memoria. El cierre de una
  pestaña libera su sesión. Cerrar la última devuelve a la pantalla de carga.
- Si un archivo falla, se indica en su pestaña y continúa la cola. Si el
  primero falla, se abre el primer resultado que se complete correctamente.
  Un documento protegido conserva su turno hasta que se abra o se cierre.
- La configuración general pertenece a la aplicación. En esta primera
  implementación se mantienen fijos los ajustes de lectura de escaneos
  mientras haya pestañas de la cola. El perfil de rendimiento se aplica
  al cerrarlas todas.

El [ADR-252](../adr/ADR-252-Documentos-En-Pestanas-Y-Analisis-En-Cola.md)
describe la separación entre la pestaña que recibe los eventos de análisis
y la que está viendo el usuario.

## Memoria de las pestañas

Se prueba la [suspensión de vistas previas](../adr/ADR-253-Suspension-De-Vistas-Previas.md).
Las pestañas que nunca se abrieron difieren el dibujo. Al volver a una
pestaña suspendida se reutiliza su análisis en RAM. La cola no crea archivos de
sesión. El presupuesto de la vista reciente es provisional.
La [primera campaña de memoria](./mediciones/transversal/Memoria_Pestanas_2026-12-20.md)
cubrió hasta 20 pestañas en el perfil Intermedio. El mayor pico observado
fue de 2.523 MiB con PDF escaneados.
Queda repetir la misma campaña en una computadora con 8 GB de RAM,
el mínimo admitido, mediante [`pnpm test:tab-memory`](../../tests/perf/README.md#memoria-de-las-pestañas-de-la-13).

### Exportación durante otro análisis

El 21 de diciembre de 2026 se probó el caso opcional `overlap` en Windows
con 16 GB y perfil Intermedio. Anonly exportó un PDF de cinco páginas
mientras leía por OCR otro de veinte. La descarga conservó el nombre y
la cantidad de páginas del primero. El segundo terminó sus veinte páginas
y la selección siguió en el primero. Tras cerrar ambos quedaron cero URL vivas.

El mayor RSS sumado observado en toda la prueba fue de 2.306 MiB.
Durante los 382 ms en que coincidieron exportación y OCR se tomaron tres
muestras, con un máximo de 1.591 MiB. Es una sola ejecución y el intervalo
es corto. Sirve para verificar que ambas operaciones coinciden, pero no
para fijar un límite de RAM ni estimar el costo adicional de exportar.

## Verificación

| Caso | Dónde se comprueba |
|---|---|
| Rechazar otra importación en curso y conservar dos sesiones listas | `packages/anonymization-core/src/__tests__/edge.test.ts` |
| Archivos homónimos, lectura diferida, pausa, reordenamiento y cancelación individual | `apps/react-client/src/__tests__/document-queue.test.ts` |
| Bloqueo, edición independiente, cancelación, contraseña, fallo, formato y exportación durante la detección | `tests/e2e/document-tabs.spec.ts` |
| Exportación durante el OCR con medición de la memoria de Electron | `tests/perf/tab-export.spec.ts` (caso `overlap`) |
| Suspensión, vuelta rápida, error de recuperación y límites de vista | `apps/react-client/src/__tests__/document-queue.test.ts` |
| Memoria por cantidad de pestañas, reposo y cierre | `tests/perf/tab-memory.spec.ts` |

## Antes de publicar

1. Medir el pico y la memoria retenida al acumular y cerrar pestañas en cada
   perfil. Incluir escaneos, imágenes grandes, Word, PDF largos y una
   exportación mientras se analiza otro documento. Decidir límites con esas mediciones.
2. Comparar la conversión de Office por turno con una conversión conjunta
   previa. Medir tiempo hasta poder editar el primer documento y tiempo total.
3. Definir la pausa dentro de una etapa, incluida la reanudación de OCR.
   En la 1.3 se mantienen los idiomas de lectura comunes para toda la cola.
   Queda fuera del alcance configurarlos por documento.
4. Completar las campañas del [roadmap §6](./Roadmap_1.x.md#6-13--varios-documentos)
   sobre OCR, WebGPU y los umbrales de calidad del detector de nombres.
5. Una vez integrados los controles de la cola, ejecutar las pruebas de
   estrés de apertura, cancelación, reordenamiento, exportación y cierre.
