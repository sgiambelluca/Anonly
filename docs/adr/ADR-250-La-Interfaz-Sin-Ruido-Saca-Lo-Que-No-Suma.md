<!-- CONTEXT: scope=adr | dependencias=ui/Interfaz_Sin_Ruido.md,ui/UX_Guidelines.md,ui/Components.md,ui/React_Client.md,adr/ADR-087-La-Herramienta-Tiene-Tres-Momentos-No-Cuatro-Paneles.md,adr/ADR-168-Pantallas-De-Carga-Y-Escaneo-Tras-Pruebas-De-Usuario.md,adr/ADR-169-La-Pantalla-De-Trabajo-Tras-Pruebas-De-Usuario.md,adr/ADR-227-Los-Formatos-De-Deteccion-Se-Abren-Desde-Inicio-Y-Se-Guardan-A-Pedido.md,adr/ADR-228-El-Generador-Se-Arma-Con-Piezas-Que-Se-Arrastran.md,adr/ADR-229-La-Pantalla-De-Trabajo-En-La-1.1.md,adr/ADR-247-La-Interfaz-De-La-1.2-Carga-Revisa-Y-Exporta-Otros-Formatos.md,adr/ADR-251-Iniciales-Es-Un-Modo-De-Reemplazo-Solo-Para-Personas.md | audiencia=humanos+IA | fase=1.2 -->

# ADR-250 — La interfaz sin ruido saca lo que no suma

- **Estado**: Aceptado por el mantenedor el 2026-12-17.
- **Fecha**: 2026-12-17.
- **Decidido por**: el mantenedor aprobó, en claro y en oscuro, el lienzo
  «Anonly — Interfaz sin ruido», que mostró cada pantalla antes y después
  en siete vueltas. Cerró el diseño el 2026-12-17 y decidió que entra en la
  1.2 (`Plan_1.2.md` §9, frente 7b).

  Al pasarlo a este ADR, el planificador sumó cuatro cosas que el lienzo no
  tenía, y que el mantenedor puede cambiar:
  - «Tus formatos» sigue en el panel de filtros (§3). El lienzo no la
    muestra porque su ejemplo no tiene formatos propios, y la regla de
    ADR-226 §3 ya la oculta en ese caso;
  - el número de la entidad sigue apareciendo solo desde que termina el
    análisis (§3), como hoy;
  - «Expandir todo» y «Plegar todo» se quedan (§3). El lienzo no los
    muestra, y la guía (F-5) no dice dónde irían;
  - lo que este ADR no nombra queda como está.
- **Enmienda**:
  - ADR-087 §3.1 y §3.3a;
  - ADR-168 §1;
  - ADR-169 §3, §5 y §7;
  - ADR-225 §6 (desde el 2026-12-18);
  - ADR-227 §1 y §2;
  - ADR-228 §2, §3, §5, §7 y §8;
  - ADR-229 §1, §2 y §5, y su «Cómo se verifica» (desde el 2026-12-18);
  - ADR-247 §2.

  Las reglas de `UX_Guidelines.md` que cambian están en §9.
- **Origen**: el pedido del mantenedor del 2026-12-17 de sacar de la
  interfaz el texto que no suma y el aspecto «hecho por IA».
  `ui/Interfaz_Sin_Ruido.md` junta las reglas, y el lienzo las aplica.
- **Ajustes del 2026-12-18**: el mantenedor vio las capturas de la app y
  decidió dos cosas, que este texto ya incluye:
  - «Todo el documento» avisa y confirma solo si alguna fila va a cambiar
    (§3);
  - los mensajes del generador se acortan sin perder la explicación, y su
    línea de estado admite un segundo renglón (§7).

  Lo demás quedó aprobado como se implementó.

  El mismo día, el planificador propuso cómo resolver el deshacer al crear
  un tipo desde un selector (§5): el código registraba dos entradas y los
  docs decían una. Quedan dos, y el mantenedor lo confirmó ese día.
- **Ajuste del 2026-12-19**: al probar la 1.2, el mantenedor vio que «Nuevo
  formato» todavía no se veía como el lienzo y pidió acercarlo antes de
  publicar. Vuelve atrás lo que se había aprobado el 2026-12-18 para las
  fichas (`Components.md` §13d.9): el generador sigue el lienzo en las
  medidas, las fichas, los controles del ajuste y el aviso del nombre (§7).

## Contexto

