<!-- CONTEXT: scope=roadmap-1.x | dependencias=roadmap/Plan_1.3.md,roadmap/Plan_1.2.md,roadmap/formatos/Cierre_1.2_2026-12-19.md,roadmap/Plan_1.1.md,adr/ADR-238-El-Formato-De-Origen-Se-Reconoce-Por-El-Contenido-Y-La-Salida-Se-Elige-Al-Exportar.md,adr/ADR-239-Una-Imagen-Suelta-Entra-Como-Un-PDF-Armado-Por-Un-Motor-Nuevo.md,adr/ADR-240-Word-Excel-Y-PowerPoint-Entran-Por-Un-LibreOffice-Compilado-Por-Nosotros.md,adr/ADR-242-Un-Office-Con-Contrasena-Se-Descifra-Antes-De-Convertir.md,adr/ADR-243-El-Word-Se-Limpia-Al-Entrar-Y-El-Word-Limpio-Sale-De-Ese-Paquete.md,adr/ADR-244-El-PDF-Con-Texto-Lleva-Solo-El-Texto-Que-Se-Ve.md,adr/ADR-245-Un-Escaneo-Con-Capa-Invisible-Se-Lee-Con-OCR-Al-Importar.md,adr/ADR-246-PDF-A-Sale-Del-Fork-De-Pdf-Lib-Que-Reemplaza-Al-Original.md,adr/ADR-247-La-Interfaz-De-La-1.2-Carga-Revisa-Y-Exporta-Otros-Formatos.md,adr/ADR-250-La-Interfaz-Sin-Ruido-Saca-Lo-Que-No-Suma.md,adr/ADR-251-Iniciales-Es-Un-Modo-De-Reemplazo-Solo-Para-Personas.md,adr/ADR-219-Un-Tipo-De-Entidad-Puede-Ser-Del-Usuario.md,adr/ADR-220-Un-Formato-Se-Arma-Con-Piezas-Y-Se-Recorre-En-Tiempo-Lineal.md,adr/ADR-221-Los-Formatos-Base-Salen-De-Un-Catalogo-Por-Pais.md,adr/ADR-222-Dos-Formatos-Que-Se-Pisan-Van-Al-Panel-De-Conflicto.md,adr/ADR-223-Los-Formatos-Se-Configuran-Desde-Inicio-Y-Viajan-En-Un-Archivo.md,adr/ADR-224-Lo-Que-La-1.1-Cambia-En-El-Panel-De-Entidades-Y-El-Visor.md,adr/ADR-237-Los-Paises-Y-La-Interfaz-En-Ingles-Quedan-Sin-Version.md,roadmap/Version_1.0.md,roadmap/Version_2.0.md,roadmap/Future_Ideas.md,roadmap/hitos/Post_Hito10.8_Pendientes.md,RELEASING.md,00_Project_Vision.md,architecture/08_Security_Model.md,adr/ADR-009-Export-Strategy.md,adr/ADR-059-Leyenda-Opcional-De-Marcadores.md,adr/ADR-148-Un-Export-Se-Verifica-Leyendo-El-PDF-Exportado.md,adr/ADR-190-Una-Pagina-Con-Tinta-No-Sale-Vacia-En-Silencio.md,roadmap/hardening/Export_Verificado_ADR148_Plan.md,roadmap/hardening/ADR148_Revision_2026-10-05.md,roadmap/hardening/ADR148_Revision_Sol61_2026-10-05.md,roadmap/ocr/Regiones_Pequenas_Investigacion_Plan.md,adr/ADR-202-El-Minimo-De-Region-OCR-Se-Prueba-A-25pt-Antes-De-Adoptarlo.md,roadmap/ocr/Regiones_Pequenas_25pt_Experimento_Plan.md,roadmap/interaccion/Mejoras_Interaccion_2026-10-05.md,adr/ADR-204-La-Interaccion-Anonimizada-Usa-La-Geometria-Visible.md,adr/ADR-205-El-Resultado-Exportado-Pertenece-A-Una-Revision.md,adr/ADR-206-Una-Busqueda-Omitida-No-Confirma-La-Version.md,roadmap/interaccion/Revision_ADR204_2026-10-07.md,roadmap/hardening/Confianza_1.0.x_Plan.md,roadmap/hardening/Confianza_Cierre_2026-10-08.md,adr/ADR-217-Una-Direccion-Con-Palabra-Clave-Es-Un-Patron.md,roadmap/mediciones/ner/Direcciones_Con_Palabra_Clave_2026-10-08.md,adr/ADR-210-El-Repintado-De-Linea-Desplaza-Los-Pixeles-Del-Renglon.md,adr/ADR-211-El-Email-Tolera-La-Arroba-Leida-Como-Q-En-Texto-De-OCR.md,adr/ADR-212-La-Direccion-Incluye-La-Altura-Que-La-Sigue.md,adr/ADR-213-Cambiar-De-Vista-No-Muestra-Una-Imagen-A-Otra-Escala.md,adr/ADR-214-La-Que-Pierde-Un-Conflicto-No-Se-Descarta-Si-Cubre-Mas-Texto.md,roadmap/mediciones/ocr/Emails_DPI_Nativo_2026-10-07.md,roadmap/mediciones/ner/Altura_De_Direcciones_2026-10-07.md,roadmap/distribucion/SignPath_Postulacion.md,architecture/08_Security_Model.md | audiencia=humanos+IA | fase=12 -->

# Anonly — Roadmap 1.x

> Qué sigue después de la 1.0, en qué orden y con qué criterio se numera.
> Decidido por el humano el 2026-10-02. Es el documento que manda para
> planificar; `MVP.md` queda como registro histórico.

Cada versión de este roadmap arranca igual que un hito: el planificador
audita, escribe los ADR y los specs, y recién después se implementa. **Las
secciones «Para decidir al llegar» listan lo que ya se sabe que hay que
resolver; no son decisiones tomadas.**

## 1. Cómo se numera

