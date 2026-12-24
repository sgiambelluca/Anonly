<!-- CONTEXT: scope=adr | dependencias=roadmap/Plan_1.3.md,adr/ADR-252-Documentos-En-Pestanas-Y-Analisis-En-Cola.md,adr/ADR-253-Suspension-De-Vistas-Previas.md,adr/ADR-255-Pausa-Del-Analisis.md,adr/ADR-250-La-Interfaz-Sin-Ruido-Saca-Lo-Que-No-Suma.md,adr/ADR-247-La-Interfaz-De-La-1.2-Carga-Revisa-Y-Exporta-Otros-Formatos.md,adr/ADR-087-La-Herramienta-Tiene-Tres-Momentos-No-Cuatro-Paneles.md,ui/Components.md,ui/UX_Guidelines.md,ui/React_Client.md | audiencia=humanos+IA | fase=1.3 -->

# ADR-256 — La interfaz de varios documentos

- **Estado**: Aceptado por el mantenedor el 2026-12-22, con el lienzo aprobado
  el mismo día.
- **Fecha**: 2026-12-22.
- **Alcance**: `apps/react-client`. No cambia ningún contrato, evento ni error
  code del Core.

## Contexto

ADR-252 definió la cola y las sesiones por documento, y ADR-255 la pausa del
análisis en curso. La interfaz que acompañó ese trabajo era provisional: una
fila de pestañas encima de la barra de siempre, sin forma de pausar el análisis,
reordenar la cola ni cancelar un documento en segundo plano. El plan de la 1.3
dejó esa integración pendiente del diseño.

## Decisión

### 1. Las pestañas son el encabezado

Un encabezado de 56 px reemplaza la fila de pestañas y la `Toolbar`: el logo,
las pestañas, «Agregar documentos», el botón de la cola y la configuración. Se
ve desde que hay un documento, también durante el primer análisis y con un solo
archivo. La pantalla de inicio no cambia.

Cada pestaña lleva un ícono, el nombre y su estado:

| Estado | Texto | Al hacer clic |
|---|---|---|
| Listo, sin abrir todavía | «Listo para revisar» | Va al documento |
| Listo, ya visto | «Sin exportar» | Va al documento |
| Exportado sin cambios posteriores | «Exportado» | Va al documento |
| Analizando | «Página 15 de 72» o la etapa, con su barra | Abre la lista |
| En pausa | «En pausa», con su barra | Abre la lista |
| En espera | «En espera» | Abre la lista |
| Con contraseña | «Pide contraseña» | Pide la contraseña |
| Con error | «No se pudo abrir» | Muestra el motivo |

El color acompaña al texto y al ícono. Nunca es la única señal.

Con el foco en una pestaña, las flechas, Inicio y Fin pasan a otra.

### 2. Una sola barra del documento

Debajo del encabezado, una barra de 56 px junta lo que decía la `Toolbar` y la
barra del visor. A la izquierda, sobre el panel de entidades: nombre, formato,
páginas y estado del análisis. A la derecha: buscar, Original o Anonimizado,
zoom y «Exportar», que es el único botón primario.

Los avisos del análisis (ADR-247 §3) pasan a un botón corto que abre el globo
con el texto entero: «1 aviso», «N avisos» o, si falló una parte de la
detección, «Análisis incompleto». El globo siempre trae el mensaje completo con
su acción. Esto enmienda ADR-247 §3, que con un solo aviso mostraba la frase
entera en la barra.

«Cerrar documento» pasa a la × de la pestaña.

### 3. La lista «Documentos»

Con más de un documento, un botón del encabezado resume la cola: «Analizando
2 de 3», «En pausa, faltan 2», «Falta una contraseña» o «3 documentos». Abre una
lista flotante con cuatro secciones: «Para resolver», «Analizando» (o «En
pausa»), «En espera» y «Terminados».

- Los que esperan se reordenan arrastrando, con las flechas del teclado sobre
  la manija o con «Analizar primero».
- Cada fila se quita, se cancela o se cierra desde su ×.