La interfaz creció de a una función por vez: cada pantalla sumó su bajada,
su caja de ayuda, su botón de crear y su aviso. Por separado, cada cosa
tenía motivo. Juntas, la app explica de más, repite lo que el control ya
muestra y obliga a elegir entre tres botones parecidos.

`ui/Interfaz_Sin_Ruido.md` pone dos preguntas ante cada elemento: si
alguien lo extrañaría, y si el usuario pierde algo que necesita saber.
Limpiar no puede costar *feedback* (N-1). La identidad visual no cambia:
colores, tipografía, radios, íconos y la banda de color de cada tipo.

## Decisión

### 1. La guía pasa a ser regla

`ui/Interfaz_Sin_Ruido.md` deja de ser borrador. Tiene el mismo rango que
`UX_Guidelines.md`. Las reglas que chocaban se enmiendan en el mismo cambio
(§9), así que no queda nada que desempatar.

### 2. Inicio

**La caja principal**:
- sale el antetítulo «Empezá acá» (T-3);
- el título sigue igual: «Anonimizá documentos sin que salgan de tu
  computadora»;
- la bajada pasa a ser: «Anonly encuentra los datos que identifican a
  alguien, te deja revisarlos uno por uno y arma una copia nueva: lo que
  reemplazaste ya no está en el archivo.» (T-10).

**La zona de carga** sigue como la deja ADR-247 §2:
- cada chip de formato (PDF, Word, Excel, PowerPoint, Imágenes) lleva el
  ícono de documento, o el de imagen, en su color, no un punto (F-2);
- sale la línea «PDF, Word, Excel, PowerPoint o una imagen. Se abre en tu
  computadora.»: los chips ya dicen los formatos, y el primer paso dice
  dónde se abre.

**Los tres pasos**:
- sale la caja «Cómo funciona» (`HowItWorks`), con su animación;
- sale la fila `LoadGuarantees`: lo que decía va en la bajada y en el
  primer paso;
- los pasos van en una línea con íconos, debajo de la zona de carga:
  «Lo abrís acá, sin subirlo › Revisás qué se reemplaza › Exportás una
  copia limpia»;
- es una lista con `aria-label` «Cómo funciona». Las flechas son
  decorativas.

**«Qué encuentra»** ocupa la columna derecha:
- reemplaza a la tarjeta de detección (`DetectionCard`);
- un renglón por tipo del catálogo, menos `Custom`: su ícono, su nombre en
  plural y un ejemplo inventado en monoespaciada («Personas · Martina
  Ferreyra», «DNI · 12.345.678»);
- cierra con «Y los tipos que crees vos.» y el enlace «Ver y editar los
  formatos», que abre Formatos de detección (ADR-227 §1).

**El pie** queda como está:
- «Anonly 1.2 · Novedades»;
- la licencia;
- «Acerca de…», con el ícono de información;
- «Reportar un problema», con el del bicho.

### 3. Panel de entidades

**La fila** va en este orden: casilla · N.º · nombre con sus avisos · ×N ·
género · modo · ⋯.
- El N.º es `indexInType` con dos dígitos, el mismo de `[PERSONA 01]`, y
  aparece desde que termina el análisis, como hoy.
- ×N son las apariciones, con el globo «Aparece N veces» o «Aparece 1 vez».
- Sale el encabezado de columnas («N.º · Entidad · Avisos · Apar. ·
  Reemplazo»). Existía para que el N.º no se confundiera con el contador,
  y la «×» ya los separa.
- El orden pasa a decir «Número | A–Z»: «Aparición» nombraba el criterio
  y no lo que el usuario ve, que es el número.
- «Expandir todo» y «Plegar todo» quedan como están, con sus íconos en la
  cabecera. Cada tipo se pliega desde su banda.

**Los avisos** (sugerida, conflicto y espacio justo, ADR-169 §3) van dentro
de la columna del nombre, alineados a la derecha:
- el último termina siempre en el mismo borde y, si hay dos, el otro va a
  su izquierda, con 4 px entre ellos. Si falta lugar, se acorta el nombre
  con puntos suspensivos, y el nombre entero va en su globo;
- sale la columna fija de 52 px;
- conservan su forma y su color: «?» ámbar, la Y roja que se abre en dos y
  `]↔[` naranja;
- el de espacio justo queda fijo: sale la animación `anonly-squeeze`;
- cada uno lleva un globo con un título en negrita y qué hacer:
  - «**Sugerida.** El detector no está seguro de que esto sea un dato
    personal. Revisalo.»;
  - «**Conflicto.** Hay dos lecturas posibles de este dato. Hacé clic para
    decidir cuál vale.»;
  - «**Espacio justo.** El reemplazo no entra en el lugar del original y
    se achicó. Hacé clic para ver opciones.»;
