<!-- CONTEXT: scope=conversor-1.3 | dependencias=roadmap/mediciones/transversal/Conversor_2026-12-23.md,roadmap/rendimiento/Propuestas_Conversor_Y_Deteccion_2026-12-23.md,tests/perf/README.md | audiencia=humanos+IA | fase=1.3 -->

# Conversor · Punto de partida en una Mac de 8 GB

**23 de diciembre de 2026 · MacBook Air M1 · 8 GB · perfil Intermedio (dos lecturas a la vez)**

Es la base contra la que se compara cada optimización de la campaña. Los números no se comparan con los del
[informe de Windows](./Conversor_2026-12-23.md): cambian la máquina, el perfil y algunos documentos.

## Resultado

Mediana de tres vueltas. Cada una abre la aplicación de cero, pasa el documento a Word y después, sin cerrarlo, a texto.

| Documento | Hojas | Con OCR | A Word | A texto | Mayor pico |
|---|---:|---:|---:|---:|---:|
| C1 | 4 | 4 | 8,4 s | 7,4 s | 1.414 MiB |
| C2 | 11 | 11 | 31,1 s | 28,6 s | 1.824 MiB |
| C3 | 19 | 18 | 38,7 s | 33,7 s | 1.949 MiB |
| C4 | 61 | 58 | 140,5 s | 137,9 s | 1.963 MiB |
| C5 | 98 | 97 | 241,0 s | 222,2 s | 1.875 MiB |
| C6 | 62 | 61 | 108,1 s | 100,6 s | 1.771 MiB |
| C7 | 20 | 20 | 29,7 s | 24,1 s | 1.623 MiB |
| C8 | 51 | 0 | 0,9 s | 0,9 s | 831 MiB |

**Para comparar se usan C1, C2, C3, C5, C6 y C7.** C6 reemplaza a C4 porque es casi todo texto. C4 queda solo para probar las
fotos. C8 no tiene hojas para leer: se corre una vez al final de cada tanda, para ver que no empeore.

- **Las 24 corridas terminaron**, y en cada documento el texto fue idéntico las tres veces.
- **Las vueltas se parecen.** C2, C3, C4 y C6 varían un 3 % o menos; C5, un 4 %; C7, hasta un 9 % en texto. En C1 la tercera tardó un segundo más: una mejora
  chica no se puede ver ahí.
- **Ningún documento pasó de 2 GB** y la Mac no usó memoria de intercambio en ningún momento.

## En qué se va el tiempo

Al pasar a Word. «Trabajo» suma lo que tardó cada lectura: dos a la vez durante un segundo son dos segundos.

| Documento | Primera lectura | Otro ángulo | Muestra | Segunda lectura | Trabajo total |
|---|---:|---:|---:|---:|---:|
| C1 | 10,0 s | 0 | 0 | 1,8 s | 11,8 s |
| C2 | 37,2 s | 4,4 s | 0 | 11,7 s | 53,3 s |
| C3 | 33,7 s | 15,0 s | 1,3 s | 13,7 s | 63,7 s |
| C4 | 66,4 s | 139,3 s | 0,3 s | 61,5 s | 267,3 s |
| C5 | 242,5 s | 58,8 s | 22,3 s | 100,6 s | 424,2 s |
| **Todos** | **47 %** | **27 %** | **3 %** | **23 %** | 820,3 s |

C6 y C7 se midieron después y no entran en ese total:

| Documento | Primera lectura | Otro ángulo | Muestra | Segunda lectura | Trabajo total |
|---|---:|---:|---:|---:|---:|
| C6 | 95,2 s | 41,9 s | 1,5 s | 52,9 s | 191,5 s |
| C7 | 41,0 s | 0,8 s | 0 | 1,2 s | 43,0 s |

**Más de la mitad del trabajo de lectura no es la primera lectura**, y en C6 también es la mitad aunque sea casi todo texto. En C4, probar otros ángulos cuesta el doble que leer
las hojas: 148 lecturas de más para 58 hojas.

| Documento | Sacar las fotos | Armar el Word | Las dos, del total |
|---|---:|---:|---:|
| C1 | 0,4 s | 0,3 s | 8 % |
| C2 | 0,9 s | 1,6 s | 8 % |
| C3 | 2,2 s | 3,5 s | 15 % |
| C4 | 1,7 s | 1,8 s | 2 % |
| C5 | 15,4 s | 10,0 s | 11 % |

Los dos lectores están ocupados casi todo el tiempo. La detección del giro lleva unos 0,3 s por hoja y va de a una, al mismo
tiempo que las lecturas.

## Hojas que se leen y después van como imagen

Se contaron las imágenes de hoja entera en el Word de tres documentos, en una corrida aparte.

