<!-- CONTEXT: scope=roadmap-indice | dependencias=roadmap/rendimiento/Optimizacion_De_Rendimiento.md,roadmap/memoria/Optimizacion_De_Memoria_Plan.md,tests/perf/README.md | audiencia=humanos+IA | fase=11 -->

# Mediciones

Informes de medición y de resultados de las campañas de rendimiento y
memoria, agrupados por el motor que se midió. Los planes, *handoffs* y
revisiones de cada campaña quedan en `docs/roadmap/`, junto a los demás
documentos de trabajo. Los arneses que producen estos números están en
`tests/perf/`; cómo correrlos, en [`tests/perf/README.md`](../../../tests/perf/README.md).

| Carpeta | Qué contiene |
|---|---|
| [`ocr/`](./ocr) | `ocr-engine`: reconocedores y pool, OSD compartido, márgenes, `ImageData` en el worker, reproducibilidad entre plataformas |
| [`ner/`](./ner) | `ner-engine`: hilos de ONNX, empaquetado del modelo, perfilado interno, precarga durante el OCR, liberación del modelo, altura de las direcciones |
| [`regex/`](./regex) | `regex-engine`: patrón de email |
| [`grouping/`](./grouping) | `grouping-engine`: búsqueda difusa |
| [`transversal/`](./transversal) | La app entera o varios motores a la vez: memoria del renderer, base caliente, ciclos y documentos reales, PDFs pesados hasta el export, tiempo fuera del OCR, comparativa del banco Windows |

## Índice