- el globo aparece también con el foco del teclado, y se dibuja por encima
  de las filas que siguen;
- el conflicto resuelto sigue en gris y solo con el filtro «Con conflicto»
  (ADR-229 §5).

**El modo** se dibuja igual en los tres niveles: un glifo en una caja chica,
el nombre corto y la flecha del menú. Cambian el lugar y el peso, para que
el peso siga marcando a cuántas filas alcanza (UX §3.4):

- **Documento y tipo**: con borde y fondo, en la tarjeta del documento y en
  la banda del tipo. El tipo deja el chip relleno con el color de su
  categoría: el color ya está en la banda.
- **Fila que hereda**: sin borde y en gris (*ghost*).
- **Fila con modo propio**: borde y fondo de acento, y el nombre en
  negrita. El borde sigue siendo la señal de la excepción.

Los modos, con su glifo y sus textos:

| Modo | Glifo | Nombre corto | Descripción del menú |
|---|---|---|---|
| Etiquetar | `[#]` | Etiquetar | Tipo y número, para seguir quién es quién |
| Iniciales (ADR-251) | `A.B.` | Iniciales | La primera letra de cada nombre y apellido |
| Ocultar parcialmente | `X··` | Ocultar parcial | Tapa cada letra y conserva la forma |
| Dato falso | `Ab` | Dato falso | Un dato inventado del mismo tipo |
| Tapar con negro | bloque negro | Tapar con negro | Un bloque negro sobre el texto |

- **La ranura del modo** tiene ancho fijo, y en ella entra «Tapar con
  negro» sin cortarse (F-13). En el lienzo mide 164 px con texto de
  12,5 px.
- **El menú de modos** muestra, por opción:
  - el glifo, el nombre largo y la descripción;
  - el resultado exacto (ADR-169 §6).
- **Sale el pie «Volver al modo de <tipo>»** (F-9): para volver, alcanza con
  elegir el modo del tipo en la lista.

**«Todo el documento»** es una tarjeta de un renglón, arriba de los tipos:
- tiene el nombre y el modo, con el mismo dibujo;
- con entidades de modo propio, se pone ámbar con un triángulo y dice
  «1 editada» o «N editadas»;
- el globo explica: «N entidades tienen modo propio: cambiar este modo las
  pisa.» (en singular: «1 entidad tiene modo propio: cambiar este modo la
  pisa.»);
- avisa y pide confirmación solo si alguna fila va a cambiar. Un ajuste que
  no toca ninguna fila no la enciende: por ejemplo, el de un tipo que se
  quedó sin entidades. Cambiar el modo del documento lo borra igual, y el
  aviso con «Deshacer» lo devuelve (ajuste del 2026-12-18). La confirmación
  nombra solo los ajustes que tocan filas;
- sale la segunda línea, «Se aplica a todas las entidades.».

**«Agregar ▾»** es un solo botón, con dos opciones en este orden (F-7, F-8),
cada una con su línea:
- «Tipo de entidad — Una categoría nueva, como Legajo»;
- «Entidad — Un dato del documento que no se encontró».

Reemplaza al botón «Agregar entidad» y a la banda punteada «Nuevo tipo».

**El panel de filtros** sigue flotante (ADR-229 §5):
- **«Tipos»**: lleva el ícono de cada tipo en su color, no el punto;
- **«Tus formatos»**: sigue como está (ADR-226 §3);
- **«Modo de reemplazo»**: cada modo con su glifo y su cantidad, en lugar
  de la muestra. Un modo que no usa ninguna entidad queda más claro;
- **«Para revisar»**: sigue igual, con su línea por opción:
  - «Desactivadas: Quedan a la vista en el documento exportado.»;
  - «Con conflicto: Tuvieron un conflicto, resuelto o no.»;
  - «Agregadas o editadas a mano: Las marcaste vos o escribiste su
    reemplazo.».

### 4. Nuevo tipo

En el diálogo `UserTypeDialog`:
- **Sin bajada ni ayuda fija** bajo el nombre (T-2, T-4).
- **El contador** `N/40` aparece desde los 32 caracteres.
- **El error** «Solo letras, números, espacios y guiones.» aparece recién
  después de escribir algo que no va (T-6).