### 4. Un solo «Pausar»

ADR-255 dejó dos controles independientes: el turno en curso y la cola. La
interfaz los une. «Pausar» detiene el documento en curso en su próximo punto de
pausa y no deja empezar al siguiente. «Reanudar» suelta los dos. Las funciones
del adapter siguen separadas.

Si la pausa llega antes de que el archivo entre al Core, espera ahí. Si el
documento en curso ya pasó su último punto de pausa, termina, y la cola queda
quieta.

### 5. Nada interrumpe la revisión

- Un documento que termina en segundo plano no cambia la vista.
- Si uno en segundo plano pide contraseña, la pestaña lo dice y un aviso que no
  se va solo ofrece «Escribir la contraseña». El diálogo se abre solo cuando ese
  documento es el que está en pantalla. «Ahora no» lo deja esperando.
- Uno que falla queda en su pestaña con el motivo y «Quitar de la lista».

### 6. Cerrar pide confirmación solo si hay algo que perder

| Documento | Qué pasa |
|---|---|
| En espera | Se quita, con un aviso que permite deshacer |
| Con error | Se quita |
| Con contraseña, en segundo plano | Se quita |
| Analizando | Confirma «Cancelar análisis» |
| Listo | Confirma «Cerrar documento», y dice si ya se exportó |

Deshacer devuelve el archivo a su lugar en la espera, y no cambia la pausa.

Vale igual para todo botón que cierra: la ×, «Cerrar documento» en una falla y «Recargar» en un aviso. No
pregunta el botón que cierra desde el resultado de una exportación ya descargada.

Cancelar el primer análisis de un único documento vuelve a la pantalla de inicio,
sin mensaje de error. El atajo `Ctrl+.` sigue igual, pero se anuncia en el
`title` del botón y no como texto debajo (enmienda ADR-168 §6).

### 7. Agregar y seguir

Se agregan documentos con «+», con `Ctrl/Cmd+O` o soltándolos en cualquier parte
de la pantalla, también durante el primer análisis. Los nuevos van al final.
El documento que ya se revisó sigue abierto en cualquier etapa, también mientras se
exporta o si falló algo después.

Al cerrar el diálogo de una exportación terminada, y si hay otros documentos, un
aviso nombra el siguiente que falta exportar y ofrece ir ahí.

### 8. Volver a un documento con la vista descargada

Mientras se rearma la vista (ADR-253), el panel de entidades queda a la vista y
solo el visor muestra «Cargando la vista del documento…». El panel no acepta
cambios hasta que la vista está lista.

## Enmiendas

- **ADR-252 §1 y §4**: las pestañas se ven desde el primer análisis, y la × de
  una pestaña reemplaza a «Cerrar documento».
- **ADR-255**: el control visible es uno solo (§4).
- **ADR-247 §3**: los avisos se resumen en un botón (§2).
- **ADR-087 §1 y §2**: la `Toolbar` y la barra del visor son una sola.
- **ADR-051**: sale `CloseDocumentButton`.
- **ADR-168 §6**: el atajo de cancelar va en el `title` del botón (§6).

## Consecuencias

- El visor gana 52 px de alto con un documento, y más con varios.
- El primer documento de una tanda y el que se abre solo muestran lo mismo.
- Los tests de punta a punta que cerraban con «Cerrar documento» o cancelaban
  con «Cancelar procesamiento» cambian de selector, no de recorrido.
- Un aviso del análisis necesita un clic para leerse entero. El texto del botón
  distingue el caso grave.

## Alternativas descartadas

- **Conservar la `Toolbar` debajo de las pestañas**: tres barras apiladas antes
  del documento.
- **Dos botones de pausa**: el usuario tiene que entender la diferencia entre
  el turno y la cola para usarlos.
- **Un panel lateral fijo con la cola**: ocupa ancho del documento todo el
  tiempo para algo que se consulta de a ratos.
- **Abrir el diálogo de contraseña apenas hace falta**: interrumpe la edición
  de otro documento.
