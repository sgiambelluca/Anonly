# Interfaz sin ruido

> **Estado: regla desde ADR-250** (2026-12-17). Tiene el mismo rango que `UX_Guidelines.md`. Las
> reglas de esa guía que chocaban se enmendaron en el mismo cambio (§6), así que no hay nada que
> desempatar. Entra en la 1.2.

El 2026-12-17 el mantenedor pidió sacar de la interfaz el texto que no suma y el aspecto «hecho por
IA». Esta guía junta lo que dicen diseñadores y guías de escritura de interfaz (fuentes en §7), la
primera ronda de devoluciones sobre el lienzo y lo que el mantenedor pidió en los diseños anteriores
(2026-09 a 2026-12). Esas decisiones anteriores no son la última palabra: la guía rescata lo que
sigue sirviendo.

La identidad visual no cambia: los colores, la tipografía, los radios, los íconos y las bandas de
color de cada tipo quedan como están.

## 1. Las dos preguntas

Antes de agregar un texto, una caja, una pastilla o un ícono, y también ante lo que ya está, hay que
hacerse dos preguntas:

1. **¿Alguien lo extrañaría si no estuviera?** Si nadie lo extrañaría, no va.
2. **¿El usuario pierde algo que necesita saber si lo saco?** Si pierde algo, se queda, aunque se
   repita.

La segunda pesa más. La primera ronda de devoluciones lo dejó claro: limpiar no puede costar
*feedback*.

## 2. Lo que no se negocia

- **N-1. El usuario siempre ve el estado de lo que hizo.** Cada fila muestra su número, el mismo
  de «[PERSONA 10]» en el documento, para encontrar a quién se refiere sin abrir nada. El modo se
  muestra igual en el documento, en el tipo y en la fila: un ícono chico y el nombre corto; cambia
  solo el peso. Lo editado a mano se distingue, y «Todo el documento» se pone ámbar y dice cuántas
  entidades quedaron editadas. Toda acción confirma con un aviso con «Deshacer» (UX-11).
- **N-2. Cada sección tiene su caja.** El contenido de distinta clase va en cajas separadas: lo
  que se usa, lo que se lee, la versión y los enlaces. Una pantalla sin cajas «queda vacía».
- **N-3. El tipo pesa más que la entidad.** Cada tipo es una tarjeta: arriba, la banda con su color,
  su ícono, el nombre en mayúscula y el contador; adentro, sus entidades en filas. Entre tipo y tipo
  queda aire, para no apuntar un reemplazo a la entidad equivocada.
- **N-4. Se reusa lo que la app ya tiene**: casillas (nunca interruptores), avisos, la banda del
  tipo, los íconos y el botón de género con contorno y tres estados. Lo que «no pega» con la app no
  entra.
- **N-5. Nada mueve el diseño (UX-10).** Lo que aparece al pasar el mouse también aparece con el
  foco del teclado. Un estado que va y viene usa un espacio que ya existe.
- **N-6. Lo que el usuario no sabe se explica, sin jerga.** Va una frase corta donde la función no
  se descubre sola, como «¿Falta algo?».
- **N-7. Los íconos se quedan.** Un ícono dice qué es algo sin sumar texto: el de cada tipo, el de
  cada acción (importar, exportar, editar, probar) y el del pie. Limpiar no es sacar íconos ni
  cambiarlos por puntos.
- **N-8. Una opción con consecuencias tiene su caja.** «Usarlo también en próximos documentos» va
  en una caja que dice qué pasa con la casilla marcada y sin marcar, para que nadie la pase de largo.

## 3. Texto

- **T-1. Primero se corta, después se reescribe.** Un texto mejor escrito sigue siendo un texto de
  más.
- **T-2. Una bajada va solo si dice algo que el título no dice.** «Marcá un dato que el análisis no
  encontró: se oculta todas las veces que aparece» se queda, porque informa. Una bajada que repite
  el título se va.
- **T-3. Nada de antetítulos** (el «EMPEZÁ ACÁ» en versalitas arriba de un título).
- **T-4. Un campo lleva ayuda solo si su nombre no alcanza.** Si el nombre y el ejemplo del
  placeholder lo explican, no lleva línea de ayuda.
- **T-5. Las consecuencias se dicen cuando el usuario elige, no antes.** La casilla «Usarlo también
  en próximos documentos» ya dice lo que el aviso naranja advertía de entrada.
- **T-6. Un error aparece después de que el usuario hizo algo.** Un campo vacío recién abierto no
  es un error.
- **T-7. Un espacio vacío dice para qué es.** La caja de apariciones dice «Mientras escribís, acá
  aparece dónde está en el documento», no queda en blanco.
- **T-8. No se explica lo que el control ya muestra.** El instructivo del generador de piezas sobra
  si el lienzo vacío tiene un solo botón, «+ Pieza».
- **T-9. Mayúscula sostenida solo en la banda del tipo**, que es donde marca jerarquía. Los títulos
  de sección van con mayúscula inicial («Tus tipos», «Catálogo»).
- **T-10. Lo que se describe se describe entero.** Anonly encuentra mucho más que «nombres, DNI,
  CUIT y direcciones»: si se nombra lo que detecta, se nombra todo o se dice «los datos que
  identifican a alguien».