- **«Se reemplaza por [LEGAJO 01]»** es una línea que se arma con el nombre.
  Las versiones cortas («Corta» y «Mínima») van plegadas en «Versiones
  cortas» (F-5).
- **«Usarlo también en próximos documentos»** va en su caja (N-8), con una
  línea que dice qué pasa en cada estado y ocupa siempre un renglón
  (F-13):
  - sin marcar: «Si no lo marcás, el tipo se borra al cerrar este
    documento.»;
  - marcada: «Se guarda en Formatos de detección.», con la caja en azul.

### 5. Agregar entidad

- **El paso 1 no cambia**. Se quedan la bajada «Marcá un dato que el
  análisis no encontró: se oculta todas las veces que aparece.» (T-2) y el
  espacio de las apariciones, «Mientras escribís, acá aparece dónde está en
  el documento.» (T-7). Entre las apariciones hay una línea; después de la
  última, no.
- **En «¿Qué es?»** cada tipo es una tarjeta con borde y su ícono en su
  color, en grilla, que se levanta al pasar el mouse (F-2).
  - «Catálogo» y «Tus tipos» van en secciones separadas, con título en
    mayúscula inicial (T-9).
  - Los tipos propios llevan un ícono de etiqueta. El borde es entero si
    el tipo está guardado y punteado si es solo de este documento, con el
    globo «Guardado en este equipo: aparece en todos los documentos.» o
    «Solo en este documento: no se guarda.».
- **«Nuevo tipo de entidad»** va abajo, y abre un cuadro flotante sobre el
  botón, sin mover el resto (UX-10). El cuadro tiene:
  - el nombre;
  - «Se reemplaza por»;
  - la caja de guardar de §4;
  - «Cancelar» y «Crear tipo».

  Al crear, el tipo se suma a «Tus tipos» y queda elegido. Si el nombre es
  el de un tipo que ya existe, el aviso va debajo del campo. Reemplaza a la
  celda punteada con campo en línea de ADR-229 §2.

  Crear el tipo es su propia entrada del deshacer, y agregar la entidad o
  cambiarle el tipo es otra (confirmado por el mantenedor, 2026-12-18).
  Antes, «Crear y agregar» era una sola (ADR-225 §6), pero ahora el tipo se
  crea antes de agregar, y el usuario todavía puede cancelar el agregado.

### 6. Formatos de detección

- **Un solo «Agregar ▾»** (F-7, F-8). Ofrece:
  - «Tipo de entidad — Una categoría que el catálogo no tiene, como Legajo.
    Después le sumás sus formatos.»;
  - «Formato — Cómo se escribe un dato, pieza por pieza: «2 letras, un
    guion y 4 dígitos». Va dentro de un tipo.»

  Reemplaza al «Nuevo formato» de cada banda y a la banda punteada «Nuevo
  tipo». El formato de un tipo propio también se suma desde el ⋯ de ese
  tipo.
- **«Importar…» y «Exportar…»** van en un ⋯ del encabezado, con sus íconos
  (F-5).
- **Cada tipo** lleva su ícono, y «Editar» lleva el lápiz.
- **«Tus tipos» vacío** dice: «Todavía no creaste ninguno. Sirven para datos
  que el catálogo no conoce, como un legajo.»
- **El pie** sigue con el escudo y sus dos líneas, «Se aplica al próximo
  documento que abras» y «Se guarda en este equipo, sin cifrar»:
  enumeran lo que hace la app, no son una advertencia.

### 7. Nuevo formato

En el diálogo `FormatBuilderDialog`:

**Las variantes**:
- Duplicar y borrar una variante van en el ⋯ junto a su nombre (F-10).
- La variante que tiene algo para corregir lleva un ícono rojo.

**La tira de piezas**:
- **«+ Pieza»** va pegado a la última pieza y baja con ellas a la línea
  siguiente si la fila se llena (F-11).
- **Una pieza se arrastra** para moverla, para entrar a la parte opcional o
  para salir de ella. Una raya azul muestra dónde va a caer. Las flechas
  «Mover a la izquierda» y «Mover a la derecha» hacen lo mismo de a un
  paso, y son la alternativa por teclado. No hay botón «Sacar de la parte
  opcional» (F-10).
- **La parte opcional** se ve así:
  - una caja con borde punteado de 1,5 px más oscuro (`#9ca3af`) y fondo
    propio;
  - el rótulo «( ) Parte opcional» es una etiqueta apoyada sobre el borde,
    en el color del texto;
  - al elegirla, borde y rótulo se ponen azules;
  - adentro tiene su propio «+».
