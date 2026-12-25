<!-- CONTEXT: scope=adr | dependencias=adr/ADR-075-Fechas-En-Texto-Y-Tramos-De-Identificadores.md,adr/ADR-092-La-Caratula-Es-Un-Patron-No-Un-Caso-De-Modelo.md,adr/ADR-096-Los-Patrones-Cubren-Como-Se-Escribe-El-Dato.md,adr/ADR-220-Un-Formato-Se-Arma-Con-Piezas-Y-Se-Recorre-En-Tiempo-Lineal.md,core/Regex_Engine.md,roadmap/rendimiento/Propuestas_Conversor_Y_Deteccion_2026-12-23.md | audiencia=humanos+IA | fase=1.3.2 -->

# ADR-275 — Montos y leyes no son datos, y más formas de escribir uno

- **Estado**: Aceptado.
- **Fecha**: 2026-12-25.
- **Alcance**: `regex-engine`, y los ejemplos de la pantalla de formatos. No cambia tipos ni eventos.
- **Cubre**: D4 y D5 de las [propuestas](../roadmap/rendimiento/Propuestas_Conversor_Y_Deteccion_2026-12-23.md).

## Contexto

Los patrones tapan de entrada cosas que no son datos («$ 12.345.678,50» como DNI, «LEY 123» como patente) y dejan a la vista datos escritos
de una forma común («DNI 12 345 678», «Tel. (011) 4567-8901», «T° 45 F° 123», «GOMEZ ANA C/»).

## Decisión

### 1. Una guarda de contexto para dos formatos base

Corre después de la guarda de corrida (ADR-075) y mira el texto pegado al match. Solo alcanza a `dni-ar` y `plate-vieja-ar` del catálogo:
un formato que armó el usuario es una decisión suya.

- **`dni-ar` es un monto** si antes hay un signo de moneda (`$`, `US$`, `U$S`, `€`, `ARS`, `USD`), o si después hay una coma con uno o dos
  dígitos, o la palabra «pesos», «dólares» (con o sin tilde) o «euros». La moneda delante gana siempre. Lo de después no cuenta si delante dice `DNI`,
  `D.N.I.`, `documento`, `LE` o `LC`.
- **`plate-vieja-ar` es una cita** si sus letras son una abreviatura de norma o de escrito: `LEY`, `ART`, `LCT`, `LRT`, `DEC`, `DTO`, `RES`,
  `INC`, `CAP`, `CCC`, `CPC`, `CPP`, `EXP`, `PAG`, `NRO`, `TEL`, `INT`. No se descarta si en los 30 caracteres de antes dice «dominio»,
  «patente» o «chapa».

Las definiciones equivalentes de ADR-220 §4 no cambian: la guarda no es parte del patrón.

### 2. Más formas en los formatos que ya existen

| Formato | Suma |
|---|---|
| `cuit-ar` | `20-12.345.678-6` y espacios en lugar de guiones. El dígito verificador sigue mandando |
| `date-ar` | `05.03.2021`: con puntos, solo con año de cuatro dígitos que empieza en 19 o 20 |
| `date-textual-ar` | `1ro de marzo de 2021`, `14 días del mes de julio de 2022`, `14 de julio del año 2022` |
| `license-ar` | `Matrícula N° 12345`, `Mat. 12345`, `MP N° 12345`, `T° 45 F° 123`, `Tomo 45, Folio 123` |
| `caratula-ar` | Apellido de hasta tres palabras, «y otro» antes de `c/`, y mayúsculas después de un rótulo |

### 3. Tres formatos nuevos

Los cinco formatos de pura forma no pueden pedir contexto sin dejar de ser editables. Por eso van aparte, de clase `control`:

- **`dni-label-ar`**, «DNI con rótulo»: acepta espacios entre los grupos, solo después de `DNI`, `D.N.I.`, `documento`, `LE` o `LC`.
- **`phone-paren-ar`**, «Teléfono con paréntesis».
- **`caratula-mayusculas-ar`**, «Carátula en mayúsculas»: apellido y nombres sin coma, justo antes de `c/` o `s/`. Pide que un nombre esté
  en el léxico y que ninguna palabra sea de una organización (`BANCO`, `PROVINCIA`, `SA`…).

Aparecen prendidos y se pueden apagar, como los demás.

### 4. Qué no cambia de ADR-092

Sin `c/` ni `s/` detrás se toma **un solo nombre de pila**. Admitir más vuelve a tragarse la palabra siguiente («Echeverria, Marta Date»). El
resto del nombre lo completa el modelo.

### 5. La guarda de corrida mira solo hacia la derecha

En `dni-label-ar`, `phone-paren-ar` y `license-ar`, porque lo que tienen pegado a la izquierda es su propio rótulo («Tel.(011)…»,
«DNI Nº12 345 678»).

## Alternativas consideradas

| Alternativa | Por qué no |
|---|---|
| Pedir siempre la palabra «DNI» | Dejaría a la vista los documentos en tablas y listas |
| Aceptar «12 345 678» sin rótulo | Cualquier columna de números sería un DNI |
| Meter el contexto en `dni-ar` | Dejaría de ser editable en el generador |

## Consecuencias

- Una patente vieja que empiece justo con una de esas abreviaturas y no diga «dominio», «patente» ni «chapa» cerca queda a la vista.
- «T° 45 F° 123» también puede ser un asiento de registro. Se tapa igual: identifica a alguien.
- Todos los espacios dentro de un patrón tienen tope, para que el costo no crezca con el texto.

## Validación

Los casos 58 a 61 de `Regex_Engine.md` §13 y el corpus de `tests/quality/suggestions`.
