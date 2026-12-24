<!-- CONTEXT: scope=adr | dependencias=adr/ADR-018-First-Party-Assets.md,adr/ADR-119-La-Orientacion-Se-Detecta-Con-El-Motor-Que-La-Sabe-Leer.md,adr/ADR-196-Las-Licencias-Del-Software-De-Terceros-Viajan-Con-El-Instalador.md | audiencia=humanos+IA | fase=1.3 -->

# ADR-262: El OCR usa la compilación más nueva de Tesseract

- Estado: Aceptado por el mantenedor el 2026-12-24
- Fecha: 2026-12-23
- Alcance: `ocr-engine`, `assets.lock.json`, licencias, verificación del export
- Relacionados: [ADR-018](ADR-018-First-Party-Assets.md),
  [ADR-119](ADR-119-La-Orientacion-Se-Detecta-Con-El-Motor-Que-La-Sabe-Leer.md),
  [ADR-196](ADR-196-Las-Licencias-Del-Software-De-Terceros-Viajan-Con-El-Instalador.md)

## Contexto

Leer un escaneo es, por lejos, lo que más tarda: en la conversión a Word es cerca del 90 % del tiempo. Casi todo se va en la
red que reconoce las letras, dentro del WebAssembly de Tesseract.

`tesseract.js` 7.0.0 trae el mismo Tesseract con una compilación más, que usa instrucciones nuevas del procesador
(«relaxed SIMD»). Chromium las tiene desde la versión 114. En un procesador que no las admite, la biblioteca elige sola
la compilación SIMD de siempre.

Medido con las mismas 20 hojas con texto verdadero, a 200 ppp, en `spa+eng`, con cuatro lectores a la vez:

| Versión | Segundos por hoja | Texto acertado | Texto recuperado |
|---|---:|---:|---:|
| 6.0.1 | 8,24 | 89,1 % | 86,1 % |
| 7.0.0 | 5,80 | 89,1 % | 86,1 % |

Es un 30 % menos, y el texto que devuelve es idéntico en las 20 hojas.

## Decisión

1. `tesseract.js` pasa de 6.0.1 a **7.0.0**, y `tesseract.js-core` de 6.1.2 a **7.0.0**. La API que usa el motor no cambia:
   entre las dos versiones solo difiere el archivo que elige la compilación.
2. `assets.lock.json` fija el worker y **seis** compilaciones: las cuatro de antes y las dos «relaxed SIMD», una para reconocer
   y otra para la orientación.
3. Los modelos de idioma no cambian.

## Consecuencias

- La mejora vale para la conversión y para la anonimización de escaneos.
- El instalador crece unos 8 MB sin comprimir.
- En procesadores distintos, «relaxed SIMD» admite diferencias mínimas en el último decimal. El OCR ya variaba un poco
  entre plataformas y ningún umbral depende de ese decimal.
- La auditoría de licencias se repitió: el worker trae los mismos nueve paquetes.

## Descartado

- **Leer solo en español**: tarda un 34 % menos, pero en la peor hoja perdió un 8,5 % del texto. El idioma sigue siendo un
  ajuste del usuario.
- **No repasar las líneas en negativo** (letras blancas sobre fondo oscuro): ahorra un 10 % y pierde los encabezados de
  tabla pintados.