- **Las piezas y el ajuste**: una flechita une la pieza elegida con su
  ajuste. Borrar la pieza es solo el tacho, sin texto (F-10).

**Las palabras de contexto** («Solo si antes dice una palabra»):
- el campo lleva un «+» pegado, en lugar del botón «Agregar». Su
  `aria-label` es «Agregar la palabra»;
- Enter también agrega.

**Los avisos** dicen qué conviene hacer (T-11):
- la palabra: «La palabra no se tapa. Usá palabras generales, como
  «expediente» o «exp.».»;
- el texto fijo de una pieza: «Usá un texto general, como «HC-» o
  «LEG».»;
- sale «Queda guardado en este equipo: no escribas datos de un caso».

**El estado** va al pie, con ícono, a la izquierda de los botones:
- verde: «Listo: detecta textos como AB-1234»;
- ámbar, si hay un aviso que deja crear, y rojo, si hay un error que lo
  impide: el problema, con los textos de `UX_Guidelines.md` §11b.16;
- ocupa **hasta dos renglones**, con el lugar de los dos siempre reservado,
  así nada se mueve cuando cambia el mensaje (ajuste del 2026-12-18). Mide
  39 px, y los botones, 32: el pie crece 7 px;
- los textos se acortaron para que la mayoría entre en un renglón sin
  perder el porqué ni el qué hacer. Los que no se pueden acortar sin perder
  explicación usan el segundo renglón. El mantenedor prefiere una buena
  explicación a un texto corto;
- un texto que no entra ni en dos renglones termina en «…» y se lee entero
  en su globo. Con los textos de hoy no pasa.

Reemplaza a la caja fija de tres renglones (ADR-228 §7).

**Como el lienzo** (ajuste del 2026-12-19). El diálogo copia las medidas
del lienzo; el detalle está en `Components.md` §13d.6:
- mide 880 px de ancho y no tiene bajada. Los rótulos son «Nombre» y
  «Es un»;
- **el nombre vacío no va en el estado**: se dice debajo del campo, en un
  lugar fijo de 22 px, con «Ponele un nombre para reconocerlo en la
  lista.». Aparece al salir del campo o al tocar «Crear formato», que no
  se deshabilita por el nombre;
- **cada pieza es una ficha de un renglón de 50 px** (44 dentro de una
  parte opcional): un glifo, qué es y un resumen corto («2 · MAYÚS.»). El
  ejemplo de cada pieza sale de la ficha: lo dice la línea «Se lee»;
- **el ajuste mide siempre 172 px**. Las opciones excluyentes («Qué va»,
  «Cuántos», «Escritas») son segmentos, y los separadores, botones que se
  prenden y se apagan;
- **«Solo si antes dice una palabra»** es siempre una caja con borde, que
  se pliega, con «Opcional» a la derecha;
- al cambiar de variante queda elegida su primera pieza, y al borrar una,
  la de al lado.

### 8. En toda la app

- **Todo lo que se toca responde al mouse** (F-12): botones, fichas,
  solapas, piezas, chips y enlaces.
  - En claro, el fondo se oscurece (`brightness(.96)`); en oscuro, se
    aclara (`1.15`).
  - El botón principal usa `.9` en claro y `1.1` en oscuro.
  - Los enlaces se subrayan.
  - La transición dura 120 ms.
  - El foco del teclado muestra lo mismo (N-5).
- **Un globo nunca queda debajo de otro elemento**: el hover que crea un
  contexto de apilamiento (un `filter`) no se aplica al elemento que lo
  abre.
- **El texto de los botones** usa su propio tamaño: ninguna regla general
  de `font` pisa el de las fichas, los menús y las solapas.
- **Sin puntos de color sueltos** (F-2): donde hay que reconocer un tipo,
  va su ícono en su color. Cada tipo del catálogo tiene un ícono, y los
  tipos propios comparten uno de etiqueta. Salen de `lucide-react`, que ya
  es dependencia del cliente: no hay dependencia nueva (R-12).

### 9. Reglas que cambia

