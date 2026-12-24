<!-- CONTEXT: scope=adr | dependencias=adr/ADR-240-Word-Excel-Y-PowerPoint-Entran-Por-Un-LibreOffice-Compilado-Por-Nosotros.md,adr/ADR-243-El-Word-Se-Limpia-Al-Entrar-Y-El-Word-Limpio-Sale-De-Ese-Paquete.md,adr/ADR-252-Documentos-En-Pestanas-Y-Analisis-En-Cola.md,adr/ADR-256-La-Interfaz-De-Varios-Documentos.md | audiencia=humanos+IA | fase=1.3 -->

# ADR-260: Los Word de la cola se convierten en lote, salvo el primero

- Estado: Aceptado
- Fecha: 2026-12-22
- Alcance: `convert-engine`, façade, `apps/react-client`
- Relacionados: [ADR-240](ADR-240-Word-Excel-Y-PowerPoint-Entran-Por-Un-LibreOffice-Compilado-Por-Nosotros.md),
  [ADR-243](ADR-243-El-Word-Se-Limpia-Al-Entrar-Y-El-Word-Limpio-Sale-De-Ese-Paquete.md),
  [ADR-252](ADR-252-Documentos-En-Pestanas-Y-Analisis-En-Cola.md) (§ conversión previa, resuelto acá),
  [ADR-256](ADR-256-La-Interfaz-De-Varios-Documentos.md)

## Contexto

Cada Word abre LibreOffice, se convierte y lo cierra. Abrirlo cuesta unos 3,4 s; con él ya abierto, un Word corto tarda
unos 0,1 s. En una cola de Word ese arranque se paga entero en cada turno.

El mantenedor eligió el 2026-12-22 convertir **el primero solo y el resto en un lote**, para poder revisar cuanto antes.
Está [medido](../roadmap/mediciones/transversal/Multidocumentos_2026-12-22.md): con Word de poco peso el conjunto
termina entre un 18 % y un 61 % antes, el primero no se demora y el pico de memoria no sube. Con Word llenos de fotos
no conviene: cada uno tarda unos 13 s aun con LibreOffice abierto, el segundo aparece 25 s más tarde y el conjunto gana
un 4 %. De ahí sale un tope por peso.

## Decisión

1. **Mientras no hay un documento para revisar, cada Word se convierte solo**, en su turno, como hasta ahora. Es el
   primero de la cola, o el que sigue si ese falló o se canceló.
2. **Cuando ya hay uno para revisar y le toca a un Word, se prepara el lote**: ese Word y los demás que esperan se convierten uno tras otro con
   LibreOffice abierto una sola vez. Después se cierra, y recién ahí sigue el turno. Cada documento conserva su lugar en
   la cola: preparar no reordena ni analiza.
3. **Qué entra al lote**: los `.docx` en claro que pesan hasta 5 MB, hasta 20 por lote y hasta 64 MB de resultados en
   espera. Al llegar a un tope, el lote se cierra y los que faltan forman otro cuando les toque. Un Word más pesado o con
   contraseña, un Excel, un PowerPoint, una imagen y un PDF van en su turno. Un lote de un solo Word es el camino de
   siempre.
4. **Contrato**: `ImportDocumentInput` suma `waitingWords`, los Word que esperan detrás, con una función que lee cada
   uno recién cuando hace falta. Si el documento que se importa entra al lote, el façade lo convierte primero y después
   a los otros, y retiene cada resultado por `documentId`, sin emitir eventos de ellos ni crearles estado de pipeline.
   El `importDocument` de cada uno usa lo suyo y lo suelta. Uno que falla no queda preparado: su turno lo convierte solo
   y muestra el error de siempre.
5. **Soltar lo que ya no hace falta**: quitar un documento en espera llama a `closeDocument`, que suelta lo preparado.
   `dispose` suelta todo.
6. **Pausar** no corta el Word que se está convirtiendo; el lote sigue al reanudar. Cancelar el documento del turno
   corta el lote, y los ya preparados quedan.
7. **LibreOffice abierto**: `ConvertOfficeInput` suma `keepOfficeOpen`. Con `true`, el motor no cierra el conversor al
   terminar. El façade termina el pool al final del lote, siempre, también si falla.

## Consecuencias

- Mientras se arma el lote, el documento del turno muestra «Convirtiendo» y los demás siguen «En espera».
- El segundo Word puede aparecer algo más tarde que por turno (0,6 s en la cola de diez cortos).
- Un Word con texto que no se ve vuelve a abrir LibreOffice al alinear, como hoy.
- Los topes de peso y de espera salen de colas sintéticas en un equipo de 16 GB. La campaña en 8 GB los puede bajar.
- Excel y PowerPoint no entran porque no se midieron.
