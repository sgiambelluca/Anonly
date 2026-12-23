<!-- CONTEXT: scope=conversor-1.3 | dependencias=adr/ADR-257-Convertir-Archivos-Es-Una-Pantalla-Propia.md,adr/ADR-258-Convertir-Archivos-Suma-Comparar-Limpiar-Y-El-Clic-Derecho.md,adr/ADR-264-El-OCR-Lee-Una-Segunda-Vez-Solo-La-Tinta-Que-Falto.md | audiencia=humanos+IA | fase=1.3 -->

# Anonly 1.3 · Qué se hizo para que el conversor sea más rápido

**23 de diciembre de 2026 · Windows · 12 hilos · 16 GB de RAM · Electron**

Pasar a Word un escaneo tarda hoy **menos de la mitad** que al empezar la ronda, y el pico de memoria bajó entre un 15 y
un 36 %. Además se lee texto que antes se perdía: los renglones muy claros.

## Resultado

Cinco documentos escaneados, de 4 a 98 hojas, pasados a Word en la aplicación armada, con el perfil Máximo (seis lecturas
a la vez), que es el que la aplicación elige en esta computadora.

| Documento | Hojas | Antes | Ahora | Pico antes | Pico ahora |
|---|---:|---:|---:|---:|---:|
| A | 4 | 18,0 s | 7,5 s | 1.973 MB | 1.575 MB |
| B | 11 | 35,9 s | 17,0 s | 3.213 MB | 2.629 MB |
| C | 19 | 82,7 s | 29,8 s | 3.847 MB | 2.976 MB |
| D | 61 | 120,5 s | 52,8 s | 3.072 MB | 2.619 MB |
| E | 98 | fallaba a los 416 s | 122,4 s | 3.686 MB | 2.359 MB |

El tiempo «antes» es el del comienzo de la ronda. El pico «antes» es el de la primera medición con memoria, cuando
una parte de las mejoras de tiempo ya estaba. Es una sola corrida por documento: sirve para ver el orden de la mejora, no
diferencias de pocos segundos.

Casi todo el tiempo de un escaneo se va en leer las letras. Por eso casi todas las mejoras están ahí, y valen también
para **anonimizar** un escaneo.

## Qué se cambió

| Cambio | Qué gana | Dónde está decidido |
|---|---|---|
| Una hoja que se leyó bien no se vuelve a leer girada, y la búsqueda del giro corta en el primer ángulo seguro | Hasta tres lecturas menos por hoja | ADR-190, enmienda del 2026-12-23 |
| Tesseract 7, con las instrucciones nuevas del procesador | 30 % menos por lectura, con el mismo texto | ADR-262 |
| Los márgenes no se leen enteros en cada ángulo: una sola segunda lectura, solo de la tinta que faltó | Menos tiempo, y aparece el texto muy claro | ADR-264 |
| Una lectura con texto de verdad ya es segura, y una hoja muy cargada prueba los otros ángulos con un recorte | En el documento de 98 hojas, un 39 % menos | ADR-265 |
| La hoja siguiente se prepara mientras se lee la anterior, también con un solo lector | Entre 6 y 10 % en el perfil Bajo | ADR-266 |
| Al convertir se lee a 200 puntos por pulgada, no a 300 | Imágenes con menos de la mitad de los píxeles | `Orchestrator.md`, `Convert_Engine.md` |
| Los lienzos se sueltan apenas se usan, y los que solo guardan píxeles no pasan por la placa de video | Hasta 2 GB menos en el proceso de la placa | ADR-261 |
| Antes de leer un escaneo se cierran los trabajadores que no hacen falta | La memoria de dos procesos que no trabajan | ADR-261 §4 |
| El plazo se cuenta desde el último avance | Un documento largo ya no falla al final | ADR-263 |
| Varios Word en cola se convierten con LibreOffice abierto una sola vez | Entre 18 y 61 % en el conjunto | ADR-260 |

## Calidad de la lectura

- **La confianza dice la verdad.** Con hojas de texto conocido, la confianza media de una hoja sigue a las palabras
  acertadas: con 0,9 o más acierta el 97 %, y por debajo de 0,6, menos del 45 %.
- **Una hoja que se leyó mal va como imagen** al Word, y la aplicación dice cuáles son. No se copia texto basura.
- **Texto claro**: en 141 hojas aparecieron 638 palabras que antes no se veían, y entre el 97 y el 99 % son
  palabras reales.

## Una computadora más modesta

El perfil Bajo lee de a una hoja y es el que toca en una computadora con pocos núcleos o poca memoria. Medido en esta
misma máquina, así que un procesador más lento va a tardar más.

| Documento | Hojas | Al empezar a medir este perfil | Ahora | Pico |
|---|---:|---:|---:|---:|
| A | 4 | 16,1 s | 14,0 s | 1.017 MB |
| B | 11 | 55,5 s | 52,0 s | 1.556 MB |
| C | 19 | 101,7 s | 95,6 s | 1.716 MB |
| D | 61 | 204,8 s | 186,9 s | 1.259 MB |
| E | 98 | 607,0 s | 403,4 s | 1.321 MB |

Este perfil se empezó a medir al final de la ronda: la primera columna ya tiene casi todas las mejoras. Lo que importa es
la última: **ningún documento pasó de 1,8 GB**, contando todos los procesos de la aplicación.

## Qué se probó y no quedó

- **Leer solo en español**: 34 % más rápido, pero en la peor hoja perdió el 8,5 % del texto.
- **No repasar las letras blancas sobre fondo oscuro**: 10 % más rápido, y se pierden los encabezados de tabla pintados.
- **Decidir el giro con un recorte en todas las hojas**: en una con poco texto eligió mal y se perdieron 567 letras de
  577. Quedó solo para las hojas muy cargadas, donde no perdió nada.
- **Leer toda la hoja dos veces, con cortes por zona**: recupera lo mismo que la segunda lectura chica y cuesta de 30 a
  60 % más.
- **Buscar texto de costado en toda la hoja**: los sellos se pegan con el texto de al lado y se pierden.
- **Dibujar las hojas sin la placa de video**: baja el pico entre 50 y 150 MB, pero mueve algunos píxeles del borde de las
  letras y con eso cambia lo que se lee al anonimizar (ADR-261 §3).
- **Leer la forma de las páginas mientras se lee el texto**: ahorraría cerca de un 4 % en el perfil Bajo, con las dos cosas
  pidiendo memoria a la vez. No lo vale.

## Qué falta

- Medir en una computadora real de 8 GB.
- Probar el modelo chico de Tesseract, que promete menos tiempo con algo menos de acierto. Hay que bajarlo.
- Los números de esta página son de una sola máquina.