La campaña local de [mejoras de interacción](./interaccion/Mejoras_Interaccion_2026-10-05.md)
está implementada desde develop con ADR-204/205 y aprobada por Sol contra
`origin/develop` (2026-10-06). Sus pruebas y revisión se registran en ese plan;
la rama está publicada en el [PR #53](https://github.com/sgiambelluca/Anonly/pull/53)
hacia develop, sin release ni versión asignada.
Los tres ajustes reportados después de esa aprobación también están
implementados y aprobados por Sol; el cierre está en el mismo plan (ADR-206).

| Tipo | Cuándo |
|---|---|
| Parche (`1.0.x`) | Arreglos. También toda corrección de detección o de export que tape algo que antes se escapaba |
| Menor (`1.x.0`) | Una capacidad nueva que el usuario ve |
| Mayor (`2.0`) | Un cambio que le rompe la costumbre o el equipo al usuario: otro contenedor, subir el equipo mínimo, cambios de flujo |

## 2. Cómo se publica

- **Por tema cerrado, no por fecha.** Una versión menor sale cuando su tema
  está completo. Un parche sale cuando hay algo que arreglar.
- **Una fuga de dato se publica como parche apenas está arreglada**, sin
  esperar al resto de la versión.
- **Solo se mantiene la última versión.** Sin ramas de mantenimiento: un
  problema de la 1.1 se arregla en la 1.1.1.
- **Antes de cada tag**: el subset de gates en verde y la corrida de prueba de
  `release.yml`. La suite pesada (`test:e2e`, `test:perf`, `test:leak`,
  `test:stress`) se corre en las versiones menores y cuando el cambio toca
  motores.
- **Las notas de cada versión** llevan una sección fija de limitaciones
  conocidas. Cuando cambia la detección, lo dicen: el mismo documento puede
  dar un resultado distinto que en la versión anterior.
- **Pre-releases** (`v1.1.0-beta.1`) para probar un instalador. Falta
  confirmar que el actualizador de una versión estable las ignora, antes de
  usar ese canal.

**De la 0.9.2 a la 1.0.0.** La 0.9.2 se publicó marcada como pre-release en
GitHub, pero su número no lleva sufijo. Por eso su actualizador consulta la
última versión **estable**: `releases/latest` en Windows (`electron-updater`
sin `allowPrerelease`) y `releases/latest/download/appcast.xml` en macOS
(Sparkle). Hoy esa consulta no encuentra nada, porque no hay ninguna versión
estable. Al publicar la 1.0.0 como estable, la encuentra y la instala desde la
aplicación, verificando la firma con las mismas claves (ADR-131, ADR-137).
Conserva la configuración del usuario.

**Probado el 2026-10-02**, al publicar la 1.0.0: una 0.9.2 instalada en
Windows la encontró, la bajó y se actualizó, después de corregir a mano el
nombre del instalador en el release (ADR-198). En macOS no se probó.

## 2bis. 1.0.1 — Actualizaciones

Salió de publicar la 1.0.0 y actualizar una 0.9.2 de verdad.

- **El instalador de Windows se publica con el nombre que dice su
  manifiesto** (ADR-198). En la 1.0.0 la actualización desde la aplicación
  fallaba por un nombre de archivo distinto; se arregló a mano en el release.
- **Aviso de descarga con porcentaje, instalación sin asistente, y
  «Instalar automáticamente» instala al cerrar la aplicación** (ADR-197).
- **Recuperación si la instalación se corta** (ADR-197 §5): se vuelve a
  verificar el instalador antes de usarlo, y Windows lo vuelve a correr en el
  próximo inicio de sesión si no terminó.
- **El test de fugas corre sus tres casos en paralelo en CI**, y su regla de
  workers deja de depender de una sola muestra (ADR-185, enmienda del
  2026-10-02). Desde ADR-235 (2026-11-22) ya no corre en CI: solo en local.

**Pendiente de decidir o de verificar**

- macOS: «Instalar automáticamente» instala **al abrir** la aplicación, no
  al cerrarla (ADR-197 §6, decisión del humano). Sin probar: hace falta una
  Mac.
- La instalación por los dos caminos (botón y cierre) se probó el
  2026-10-02 en Windows con un build de prueba (ADR-197, «Cómo se
  verifica»). Falta ver que el instalador de la 1.0.1 borre la entrada de
  recuperación al terminar: eso recién se puede ver en la actualización
  siguiente a la 1.0.1.
- El corte real de una instalación no se probó (ADR-197, «Cómo se
  verifica»): se hace a mano en una máquina virtual.
- El comportamiento nuevo se estrena en la actualización **siguiente** a la
  1.0.1: la de la 1.0.0 a la 1.0.1 la ejecuta el código de la 1.0.0.

## 2ter. 1.0.2 — Avisos y novedades

Tres cambios de interfaz pedidos y aprobados por el humano el 2026-10-08
sobre un lienzo de diseño. **El humano decidió ese día que salen en la
1.0.2.** «Novedades» es una capacidad nueva que el usuario ve, y por §1
correspondería a una versión menor: va en este parche por esa decisión.

- **El aviso de espacio justo muestra el resultado de cada salida** y aplica
  la que el usuario elige (ADR-215 §1).
- **«Eliminar entidad» confirma con un diálogo propio**, que muestra el dato
  a la vista y dice que se puede deshacer (ADR-215 §2).
- **La versión del pie de inicio abre «Novedades»**: lo que trae cada versión
  publicada, escrito para el usuario y compilado con la aplicación, sin
  conexión (ADR-216). Suma un paso al release: escribir la entrada de la
  versión (`RELEASING.md`).

Plan: [`Avisos_Y_Novedades_2026-10-08.md`](interaccion/Avisos_Y_Novedades_2026-10-08.md).

## 3. 1.0.x — Confianza

Lo primero, porque es lo que permite tocar la detección sin miedo.

**Asignación del 2026-10-12:** el mantenedor solicita promover develop a
main para preparar **1.0.2**, con Confianza y Avisos/novedades juntos.
El [plan de preparación](hardening/Release_1.0.2_Preparacion_2026-10-12.md)
distingue el PR solicitado de los requisitos restantes antes del tag.
El número reemplaza la falta de asignación del registro histórico siguiente.

**Decisión vigente del mantenedor (2026-10-10):** cerrar el bloque con RC
y dejar la mejora de orientación SV/CP como **PENDIENTE DE DESARROLLO**,
para retomarla cuando disponga de más PDF escaneados y pueda hacer mayores
pruebas. Será el único punto abierto de 1.0.x al completar el resto del
cierre. [Riesgo, evidencia y condiciones de retoma](ocr/Orientacion_SV_CP_Retoma_2026-10-10.md).

> **Orden decidido por el humano el 2026-10-07.** La próxima branch de trabajo
> toma cuatro puntos de esta lista: el repintado de línea, los emails en
> escaneos de baja resolución, las direcciones, y la medición de memoria del
> perfil Bajo. Cada uno arranca como cualquier hito: auditoría, ADR y spec
> antes que código. Siguen abiertas, y se deciden al empezar cada punto, las
> preguntas de sus apartados «Para decidir al llegar». «Validar muestra» y la
> página escasa y girada quedan para después.
>
> Plan de la branch: [`Confianza_1.0.x_Plan.md`](hardening/Confianza_1.0.x_Plan.md).
> El mismo día el mantenedor decidió que el repintado no se apaga y se corrige
> (ADR-210, que aceptó ese día), y que en emails primero se mide una línea de
> base.

> **Cierre del bloque, decidido por el humano el 2026-10-08.** Los puntos que
> quedan abiertos se cierran en una branch propia, y todo sale junto en una
> sola versión: no se publica antes lo que ya está en `develop`. Quedaban
> abiertos «Validar muestra», la página escasa y girada y la repetición de
> M2. Se suma un patrón de direcciones por palabra clave. El número de esa
> versión no está decidido: «Validar muestra» es una capacidad que el usuario
> ve (§1).
>
> Plan de la branch: [`Confianza_Cierre_2026-10-08.md`](hardening/Confianza_Cierre_2026-10-08.md).

> **Retoma en Codex, 2026-10-10.** M-O3 terminó con 30/30 corridas válidas,
> provisionales. El peor caso aumenta el tiempo 3,4–4,4 veces y la memoria
> fría del ensayo con ruido 444,6 MB; esos números describen el peor caso
> forzado. La decisión posterior acepta RC y difiere SV/CP sin umbral.
> «Validar muestra» tiene propuesta de interacción e instrumento
> M-V1 integrado: la primera campaña se interrumpió por preparación de
> conflictos y quedó preservada. RC aislado terminó 12/12 válido, provisional: cerca de un
> segundo adicional en el escaneo real de veinte páginas y unos veinte con
> diez hojas de ruido. RC fue aceptado el 2026-10-10; SV/CP quedó diferido
> hasta disponer de más documentos/escaneos, como único pendiente diferido
> de esta actualización ([evidencia y retoma](ocr/Orientacion_SV_CP_Retoma_2026-10-10.md)).
> El costo implementado quedó confirmado en doce corridas nuevas: alrededor
> de un segundo en R1 y diecinueve con diez hojas de ruido. M-O1 sobre RC
> terminó 700/700 sin cambios inesperados en la proyección registrada.
> M-V1 terminó sus 36 celdas en carpeta nueva con esa identidad: 30 flujos
> exitosos y seis lecturas parciales de R4, sin errores de instrumento ni
> invalidaciones. R4 llega Ready con páginas OCR fallidas y picos 4,17–4,36 GB;
> no se presenta como validación satisfactoria. Ver [informe](mediciones/transversal/Validar_Muestra_Costo_Lectura_2026-10-10.md).
> El arnés
> corregido pasó un smoke de tres documentos, incluido R1. La función todavía
> no se implementó; la propuesta fue retirada el 2026-10-11. La revisión del lote
> permanece al final.

> **Decisión del 2026-10-11:** «Validar muestra» se retira del roadmap y del
> alcance de Confianza. El mantenedor prioriza la revisión manual del documento
> y la configuración de sus entidades; no se desarrolla la verificación
> automática post-export. Reemplaza las decisiones anteriores de incluirla y
> ofrecer un botón. Diseño, mediciones y diagnóstico quedan como antecedentes
> históricos, sin decisiones de UX/comparación/costo pendientes.

- **Gate que lee el PDF exportado** (ADR-148, primera entrega sin aprobar):
  abre el archivo exportado, lo convierte en imagen y le pasa OCR. Es trabajo
  de tests; no cambia el producto. **Auditado el 2026-10-05:** documentación
  lista para implementar en
  [Export_Verificado_ADR148_Plan.md](hardening/Export_Verificado_ADR148_Plan.md), con
  corpus, comparación, matriz mínima y CI definidos. Primera implementación
  entregada inicialmente **sin aprobar**: 20/21 en Windows, cero salteados; correcciones
  mecánicas del arnés cerradas, política del caso mixto pendiente. Ver
  [la revisión](hardening/ADR148_Revision_2026-10-05.md). CI/macOS no verificada.
  **Primera revisión independiente Sol 6.1: REJECTED.** El fixture mixto contradice
  el mínimo por lado de ADR-065. El humano decidió el 2026-10-05 investigar
  imágenes pequeñas en una tarea propia con calidad y memoria:
  [plan de investigación](ocr/Regiones_Pequenas_Investigacion_Plan.md).
  Las mediciones del producto actual y del OCR aislado quedaron registradas
  en [el informe](mediciones/ocr/Regiones_Pequenas_2026-10-05.md). Sol 6.1
  aprobó la caracterización limitada y el arnés; candidato experimental
  de 25 pt autorizado por el humano para investigar. ADR-202 y spec
  experimental listos en el
  [plan de 25 pt](ocr/Regiones_Pequenas_25pt_Experimento_Plan.md).
  El piloto recuperó el mixed pero refutó la exclusión de OCR redundante
  en tres capas alineadas; campaña larga detenida. Sol aprobó fidelidad,
  arnés y evidencia; adopción bajo los criterios actuales rechazada.
  Ver [resultado del piloto](mediciones/ocr/Regiones_Pequenas_25pt_2026-10-05.md).
  La adopción del umbral quedó rechazada bajo esos criterios. La fila mixed
  original quedó bloqueada en esa ronda; la corrección del corpus se decidió
  por separado en ADR-203.
  **Ronda de cierre ADR-203 autorizada:** mantener 100 pt, versionar un
  mixed elegible de 300 × 125 pt y preservar el de 300 × 56 pt en
  caracterización. **Cierre local: 21/21 en Windows, cero fallos/salteados,
  R-16 verde y Sol 6.1 APPROVED.** **Cierre remoto: 21/21 macOS y CI completa
  success** en [run 37383499951](https://github.com/sgiambelluca/Anonly/actions/runs/37383499951)
  sobre HEAD `93f0d3a`;
  el humano autorizó commit y push utilizando develop. Los cambios están en
  [PR #52 hacia develop](https://github.com/sgiambelluca/Anonly/pull/52), pues
  la protección exige PR. La primera espera por el incidente de runners
  quedó superada por el relanzamiento verde. **Integrado:** el PR #52 entró a
  `develop` el 2026-10-05 y el PR #58 lo promovió a `main` el 2026-10-07. Ver
  [evidencia y revisión final](hardening/ADR148_Cierre_ADR203_2026-10-05.md).
  La ampliación del gate de export terminó 23/23 localmente, sin fallos,
  salteados o flaky; la revisión del lote sigue pendiente
  ([evidencia](hardening/Export_Gate_Ampliacion_2026-10-10.md)).
- **Emails en escaneos de baja resolución**: causa encontrada el 2026-10-07.
  Es la lectura del OCR, no el patrón: de los 11 emails perdidos en la
  campaña de DPI descendente, en 9 la `@` se leyó como `Q` y en 2 el punto
  del nombre se leyó como espacio
  ([informe](mediciones/ocr/DPI_Descendente_Fase1_Windows_2026-10-01.md) §2.1).
  A 300 dpi no pasa. **Línea de base medida el 2026-10-07** sobre sintéticos
  de 200 y 150 dpi nativos: a 200 no se pierde ninguno, y a 150 se pierden 2
  de 25, con letra de 8 pt y por la misma `Q`
  ([informe](mediciones/ocr/Emails_DPI_Nativo_2026-10-07.md)). Los sintéticos
  son limpios; un escaneo real puede leerse peor.

  **Decidido el 2026-10-07**: se cubre la `@` leída como `Q`, y solo ese
  caso (ADR-211). La línea de base sobre
  textos con degradación de fotocopia se midió ese día: sin pérdidas a 300 y
  a 200 dpi nativos; a 150, 4 de 10, y en tres de ellas la `Q` viene con un
  espacio después del punto del nombre. Con ese dato el mantenedor aceptó
  ADR-211 incluyendo el espacio, a condición de medir el avance antes y
  después. **Implementado y medido ese día**: los emails perdidos pasaron de
  11 a 2 al forzar la resolución y a cero a resolución nativa, sin ningún
  email agregado ni otra entidad distinta. Los 2 que quedan son el punto
  leído como espacio sin `Q`, que solo aparece al forzar la lectura a 150
  dpi. Revisado. Lo que sigue es cómo estaba planteada la pregunta.

  **Para decidir al llegar**: si la detección tolera esa lectura (reconocer
  `nombre.apellidoQdominio.tld` como email cuando el texto viene del OCR, y
  extender hacia atrás un email cuyo nombre quedó partido por un espacio), con
  qué límite para no inventar emails. En la línea de base, ninguna otra
  cadena del texto tiene esa forma. Es un cambio de detección: lleva ADR y spec de Regex antes
  que código, y sale como parche.
- **Página escasa y girada** (riesgo aceptado de ADR-190): recalibrar el
  criterio de lectura fiable o verificar ángulos en páginas escasas.
  **Tomado el 2026-10-08**: primero una medición que busque el caso y que
  diga cuánto cuesta verificar ángulos; con esos números se decide
  ([plan](hardening/Confianza_Cierre_2026-10-08.md), frente 3).

  **Medido el 2026-10-09 (M-O1)**: no apareció ningún veredicto equivocado
  (48 de 48 correctos sobre 128 PDF; en las páginas escasas el OSD no afirma
  nada). Si lo hubiera, el producto no avisa: 194 de 384 casos forzados
  salen sin los datos y sin aviso. La medición encontró además un hueco real
  sin forzar nada: una página con un solo renglón, escaneada de costado,
  sale sin leer y sin aviso (4 de 4). La decisión inicial se tomó después
  ([informe](mediciones/ocr/Veredicto_De_Orientacion_Equivocado_2026-10-09.md)).

  **Decidido e implementado el 2026-10-10:** RC amplía la recuperación
  de páginas sin veredicto, primera lectura vacía y tinta mayor que cero.
  Los cuatro N1 se recuperan y quedan tapados en el export real; pruebas
  OCR, seis regresiones, calidad normativa y costo adoptado pasaron.
  Caracterización M-O1 completa 700/700, con ocho cambios previstos y
  ninguno inesperado; revisión del lote pendiente.
  SV/CP queda **pendiente de desarrollo**, cerrado momentáneamente como
  trabajo diferido hasta disponer de más PDF escaneados, con el riesgo
  residual documentado. Es el único pendiente que se conserva para
  después del cierre de 1.0.x; no se adopta el umbral 0,8.
- **Direcciones**: 0 de 4 en la línea de base de calidad. **Auditado el
  2026-10-07**: en los cuatro casos el modelo detecta la calle y deja afuera
  el número («Maipú» en lugar de «Maipú 1434»), así que la altura queda a la
  vista. El camino propuesto es extender la dirección que el modelo ya marca
  ([plan](hardening/Confianza_1.0.x_Plan.md), frente 4).

  **Decidido el 2026-10-07 (ADR-212, a prueba)**: solo la altura, con una
  regla de contexto para no tapar años: un número con forma de año se suma
  solo si hay una palabra de dirección cerca. Si la medición muestra que deja
  escapar alturas, se pasa a tapar siempre.

  **Implementado y medido el 2026-10-07**
  ([informe](mediciones/ner/Altura_De_Direcciones_2026-10-07.md)): las
  cuatro direcciones de la línea de base quedan cubiertas, sin otro cambio.
  Sobre 76 oraciones sintéticas, la regla deja a la vista 6 alturas con
  forma de año y tapa 4 años de más; tapar siempre deja 0 y tapa 9.
  **Decidido ese día: tapar siempre.** El número que sigue a una dirección
  se suma aunque tenga forma de año. Aparte, en 9 de 48 oraciones
  con un domicilio el modelo no marcó la calle: ese límite no lo cierra
  ninguna de las dos.

  **Un defecto que apareció al revisar, y ya estaba en la 1.0**: en texto en
  mayúsculas, una dirección que chocaba con el patrón de patente («AVENIDA
  DEL MAR 450») se descartaba entera y la calle quedaba a la vista.
  Corregido en la misma branch con ADR-214: una detección que pierde un
  conflicto ya no se descarta si cubre texto que la ganadora no cubre. La
  línea de base de calidad quedó en 78 de 78.

  **Decidido el 2026-10-08, sobre las calles que el modelo no marca**: entra
  un patrón anclado en una palabra clave («Av.», «calle», «domicilio en»),
  que valga igual en mayúsculas y en minúsculas. Primero se mide la línea de
  base; después, ADR y spec de Regex. Una calle sin palabra clave antes («se
  presentó en Urquiza 98») queda como limitación conocida
  ([plan](hardening/Confianza_Cierre_2026-10-08.md), frente 2).

  **Línea de base medida el 2026-10-08**
  ([informe](mediciones/ner/Direcciones_Con_Palabra_Clave_2026-10-08.md)):
  con una palabra clave antes de la calle, queda algo a la vista en 41 de
  138 páginas sintéticas, 8 en escritura normal y 33 en mayúsculas. El
  mantenedor decidió ese día una sola regla para las tres escrituras,
  aceptando lo que tapa de más en un texto todo en mayúsculas. ADR-217,
  aceptado ese día.

  **Implementado y medido el 2026-10-09** (provisional: el patrón estaba sin
  commitear al medir): quedan 4 de 138 a la vista, ninguna trampa tapada en
  escritura normal y 12 de 18 en mayúsculas, que es lo que se esperaba. Falta
  el revisor y repetir la medición sobre el commit.
- **Firma de Windows con SignPath: cerrado sin firma.** SignPath rechazó la
  postulación (informado el 2026-10-07). No hay otra vía gratuita, así que
  Windows sigue sin Authenticode y pasa a figurar como riesgo aceptado en
  `08_Security_Model.md` §2.3. Qué cambia y qué no:
  [`SignPath_Postulacion.md`](distribucion/SignPath_Postulacion.md) §6. No
  condiciona ninguna versión.
- **El repintado de línea dibuja con otra tipografía y depende del zoom**
  (hallazgo del 2026-10-07). **Corregido en la branch de Confianza**: ADR-210,
  aceptado ese día, mueve los píxeles del renglón y elimina la calibración.
  Implementado, probado en la app y revisado. De la revisión salió una
  guarda: si la franja que se mueve cruza la caja de otro dato tapado, no se
  repinta. Lo que sigue es el planteo original. Al revisar la interacción en la
  vista anonimizada (ADR-204, que quedó validada) se midió que el repintado
  de ADR-058 redibuja el resto del renglón en monoespaciada chica, y que se
  activa o no según la escala: el mismo renglón cambia con el zoom, y nada
  garantiza que el export coincida con el preview. No es una fuga de dato.
  Medición y hallazgos H-1 a H-4:
  [`Revision_ADR204_2026-10-07.md`](interaccion/Revision_ADR204_2026-10-07.md).

  **Para decidir al llegar**: si el repintado se corrige (calibrar al tamaño
  real del renglón, con su gate visual y un test con tipografías reales) o se
  apaga hasta corregirlo, que deja siempre el encogido de ADR-058 §1. Las dos
  cambian el PDF exportado: por el criterio de §1 es un parche, y las notas de
  la versión lo dicen.
- **Memoria**: el perfil Bajo se midió el 2026-10-07: 2,05 GB de máximo en
  Windows. El mantenedor fijó su techo en **2,5 GB** ese día, en lugar del
  provisorio de 3,5 GB (ADR-194 §7;
  [plan](hardening/Confianza_1.0.x_Plan.md), M-M1). **Cerrado.**

  **M2 repetido el 2026-10-08**: P1 dio 1619,0 MB de máximo y P2 2813,1 MB,
  los dos debajo de sus techos de 2,0 y 3,0 GB (ADR-192, «Medición del
  2026-10-08»). El margen de P2 sigue siendo menor que el ruido: eso no lo
  cambia otra medición.

## 4. 1.1 — Detección a medida del usuario

**Definición funcional cerrada el 2026-10-19**, en dos sesiones con el
mantenedor (2026-10-13 y 2026-10-19). ADR-219 a ADR-224 están aceptados
desde el 2026-10-19, y los contratos y los specs de motor ya están
escritos. **El diseño de la interfaz se cerró el 2026-11-16**, con ADR-225
a ADR-229 aceptados y los specs de `ui/` escritos. Todo el
detalle está en [`Plan_1.1.md`](./Plan_1.1.md).

- **Generador de formatos**, en lugar de patrones regex. El usuario no
  escribe una regex: arma el formato con piezas (ADR-220). Un formato
  propio puede ir bajo un tipo propio o bajo un tipo base que depende del
  país. Los formatos base de pura forma se editan; los que tienen control
  solo se prenden y apagan. Se abre solo desde la pantalla de inicio.
- **Catálogos por país**: el mecanismo y Argentina. Un país activo, con
  sus etiquetas y sus sintéticos (ADR-221). Los demás países hispanohablantes
  de Latinoamérica, España y Estados Unidos quedan sin versión (§4bis,
  ADR-236, ADR-237).
- **Tipos de entidad propios**, con nombre e identidad propios. Sus modos
  son etiqueta, máscara y censura total, sin sintético. Los creados desde
  inicio se guardan; los creados con un documento abierto son de ese
  documento (ADR-219).
- **«Nuevo tipo» con el documento abierto.** Si una entidad no entra en
  ninguna categoría, el usuario crea una aparte, le pone nombre y la manda
  ahí, al agregarla o al cambiarle el tipo. También lo puede crear vacío,
  desde una banda arriba de la lista. Es un tipo auxiliar: se puede
  renombrar y borrar, y se pierde al cerrar el documento salvo que el
  usuario lo guarde para los próximos (ADR-225). Reemplaza a «Custom», que
  deja de ofrecerse (ADR-219 §5, ADR-224 §6, ADR-229 §2).
- **Dos formatos que se pisan van al panel de conflicto** cuando uno es
  propio (ADR-222).
- **Exportar e importar formatos**, para que un usuario experto arme
  formatos y otros los usen (ADR-223).
- **Filtros en el panel de entidades**: por formato del usuario, por modo,
  desactivadas o con conflicto, y agregadas o editadas a mano (ADR-224,
  ADR-226).
- **Panel de ayuda de atajos de teclado**, con los atajos que ya existen.
  Se abre desde Configuración (ADR-229 §8).
- **Tooltips enriquecidos en el visor**: valor original, tipo, modo,
  cantidad de apariciones y, si es del usuario, el formato (ADR-226 §4).

**Decidido el 2026-10-19:** la **búsqueda con regex** en el árbol sale de la
1.1 y del roadmap. La lupa y el buscador del panel no cambian (ADR-224 §1).

**Lo que quedó resuelto de «Para decidir al llegar»**

- Formatos base por país: un catálogo activo; Argentina en la 1.1, y los
  demás países hispanohablantes de Latinoamérica, España y Estados Unidos
  después, sin versión (ADR-221, ampliado por ADR-236 y ADR-237). El contenido de cada país se investiga y se mide
  antes de escribirse (ADR-221 §6).
- Dónde se guardan los formatos y si se exportan: en el equipo, en claro, y
  se exportan e importan (ADR-223).
- Cómo expresa un formato el generador y qué se configura de los
  existentes (ADR-220).
- Duplicados: un formato idéntico no se crea; uno que comparte textos avisa
  y deja crear (ADR-220 §3).
- Un patrón que cuelga el análisis: el generador se recorre en tiempo
  lineal, y por construcción no puede colgarlo. Si un formato falla, el
  análisis sigue y avisa (ADR-220 §2 y §6).
- La guarda de corrida de ADR-075 §2 se aplica a los formatos propios, sin
  excepción (ADR-220 §2).
- Modos, agrupación y ciclo de vida de un tipo propio (ADR-219). La
  pregunta de síntesis de `Future_Ideas.md` §5.5 queda fuera de la 1.1.

## 4bis. Sin versión — Veinte países y la interfaz en inglés

> **Estuvo en pausa desde el 2026-11-23** (ADR-237) **y se retoma al cerrar la
> 1.3.2.** Todavía no tiene número de versión. En noviembre, el mantenedor
> puso todo el esfuerzo en los otros formatos (§5) y dejó este tema para
> después. Lo que sigue está decidido y vale igual; solo cambia que no tiene
> versión. Al retomarlo se le asigna número, que por §1 es una versión menor.
> El trabajo de la tanda 1 se conserva y se retoma por `Plan_1.1.1.md` §6.

**Lugar en el plan (mantenedor, 2026-12-25).** Es lo que sigue a la 1.3.2, antes
que el trabajo con IA (§7), y va en este orden:

1. **La interfaz en español y en inglés.** Hoy no hay nada hecho: los textos están en
   español dentro de cada pantalla. El primer trabajo es separarlos del código.
2. **Los formatos según el país elegido.** Está investigada y medida la tanda 1
   (Chile, Uruguay, Paraguay y Bolivia), sin implementar. Empieza por el **CBU
   y el CVU de Argentina**, que ya tienen su forma decidida (ADR-236 §3).

**Decidido por el mantenedor el 2026-10-19 y ampliado el 2026-11-22**
(ADR-236). La 1.1 salió con Argentina sola. Este tema suma diecinueve
países: Bolivia, Chile, Colombia, Costa Rica, Cuba, Ecuador, El Salvador,
España, Estados Unidos, Guatemala, Honduras, México, Nicaragua, Panamá,
Paraguay, Perú, República Dominicana, Uruguay y Venezuela. Cada uno trae sus
formatos, los nombres de sus tipos (por ejemplo, RUT) y sus generadores
sintéticos. Con ellos aparecen el selector de país y «agregar desde otro
país», que en la 1.1 quedan ocultos (ADR-221 §7).

- **Una sola versión**, con las tablas aprobadas en seis tandas (ADR-236 §2).
  El detalle está en [`Plan_1.1.1.md`](./Plan_1.1.1.md), que conserva el
  número viejo en el nombre (ADR-237 §3).
- **Cuatro tipos base nuevos**: seguridad social, pasaporte, licencia de
  conducir y cuenta bancaria. En Argentina, la cuenta bancaria es el CBU y
  el CVU (ADR-236 §3).
- **Estados Unidos trae fechas, direcciones y carátula en inglés.** Con un
  país hispanohablante la detección no cambia, y las variantes en inglés se
  suman con «agregar desde otro país» (ADR-236 §4).
- **La app pregunta el país la primera vez que se abre**, con la región del
  sistema preseleccionada, o Argentina si no es uno de los veinte. Quien
  actualiza desde una versión anterior sigue en Argentina (ADR-236 §5,
  ADR-237 §2).
- **La interfaz en inglés**, con el selector de idioma visible. El idioma de
  la interfaz no cambia la detección (ADR-236 §6 y §7).

Cuando ADR-236 lo ubicó en la 1.1.1 iba en un parche, por decisión del
mantenedor. Desde ADR-237 esa excepción no aplica: al retomarlo es una
versión menor, por §1.

**Para decidir al llegar**

- Las tablas de cada tanda: formatos, tipo de cada uno, nombres, controles,
  máscaras y generadores. El mantenedor las aprueba con su medición antes
  de escribirlas en los specs (ADR-221 §6).
- No hay documentos reales de ninguno de los diecinueve países: cada informe
  dice qué sale solo de sintéticos.
- El diseño de la pantalla de país del primer arranque y de la acción que
  suma las variantes en inglés.
- Si un formato universal (fechas, carátula, dirección) falla con algún
  país hispanohablante (ADR-236 §4).
- Los textos de la interfaz en inglés. Para entonces van a incluir los de
  la 1.2 y la 1.3 (ADR-237, «En contra»).
- La medición de cada tanda tiene que cubrir también los formatos de
  documento de la 1.2, no solo PDF (ADR-237, «En contra»).
- El número de la versión (ADR-237 §1).

## 5. 1.2 — Otros formatos

El mantenedor adelantó este trabajo el 2026-11-23 (ADR-237). La implementación de los frentes 1 a 8, incluido el 7b, está completa. El [plan de la 1.2](./Plan_1.2.md) conserva las decisiones y las pruebas de cada frente.

- **Entrada.** El Convert Engine prepara las imágenes y los documentos de Office para el visor. El conversor local de LibreOffice respeta el área de impresión de Excel y muestra una página por diapositiva visible de PowerPoint. Se admiten archivos de Office con contraseña de apertura compatible (ADR-238 a ADR-240 y ADR-242).
- **Word limpio.** Un `.docx` compatible se puede guardar como Word editable. Al abrirlo se aceptan los cambios y se quitan los comentarios. Antes de entregar la copia se verifica el paquete resultante (ADR-243).
- **PDF/A.** Todas las entradas admiten PDF de imagen (2B) o PDF con texto (2U). Para los escaneos con texto del escáner se puede activar la lectura adicional de la imagen (ADR-244 a ADR-246).
- **Interfaz.** El visor respeta la proporción de cada página. El diálogo de exportación muestra las salidas disponibles. Se simplificaron la revisión y el editor de formatos, y se agregó el modo Iniciales para personas (ADR-247, ADR-250 y ADR-251).
- **Validación.** El [informe de cierre](./formatos/Cierre_1.2_2026-12-19.md) reúne las pruebas de importación y exportación, la validación de PDF/A y las mediciones de memoria. Queda pendiente repetir la prueba de 50 MP en un equipo físico de 8 GB.

La cola de varios documentos queda para la 1.3 (§6). La interfaz en inglés y los catálogos de otros países siguen sin versión (§4bis).

## 6. 1.3 — Varios documentos

[Plan de la 1.3](./Plan_1.3.md) · **Publicada el 24 de diciembre de 2026** ([ADR-252](../adr/ADR-252-Documentos-En-Pestanas-Y-Analisis-En-Cola.md)).
El mantenedor eligió pestañas independientes. Al terminar un análisis
empieza el siguiente sin esperar la revisión, la exportación ni el cierre.

**Orden acordado el 22 de diciembre de 2026**

1. Cerrar el [análisis multidocumento](./Plan_1.3.md#cierre-de-multidocumentos) y sumar la conversión de archivos. **Son la 1.3.**
2. Terminar la selección automática entre CPU Q8 y GPU FP16, con retorno a CPU. **Desde el 25 de diciembre, sin versión:** va después de la 1.3.2.
3. Mejorar el procesamiento común a los dos modelos. Priorizar la reducción de sugerencias «?» inútiles sin perder datos sensibles. **Es la 1.3.2.**
4. Con los errores que queden, evaluar otros modelos y el ajuste fino de un modelo propio.

**La 1.3.1** suma una sola función a «Convertir archivos»: revisar las palabras que un escaneo no dejó leer bien, con
sugerencias. Anonly no corrige nada por su cuenta. El mantenedor la pidió el 24 de diciembre de 2026 y pasó a la 1.3.2 los
pasos 2 y 3, que eran la 1.3.1. Cambiar el texto que un PDF ya trae pasó a la 1.3.2 (ADR-285).

El [plan de detección](./Plan_Deteccion.md) detalla los pasos 2 a 4.
La prioridad transversal es el determinismo. Para el mismo documento y
los mismos ajustes, repetir el análisis o cambiar de equipo debería conservar
las entidades, su categoría y las palabras protegidas. Antes de habilitar
un motor se compararán su estabilidad, su concordancia con el otro y los
errores de ambos frente a una referencia independiente.
El mantenedor repartió así los pasos 1 a 3 el 22 de diciembre de 2026, y el
25 sacó el paso 2 de la 1.3.2: falta probarlo en equipos con distintas placas
de video. Los pasos 2 y 4 no tienen versión. Los ensayos de GPU ya realizados sirven de
referencia y la aplicación sigue usando CPU por defecto.

> **Pasó de la 1.2 a la 1.3 el 2026-11-23**, por decisión del mantenedor:
> primero van los otros formatos (§5).

- **Convertir archivos**, en una pantalla propia que se abre desde Inicio.
  Pasa un archivo de un tipo a otro sin anonimizarlo. El lienzo se aprobó el
  2026-12-22. Las acciones están en
  [ADR-257](../adr/ADR-257-Convertir-Archivos-Es-Una-Pantalla-Propia.md) y
  [ADR-258](../adr/ADR-258-Convertir-Archivos-Suma-Comparar-Limpiar-Y-El-Clic-Derecho.md),
  que fija el orden.
  PDF a Word es parte de la 1.3.
- **Cola de varios documentos**, procesados de a uno. Desde la 1.2 ya no
  son solo PDF.
- **Pausa y reanudación** entre documentos y dentro del turno actual.
  El [ADR-255](../adr/ADR-255-Pausa-Del-Analisis.md) describe los puntos de espera.
- **Idiomas del OCR compartidos** en toda la cola. La 1.3 no incorpora
  configuración de idiomas por pestaña.
- **Calidad de la detección**. La prueba de regresión compara resultados
  con CPU Q8. Para fijar umbrales de precisión y exhaustividad que puedan
  impedir una publicación hace falta una referencia anotada más amplia.

**Decisiones de la cola**

- Qué se conserva en memoria de cada documento de la cola, y cómo convive con
  los techos por perfil (ADR-192, ADR-194).
- Los documentos de distintos formatos comparten la cola. Una imagen
  se convierte al iniciar su turno. Los Word que esperan se convierten en
  lote ([ADR-260](../adr/ADR-260-Los-Word-De-La-Cola-Se-Convierten-En-Lote.md)).
- **Cuándo se convierte cada Office de la cola.** En la 1.2 el conversor
  usa ~1,2 GB mientras convierte y se cierra antes de que empiece el
  análisis, así que no se suma al pico (`roadmap/Plan_1.2.md` §8.1). Con
  la cola, convertir el siguiente documento mientras se analiza el anterior
  sí se sumaría. Señalado por el mantenedor el 2026-11-23, que propuso
  además el camino: **convertir todos los Office de la cola antes de
  empezar a analizar**.
  - El conversor se abre una sola vez, convierte toda la cola, se cierra,
    y recién después arrancan el OCR y la detección. El arranque de ~2,6 s
    se paga una vez, y su memoria nunca coincide con el pico del análisis.
  - Los PDF convertidos esperan en memoria. Los de Office pesan poco: en el
    spike, entre 13 KB y 334 KB.
  - Las imágenes no necesitan esa ventana: se convierten cuando les toca,
    porque un PDF intermedio de una foto puede pesar 25 MB.
  - **Decidido el 2026-12-22**: el primero se convierte solo y el resto,
    en un lote. La [medición](./mediciones/transversal/Multidocumentos_2026-12-22.md)
    dio entre un 18 % y un 61 % menos de tiempo total, sin demorar el primero.
    Los Word llenos de fotos quedan fuera del lote, por un tope de peso.
    Cancelaciones, errores y aislamiento, verificados.
  - Falta decidir qué pasa si el usuario suma documentos con la cola ya
    andando: se vuelve a abrir el conversor, o se espera al final.
- **Escaneos con texto invisible.** Se conserva la exportación de esas
  páginas como imagen (ADR-244 §4). El ensayo de OCR sobre la imagen ya
  anonimizada queda para una [campaña posterior](./Plan_1.3.md#pendiente-de-investigación).
- **C-2b, posible optimización de la cola.** Con la cola, el documento
  siguiente arranca con el modelo de NER del anterior cargado: es el caso
  caliente. C-2 (ADR-231) suelta el modelo al empezar el OCR. La variante C-2b
  lo suelta antes, en la primera página que pide OCR.
  - En Linux bajó el pico caliente entre 200 y 266 MB más que C-2. En Windows
    no sumó nada medible.
  - Por eso no se adoptó
    (`memoria/Reduccion_De_Pico_Nube_2026-11.md` §6.2 y §6.4).
  - En diciembre se probó la cola en Windows con 16 GB. En tres pares
    de corridas, el pico mediano de RSS sumado pasó de 2.270 a 2.359 MiB
    al adelantar la liberación. Se mantiene la liberación al entrar en OCR.

### 6.1 Qué suma la 1.3.2

Decidido por el mantenedor el 25 de diciembre de 2026, además de la detección y de lo que ya estaba:

1. **Fallas a corregir:**
   - un análisis fallido no pasa a «Listo» por agregar una entidad a mano;
   - el diálogo de exportar avisa si el análisis quedó incompleto;
   - se puede agregar una entidad después de exportar;
   - cerrar o recargar la ventana pregunta si hay trabajo sin exportar;
   - el corrector ortográfico no baja diccionarios de internet.
   - de la auditoría general, sumadas el mismo día: una exportación que falla no traba la revisión (ADR-277); el reanálisis de un escaneo
     avisa que se pierden ediciones, y conservarlas queda para otra versión; «Exportado» solo si el archivo se guardó; si el motor no
     arranca, se ve el error y se puede reintentar; «Análisis incompleto» se va cuando se resuelve; y arreglos chicos de textos, teclado,
     contraste y cancelar desde el progreso de la exportación.
   - si la pantalla se cae, un aviso que deja volver al documento en lugar de una ventana en blanco.
2. **Uso:** un filtro para recorrer las sugerencias «?», y exportar varios documentos juntos. El aviso de que el nombre del archivo puede
   revelar a la persona **no se hace**.
3. **Velocidad y memoria:** se miden y se hacen las que den una mejora: no enviar los píxeles crudos al exportar, no recargar el PDF en todos
   los procesos de dibujo, índices en el agrupador, y el panel de entidades con miles de grupos.
4. **Corregir el texto de un PDF** (ADR-285), sumado el 26 de diciembre: en «Editar y firmar», un clic en un texto lo corrige.

Todo lo que cambia la interfaz pasa antes por un prototipo.

## 7. 1.4 — Trabajo con IA

Pensado para quien usa el documento anonimizado con un asistente de IA y
después necesita volver a los nombres reales.

### 7.1 Export a `.md`

> La 1.3 suma pasar un PDF a Markdown sin anonimizar (ADR-258). Lo de acá es la
> salida ya anonimizada.

Solo el texto, con los reemplazos aplicados. Para que la IA no tenga que leer
una imagen escaneada.

**Para decidir al llegar**

- Rompe «el export es 100 % imagen» (ADR-009; ADR-059 §4 eligió rasterizar
  hasta la hoja de referencia para sostenerlo). Lleva ADR.
- Lo que la detección no encontró sale como texto en claro, legible por
  máquina. Hoy también es legible con OCR, pero acá no hace falta ni eso.
- Qué sale en los modos `redact` y `mask`.
- El texto de un escaneo sale con la calidad del OCR, y el orden de lectura
  de una página con columnas puede no ser el esperado (ADR-110, ADR-113).

### 7.2 Glosario para des-anonimizar

Un glosario por documento que guarda qué valor real corresponde a cada
marcador. Un apartado nuevo de la aplicación recibe un texto con marcadores,
el usuario indica de qué documento se trata, y devuelve el texto con los
valores reales.

Ejemplo: en una pericia, «Juan Pérez» se anonimiza como `[PERSONA 01]`. El
usuario trabaja con IA sobre el documento anonimizado y obtiene «Por tal
motivo, [PERSONA 01] deberá presentarse ante la justicia…». Pega ese texto,
elige el documento, y recibe «Por tal motivo, Juan Pérez deberá presentarse
ante la justicia…».

**Decidido por el humano (2026-10-02)**

- Es **100 % opcional y viene desactivado**.
- Para activarlo, el usuario elige **en qué carpeta** se guardan los
  glosarios.
- Se guardan **siempre cifrados**. Nunca en claro.
- La contraseña es **una sola, a nivel de la aplicación**, no una por
  documento.
- Si el usuario olvida la contraseña, puede restablecerla, pero **solo
  borrando todos los glosarios guardados**: no hay forma de comprobar que es
  el usuario real.

**Varios documentos (mantenedor, 2026-12-25).** Los datos y los marcadores son **de cada documento**. Relacionar los de dos documentos, para
que la misma persona lleve el mismo marcador, es una acción que **dispara el usuario**, nunca automática. Falta pensar cómo se hace.

**Para decidir al llegar**

- Es el cambio más grande al modelo de seguridad: hoy la aplicación no guarda
  en disco nada del documento (`08_Security_Model.md`), y el glosario guarda
  justamente los valores originales. Ese documento se reescribe en la parte
  que corresponda, con su ADR.
- El Core no accede al sistema de archivos (R-10). El glosario vive fuera del
  Core.
- La hoja de referencia de marcadores (ADR-059) tiene la regla contraria a
  propósito: marcador → tipo, nunca valores originales. El glosario no viaja
  en el export.
- Solo los marcadores (`[PERSONA 01]`) se revierten sin ambigüedad. `mask` y
  `redact` no se pueden revertir. Un valor sintético se puede confundir con
  texto real.
- La IA puede devolver el marcador alterado: `[PERSONA 1]` en lugar de
  `[PERSONA 01]`, sin corchetes, o en su forma abreviada (`[PERS 01]`,
  ADR-057). Hay que decidir cuánto se tolera.
- Cómo se identifica cada documento en la lista, dado que su nombre también
  puede ser un dato sensible.
- Qué pasa con los glosarios si el usuario cambia de carpeta, y con las
  copias que haya hecho fuera de ella: el restablecimiento no las puede
  borrar, aunque quedan cifradas con la contraseña anterior.
- Cómo se deriva la clave a partir de la contraseña, y qué se guarda para
  comprobarla.

## 8. Decisiones del 2026-10-02 sobre los roadmaps anteriores

- Filtros en el árbol: 1.1 (§4). La búsqueda con regex se retiró el
  2026-10-19 (ADR-224 §1).
- Recall y precisión de NER como gate: 1.2 (§5). Desde el 2026-11-23, 1.3
  (§6), junto con la cola de varios documentos.
- Export con texto preservado y PDF/A: 1.3 (§6). Desde el 2026-11-23, 1.2
  (§5), junto con los otros formatos.
- «Validar muestra»: se ubicó en 1.0.x el 2026-10-02; **retirada del roadmap
  el 2026-10-11**, sin desarrollo previsto.
- Plantillas de reglas: idea sin versión (`Future_Ideas.md` §4.2).
- Reporte de anonimización: se considera cubierto por la hoja de referencia
  de marcadores del diálogo de exportar (ADR-059). Esa hoja lista marcador y
  tipo, sin cantidades ni modos.
- Registro de auditoría: descartado (§11).
- Reprocesar las páginas de un grupo editado: pendiente sin ubicar (§9).

## 9. Pendientes sin ubicar

Hallazgos técnicos conocidos, y un ítem de producto, que no tienen versión
asignada.

- Reprocesar las páginas de un grupo editado: después de editar una entidad,
  volver a correr el modelo de nombres solo en las páginas donde aparece,
  para encontrar apariciones que la primera pasada no vio.

- Patrón para el número de expediente judicial
  (`Post_Hito10.8_Pendientes.md` §26).
- ~~El visor no vuelve a pedir la imagen al cambiar entre Original y
  Anonimizado después de un zoom~~: la otra vista quedaba con su imagen
  anterior estirada hasta el próximo zoom o scroll. Visto el 2026-10-07 al
  escribir el E2E del repintado. **El mantenedor pidió arreglarlo en la branch
  de Confianza** ese mismo día, y también el mismo efecto al editar una
  entidad. Arreglado en el cliente (`hardening/Confianza_1.0.x_Plan.md`,
  frente 5). El instante borroso de menos de un cuarto de segundo que
  quedaba al conmutar se elimina con ADR-213, aceptado ese día.
- En un escaneo quedan restos tenues, no legibles, de la tinta original
  alrededor de una etiqueta que entra en su caja. Visto el 2026-10-07 en una
  captura del export; sin medir contra el gate de ADR-148.
- Al pasar a «Anonimizado» se ve un cuadro gris de unos 16 ms aunque haya
  una imagen guardada. Evitarlo pide tener las imágenes ya decodificadas
  (2026-10-07, `hardening/Confianza_1.0.x_Plan.md`, frente 5).
- El reintento del visor, cada 700 ms, reinicia un dibujo que tarda más que
  eso. Visto solo con un atraso artificial de 1,5 s; falta medir cuánto tarda
  un dibujo real en un equipo lento.
- Dos direcciones de la misma calle con alturas parecidas quedan en un mismo
  grupo, por la agrupación difusa (visto el 2026-10-07 con «AVENIDA DEL MAR
  4500» y «AVENIDA DEL MAR 450»).
- El test `interaction geometry does not change full rendering` compara el
  lienzo de codificación y no el de la página.
- PDF con rotación de página declarada (`/Rotate ≠ 0`), sin medir (§8).
- Censura sobre texto superpuesto, como un sello que pisa el cuerpo (§7).
- Variantes de operaciones de imagen de pdf.js sin cubrir (§9).
- Dos nombres en un mismo renglón separados por mucho espacio, como una
  línea de firmas, se detectan como una sola persona. Visto el 2026-10-02 al
  armar las capturas del README, con un documento ficticio; sin diagnosticar.
- Cobertura de tests del contenedor Electron, que pide su ADR (`MVP.md`,
  Hito 11.5).
- Navegación por teclado del árbol de entidades y auditoría de accesibilidad
  (§22).
- Bajar los techos de memoria para equipos de menos de 8 GB (ADR-192).
- Hilos de NER según el perfil (subirlos en Alto y Ultra, nunca bajarlos) y el
  empaquetado del modelo con datos externos (ADR-179): mediciones pendientes en
  el Windows del mantenedor, anotadas en
  `memoria/Reduccion_De_Pico_Nube_2026-11.md` §7 (2026-11-05).
- Búsqueda difusa al agregar una entidad a mano (`Future_Ideas.md` §5.1b) y
  un control para restaurar el reemplazo automático (§5.6).

## 10. Menciones

- ~~**Interfaz en inglés.**~~ Pasó a la 1.1.1, junto con Estados Unidos
  (§4bis, ADR-236 §7). Decidido por el mantenedor el 2026-11-22. Desde el
  2026-11-23 queda sin versión, con los países (ADR-237).

## 11. Fuera de la línea 1.x

- **2.0**: `Version_2.0.md`.
- **Ideas sin fecha**: `Future_Ideas.md`.
- **Descartado**: export a PNG y marca de agua (`Version_1.0.md` §5), y el
  registro de auditoría (`Future_Ideas.md` §3.2).