| Regla | Qué decía | Qué dice |
|---|---|---|
| `UX_Guidelines.md` §2.1 | Caja «Cómo funciona», garantías y tarjeta de detección | Los tres pasos en una línea y «Qué encuentra» (§2) |
| `UX_Guidelines.md` §3 y §3.1 | Encabezado de columnas, columna de avisos, «Todo el documento» en dos líneas y botón «Agregar entidad» | §3 de este ADR |
| `UX_Guidelines.md` §3.3 | Avisos en una columna de ancho fijo | A la derecha de la columna del nombre, fijos |
| `UX_Guidelines.md` §3.4 | Un tratamiento por nivel: caja, chip relleno y *ghost* | El mismo dibujo en los tres niveles; cambian el lugar y el peso |
| `UX_Guidelines.md` §3.5 | Cuatro modos | Cinco, con «Iniciales» (ADR-251) |
| `UX_Guidelines.md` §5.4b | «Nuevo tipo» como celda del selector | Tarjetas por sección y «Nuevo tipo de entidad» en un cuadro flotante (§5) |
| `UX_Guidelines.md` §11b.1 | «Nuevo formato» y «Nuevo tipo» como vocabulario de crear | «Agregar ▾», con «Tipo de entidad», «Formato» y «Entidad» |
| `UX_Guidelines.md` §11b.3 | Lo que crea un tipo es punteado; «Nuevo formato» en cada banda | Un «Agregar ▾» por pantalla; sin bandas ni celdas punteadas |
| `UX_Guidelines.md` §3.4d | El documento confirma si hay alguna decisión de tipo o de fila | Solo si alguna fila va a cambiar |
| `UX_Guidelines.md` §11b.8 | Caja de estado fija de tres renglones, roja si hay error | Al pie, con ícono, en hasta dos renglones de lugar fijo |
| `UX_Guidelines.md` §11b.11, `React_Client.md` §3.9, `Components.md` §13b.7 y ADR-229 §2 | «Crear y agregar» y «Crear y cambiar» son una sola entrada del deshacer | Crear el tipo es una entrada, y agregar o cambiar, otra (§5) |
| `UX_Guidelines.md` §11b.16 | Textos de cada falla del formato | Más cortos, con el mismo porqué y el mismo qué hacer; suma los de la comparación con otros formatos |
| `UX_Guidelines.md` §11b.9 | «No escribas datos de un caso» junto a cada campo que se guarda | El aviso dice qué conviene escribir (T-11) |
| `UX_Guidelines.md` §11b.17 | Debajo de cada campo, siempre una línea que dice algo | Línea solo si suma; el error, después de que el usuario hizo algo |
| ADR-169 §3 | Avisos en una columna fija de 52 px | A la derecha de la columna del nombre |
| ADR-169 §5 y ADR-087 §3.3a | «Todo el documento» en dos líneas | Una tarjeta de un renglón, ámbar con «N editadas» |

## Consecuencias

- **`ui/Interfaz_Sin_Ruido.md`** pasa a regla:
  - sale el estado de borrador;
  - §6 deja de ser una lista de lo que «cambiaría» y remite a §9 de este
    ADR.
- **`ui/UX_Guidelines.md`**: las reglas de §9.
- **`ui/React_Client.md`** §3.9: el deshacer al crear un tipo desde un
  selector (§5).
- **`ui/Components.md`**:
  - §2 (`LoadScreen`, `HowItWorks`);
  - §3.1 a §3.4 (la fila, los avisos y `ReplacementModeSelect`);
  - §3.9 y §3.10 (documento y tipo);
  - §8.10;
  - §13b.1 a §13b.7 (en §13b.7, también el deshacer de §5);
  - §13c.1;
  - §10, con los tokens `success-strong`, `opt-line`, `opt-line-hover` y
    `opt-bg`;
  - §13d.9, con los detalles que el mantenedor aprobó al ver las capturas.
- **Notas de enmienda** en los ADR de la cabecera.
- **El código** va en `apps/react-client`, un commit por pantalla dentro
  del módulo (ADR-124).
  - Las capturas del antes y del después, en claro y en oscuro, se le
    muestran al mantenedor antes del revisor.
  - Los e2e que buscan textos que salen («Empezá acá», «Agregar entidad»
    como botón, «Nuevo formato», «Queda guardado…») se actualizan en un
    commit de `tests/`.

## Alternativas consideradas

| Alternativa | Por qué no |
|---|---|
| Retocar textos sin tocar la forma | El ruido también es de forma: tres botones de crear, una caja para una línea, una columna vacía de avisos |
| Dejar la guía como borrador y aplicarla pantalla por pantalla | Dos reglas vigentes que se contradicen; el implementador tendría que elegir |
| Llevarlo a la 1.3 | El mantenedor eligió la 1.2 el 2026-12-17 |