| Motor | Informe | Tema |
|---|---|---|
| Transversal | [Memoria de las pestañas de Anonly 1.3](./transversal/Memoria_Pestanas_2026-12-20.md) | Hasta 20 documentos, suspensión de vistas, OCR y cierre |
| OCR | [`Reconocedores_OCR_Medicion.md`](./ocr/Reconocedores_OCR_Medicion.md) | Reconocedores OCR LSTM, macOS y Windows nativo |
| OCR | [`Emails_DPI_Nativo_2026-10-07.md`](./ocr/Emails_DPI_Nativo_2026-10-07.md) | Emails en escaneos de 200 y 150 dpi nativos: línea de base (M-E1) |
| OCR | [`OCR_Entre_Plataformas_Medicion.md`](./ocr/OCR_Entre_Plataformas_Medicion.md) | El OCR de un escaneo cambia con la plataforma |
| OCR | [`T5_OSD_Compartido_Resultados.md`](./ocr/T5_OSD_Compartido_Resultados.md) | T-5, OSD compartido: implementación y medición |
| OCR | [`T5_OSD_Compartido_Resultados_Adelanto.md`](./ocr/T5_OSD_Compartido_Resultados_Adelanto.md) | T-5 con una página de adelanto |
| OCR | [`T5_OSD_Compartido_Resultados_Separados.md`](./ocr/T5_OSD_Compartido_Resultados_Separados.md) | T-5, resultados separados A/B/C |
| OCR | [`ImageData_Perfilado_Resultados.md`](./ocr/ImageData_Perfilado_Resultados.md) | `ImageData` en el worker de OCR |
| OCR | [`Margenes_Menos_Pixeles_Resultados.md`](./ocr/Margenes_Menos_Pixeles_Resultados.md) | Márgenes: tinta residual y su caja (M-1, M-2, M-1b) |
| OCR | [`Margenes_Menos_Pixeles_Medicion_I1.md`](./ocr/Margenes_Menos_Pixeles_Medicion_I1.md) | Márgenes I-1: A/B real |
| OCR | [`Margenes_Menos_Pixeles_Medicion_I2.md`](./ocr/Margenes_Menos_Pixeles_Medicion_I2.md) | Márgenes I-2: recorte vertical de franjas |
| OCR | [`ADR190_DPI_2026-09-27.md`](./ocr/ADR190_DPI_2026-09-27.md) | ADR-190 §7: OCR a DPI nativo frente a 300 forzado (150/200/250/300) |
| OCR | [`ADR190_OSD_Escala_2026-09-28.md`](./ocr/ADR190_OSD_Escala_2026-09-28.md) | ADR-190: tamaño de la imagen del OSD |
| OCR | [`ADR190_OSD_Recuperacion_2026-09-28.md`](./ocr/ADR190_OSD_Recuperacion_2026-09-28.md) | ADR-190: recuperación con OSD sin veredicto |
| OCR | [`DPI_Descendente_Fase1_Windows_2026-10-01.md`](./ocr/DPI_Descendente_Fase1_Windows_2026-10-01.md) | DPI descendente (300/250/200/150): ningún brazo pasa; se pierden emails al bajar |
| OCR | [`Regiones_Pequenas_2026-10-05.md`](./ocr/Regiones_Pequenas_2026-10-05.md) | Admisión, calidad y 12 series de costo; caracterización limitada y arnés aprobados por Sol 6.1; investigación posterior sin adopción del umbral de 25 pt |
| OCR | [`Regiones_Pequenas_25pt_2026-10-05.md`](./ocr/Regiones_Pequenas_25pt_2026-10-05.md) | ADR-202: evidencia/arnés aprobados; mixed recuperado, H2 refutada; candidato no adoptado, costo no medido |
| OCR | [`Veredicto_De_Orientacion_Equivocado_2026-10-09.md`](./ocr/Veredicto_De_Orientacion_Equivocado_2026-10-09.md) | M-O1/M-O2: orientación equivocada forzada, recuperación de renglón escaso, ruido, márgenes y páginas reales |
| OCR | [`Costo_De_Verificar_Cuatro_Angulos_2026-10-09.md`](./ocr/Costo_De_Verificar_Cuatro_Angulos_2026-10-09.md) | M-O3: 30/30 válidas, provisionales; peor caso de cuatro ángulos, 3,4–4,4 veces el tiempo; decisión posterior: RC incorporado y SV/CP pendiente de desarrollo |
| OCR | [`Costo_RC_Aislado_2026-10-10.md`](./ocr/Costo_RC_Aislado_2026-10-10.md) | RC experimental y adoptado: campañas separadas 12/12 válidas, provisionales; costo implementado confirmado, cerca de un segundo adicional en R1 y diecinueve con diez hojas de ruido; frecuencia real desconocida |
| NER | [`Altura_De_Direcciones_2026-10-07.md`](./ner/Altura_De_Direcciones_2026-10-07.md) | ADR-212: la altura de las direcciones, regla por contexto contra «tapar siempre» (M-D1) |
| NER | [`Direcciones_Con_Palabra_Clave_2026-10-08.md`](./ner/Direcciones_Con_Palabra_Clave_2026-10-08.md) | ADR-217: línea de base M-D2 y después M-D3 provisional; de 41 a 4 páginas con núcleo a la vista |
| NER | [`Hilos_NER_Medicion.md`](./ner/Hilos_NER_Medicion.md) | Hilos de ONNX, macOS y Windows nativo |
| NER | [`Empaquetado_NER_Medicion.md`](./ner/Empaquetado_NER_Medicion.md) | Empaquetado del modelo |
| NER | [`Perfilado_NER_Interno_Medicion.md`](./ner/Perfilado_NER_Interno_Medicion.md) | Perfilado interno A1/B/A2 |
| NER | [`Precalentamiento_NER_Durante_OCR_Medicion.md`](./ner/Precalentamiento_NER_Durante_OCR_Medicion.md) | Precarga del modelo durante el OCR |
| NER | [`Verificacion_Liberacion_NER_Medicion.md`](./ner/Verificacion_Liberacion_NER_Medicion.md) | Verificación de ADR-166 |
| NER | [`AB_Intercalado_Medicion.md`](./ner/AB_Intercalado_Medicion.md) | T-8: A/B intercalado sobre la baja del modelo |
| Regex | [`Patron_Email_Regex_Medicion.md`](./regex/Patron_Email_Regex_Medicion.md) | Patrón de email, macOS y Windows |
| Grouping | [`Agrupacion_Difusa_Medicion.md`](./grouping/Agrupacion_Difusa_Medicion.md) | Búsqueda difusa, macOS y Windows |
| Transversal | [`Atribucion_Recursos_Renderer_Medicion.md`](./transversal/Atribucion_Recursos_Renderer_Medicion.md) | Recursos del renderer |
| Transversal | [`Perfilado_Base_Caliente_Medicion.md`](./transversal/Perfilado_Base_Caliente_Medicion.md) | T-7: de qué está hecha la base caliente |
| Transversal | [`Ciclos_Y_Documentos_Reales_Medicion.md`](./transversal/Ciclos_Y_Documentos_Reales_Medicion.md) | T-9 a T-13: fuga, documentos reales, WASM, configuración de NER, tiempos |
| Transversal | [`PDFs_Pesados_Y_Exportacion_Medicion.md`](./transversal/PDFs_Pesados_Y_Exportacion_Medicion.md) | PDFs pesados hasta el archivo exportado |
| Transversal | [`Perfilado_Tiempo_Fuera_OCR_Medicion_M0_M1.md`](./transversal/Perfilado_Tiempo_Fuera_OCR_Medicion_M0_M1.md) | Tiempo fuera del OCR, M-0 a M-3 |
| Transversal | [`Banco_Windows_Comparativa_Medicion.md`](./transversal/Banco_Windows_Comparativa_Medicion.md) | El hardening contra la 0.9.2, y Windows contra el M1 |
| Transversal | [`Validar_Muestra_Costo_Lectura_2026-10-10.md`](./transversal/Validar_Muestra_Costo_Lectura_2026-10-10.md) | M-V1 con RC: 36/36 registrados y auditados; 30 flujos exitosos y seis lecturas parciales de R4; aproximación por reimportación; antecedente histórico, función retirada del roadmap el 2026-10-11 |
| Transversal | [`Memoria_Final_Confianza_2026-10-11.md`](./transversal/Memoria_Final_Confianza_2026-10-11.md) | Producto final del PR #63: nueve pares válidos, P1 máximo 1606,3 MB y P2 máximo 2820,1 MB; cumplen ADR-192 |
| Transversal | [`Conversor_2026-12-23.md`](./transversal/Conversor_2026-12-23.md) | Qué se hizo para que pasar un escaneo a Word sea más rápido y use menos memoria, y qué se probó y no quedó |
| Transversal | [`Conversor_Base_Mac_8GB_2026-12-23.md`](./transversal/Conversor_Base_Mac_8GB_2026-12-23.md) | El punto de partida para optimizar el conversor en una Mac de 8 GB |
| Transversal | [`Anonimizacion_1.3_Contra_1.2_2026-12-24.md`](./transversal/Anonimizacion_1.3_Contra_1.2_2026-12-24.md) | Anonimizar escaneos con la 1.3 y con la 1.2: datos, tiempo y memoria; escaneos con un sello encima y tablas de costado |