- **T-11. Un aviso dice qué conviene hacer, no lo que podría salir mal.** «Queda guardado en este
  equipo: no escribas datos de un caso» asusta. «Usá palabras generales, como «expediente»» pide lo
  mismo sin alarmar.

## 4. Forma

- **F-1. Cajas por sección, no por párrafo.** No va una caja adentro de otra sin motivo, ni una caja
  para una sola línea suelta.
- **F-2. El color del tipo va en su banda y en su ícono.** Nada de puntos de color sueltos: donde hay
  que reconocer un tipo, va su ícono en su color. En las grillas de elegir tipo, cada tipo es una
  tarjeta con borde que se levanta al pasar el mouse. Ninguna caja lleva borde lateral de color.
- **F-3. Una pastilla va solo si da un estado que importa.** «Del catálogo» en cada fila de la
  sección «Catálogo» no suma.
- **F-4. Un solo botón principal por vista.** Lo demás es secundario o texto.
- **F-5. Lo que se usa poco va detrás de un clic**: importar y exportar formatos, expandir y plegar
  todo, las versiones cortas de un reemplazo.
- **F-6. Una ilustración va solo si informa.**
- **F-7. Un solo botón para crear por pantalla.** «Agregar ▾» abre las opciones, y cada una dice en
  una línea qué crea. Tres botones de «+» con nombres parecidos («Nuevo formato», «Nuevo tipo»,
  «+ Formato») obligan a adivinar.
- **F-8. Un menú de agregar va de lo más grande a lo más chico.** Primero lo que contiene, después lo
  contenido: «Tipo de entidad» antes que «Formato» o que «Entidad».
- **F-9. Un menú no ofrece lo que ya está a un clic.** Para volver al modo del tipo alcanza con
  elegirlo en la lista; un pie «Volver al modo de Personas» lo repite.
- **F-10. Lo que se hace arrastrando no suma un botón.** Una pieza entra a una parte opcional o sale
  de ella arrastrándola; la alternativa por teclado son las flechas de «Mover», no un botón «Sacar
  de la parte opcional». Las acciones de algo con nombre (duplicar o borrar una variante) van en el
  ⋯ junto al nombre, y un ícono que se entiende solo (el tacho) no lleva texto.
- **F-11. El botón de sumar va pegado a lo último que suma.** «+ Pieza» sigue a la última pieza y
  baja con ellas si la fila se llena; no queda solo en el borde derecho.
- **F-12. Todo lo que se toca responde al mouse.** Cada botón, ficha, solapa y enlace cambia al pasar
  el mouse, con una transición corta. Un control que no responde parece apagado.
- **F-13. Una ranura fija entra entera.** Si un selector tiene ancho fijo, entra su texto más largo
  sin cortarse («Tapar con negro»). Si un texto cambia con el estado, sus versiones ocupan las mismas
  líneas, para que la caja no cambie de alto ni deje un hueco.

## 5. Cómo se aplica

- Un cambio de diseño arranca por un prototipo en un artifact. Con el visto bueno del mantenedor, lo
  implementa la sesión principal, no un subagente (`CLAUDE.md`, «La UI»).
- El lienzo «Anonly — Interfaz sin ruido» muestra cada pantalla antes y después.
- Rediseñar no es retocar: se puede rehacer una pantalla entera. Lo que no se puede es perder
  información (§2).
- Cada pantalla que se toca pasa las dos preguntas de §1, elemento por elemento, antes de ir al
  revisor.
- Las capturas del antes y del después, en claro y en oscuro, se le muestran al mantenedor antes del
  revisor, como siempre.

## 6. Qué cambió en las otras reglas

ADR-250 §9 tiene la tabla completa de las reglas de `UX_Guidelines.md` y de los ADR que esta guía
enmendó. Las principales:

- **§11b.3**: un solo «Agregar ▾» por pantalla, en lugar de las bandas y celdas punteadas de alta.
- **§11b.8**: el estado del generador es una línea con ícono, no una caja de tres renglones.
- **§11b.9**: el aviso de lo que se guarda dice qué conviene escribir (T-11).
- **§11b.17**: una línea bajo un campo solo si suma, y el error recién después de escribir.
- **ADR-169 §3 y §5**: los avisos de la fila a la derecha del nombre, y «Todo el documento» en un
  renglón.

El modo «Iniciales» (Martina Ferreyra queda «M.F.», solo en Personas) no es una regla de esta
guía: es una función nueva, con su ADR (ADR-251) y su cambio de contrato.

## 7. Fuentes

- NN/g, «Aesthetic and Minimalist Design» y «The 3 C's of Microcopy».
- Sketch, «Silences in UX copy».
- Linear, «Behind the latest design refresh» y «How we redesigned the Linear UI».
- Catálogos de patrones de «AI slop»: pixelslop (`ai-slop-patterns.md`), la lista de
  Laith0003/ux-skill y «Spot the slop», de Kosta Canatselis.
- Guías de escritura de interfaz: Apollo, «UX Writing Style Guide», y Stanford CS 194H, «UX Writing».
- Los pedidos del mantenedor en las sesiones de diseño del 2026-09 al 2026-12, y sus devoluciones
  sobre las siete vueltas de este lienzo (2026-12-17).
