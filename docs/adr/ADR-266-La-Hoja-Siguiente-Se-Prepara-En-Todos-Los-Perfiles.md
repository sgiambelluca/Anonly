<!-- CONTEXT: scope=adr | dependencias=adr/ADR-164-Un-OSD-Compartido-Por-Core.md,adr/ADR-143-Las-Imagenes-De-OCR-Se-Producen-Cuando-Hay-Lugar.md | audiencia=humanos+IA | fase=1.3 -->

# ADR-266: La hoja siguiente se prepara en todos los perfiles

- Estado: Aceptado por el mantenedor el 2026-12-24
- Fecha: 2026-12-23
- Alcance: `ocr-engine`. Sin cambios de contrato
- Relacionados: [ADR-164](ADR-164-Un-OSD-Compartido-Por-Core.md),
  [ADR-143](ADR-143-Las-Imagenes-De-OCR-Se-Producen-Cuando-Hay-Lugar.md)

## Contexto

Antes de leer una hoja hay que dibujarla y ver para qué lado está. ADR-164 §2.3 deja una hoja preparada de antemano, para
que el lector no espere, pero solo con dos lectores: era el único caso que se había medido.

Con un solo lector, que es el perfil Bajo, cada hoja se prepara recién cuando terminó la anterior. En un escaneo largo eso
es cerca del 9 % del tiempo, y le toca a la computadora más modesta.

## Decisión

Con un pool de reconocimiento, siempre hay **una hoja en preparación además de las que se leen**: dos en el perfil Bajo,
tres en el Intermedio, cinco en el Alto y siete en el Máximo. Los lectores siguen siendo los mismos.

El tope de memoria de las imágenes (`ocr.maxLiveImageBytes`) sigue mandando: si la hoja de más no entra, espera. Sin pool de
reconocimiento no cambia nada.

## Medición

Los cinco escaneos del [informe del conversor](../roadmap/mediciones/transversal/Conversor_2026-12-23.md), una corrida
por caso.

| Hojas | Perfil Bajo | Pico | Perfil Máximo | Pico |
| ---: | --- | --- | --- | --- |
| 4 | 15,5 → 14,0 s | 921 → 1.017 MB | 7,5 → 7,5 s | 1.570 → 1.575 MB |
| 11 | 55,6 → 52,0 s | 1.529 → 1.556 MB | 17,6 → 17,0 s | 2.476 → 2.629 MB |
| 19 | 101,2 → 95,6 s | 1.642 → 1.716 MB | 30,3 → 29,8 s | 3.018 → 2.976 MB |
| 61 | 203,3 → 186,9 s | 1.192 → 1.259 MB | 53,7 → 52,8 s | 2.638 → 2.619 MB |
| 98 | 434,6 → 403,4 s | 1.316 → 1.321 MB | 124,4 → 122,4 s | 2.214 → 2.359 MB |

## Consecuencias

- Entre 6 y 10 % menos de tiempo en el perfil Bajo, por no más de 100 MB. En el Máximo la diferencia es del orden del ruido.
- En una computadora con un solo núcleo libre, dibujar y leer a la vez no gana nada. Tampoco cuesta: el trabajo es el mismo.