| Documento | Hojas con OCR | Van como imagen entera |
|---|---:|---:|
| C2 | 11 | 2 |
| C3 | 18 | 7 |
| C4 | 58 | **58** |

En C4 se hacen 267 lecturas y **ninguna hoja usa el texto en el Word**. La regla que las descarta es la que evita copiar texto
mal leído: confianza media por debajo de 0,8, o una foto (`convert-engine/src/scan-pictures.ts`). C4 es casi todo fotos.

Para mirar también: el Word de C3 lleva 503 imágenes en total, y el de C2, 222. Puede haber manchas sueltas entre ellas.

## Por qué se relee tanto

Una pasada aparte anotó, por hoja, qué dijo el detector de orientación, qué lectura ganó y cuánto de la hoja no es papel. Son
188 hojas; las cinco juntas, sin guardar texto.

**El detector de orientación ya corre en cada hoja** (el modelo OSD de Tesseract). Lo que falla es qué se hace con su respuesta:

| Respuesta | Hojas | Resultado |
|---|---:|---|
| Derecha | 83 | Acertó las 83, sin leer otro ángulo |
| De costado (90° o 270°) | 5 | Acertó las 5 |
| Al revés (180°) | 14 | En 12 ganó la lectura derecha |
| No sabe | 86 | 57 son fotos. De las otras 29, girarlas rescató un texto largo en 2 |

- **Las fotos no tienen orientación de texto.** El detector no responde, la aplicación prueba los cuatro ángulos y después hace la
  segunda lectura. En C4 eso es el 71 % del trabajo.
- **Se las puede reconocer antes.** La regla que hoy las descarta al final mira cuánto de la hoja es oscuro: más del 25 %. Ese
  cálculo no necesita el OCR. De las 60 hojas que pasan ese corte, ninguna tuvo diez palabras seguras en ningún ángulo.
- **Las fotos ensucian el texto.** Al pasar C4 a texto, unas 3.100 de las 4.400 palabras leídas salen de las fotos.
- **La segunda lectura sirve en las hojas con texto**: suma entre el 4 y el 9 % de las palabras seguras de C1, C2, C3 y C5. No hay que
  sacarla, sino dejar de hacerla en las fotos.

| Cambio | C3 | C4 | C5 |
|---|---:|---:|---:|
| En una foto sin texto, parar después de la primera lectura | −3 % | −71 % | −6 % |
| No leer las fotos | −6 % | −90 % | −11 % |

Es trabajo de lectura que se ahorraría, calculado sobre los tiempos anotados. **No está probado**, y el corte se miró sobre los mismos
documentos con los que se calcula: antes de adoptarlo hay que probarlo con otros. Una foto puede tener texto que
importa, así que la regla no puede pasar sola a la anonimización (ADR-190).

**El corte tiene bordes.** Una foto en blanco y negro puede tener un 9 % de oscuro y no se la reconoce, y hay hojas con texto que
rondan el 24 %: cerca del corte hay que leer al menos una vez antes de decidir.

**Probado después con otros documentos: el tono solo no alcanza**, porque hay hojas oscuras con mucho texto. La regla corregida lee la
hoja una vez y está en las [propuestas](../../rendimiento/Propuestas_Conversor_Y_Deteccion_2026-12-23.md), «Sobre M7».

Mirar el tono de cada hoja cuesta entre 15 y 41 ms, dibujándola a 50 ppp.

## Qué cambia en el orden de las mejoras

Los códigos son los de las [propuestas](../../rendimiento/Propuestas_Conversor_Y_Deteccion_2026-12-23.md) §3.

1. **B1 se confirma.** Pasar a texto después de Word tarda casi lo mismo, porque vuelve a leer todo.
2. **No girar ni releer las fotos** es lo que más rinde en documentos con fotos. Es nuevo, de riesgo medio.
3. **Desconfiar del «al revés».** Comparar los dos sentidos con un recorte antes de leer la hoja entera. Las 12 lecturas equivocadas
   suman 41 s de trabajo, un 5 % del total.
4. **M4 tiene lugar.** Tres lecturas a la vez entran en memoria, a juzgar por los picos. Falta medirlo.
5. **M2 rinde menos de lo que parecía.** La prueba sintética daba cerca del 20 %; acá, entre el 2 y el 15 %.

## Cómo se midió

`tests/perf/convert-files.spec.ts`, con la Mac recién reiniciada, enchufada y sin otras aplicaciones abiertas, salvo la que
lanzó la medición. C6, C7 y C8 se midieron unas dos horas después, sin volver a reiniciar. Un minuto de descanso entre corridas. Código: `0cd1ace8` más los cambios sin commitear de ese día. El
pico suma todos los procesos de la aplicación.
