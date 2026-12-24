<!-- CONTEXT: scope=adr | dependencias=adr/ADR-140-Una-Pagina-Rotada-Bloquea-El-Documento.md,adr/ADR-141-La-Geometria-Se-Entrega-En-La-Pagina-Que-Se-Ve.md,adr/ADR-148-Un-Export-Se-Verifica-Leyendo-El-PDF-Exportado.md | audiencia=humanos+IA | fase=1.3 -->

# ADR-271: Una página girada con texto se anonimiza

- Estado: Aceptado por el mantenedor el 2026-12-24
- Fecha: 2026-12-24
- Alcance: `pdf-engine`, `apps/react-client`, `Contracts.md` §4
- Relacionados: [ADR-140](ADR-140-Una-Pagina-Rotada-Bloquea-El-Documento.md) (retira su rechazo),
  [ADR-141](ADR-141-La-Geometria-Se-Entrega-En-La-Pagina-Que-Se-Ve.md),
  [ADR-148](ADR-148-Un-Export-Se-Verifica-Leyendo-El-PDF-Exportado.md)

## Contexto

ADR-140 rechaza el documento entero si una página tiene `/Rotate` y texto escrito, porque las posiciones salían mal. ADR-141 las
corrigió, y dejó el rechazo puesto hasta verificar el PDF exportado. Esa verificación nunca se hizo, así que un documento con una sola
hoja girada seguía sin poder abrirse.

## Decisión

1. **Se retira el rechazo para 90°, 180° y 270°.** `parsePage` lee esas páginas como cualquier otra. No hay otros ángulos: `/Rotate` solo
   admite múltiplos de 90.
2. `PDF_PAGE_ROTATED` queda en `EngineErrorCode` para no romper el contrato, pero **ya no se emite**. Salen `PdfPageRotatedError` y su
   mensaje en la interfaz.
3. Un escaneo girado con un sello encima sigue ADR-270, como si no estuviera girado.

## Verificación

`tests/e2e/export-verification.spec.ts` abre el documento, tapa los datos, exporta y lee el PDF final con otro OCR (ADR-148). Para cada
ángulo prueba tres casos: texto que queda de costado, texto que `/Rotate` endereza (como lo escribe un escáner) y un escaneo. Los nueve
tapan los datos y conservan el texto vecino.

## Consecuencias

- Un documento con hojas giradas se abre, se revisa y se exporta.
- ADR-148 pedía un rechazo explícito en esta fila mientras existiera el bloqueo: ahora pide un export alineado.
