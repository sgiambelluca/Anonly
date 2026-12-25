import {
  EngineEvents,
  EntityType,
  FORMAT_MAX_CONTEXT,
  FORMAT_MAX_PIECES,
  FORMAT_MAX_REPEAT,
  FORMAT_MAX_TEXT,
  FORMAT_MAX_VARIANTS,
  type EngineContext,
  type EntityFound,
  type FormatDefinition,
  type FormatIssueCode,
  type FormatPiece,
  type FormatValidationContext,
  type Page,
  type Word,
} from "@anonly/shared";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

import { normalizeEmailReadWithQ, scanEmailReadWithQ } from "../email-q-scanner.js";
import { scanEmailDefault } from "../email-scanner.js";
import { compareFormat } from "../formats/format-compare.js";
import { testFormat, validateFormat } from "../formats/format-validation.js";
import { BASE_CATALOG, getCatalog } from "../patterns/catalog.js";
import { DEFAULT_PATTERNS_AR } from "../patterns/default-ar.js";
import { RegexEngine } from "../regex.engine.js";

import {
  addressValuesOf,
  CBU_TYPE,
  createDetectionContext,
  createEngineContext,
  digits,
  fixedText,
  formatIdOf,
  LEGAJO_TYPE,
  letters,
  makeDocument,
  makeFormat,
  makeHiddenLayerPage,
  optionalOf,
  separator,
  makeEmptyPage,
  makePage,
  makePageFromWords,
  makeSinglePageDocument,
  makeSourcedPage,
  makeWord,
  processPage,
  userFormatOccurrences,
} from "./fixtures/test-helpers.js";

async function firstOccurrence(
  engine: RegexEngine,
  ctx: EngineContext,
  tokens: ReadonlyArray<string>,
): Promise<EntityFound["occurrence"] | undefined> {
  const busEmitSpy = vi.spyOn(ctx.bus, "emit");
  // Vitest 4 reuses an existing mock, including its earlier calls.
  busEmitSpy.mockClear();
  const document = makeSinglePageDocument(`doc-${Math.random()}`, tokens);
  await engine.process({ document }, ctx);
  const call = busEmitSpy.mock.calls.find(([, event]) => event === EngineEvents.ENTITY_FOUND);
  return (call?.[2] as EntityFound | undefined)?.occurrence;
}

/*
 * Variante de `firstOccurrence` para texto rotado (ADR-066 §6): los helpers
 * compartidos arman words horizontales, y acá hace falta fijar `rotation` por
 * palabra. Las cajas son verticales (alto por texto, ancho por cuerpo), como
 * las que produce `pdf-engine` para un run a 90°.
 */
async function firstOccurrenceOfRotatedPage(
  engine: RegexEngine,
  ctx: EngineContext,
  tokens: ReadonlyArray<{ readonly text: string; readonly rotation?: 90 | 180 | 270 }>,
): Promise<EntityFound["occurrence"] | undefined> {
  let y = 100;
  const words: Word[] = tokens.map(({ text, rotation }) => {
    const height = Math.max(text.length * 6, 1);
    const word: Word = {
      text,
      bbox: { x: 30, y, width: 8, height, ...(rotation !== undefined ? { rotation } : {}) },
      pageIndex: 0,
      confidence: 1.0,
      source: "pdf",
    };
    y += height + 10;
    return word;
  });
  const page: Page = {
    index: 0,
    width: 595,
    height: 842,
    words,
    text: words.map((w) => w.text).join(" "),
    requiresOCR: false,
    ocrCompleted: false,
  };

  const busEmitSpy = vi.spyOn(ctx.bus, "emit");
  busEmitSpy.mockClear();
  await engine.process({ document: makeDocument(`doc-${Math.random()}`, [page]) }, ctx);
  const call = busEmitSpy.mock.calls.find(([, event]) => event === EngineEvents.ENTITY_FOUND);
  return (call?.[2] as EntityFound | undefined)?.occurrence;
}

describe("RegexEngine — unit tests", () => {
  let engine: RegexEngine;
  let ctx: EngineContext;

  beforeEach(async () => {
    engine = new RegexEngine();
    ctx = createEngineContext();
    await engine.init(ctx);
  });

  afterEach(async () => {
    if (!engine["disposed"]) {
      await engine.dispose();
    }
  });

  describe("DEFAULT_PATTERNS_AR — contrato de datos", () => {
    it("contiene exactamente los 18 patrones default de Regex_Engine.md (ADR-096, ADR-217, ADR-275)", () => {
      const ids = DEFAULT_PATTERNS_AR.map((p) => p.id).sort();
      expect(ids).toEqual(
        [
          "address-keyword-ar",
          "caratula-ar",
          "caratula-mayusculas-ar",
          "credit-card",
          "cuit-ar",
          "date-ar",
          "date-textual-ar",
          "dni-ar",
          "dni-label-ar",
          "email",
          "iban",
          "license-ar",
          "phone-landline-ar",
          "phone-mobile-ar",
          "phone-paren-ar",
          "plate-mercosur-ar",
          "plate-mercosur-moto-ar",
          "plate-vieja-ar",
        ].sort(),
      );
    });

    it("maskFormat por tipo coincide con ADR-012 (Plate: ADR-029, ambas variantes)", () => {
      const byId = new Map(DEFAULT_PATTERNS_AR.map((p) => [p.id, p.maskFormat]));
      expect(byId.get("dni-ar")).toBe("XX.XXX.XXX");
      expect(byId.get("cuit-ar")).toBe("XX-XXXXXXXX-X");
      expect(byId.get("phone-mobile-ar")).toBe("+XX XXX XXX-XXXX");
      expect(byId.get("phone-landline-ar")).toBe("+XX XXX XXX-XXXX");
      expect(byId.get("email")).toBe("xxxx@xxxx.xx");
      expect(byId.get("iban")).toBe("XX00 XXXX XXXX XXXX XXXX");
      expect(byId.get("credit-card")).toBe("XXXX XXXX XXXX XXXX");
      expect(byId.get("date-ar")).toBe("XX/XX/XXXX");
      expect(byId.get("date-textual-ar")).toBe("XX/XX/XXXX");
      expect(byId.get("license-ar")).toBe("XX-XXXX-XX");
      // ADR-029 §2 / ADR-096 §2: cada variante de patente lleva su propio
      // maskFormat, fiel a su forma real — incluida la de motovehículo.
      expect(byId.get("plate-vieja-ar")).toBe("XXX XXX");
      expect(byId.get("plate-mercosur-ar")).toBe("XX XXX XX");
      expect(byId.get("plate-mercosur-moto-ar")).toBe("X XXX XXX");
      // ADR-012: la fila Address; ADR-217 §4.
      expect(byId.get("address-keyword-ar")).toBe("XXXXXX XXX");
    });
  });

  describe("DNI (caso 3, §14: exacto)", () => {
    it("DNI with and without dots normalizes to same", async () => {
      const document = makeSinglePageDocument("doc-dni-dots", ["34.567.891", "34567891"]);
      const busEmitSpy = vi.spyOn(ctx.bus, "emit");
      const output = await engine.process({ document }, ctx);

      expect(output.occurrenceCount).toBe(2);
      const calls = busEmitSpy.mock.calls.filter(
        ([, event]) => event === EngineEvents.ENTITY_FOUND,
      );
      const values = calls.map((c) => (c[2] as EntityFound).occurrence.normalizedValue);
      expect(values).toEqual(["34567891", "34567891"]);
      for (const c of calls) {
        expect((c[2] as EntityFound).occurrence.entityType).toBe(EntityType.DNI);
      }
    });
  });

  describe("CUIT", () => {
    it("valid CUIT matches and passes checksum", async () => {
      const occurrence = await firstOccurrence(engine, ctx, ["CUIT", "20-34567891-4"]);
      expect(occurrence?.entityType).toBe(EntityType.CUIT);
      expect(occurrence?.normalizedValue).toBe("20345678914");
      expect(occurrence?.value).toBe("20-34567891-4");
    });

    it("CUIT without dashes also matches", async () => {
      const occurrence = await firstOccurrence(engine, ctx, ["20345678914"]);
      expect(occurrence?.entityType).toBe(EntityType.CUIT);
      expect(occurrence?.normalizedValue).toBe("20345678914");
    });

    it("CUIT inválido con guiones deja expuesto un match de Phone más largo (overlap, caso 10)", async () => {
      // Comportamiento emergente correcto, no un bug: al fallar el checksum
      // del CUIT (dígito verificador 3 en vez de 4), ese match se descarta
      // (caso 4). Los guiones "20-34567891-3" también calzan con la forma
      // \d{2}-\d{4}\d{4} de phone-mobile-ar ("20-3456" + "7891", 11
      // caracteres, con \b real antes de "20" y después de "7891" — antes de
      // el guión final), que es MÁS LARGO que el DNI de 8 dígitos embebido
      // ("34567891") y gana la resolución de overlaps. edge.test.ts usa la
      // variante SIN guiones para aislar el caso 4 puro (0 ocurrencias, sin
      // ningún competidor \b-anclado posible).
      const occurrence = await firstOccurrence(engine, ctx, ["20-34567891-3"]);
      expect(occurrence?.entityType).toBe(EntityType.Phone);
      expect(occurrence?.value).toBe("20-34567891");
    });
  });

  describe("Phone", () => {
    it("AR mobile phone with +54 prefix matches", async () => {
      const occurrence = await firstOccurrence(engine, ctx, ["+54", "11", "1234-5678"]);
      expect(occurrence?.entityType).toBe(EntityType.Phone);
      expect(occurrence?.normalizedValue).toBe("541112345678");
    });

    it("AR landline phone matches", async () => {
      const occurrence = await firstOccurrence(engine, ctx, ["011", "41234567"]);
      expect(occurrence?.entityType).toBe(EntityType.Phone);
      expect(occurrence?.normalizedValue).toBe("01141234567");
    });
  });

  // ADR-093: la característica telefónica argentina no siempre tiene dos
  // dígitos — lo invariante es que característica + abonado suman 10.
  describe("Phone móvil — característica de 2/3/4 dígitos (ADR-093)", () => {
    // Los cinco ejemplos literales de ADR-093 §1 Contexto: uno detectado ya
    // antes de este ADR (CABA, característica de 2) y cuatro que "NO
    // DETECTA" con el patrón viejo — cada uno con y sin el prefijo "+54".
    const casos: ReadonlyArray<{
      readonly ciudad: string;
      readonly sinPrefijo: string;
      readonly normalizedSinPrefijo: string;
      readonly normalizedConPrefijo: string;
    }> = [
      {
        ciudad: "CABA (característica de 2)",
        sinPrefijo: "11 4567-8900",
        normalizedSinPrefijo: "1145678900",
        normalizedConPrefijo: "541145678900",
      },
      {
        ciudad: "La Plata (característica de 3)",
        sinPrefijo: "221 456-7890",
        normalizedSinPrefijo: "2214567890",
        normalizedConPrefijo: "542214567890",
      },
      {
        ciudad: "Rosario (característica de 3)",
        sinPrefijo: "341 456-7890",
        normalizedSinPrefijo: "3414567890",
        normalizedConPrefijo: "543414567890",
      },
      {
        ciudad: "Córdoba (característica de 3)",
        sinPrefijo: "351 456-7890",
        normalizedSinPrefijo: "3514567890",
        normalizedConPrefijo: "543514567890",
      },
      {
        ciudad: "Santa Rosa (característica de 4)",
        sinPrefijo: "2954 12-3456",
        normalizedSinPrefijo: "2954123456",
        normalizedConPrefijo: "542954123456",
      },
    ];

    it.each(casos)(
      "$ciudad — sin prefijo de país",
      async ({ sinPrefijo, normalizedSinPrefijo }) => {
        const document = makeSinglePageDocument(`doc-caract-${sinPrefijo}`, sinPrefijo.split(" "));
        const busEmitSpy = vi.spyOn(ctx.bus, "emit");
        await engine.process({ document }, ctx);
        const call = busEmitSpy.mock.calls.find(([, event]) => event === EngineEvents.ENTITY_FOUND);
        const occurrence = (call?.[2] as EntityFound | undefined)?.occurrence;
        expect(occurrence?.entityType, sinPrefijo).toBe(EntityType.Phone);
        expect(occurrence?.normalizedValue, sinPrefijo).toBe(normalizedSinPrefijo);
      },
    );

    it.each(casos)("$ciudad — con prefijo +54", async ({ sinPrefijo, normalizedConPrefijo }) => {
      const tokens = [`+54`, ...sinPrefijo.split(" ")];
      const document = makeSinglePageDocument(`doc-caract-prefijo-${sinPrefijo}`, tokens);
      const busEmitSpy = vi.spyOn(ctx.bus, "emit");
      await engine.process({ document }, ctx);
      const call = busEmitSpy.mock.calls.find(([, event]) => event === EngineEvents.ENTITY_FOUND);
      const occurrence = (call?.[2] as EntityFound | undefined)?.occurrence;
      expect(occurrence?.entityType, sinPrefijo).toBe(EntityType.Phone);
      expect(occurrence?.normalizedValue, sinPrefijo).toBe(normalizedConPrefijo);
    });

    // ADR-093 §1: el `9` opcional del formato de móvil internacional.
    it('"+54 9 11 4567-8900" matches (formato de móvil internacional)', async () => {
      const occurrence = await firstOccurrence(engine, ctx, ["+54", "9", "11", "4567-8900"]);
      expect(occurrence?.entityType).toBe(EntityType.Phone);
      expect(occurrence?.normalizedValue).toBe("5491145678900");
    });

    // No-regresión: `phone-landline-ar` no se toca (ADR-093 §3) y sigue
    // tomando el formato nacional con "0" inicial. La nueva alternancia de
    // tres ramas de phone-mobile-ar no puede matchear "0221-4567890" (ningún
    // agrupamiento de 10 dígitos se alinea con los `\b` reales del string,
    // que solo existen antes de "0221", a los dos lados del guion y al
    // final) — si esto cambiara, el teléfono se contaría dos veces.
    it('"0221-4567890" sigue siendo tomado por phone-landline-ar, sin cambios', async () => {
      const document = makeSinglePageDocument("doc-landline-no-regression", ["0221-4567890"]);
      const busEmitSpy = vi.spyOn(ctx.bus, "emit");
      const output = await engine.process({ document }, ctx);

      expect(output.occurrenceCount).toBe(1);
      const phoneOccurrences = busEmitSpy.mock.calls
        .filter(([, event]) => event === EngineEvents.ENTITY_FOUND)
        .map(([, , payload]) => (payload as EntityFound).occurrence)
        .filter((o) => o.entityType === EntityType.Phone);
      expect(phoneOccurrences).toHaveLength(1);
      expect(phoneOccurrences[0]?.value).toBe("0221-4567890");
      expect(phoneOccurrences[0]?.normalizedValue).toBe("02214567890");
    });

    // ADR-093 §2: el falso positivo del CUIT es preexistente (v1.6.1/v1.6.2)
    // y este ADR no lo toca — mismo valor, mismo mecanismo (checksum del
    // CUIT falla, y "20-12345678" gana la resolución de overlaps por ser más
    // largo que el DNI de 8 dígitos embebido). Se afirma acá, con la
    // alternancia nueva ya en juego, para que quede registrado que el cambio
    // no lo introdujo ni lo movió.
    it('"CUIT 20-12345678-9" sigue produciendo el mismo falso positivo, sin cambios (ADR-093 §2)', async () => {
      const occurrence = await firstOccurrence(engine, ctx, ["CUIT", "20-12345678-9"]);
      expect(occurrence?.entityType).toBe(EntityType.Phone);
      expect(occurrence?.value).toBe("20-12345678");
      expect(occurrence?.normalizedValue).toBe("2012345678");
    });

    // ADR-093 §1, tabla de medición: las ocho trampas contra las que se midió
    // el patrón enumerado (7 de ellas no deben emitir Phone; la octava es el
    // CUIT de arriba, que sí emite y está documentada aparte). Ninguna suma
    // exactamente 10 dígitos en una corrida contigua de dígitos/separadores
    // `[\s-]`, que es justo lo que la alternancia de tres ramas exige.
    describe("las ocho trampas medidas — siete que no deben emitir Phone", () => {
      const trampas: ReadonlyArray<{ readonly nombre: string; readonly tokens: string[] }> = [
        {
          nombre: "expediente (PP-13-00-000000-24/00, ADR-075 §2)",
          tokens: ["PP-13-00-000000-24/00"],
        },
        { nombre: "DNI con puntos", tokens: ["DNI", "34.567.891"] },
        {
          nombre: "tarjeta (tres grupos de 4, ADR-093 §1)",
          tokens: ["4532", "1234", "5678"],
        },
        { nombre: "fecha con barras", tokens: ["Fecha", "07/07/2026"] },
        {
          nombre: "IBAN (tres grupos de 4, ADR-093 §1)",
          tokens: ["1234", "5678", "9012"],
        },
        {
          nombre: "paginación, con palabra que corta la corrida",
          tokens: ["Página", "4567", "de", "8901"],
        },
        {
          nombre: "dos números sueltos adyacentes (ADR-093 §1)",
          tokens: ["expediente", "1234", "5678"],
        },
      ];

      it.each(trampas)("$nombre no emite Phone", async ({ tokens }) => {
        const document = makeSinglePageDocument(`doc-trampa-${tokens.join("-")}`, tokens);
        const busEmitSpy = vi.spyOn(ctx.bus, "emit");
        await engine.process({ document }, ctx);
        const phoneOccurrences = busEmitSpy.mock.calls
          .filter(([, event]) => event === EngineEvents.ENTITY_FOUND)
          .map(([, , payload]) => (payload as EntityFound).occurrence)
          .filter((o) => o.entityType === EntityType.Phone);
        expect(phoneOccurrences, tokens.join(" ")).toHaveLength(0);
      });
    });
  });

  // ADR-096 §4: el abonado se escribe partido, y el patrón de antes exigía
  // un solo bloque de dígitos. Apareció solo, en la corrida del evaluador.
  describe("Phone fijo — separador partido en el abonado (ADR-096 §4)", () => {
    it('"011 4567-8902" emite Phone', async () => {
      const occurrence = await firstOccurrence(engine, ctx, ["011", "4567-8902"]);
      expect(occurrence?.entityType).toBe(EntityType.Phone);
      expect(occurrence?.normalizedValue).toBe("01145678902");
    });

    // No-regresión: la forma que ya funcionaba sigue funcionando.
    it('"0221-4567890" sigue emitiendo Phone (no regresión)', async () => {
      const occurrence = await firstOccurrence(engine, ctx, ["0221-4567890"]);
      expect(occurrence?.entityType).toBe(EntityType.Phone);
      expect(occurrence?.normalizedValue).toBe("02214567890");
    });
  });

  describe("Email", () => {
    it("default email scanner matches reference spans and values", () => {
      const alphabet = "abcXYZ019._%+-@! /\né_";
      let seed = 0x175;
      const generated: string[] = [];
      for (let sample = 0; sample < 160; sample++) {
        seed = (seed * 48271) % 0x7fffffff;
        const length = seed % 96;
        let text = "";
        for (let index = 0; index < length; index++) {
          seed = (seed * 48271) % 0x7fffffff;
          text += alphabet[seed % alphabet.length] ?? "x";
        }
        generated.push(text);
      }

      const corpus = [
        "no address here 1234-5678",
        `${"1-".repeat(1024)}@x.co`,
        "first@middle@last.example.com",
        "user.name+tag%part@example-domain.co.uk",
        "local@domain..com",
        "local@domain.c",
        "local@domain.com1",
        "local@domain.com_",
        "local@domain.com-",
        "local@domain.com.",
        "éuser@example.com end@domain.coé",
        "a@b.co.x@y.de",
        "a@b.co.x.y@z.example",
        "!a@example.com, (b@example.org)!",
        "a@b.aa..cc",
        ...generated,
      ];
      const reference = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g;

      for (const text of corpus) {
        reference.lastIndex = 0;
        const expected: Array<{
          readonly startIndex: number;
          readonly endIndexExclusive: number;
          readonly value: string;
        }> = [];
        let match: RegExpExecArray | null;
        while ((match = reference.exec(text)) !== null) {
          expected.push({
            startIndex: match.index,
            endIndexExclusive: match.index + match[0].length,
            value: match[0],
          });
        }
        const actual = scanEmailDefault(text).map((span) => ({
          ...span,
          value: text.slice(span.startIndex, span.endIndexExclusive),
        }));
        expect(actual, `input length ${text.length}`).toEqual(expected);
      }
    });

    it("valid email matches and normalizes to lowercase", async () => {
      const occurrence = await firstOccurrence(engine, ctx, ["Juan.Perez@Example.COM"]);
      expect(occurrence?.entityType).toBe(EntityType.Email);
      expect(occurrence?.normalizedValue).toBe("juan.perez@example.com");
    });
  });

  describe("IBAN", () => {
    it("valid IBAN (ES91...) matches and passes ISO 13616 checksum", async () => {
      const occurrence = await firstOccurrence(engine, ctx, ["ES9121000418450200051332"]);
      expect(occurrence?.entityType).toBe(EntityType.IBAN);
      expect(occurrence?.normalizedValue).toBe("ES9121000418450200051332");
    });

    // ADR-096 §3: ISO 13616 recomienda imprimir el IBAN en grupos de cuatro
    // separados por espacios — la forma en que aparece en cualquier
    // documento — y el patrón de antes no admitía espacios internos, o sea
    // que detectaba solo la forma que nadie escribe. Ejemplo literal del ADR.
    it("valid IBAN printed with spaces (ISO 13616 grouping) matches", async () => {
      const occurrence = await firstOccurrence(engine, ctx, [
        "ES05",
        "7068",
        "9876",
        "9644",
        "6251",
        "9569",
      ]);
      expect(occurrence?.entityType).toBe(EntityType.IBAN);
      expect(occurrence?.normalizedValue).toBe("ES0570689876964462519569");
    });

    // La red sigue puesta: un IBAN impreso con espacios pero con el dígito
    // verificador incorrecto sigue sin emitir.
    it("IBAN printed with spaces but invalid checksum is discarded", async () => {
      const document = makeSinglePageDocument("doc-iban-spaced-invalid", [
        "ES05",
        "7068",
        "9876",
        "9644",
        "6251",
        "9560",
      ]);
      const output = await engine.process({ document }, ctx);
      expect(output.occurrenceCount).toBe(0);
    });

    it("invalid IBAN checksum is discarded", async () => {
      const document = makeSinglePageDocument("doc-iban-invalid", ["ES9121000418450200051333"]);
      const output = await engine.process({ document }, ctx);
      expect(output.occurrenceCount).toBe(0);
    });
  });

  describe("CreditCard", () => {
    it("valid Luhn credit card matches", async () => {
      const occurrence = await firstOccurrence(engine, ctx, ["4111111111111111"]);
      expect(occurrence?.entityType).toBe(EntityType.CreditCard);
      expect(occurrence?.normalizedValue).toBe("4111111111111111");
    });
  });

  describe("Date", () => {
    it("date with 4-digit year normalizes to DD/MM/YYYY unchanged", async () => {
      const occurrence = await firstOccurrence(engine, ctx, ["15/03/1990"]);
      expect(occurrence?.entityType).toBe(EntityType.Date);
      expect(occurrence?.normalizedValue).toBe("15/03/1990");
    });

    it("date with 2-digit year pivots to 19XX/20XX and pads day/month", async () => {
      const occurrenceOld = await firstOccurrence(engine, ctx, ["5-6-91"]);
      expect(occurrenceOld?.normalizedValue).toBe("05/06/1991");

      const occurrenceNew = await firstOccurrence(engine, ctx, ["5-6-05"]);
      expect(occurrenceNew?.normalizedValue).toBe("05/06/2005");
    });

    it("date with day/month out of range is discarded", async () => {
      const document = makeSinglePageDocument("doc-date-invalid", ["35/13/2020"]);
      const output = await engine.process({ document }, ctx);
      expect(output.occurrenceCount).toBe(0);
    });
  });

  describe("Fechas escritas en texto (ADR-075 §1)", () => {
    it('"Quilmes, 07 de julio de 2026" is detected as a Date', async () => {
      const occurrence = await firstOccurrence(engine, ctx, [
        "Quilmes,",
        "07",
        "de",
        "julio",
        "de",
        "2026",
      ]);
      expect(occurrence?.entityType).toBe(EntityType.Date);
      expect(occurrence?.normalizedValue).toBe("07/07/2026");
    });

    it("textual and numeric dates produce the same normalizedValue", async () => {
      const textual = await firstOccurrence(engine, ctx, ["07", "de", "julio", "de", "2026"]);
      const numeric = await firstOccurrence(engine, ctx, ["7/7/2026"]);
      expect(textual?.normalizedValue).toBe(numeric?.normalizedValue);
    });

    it('ordinal day, "del", "setiembre" and uppercase all match', async () => {
      const ordinalDegree = await firstOccurrence(engine, ctx, ["1º", "de", "julio", "de", "2026"]);
      expect(ordinalDegree?.normalizedValue).toBe("01/07/2026");

      const ordinalMasculine = await firstOccurrence(engine, ctx, [
        "1°",
        "de",
        "julio",
        "de",
        "2026",
      ]);
      expect(ordinalMasculine?.normalizedValue).toBe("01/07/2026");

      const noOrdinal = await firstOccurrence(engine, ctx, ["1", "de", "julio", "de", "2026"]);
      expect(noOrdinal?.normalizedValue).toBe("01/07/2026");

      const del = await firstOccurrence(engine, ctx, ["7", "de", "julio", "del", "2026"]);
      expect(del?.normalizedValue).toBe("07/07/2026");

      const setiembre = await firstOccurrence(engine, ctx, ["7", "de", "setiembre", "de", "2026"]);
      expect(setiembre?.normalizedValue).toBe("07/09/2026");
      const septiembre = await firstOccurrence(engine, ctx, [
        "7",
        "de",
        "septiembre",
        "de",
        "2026",
      ]);
      expect(septiembre?.normalizedValue).toBe("07/09/2026");

      const uppercase = await firstOccurrence(engine, ctx, [
        "QUILMES,",
        "07",
        "DE",
        "JULIO",
        "DE",
        "2026",
      ]);
      expect(uppercase?.entityType).toBe(EntityType.Date);
      expect(uppercase?.normalizedValue).toBe("07/07/2026");
    });
  });

  describe("License", () => {
    it("professional license matches and normalizes", async () => {
      // ADR-096 §1: la cola de un dígito (`-6`) no es una de las once formas
      // medidas, pero estaba acá y en el `maskFormat` desde ADR-012. El
      // patrón la conserva a propósito: sin ella el valor saldría como
      // "MP-12345" y el "-6" quedaría a la vista.
      const occurrence = await firstOccurrence(engine, ctx, ["MP-12345-6"]);
      expect(occurrence?.entityType).toBe(EntityType.License);
      expect(occurrence?.normalizedValue).toBe("MP123456");
    });

    // ADR-096 §1, Validación: las 11 formas reales medidas emiten License,
    // y la alternativa vieja se retira sin perder ninguna.
    describe("las 11 formas medidas (ADR-096 §1)", () => {
      const forms: ReadonlyArray<{ readonly nombre: string; readonly tokens: string[] }> = [
        { nombre: "MN 12345", tokens: ["MN", "12345"] },
        { nombre: "MP 23456", tokens: ["MP", "23456"] },
        { nombre: "MN 45.318 (separador de miles)", tokens: ["MN", "45.318"] },
        { nombre: "MP 9.328 (separador de miles)", tokens: ["MP", "9.328"] },
        { nombre: "M.P. 34567 (abreviatura con puntos)", tokens: ["M.P.", "34567"] },
        { nombre: "M.N. 56789 (abreviatura con puntos)", tokens: ["M.N.", "56789"] },
        { nombre: "MN12345 (sin separador)", tokens: ["MN12345"] },
        { nombre: "MP-12345 (guión)", tokens: ["MP-12345"] },
        { nombre: "M.P.-34567 (puntos + guión)", tokens: ["M.P.-34567"] },
        {
          nombre: "Matrícula Profesional 40097 (número pelado anclado en la etiqueta)",
          tokens: ["Matrícula", "Profesional", "40097"],
        },
        {
          nombre: "Matrícula profesional: MP 61852 (etiqueta + prefijo)",
          tokens: ["Matrícula", "profesional:", "MP", "61852"],
        },
      ];

      it.each(forms)("$nombre emite License", async ({ tokens }) => {
        const document = makeSinglePageDocument(`doc-license-${tokens.join("-")}`, tokens);
        const busEmitSpy = vi.spyOn(ctx.bus, "emit");
        await engine.process({ document }, ctx);
        const licenseOccurrences = busEmitSpy.mock.calls
          .filter(([, event]) => event === EngineEvents.ENTITY_FOUND)
          .map(([, , payload]) => (payload as EntityFound).occurrence)
          .filter((o) => o.entityType === EntityType.License);
        expect(licenseOccurrences, tokens.join(" ")).toHaveLength(1);
      });
    });

    // ADR-096 §1: el falso positivo que la alternativa vieja aportaba y que
    // se retira junto con ella — sin la etiqueta como ancla, "A-12345" de un
    // número de expediente no es distinguible de una matrícula.
    it('"Expediente A-12345" does NOT emit License (retired false positive)', async () => {
      const document = makeSinglePageDocument("doc-expediente-a-12345", ["Expediente", "A-12345"]);
      const busEmitSpy = vi.spyOn(ctx.bus, "emit");
      await engine.process({ document }, ctx);
      const licenseOccurrences = busEmitSpy.mock.calls
        .filter(([, event]) => event === EngineEvents.ENTITY_FOUND)
        .map(([, , payload]) => (payload as EntityFound).occurrence)
        .filter((o) => o.entityType === EntityType.License);
      expect(licenseOccurrences).toHaveLength(0);
    });
  });

  describe("Plate", () => {
    it("AR plate vieja matches and carries its own maskFormat (ADR-029)", async () => {
      const occurrence = await firstOccurrence(engine, ctx, ["ABC", "123"]);
      expect(occurrence?.entityType).toBe(EntityType.Plate);
      expect(occurrence?.normalizedValue).toBe("ABC123");
      expect(occurrence?.maskFormat).toBe("XXX XXX");
    });

    it("AR plate Mercosur matches and carries its own maskFormat (ADR-029)", async () => {
      const occurrence = await firstOccurrence(engine, ctx, ["AB", "123", "CD"]);
      expect(occurrence?.entityType).toBe(EntityType.Plate);
      expect(occurrence?.normalizedValue).toBe("AB123CD");
      expect(occurrence?.maskFormat).toBe("XX XXX XX");
    });

    it("AR plate motovehículo Mercosur matches and carries its own maskFormat (ADR-096 §2)", async () => {
      const occurrence = await firstOccurrence(engine, ctx, ["A", "456", "EFG"]);
      expect(occurrence?.entityType).toBe(EntityType.Plate);
      expect(occurrence?.normalizedValue).toBe("A456EFG");
      expect(occurrence?.maskFormat).toBe("X XXX XXX");
    });

    // ADR-096 §2, Validación: las 8 formas medidas (las tres estructuras,
    // con los tres separadores), incluidas las dos de motovehículo.
    describe("las 8 formas medidas (ADR-096 §2)", () => {
      const forms: ReadonlyArray<{ readonly nombre: string; readonly tokens: string[] }> = [
        { nombre: "ABC 123 (vieja, espacio)", tokens: ["ABC", "123"] },
        { nombre: "ABC123 (vieja, sin separador)", tokens: ["ABC123"] },
        { nombre: "ABC-123 (vieja, guión — transcripción)", tokens: ["ABC-123"] },
        { nombre: "AB 123 CD (Mercosur auto, espacio)", tokens: ["AB", "123", "CD"] },
        { nombre: "AB123CD (Mercosur auto, sin separador)", tokens: ["AB123CD"] },
        { nombre: "AB-123-CD (Mercosur auto, guión)", tokens: ["AB-123-CD"] },
        { nombre: "A 123 BCD (Mercosur moto, espacio)", tokens: ["A", "123", "BCD"] },
        { nombre: "A456EFG (Mercosur moto, sin separador)", tokens: ["A456EFG"] },
      ];

      it.each(forms)("$nombre emite Plate", async ({ tokens }) => {
        const document = makeSinglePageDocument(`doc-plate-${tokens.join("-")}`, tokens);
        const busEmitSpy = vi.spyOn(ctx.bus, "emit");
        await engine.process({ document }, ctx);
        const plateOccurrences = busEmitSpy.mock.calls
          .filter(([, event]) => event === EngineEvents.ENTITY_FOUND)
          .map(([, , payload]) => (payload as EntityFound).occurrence)
          .filter((o) => o.entityType === EntityType.Plate);
        expect(plateOccurrences, tokens.join(" ")).toHaveLength(1);
      });
    });
  });

  describe("occurrence.maskFormat (ADR-029)", () => {
    it("every emitted occurrence carries the maskFormat of the pattern that matched it", async () => {
      const document = makeSinglePageDocument("doc-maskformat-all", [
        "DNI",
        "34.567.891",
        "CUIT",
        "20-34567891-4",
        "email",
        "ana@example.com",
        "patente",
        "ABC",
        "123",
        "y",
        "AB",
        "123",
        "CD",
      ]);
      const busEmitSpy = vi.spyOn(ctx.bus, "emit");
      await engine.process({ document }, ctx);

      const occurrences = busEmitSpy.mock.calls
        .filter(([, event]) => event === EngineEvents.ENTITY_FOUND)
        .map((c) => (c[2] as EntityFound).occurrence);

      const byType = new Map(occurrences.map((o) => [`${o.entityType}:${o.value}`, o.maskFormat]));
      expect(byType.get("DNI:34.567.891")).toBe("XX.XXX.XXX");
      expect(byType.get("CUIT:20-34567891-4")).toBe("XX-XXXXXXXX-X");
      expect(byType.get("EMAIL:ana@example.com")).toBe("xxxx@xxxx.xx");
      expect(byType.get("PLATE:ABC 123")).toBe("XXX XXX");
      expect(byType.get("PLATE:AB 123 CD")).toBe("XX XXX XX");
    });
  });

  describe("Word span / bbox mapping", () => {
    it("maps a multi-word match to the correct wordSpan and union bbox", async () => {
      const occurrence = await firstOccurrence(engine, ctx, ["AB", "123", "CD"]);
      expect(occurrence?.wordSpan).toEqual({ startIndex: 0, endIndexExclusive: 3 });
      expect(occurrence?.bbox.x).toBe(10); // x del primer word ("AB")
      expect(occurrence?.bbox.width).toBeGreaterThan(0);
      expect(occurrence?.bbox.height).toBe(12);
    });

    it("maps a single-word match to a single-word wordSpan", async () => {
      const occurrence = await firstOccurrence(engine, ctx, ["antes", "34.567.891", "despues"]);
      expect(occurrence?.wordSpan).toEqual({ startIndex: 1, endIndexExclusive: 2 });
    });

    // ADR-066 §6: la unión de bboxes arma un bbox NUEVO; sin propagación
    // explícita `rotation` se cae en silencio y el pintado rotado de §7 nunca
    // se activa (verificado sobre la firma digital de la pericia real: el Word
    // salía con rotation 90 y la Occurrence sin rotation).
    it("propagates rotation from the matched words to the occurrence bbox", async () => {
      const occurrence = await firstOccurrenceOfRotatedPage(engine, ctx, [
        { text: "Date:", rotation: 90 },
        { text: "07/07/2026", rotation: 90 },
      ]);
      expect(occurrence?.value).toBe("07/07/2026");
      expect(occurrence?.bbox.rotation).toBe(90);
    });

    it("propagates rotation when every word of a multi-word match agrees", async () => {
      const occurrence = await firstOccurrenceOfRotatedPage(engine, ctx, [
        { text: "AB", rotation: 270 },
        { text: "123", rotation: 270 },
        { text: "CD", rotation: 270 },
      ]);
      expect(occurrence?.wordSpan).toEqual({ startIndex: 0, endIndexExclusive: 3 });
      expect(occurrence?.bbox.rotation).toBe(270);
    });

    it("omits rotation when the words of a match disagree on the angle", async () => {
      const occurrence = await firstOccurrenceOfRotatedPage(engine, ctx, [
        { text: "AB", rotation: 90 },
        { text: "123" },
        { text: "CD", rotation: 90 },
      ]);
      expect(occurrence?.wordSpan).toEqual({ startIndex: 0, endIndexExclusive: 3 });
      expect(occurrence?.bbox.rotation).toBeUndefined();
    });

    // No-regresión: texto horizontal sigue sin el campo (ausente ≡ 0).
    it("leaves rotation absent for horizontal text", async () => {
      const occurrence = await firstOccurrence(engine, ctx, ["antes", "34.567.891", "despues"]);
      expect(occurrence?.bbox.rotation).toBeUndefined();
    });
  });

  // Caso 26 (§13, ADR-074 §2/§3).
  describe("fragments (footprint multi-línea)", () => {
    // El test que define el ADR de este lado: un teléfono partido entre dos
    // renglones ("0221" cierra una línea, "4567890" abre la siguiente,
    // phone-landline-ar) emite UNA Occurrence con fragments.length === 2, un
    // rectángulo por línea, y bbox sigue siendo la envolvente de los dos.
    it("a match whose words fall on two lines emits one occurrence with two fragments", async () => {
      const words = [makeWord("0221", 10, 0, 100), makeWord("4567890", 10, 0, 130)];
      const page = makePageFromWords(0, words);
      const document = makeDocument("doc-two-lines", [page]);
      const busEmitSpy = vi.spyOn(ctx.bus, "emit");
      await engine.process({ document }, ctx);
      const call = busEmitSpy.mock.calls.find(([, event]) => event === EngineEvents.ENTITY_FOUND);
      const occurrence = (call?.[2] as EntityFound | undefined)?.occurrence;

      expect(occurrence?.entityType).toBe(EntityType.Phone);
      expect(occurrence?.fragments).toEqual([
        { x: 10, y: 100, width: 24, height: 12 },
        { x: 10, y: 130, width: 42, height: 12 },
      ]);
      expect(occurrence?.bbox).toEqual({ x: 10, y: 100, width: 42, height: 42 });
    });

    // No-regresión: el caso normal (una sola línea) no cambia ni un byte.
    it("a single-line match carries no fragments and its bbox is unchanged", async () => {
      const occurrence = await firstOccurrence(engine, ctx, ["AB", "123", "CD"]);
      expect(occurrence?.fragments).toBeUndefined();
      expect(occurrence?.bbox).toEqual({ x: 10, y: 100, width: 62, height: 12 });
    });

    it("three lines produce three fragments in reading order", async () => {
      // phone-mobile-ar tiene dos puntos de separador opcional: "11" + "4567" + "8900".
      const words = [
        makeWord("11", 10, 0, 100),
        makeWord("4567", 10, 0, 130),
        makeWord("8900", 10, 0, 160),
      ];
      const page = makePageFromWords(0, words);
      const document = makeDocument("doc-three-lines", [page]);
      const busEmitSpy = vi.spyOn(ctx.bus, "emit");
      await engine.process({ document }, ctx);
      const call = busEmitSpy.mock.calls.find(([, event]) => event === EngineEvents.ENTITY_FOUND);
      const occurrence = (call?.[2] as EntityFound | undefined)?.occurrence;

      expect(occurrence?.fragments).toHaveLength(3);
      expect(occurrence?.fragments?.map((f) => f.y)).toEqual([100, 130, 160]);
    });

    // Interacción con ADR-066 §6: el texto rotado no se fragmenta aunque sus
    // palabras estén "apiladas" en y distintos (es la geometría normal de un
    // run vertical), y conserva la rotation que ya propagaba antes de este ADR.
    it("a rotated match carries no fragments and keeps its rotation", async () => {
      const occurrence = await firstOccurrenceOfRotatedPage(engine, ctx, [
        { text: "AB", rotation: 270 },
        { text: "123", rotation: 270 },
        { text: "CD", rotation: 270 },
      ]);
      expect(occurrence?.fragments).toBeUndefined();
      expect(occurrence?.bbox.rotation).toBe(270);
    });
  });

  describe("Overlap resolution (caso 10 generalizado, no específico a DNI/CUIT)", () => {
    it("keeps the longest of two overlapping user formats", async () => {
      // El formato corto reconoce "1234" y "5678" por separado; el largo
      // reconoce "1234-5678" completo. Los tres matches crudos se superponen,
      // y el barrido por longitud descendente se queda solo con el largo.
      const formatCtx = createDetectionContext({
        userTypes: [CBU_TYPE],
        userFormats: [
          makeFormat(1, CBU_TYPE.id, [digits(4)]),
          makeFormat(2, CBU_TYPE.id, [digits(4), separator(["-"]), digits(4)]),
        ],
      });
      await engine.init(formatCtx);

      const occurrences = await processPage(engine, formatCtx, makePage(0, ["1234-5678"]));

      expect(occurrences).toHaveLength(1);
      expect(occurrences[0]?.value).toBe("1234-5678");
      expect(occurrences[0]?.entityType).toBe(CBU_TYPE.id);
    });
  });

  describe("Guarda de corrida (ADR-075 §2, §4)", () => {
    it('"PP-13-00-000000-24/00" emits no Phone occurrence', async () => {
      const document = makeSinglePageDocument("doc-guard-expediente", ["PP-13-00-000000-24/00"]);
      const busEmitSpy = vi.spyOn(ctx.bus, "emit");
      await engine.process({ document }, ctx);

      const phoneOccurrences = busEmitSpy.mock.calls
        .filter(([, event]) => event === EngineEvents.ENTITY_FOUND)
        .map(([, , payload]) => (payload as EntityFound).occurrence)
        .filter((o) => o.entityType === EntityType.Phone);
      expect(phoneOccurrences).toHaveLength(0);
    });

    // Regresión (hallazgo post-mergeo, escenario 8 de E2E, `text-10p.pdf`):
    // `phone-mobile-ar` tiene un `[\s-]?` opcional ANTES de su `\b`, así que
    // sobre "CUIT 20-12345678-9" el match crudo trae el espacio adentro
    // (`" 20-12345678"`, `startIndex` apunta al espacio, no al "2"). Sin
    // recortar ese espacio antes de medir la corrida, `computeRunBounds` mide
    // adyacencia contra el carácter ANTERIOR al espacio — la "T" de "CUIT" —
    // y la corrida se extendía por error hasta "CUIT", con letras: la guarda
    // descartaba un teléfono real. Nunca lo cubrió un test unitario porque
    // ninguno de los otros cinco tipos bajo la guarda tiene un separador
    // opcional ANTES de su `\b` — es específico de `phone-mobile-ar`.
    it("a phone-mobile-ar match preceded by a word and a space still emits (leading separator inside the match)", async () => {
      const occurrence = await firstOccurrence(engine, ctx, ["CUIT", "20-12345678-9"]);
      expect(occurrence?.entityType).toBe(EntityType.Phone);
    });

    // v1.6.2: el `[\s-]?` opcional de `phone-mobile-ar` se traga el espacio
    // que lo precede, y ese `match[0]` era el `value` de la ocurrencia — o sea
    // el `canonicalValue` del grupo. Un valor que arranca con espacio no puede
    // encontrarse a sí mismo desde "Ver ocurrencias" (ADR-084 §2), porque el
    // matcheo es por palabra entera. `runPattern` lo recorta antes de armar el
    // RawMatch, y el `wordSpan` tiene que quedar apuntando al primer dígito.
    it("the emitted value never carries the edge whitespace the pattern swallowed", async () => {
      const occurrence = await firstOccurrence(engine, ctx, ["CUIT", "20-12345678-9"]);
      expect(occurrence?.value).toBe("20-12345678");
      expect(occurrence?.value).toBe(occurrence?.value.trim());
      expect(occurrence?.wordSpan?.startIndex).toBe(1);
    });

    it("phone, DNI, CUIT, card and date with sentence punctuation still emit", async () => {
      const cases: ReadonlyArray<{
        readonly tokens: ReadonlyArray<string>;
        readonly type: EntityType;
      }> = [
        { tokens: ["Tel:", "0221-4567890."], type: EntityType.Phone },
        { tokens: ["DNI:", "34.567.891."], type: EntityType.DNI },
        { tokens: ["CUIT:", "20-34567891-4."], type: EntityType.CUIT },
        { tokens: ["Tarjeta:", "4111111111111111."], type: EntityType.CreditCard },
        { tokens: ["Fecha:", "07/07/2026."], type: EntityType.Date },
      ];

      for (const { tokens, type } of cases) {
        const occurrence = await firstOccurrence(engine, ctx, tokens);
        expect(occurrence?.entityType, `tipo esperado: ${type}, tokens: ${tokens.join(" ")}`).toBe(
          type,
        );
      }
    });

    // Regex_Engine.md §14 nombra esta fila '"Tel:4567-8900" and
    // "4567-8900,4567-8901" still emit' — "4567-8900" es el ejemplo informal
    // de ADR-075 §5 y no matchea NINGÚN patrón de teléfono real: landline
    // exige "0" inicial, mobile exige 10 dígitos en grupos 2-4-4 (8 dígitos
    // no alcanza). Verificado contra el regex real (node -e), no es un
    // fixture válido — con ese número el test pasaría igual con la guarda
    // rota, porque nunca hay match que descartar. Se sustituye por el número
    // de línea telefónica que el propio ADR usa en Contexto §1/§2
    // ("0221-4567890"), que sí matchea `phone-landline-ar` y de verdad
    // ejercita la guarda. Erratum a corregir en el spec en un PR de docs.
    it('"Tel:0221-4567890" and "0221-4567890,0221-4567891" still emit', async () => {
      const colonNoSpace = await firstOccurrence(engine, ctx, ["Tel:0221-4567890"]);
      expect(colonNoSpace?.entityType).toBe(EntityType.Phone);

      const document = makeSinglePageDocument("doc-guard-comma", ["0221-4567890,0221-4567891"]);
      const busEmitSpy = vi.spyOn(ctx.bus, "emit");
      busEmitSpy.mockClear();
      const output = await engine.process({ document }, ctx);
      expect(output.occurrenceCount).toBe(2);
      const phoneOccurrences = busEmitSpy.mock.calls
        .filter(([, event]) => event === EngineEvents.ENTITY_FOUND)
        .map(([, , payload]) => (payload as EntityFound).occurrence)
        .filter((o) => o.entityType === EntityType.Phone);
      expect(phoneOccurrences).toHaveLength(2);
    });

    it('"34.567.891/2024" still emits the DNI', async () => {
      const occurrence = await firstOccurrence(engine, ctx, ["34.567.891/2024"]);
      expect(occurrence?.entityType).toBe(EntityType.DNI);
      expect(occurrence?.normalizedValue).toBe("34567891");
    });

    it("License and Plate are never touched by the run guard", async () => {
      const license = await firstOccurrence(engine, ctx, ["MP-12345"]);
      expect(license?.entityType).toBe(EntityType.License);

      const plate = await firstOccurrence(engine, ctx, ["AB123CD"]);
      expect(plate?.entityType).toBe(EntityType.Plate);
    });
  });

  describe("Multi-page aggregation", () => {
    it("aggregates occurrenceCount across pages and reports durationMs", async () => {
      const document = makeDocument("doc-multi-page", [
        makePage(0, ["DNI", "34.567.891"]),
        makeEmptyPage(1),
        makePage(2, ["CUIT", "20-34567891-4"]),
      ]);
      const output = await engine.process({ document }, ctx);
      expect(output.occurrenceCount).toBe(2);
      expect(output.documentId).toBe("doc-multi-page");
      expect(typeof output.durationMs).toBe("number");
      expect(output.durationMs).toBeGreaterThanOrEqual(0);
    });
  });

  describe("User formats at init", () => {
    it("init() resets user formats compiled in a previous session", async () => {
      const withFormat = createDetectionContext({
        userTypes: [CBU_TYPE],
        userFormats: [makeFormat(1, CBU_TYPE.id, [digits(3)])],
      });
      const document = makeSinglePageDocument("doc-reset", ["123"]);
      await engine.init(withFormat);
      expect((await engine.process({ document }, withFormat)).occurrenceCount).toBe(1);

      await engine.init(ctx);
      expect((await engine.process({ document }, ctx)).occurrenceCount).toBe(0);
    });

    it("a disabled user format does not run", async () => {
      const withDisabled = createDetectionContext({
        userTypes: [CBU_TYPE],
        userFormats: [makeFormat(1, CBU_TYPE.id, [digits(6)], { enabled: false })],
      });
      await engine.init(withDisabled);

      const output = await engine.process(
        { document: makeSinglePageDocument("doc-disabled", ["123456"]) },
        withDisabled,
      );
      expect(output.occurrenceCount).toBe(0);
    });
  });

  describe("Logging", () => {
    it("logs an info message when process() finishes", async () => {
      const infoSpy = vi.spyOn(ctx.logger, "info");
      const document = makeSinglePageDocument("doc-log", ["DNI", "34.567.891"]);
      await engine.process({ document }, ctx);
      expect(infoSpy).toHaveBeenCalled();
    });
  });

  describe("Defensive paths", () => {
    it("a user format that can match an empty string does not loop infinitely and produces no occurrence", async () => {
      // Una variante cuya única pieza `chars` está adentro de un `optional`
      // reconoce también la cadena vacía: un match vacío no se emite.
      const emptyMatcherCtx = createDetectionContext({
        userTypes: [CBU_TYPE],
        userFormats: [makeFormat(1, CBU_TYPE.id, [optionalOf(digits(1, 2))])],
      });
      await engine.init(emptyMatcherCtx);

      const document = makeSinglePageDocument("doc-empty-match-guard", ["abc"]);
      const output = await engine.process({ document }, emptyMatcherCtx);
      expect(output.occurrenceCount).toBe(0);
    });
  });

  describe("findLiteral (ADR-061 §2)", () => {
    async function firstManualOccurrence(
      tokens: ReadonlyArray<string>,
      value: string,
    ): Promise<{
      readonly output: { occurrenceCount: number };
      readonly occurrence: EntityFound["occurrence"] | undefined;
    }> {
      const busEmitSpy = vi.spyOn(ctx.bus, "emit");
      const document = makeSinglePageDocument(`doc-${Math.random()}`, tokens);
      const output = await engine.findLiteral(
        { document, value, entityType: EntityType.Person },
        ctx,
      );
      const call = busEmitSpy.mock.calls.find(([, event]) => event === EngineEvents.ENTITY_FOUND);
      return { output, occurrence: (call?.[2] as EntityFound | undefined)?.occurrence };
    }

    it("findLiteral matches case- and accent-insensitively", async () => {
      const { output, occurrence } = await firstManualOccurrence(
        ["Contacto:", "José", "Pérez"],
        "JOSE PEREZ",
      );
      expect(output.occurrenceCount).toBe(1);
      expect(occurrence?.value).toBe("José Pérez");
      expect(occurrence?.source).toBe("manual");
    });

    // ADR-058 §5 / ADR-061 §2: "matcheo sobre secuencias de Word contiguas de
    // la misma línea". makePage (test-helpers.ts) pone todas las palabras en
    // la misma banda vertical (y=100 fijo), que es exactamente el caso que
    // este test ejercita: un valor de varias palabras, todas en una línea.
    //
    // El rechazo de palabras en líneas DISTINTAS (sharesVerticalBand) tiene
    // su propio test más abajo: "findLiteral does NOT match a value whose
    // words fall on different lines".
    it("findLiteral matches a multi-word value over contiguous words of the same line", async () => {
      const { output, occurrence } = await firstManualOccurrence(
        ["El", "contrato", "lo", "firma", "María", "Fernanda", "López", "en", "Córdoba."],
        "María Fernanda López",
      );
      expect(output.occurrenceCount).toBe(1);
      expect(occurrence?.value).toBe("María Fernanda López");
      expect(occurrence?.wordSpan).toEqual({ startIndex: 4, endIndexExclusive: 7 });
    });

    // ADR-061 §2: limitación deliberada, no un bug. Protege contra
    // implementarla por accidente (búsqueda difusa) y contra romperla en
    // silencio — la búsqueda difusa de variantes queda anotada en
    // roadmap/Future_Ideas.md §5.1b.
    it('findLiteral does NOT match "J. Pérez" for "José Pérez"', async () => {
      const { output } = await firstManualOccurrence(["José", "Pérez", "firmó."], "J. Pérez");
      expect(output.occurrenceCount).toBe(0);
    });

    // ADR-061 §2 errata, caso 16 (§13): las palabras son contiguas en
    // Page.words pero caen en bandas Y disjuntas — sin el chequeo de
    // sharesVerticalBand esto daría un falso positivo (§13 caso 16).
    it("findLiteral does NOT match a value whose words fall on different lines", async () => {
      const words = [
        makeWord("José", 10, 0, 100), // banda Y [100, 112)
        makeWord("Pérez", 70, 0, 130), // banda Y [130, 142) — disjunta de la anterior
      ];
      const document = makeDocument("doc-different-lines", [makePageFromWords(0, words)]);
      const busEmitSpy = vi.spyOn(ctx.bus, "emit");
      const output = await engine.findLiteral(
        { document, value: "José Pérez", entityType: EntityType.Person },
        ctx,
      );

      expect(output.occurrenceCount).toBe(0);
      expect(busEmitSpy).not.toHaveBeenCalled();
    });

    // Caso 18 (§13): tras un match el barrido avanza el largo completo de la
    // secuencia — los solapamientos no se reportan.
    it("findLiteral does not report overlapping matches", async () => {
      const { output } = await firstManualOccurrence(["ana", "ana", "ana"], "ana ana");
      expect(output.occurrenceCount).toBe(1);
    });

    // ADR-061 §2, segunda errata (2026-08-15, hallazgo post-aprobación):
    // `Page.words` separa por whitespace (ADR-020 §1), así que un nombre
    // pegado a puntuación sin espacio ("Gorrister,") queda como un solo Word
    // con la coma adentro. Sin recortar el borde, una búsqueda de "Gorrister"
    // no encontraba estas ocurrencias — el gap que hacía que la lupa contara
    // menos apariciones que el pipeline de detección completo.
    it("findLiteral matches a word with trailing punctuation glued on (no space)", async () => {
      const { output, occurrence } = await firstManualOccurrence(
        ["El", "cuerpo", "de", "Gorrister,", "colgaba"],
        "Gorrister",
      );
      expect(output.occurrenceCount).toBe(1);
      expect(occurrence?.value).toBe("Gorrister,");
    });

    it("findLiteral matches a word with leading punctuation glued on (inverted exclamation)", async () => {
      const { output } = await firstManualOccurrence(
        ["¡Gorrister!", "gritó", "Ellen"],
        "Gorrister",
      );
      expect(output.occurrenceCount).toBe(1);
    });

    // Consistencia: el texto de un match con puntuación pegada ("Gorrister,")
    // tiene que poder volver a buscarse tal cual — es literalmente lo que
    // "Agregar como…" hace con `match.text` (`ui/Components.md` §5.4c). Sin
    // recortar también el token de búsqueda, buscar "Gorrister," no
    // encontraba ni a la palabra de la que salió.
    it("findLiteral finds a word by its own punctuated text (round-trip via searchText)", async () => {
      const { output } = await firstManualOccurrence(["Gorrister,", "dijo", "algo"], "Gorrister,");
      expect(output.occurrenceCount).toBe(1);
    });

    // Guarda contra sobre-recortar: el recorte es solo de BORDE. La
    // puntuación interna de un nombre no debe tocarse ni asumirse
    // equivalente a su ausencia.
    it("findLiteral does NOT treat internal punctuation as optional", async () => {
      const { output } = await firstManualOccurrence(["O'Brien", "firmó."], "OBrien");
      expect(output.occurrenceCount).toBe(0);
    });

    /*
     * ADR-115 §1, caso 22 de §13. El recorte de arriba ya hacía que
     * `findLiteral` ENCONTRARA la palabra con puntuación pegada; lo que le
     * faltaba era que las ocurrencias que emite **agruparan juntas**.
     * `normalizedValue` es la clave de `grouping-engine`, y salía de
     * `normalizeForComparison`, que no recorta bordes: el mismo apellido daba
     * `suarez,`, `“suarez,` y `suarez.`, tres claves a las que el pase difuso
     * no llega (0,857 y 0,750 contra un umbral de 0,88). Medido sobre un
     * expediente escaneado: un solo apellido agregado a mano abría cuatro
     * grupos.
     */
    it("every occurrence of the same word shares normalizedValue, whatever punctuation is glued on", async () => {
      const busEmitSpy = vi.spyOn(ctx.bus, "emit");
      const document = makeSinglePageDocument("doc-115-normalizado", [
        "caratulada",
        "“SUAREZ,",
        "contra",
        "SUAREZ",
        "y",
        "Suarez.",
      ]);

      const output = await engine.findLiteral(
        { document, value: "SUAREZ", entityType: EntityType.Person },
        ctx,
      );

      const occurrences = busEmitSpy.mock.calls
        .filter(([, event]) => event === EngineEvents.ENTITY_FOUND)
        .map(([, , payload]) => (payload as EntityFound).occurrence);

      expect(output.occurrenceCount).toBe(3);
      // Los `value` conservan lo impreso — es lo que la UI muestra…
      expect(occurrences.map((o) => o.value)).toEqual(["“SUAREZ,", "SUAREZ", "Suarez."]);
      // …y las claves de agrupado son UNA sola.
      expect(new Set(occurrences.map((o) => o.normalizedValue))).toEqual(new Set(["suarez"]));
    });
  });

  describe("searchText (ADR-061 §8 errata)", () => {
    // Caso 21 (§13): comparten `collectPageTextMatches` — un solo matcher,
    // dos envoltorios. Si alguien las separa después, este test diverge.
    it("searchText and findLiteral find the same matches", async () => {
      const document = makeSinglePageDocument("doc-search-vs-find-literal", [
        "El",
        "contrato",
        "lo",
        "firma",
        "María",
        "Fernanda",
        "López",
        "en",
        "Córdoba",
      ]);

      const busEmitSpy = vi.spyOn(ctx.bus, "emit");
      await engine.findLiteral(
        { document, value: "María Fernanda López", entityType: EntityType.Person },
        ctx,
      );
      const occurrence = (
        busEmitSpy.mock.calls.find(([, event]) => event === EngineEvents.ENTITY_FOUND)?.[2] as
          EntityFound | undefined
      )?.occurrence;

      const matches = engine.searchText({ document, query: "María Fernanda López" });

      expect(matches).toHaveLength(1);
      expect(matches[0]?.pageIndex).toBe(occurrence?.pageIndex);
      expect(matches[0]?.bbox).toEqual(occurrence?.bbox);
      expect(matches[0]?.wordSpan).toEqual(occurrence?.wordSpan);
    });

    // Caso 23 (§13): página ascendente y, dentro de cada página, orden de
    // lectura de Page.words — el orden sobre el que la lupa navega
    // "siguiente/anterior".
    it("searchText returns matches in document order", async () => {
      const document = makeDocument("doc-search-order", [
        makePage(0, ["Cliente:", "Ana", "Ana"]),
        makePage(1, ["Otra", "Ana", "más"]),
      ]);

      const matches = engine.searchText({ document, query: "Ana" });

      expect(matches.map((m) => m.pageIndex)).toEqual([0, 0, 1]);
      expect(matches.map((m) => m.wordSpan.startIndex)).toEqual([1, 2, 1]);
    });
  });

  describe("carátula judicial (ADR-092)", () => {
    /** Los valores emitidos como `Person`, en orden. */
    async function personas(tokens: ReadonlyArray<string>): Promise<string[]> {
      const document = makeSinglePageDocument(`doc-caratula-${tokens.join("-")}`, tokens);
      const busEmitSpy = vi.spyOn(ctx.bus, "emit");
      await engine.process({ document }, ctx);
      const valores = busEmitSpy.mock.calls
        .filter(([, event]) => event === EngineEvents.ENTITY_FOUND)
        .map(([, , payload]) => (payload as EntityFound).occurrence)
        .filter((o) => o.entityType === EntityType.Person)
        .map((o) => o.value);
      busEmitSpy.mockRestore();
      return valores;
    }

    it("a judicial caption is detected as a person", async () => {
      await expect(
        personas(["Expediente", "caratulado:", "Pérez,", "Juan", "c/", "Empresa"]),
      ).resolves.toEqual(["Pérez, Juan"]);
      await expect(personas(["Autos:", "Rodríguez,", "Marta", "s/", "sucesión"])).resolves.toEqual([
        "Rodríguez, Marta",
      ]);
      await expect(personas(["Firmado:", "Echeverria,", "Marta"])).resolves.toEqual([
        "Echeverria, Marta",
      ]);
    });

    // Una palabra de cada lado (ADR-092 §1). Un segundo nombre de pila queda
    // fuera del match, y es deliberado: con un cuantificador goloso el patrón
    // se traga la palabra capitalizada que siga —medido, `"Echeverria, Marta
    // Date"` sobre la firma de la pericia— y esa ocurrencia cruza al run
    // siguiente y hace desaparecer al grupo vecino.
    it("captures one given name, and leaves a second one to NER", async () => {
      await expect(
        personas(["perito", "a", "López,", "María", "Fernanda,", "quien", "acepta"]),
      ).resolves.toEqual(["López, María"]);
    });

    /*
     * La regresión concreta que fijó el límite de arriba: sin él, la
     * ocurrencia se estira sobre dos runs y Grouping descarta por
     * solapamiento la entidad de al lado (mismo mecanismo que ADR-088 §1).
     *
     * El `"Firmado:"` lo agregó ADR-103, que exige una marca de carátula
     * adyacente. **La aserción no se tocó**: lo que este test fija —que el
     * match NO se coma el `"Date:"` que sigue— se verifica igual. Lo único
     * que cambió es el contexto, y hacia uno **más** fiel: el caso original
     * salía de la firma de una pericia real, o sea que ahí decía "Firmado".
     */
    it("does not swallow a capitalized word that follows the given name", async () => {
      await expect(
        personas(["Firmado:", "Echeverria,", "Marta", "Date:", "07/07/2026"]),
      ).resolves.toEqual(["Echeverria, Marta"]);
    });

    /*
     * ADR-122 §1. Una carátula de expediente se escribe en CAJA ALTA, y el
     * patrón exigía `\p{Lu}\p{Ll}+` de los dos lados: medido sobre un fallo
     * escaneado de 20 páginas, **0 matches**. El apellido del imputado quedaba
     * en manos del modelo, sobre el formato más previsible que hay.
     */
    it("an all-caps caption from a scanned header is detected", async () => {
      await expect(
        personas(["SUAREZ,", "BARTOLOME", "ARTURO", "S/", "RECURSO", "DE", "CASACIÓN"]),
      ).resolves.toEqual(["SUAREZ, BARTOLOME ARTURO"]);
    });

    /*
     * ADR-122 §2. El límite de UN nombre de pila (ADR-092 §1) existía porque
     * no había nada que frenara al cuantificador. Cuando la carátula termina
     * en `s/` o `c/` sí lo hay, y ahí el tramo de nombres se puede abrir sin
     * reabrir aquel agujero: el `s/` es el freno.
     *
     * Los dos casos van juntos a propósito — es el MISMO nombre, y lo único
     * que cambia es si la carátula cierra o no.
     */
    it("several given names are captured only when a s/ or c/ closes the caption", async () => {
      await expect(
        personas(["Autos:", "López,", "María", "Fernanda", "c/", "Empresa"]),
      ).resolves.toEqual(["López, María Fernanda"]);
      // Sin el cierre, la rama anclada por marca sigue tomando UNA sola.
      await expect(
        personas(["perito", "a", "López,", "María", "Fernanda,", "quien", "acepta"]),
      ).resolves.toEqual(["López, María"]);
    });

    /*
     * ADR-122 §3. En 2 de las 20 páginas medidas el OCR no lee la `S` de `S/`:
     * devuelve `8/` y `$/`. Son los dos glifos que Tesseract puso de verdad,
     * no una lista defensiva — sin ellos el patrón queda en 18/20.
     */
    it("tolerates the two glyphs the OCR puts in place of the S", async () => {
      await expect(personas(["SUAREZ,", "BARTOLOME", "ARTURO", "8/", "RECURSO"])).resolves.toEqual([
        "SUAREZ, BARTOLOME ARTURO",
      ]);
      await expect(personas(["SUAREZ,", "BARTOLOME", "ARTURO", "$/", "RECURSO"])).resolves.toEqual([
        "SUAREZ, BARTOLOME ARTURO",
      ]);
    });

    /*
     * ADR-122 §2: el valor sigue invirtiéndose con TODOS los nombres de pila,
     * que es lo que lo hace agrupar con el nombre del cuerpo. Si `flipCaption`
     * solo diera vuelta el primero, la carátula del sello y el nombre en prosa
     * quedarían en dos grupos distintos y el export nombraría a la misma
     * persona con dos tokens.
     */
    it("an all-caps caption normalizes to the same key as the body name", async () => {
      const document = makeSinglePageDocument("doc-caratula-caps-grupo", [
        "SUAREZ,",
        "BARTOLOME",
        "ARTURO",
        "S/",
        "RECURSO",
      ]);
      const busEmitSpy = vi.spyOn(ctx.bus, "emit");
      await engine.process({ document }, ctx);
      const normalizados = busEmitSpy.mock.calls
        .filter(([, event]) => event === EngineEvents.ENTITY_FOUND)
        .map(([, , payload]) => (payload as EntityFound).occurrence)
        .filter((o) => o.entityType === EntityType.Person)
        .map((o) => o.normalizedValue);
      busEmitSpy.mockRestore();

      expect(normalizados).toEqual(["bartolome arturo suarez"]);
    });

    // La compuerta del léxico. Sin ella el patrón matchea media Argentina:
    // medido, 7/10 contra 15/16 (ADR-092, Contexto §2).
    it("toponyms and legal references are not captions", async () => {
      const trampas: ReadonlyArray<ReadonlyArray<string>> = [
        ["oficina", "de", "San", "Miguel,", "Tucumán"],
        ["domicilio", "en", "Mar", "del", "Plata,", "Buenos", "Aires"],
        ["Notifíquese", "en", "La", "Plata,", "Buenos", "Aires"],
        ["conforme", "al", "Código", "Civil,", "Título", "III"],
        ["sede", "en", "Rivadavia", "455,", "Quilmes,", "Provincia"],
        // Ya está en el orden correcto: no es una carátula, y no por la
        // compuerta sino por la forma.
        ["El", "actor,", "Juan", "Pérez,", "promueve", "demanda"],
      ];
      for (const tokens of trampas) {
        await expect(personas(tokens), tokens.join(" ")).resolves.toEqual([]);
      }
    });

    // ADR-092 §2: el `normalizer` invierte, y eso es lo que las une. Sin la
    // inversión el documento anonimizado nombraría a la misma persona con dos
    // tokens distintos.
    it("the caption and the body name end up in the same group", async () => {
      const document = makeSinglePageDocument("doc-caratula-grupo", [
        "Caratulado:",
        "Pérez,",
        "Juan",
        "—",
        "el",
        "actor",
        "Juan",
        "Pérez",
        "promueve",
      ]);
      const busEmitSpy = vi.spyOn(ctx.bus, "emit");
      await engine.process({ document }, ctx);
      const normalizados = busEmitSpy.mock.calls
        .filter(([, event]) => event === EngineEvents.ENTITY_FOUND)
        .map(([, , payload]) => (payload as EntityFound).occurrence)
        .filter((o) => o.entityType === EntityType.Person)
        .map((o) => o.normalizedValue);
      busEmitSpy.mockRestore();

      // El patrón solo alcanza la carátula; lo que este test fija es que su
      // `normalizedValue` sea el del nombre en orden natural, que es la clave
      // por la que Grouping une el pase exacto.
      expect(normalizados).toEqual(["juan perez"]);
    });
  });

  describe("comparación por sub-token (ADR-089)", () => {
    /** Los `wordSpan.startIndex` de lo que emitió `findLiteral`, en orden. */
    async function findLiteralSpans(
      document: ReturnType<typeof makeSinglePageDocument>,
      value: string,
    ): Promise<number[]> {
      const busEmitSpy = vi.spyOn(ctx.bus, "emit");
      await engine.findLiteral({ document, value, entityType: EntityType.Person }, ctx);
      const spans = busEmitSpy.mock.calls
        .filter(([, event]) => event === EngineEvents.ENTITY_FOUND)
        .map(([, , payload]) => (payload as EntityFound).occurrence.wordSpan?.startIndex ?? -1);
      busEmitSpy.mockRestore();
      return spans;
    }

    // ADR-089 §1, fila 2 de la tabla: la coma queda ADENTRO de la palabra
    // porque el PDF no puso espacio, y el recorte de borde de ADR-061 §2 no la
    // alcanzaba. El usuario no tiene forma de ver dónde el extractor puso el
    // límite de palabra, así que esto se sentía como "a veces anda".
    it("finds a name split by internal punctuation", () => {
      const document = makeSinglePageDocument("doc-interna", ["El", "actor", "Juan", "Pérez,Juan"]);

      const matches = engine.searchText({ document, query: "Juan Pérez" });

      expect(matches).toHaveLength(1);
      expect(matches[0]?.wordSpan.startIndex).toBe(2);
      expect(matches[0]?.wordSpan.endIndexExclusive).toBe(4);
    });

    // ADR-089 §1 fila 3 + §3: sale del propio repo — un grupo puede quedar con
    // un tramo de un identificador como canonicalValue y no encontrarse a sí
    // mismo. El bbox cubre la palabra ENTERA: tapar el tramo y dejar el dígito
    // verificador a la vista no protegería nada.
    it("finds a prefix of a longer identifier, in both entries, covering the whole word", async () => {
      const document = makeSinglePageDocument("doc-prefijo", ["CUIT", "20-12345678-9"]);

      const matches = engine.searchText({ document, query: "20-12345678" });
      expect(matches).toHaveLength(1);
      expect(matches[0]?.text).toBe("20-12345678-9");

      await expect(findLiteralSpans(document, "20-12345678")).resolves.toEqual([1]);
    });

    // ADR-089 §1: la limitación, en un test, para que sea conocida y no una
    // sorpresa. Es el mismo problema que el hallazgo §23c y se arregla en la
    // detección, no acá.
    it("does not find a name whose order is inverted in the document", () => {
      const document = makeSinglePageDocument("doc-invertido", ["Pérez,", "Juan"]);

      expect(engine.searchText({ document, query: "Juan Pérez" })).toEqual([]);
    });

    // ADR-089 §2: LA asimetría. La lupa solo resalta; "Agregar como…" barre el
    // documento entero y crea reemplazos reales (`ui/Components.md` §5.4c), así
    // que un prefijo ahí taparía cada palabra que empiece igual.
    it("searchText matches a prefix but findLiteral does not", async () => {
      const document = makeSinglePageDocument("doc-prefijo-asimetrico", ["Ana", "y", "Anabella"]);

      const matches = engine.searchText({ document, query: "Ana" });
      expect(matches.map((m) => m.text)).toEqual(["Ana", "Anabella"]);

      await expect(findLiteralSpans(document, "Ana")).resolves.toEqual([0]);
    });

    // ADR-089 §1: los dos lados se parten igual, así que la puntuación interna
    // de un apellido no cambia nada — es la no regresión de ADR-061 §2.
    it("still finds a name with internal punctuation by its own text", () => {
      const document = makeSinglePageDocument("doc-obrien", ["El", "perito", "O'Brien", "firmó"]);

      const matches = engine.searchText({ document, query: "O'Brien" });

      expect(matches).toHaveLength(1);
      expect(matches[0]?.text).toBe("O'Brien");
    });
  });
  // Caso 35 (ADR-211): el email que el OCR leyó con la `@` convertida en `Q`.
  describe("Email leído con Q (ADR-211, caso 35)", () => {
    it("email read with Q is detected in OCR words only", async () => {
      const ocr = await processPage(engine, ctx, makeSourcedPage(0, ["juanQexample.com"]));
      expect(ocr).toHaveLength(1);
      expect(ocr[0]).toMatchObject({
        value: "juanQexample.com",
        entityType: EntityType.Email,
        source: "regex",
        confidence: 1,
        maskFormat: "xxxx@xxxx.xx",
        wordSpan: { startIndex: 0, endIndexExclusive: 1 },
      });

      const pdf = await processPage(
        engine,
        ctx,
        makeSourcedPage(0, [{ text: "juanQexample.com", source: "pdf" }]),
      );
      expect(pdf).toHaveLength(0);

      // Un span de dos palabras exige las dos de OCR: con una de PDF, en
      // cualquiera de los dos lugares, no hay ocurrencia.
      const pdfThenOcr = await processPage(
        engine,
        ctx,
        makeSourcedPage(0, [
          { text: "contacto.", source: "pdf" },
          { text: "estudioQexample.org", source: "ocr" },
        ]),
      );
      expect(pdfThenOcr).toHaveLength(0);
      const ocrThenPdf = await processPage(
        engine,
        ctx,
        makeSourcedPage(0, [
          { text: "contacto.", source: "ocr" },
          { text: "estudioQexample.org", source: "pdf" },
        ]),
      );
      expect(ocrThenPdf).toHaveLength(0);

      const bothOcr = await processPage(
        engine,
        ctx,
        makeSourcedPage(0, ["contacto.", "estudioQexample.org"]),
      );
      expect(bothOcr).toHaveLength(1);
      expect(bothOcr[0]?.wordSpan).toEqual({ startIndex: 0, endIndexExclusive: 2 });
    });

    it("email read with Q normalizes to the real address and keeps the read value", async () => {
      const read = await processPage(
        engine,
        ctx,
        makeSourcedPage(0, ["Escribir", "a", "contacto.", "estudioQexample.org", "gracias"]),
      );
      expect(read).toHaveLength(1);
      // `value`: el texto como se leyó, con la `Q` y con el espacio.
      expect(read[0]?.value).toBe("contacto. estudioQexample.org");
      // `normalizedValue`: la `@` restituida, sin el espacio y en minúsculas.
      expect(read[0]?.normalizedValue).toBe("contacto.estudio@example.org");

      // El mismo email leído bien cae en la misma clave de agrupado.
      const wellRead = await processPage(
        engine,
        ctx,
        makeSourcedPage(0, ["Escribir", "a", "Contacto.Estudio@Example.ORG"]),
      );
      expect(wellRead).toHaveLength(1);
      expect(wellRead[0]?.value).toBe("Contacto.Estudio@Example.ORG");
      expect(wellRead[0]?.normalizedValue).toBe(read[0]?.normalizedValue);

      expect(normalizeEmailReadWithQ("info. contacto. estudioQexample.org")).toBe(
        "info.contacto.estudio@example.org",
      );
    });

    // Auxiliar de la implementación: el escáner lineal contra la expresión de
    // referencia del caso 35, que acá es solo un oráculo de tamaños acotados.
    it("Q email scanner matches reference spans and values", () => {
      const reference =
        /\b(?:[a-z0-9._%+-]*[a-z0-9]\. ){0,2}[a-z0-9._%+-]*[a-z0-9]Q[a-z0-9][a-z0-9.-]*\.[a-z]{2,}\b/g;
      const expectedFor = (text: string) => {
        reference.lastIndex = 0;
        const expected: Array<{
          readonly startIndex: number;
          readonly endIndexExclusive: number;
          readonly value: string;
        }> = [];
        let match: RegExpExecArray | null;
        while ((match = reference.exec(text)) !== null) {
          expected.push({
            startIndex: match.index,
            endIndexExclusive: match.index + match[0].length,
            value: match[0],
          });
        }
        return expected;
      };

      let seed = 0x2d1;
      const next = (modulo: number): number => {
        seed = (seed * 48271) % 0x7fffffff;
        return seed % modulo;
      };

      const characters = "abz09._%+-QQQ@ \n,A é";
      const tokens = [
        "a",
        "bc",
        "x9",
        ".",
        "-",
        "Q",
        "Q",
        "Q",
        " ",
        ". ",
        "  ",
        "example",
        ".org",
        ".com",
        "@",
        "A",
        "_",
        "9",
      ];
      const generated: string[] = [];
      for (let sample = 0; sample < 300; sample++) {
        let text = "";
        for (let index = next(90); index > 0; index--) {
          text += characters[next(characters.length)] ?? "x";
        }
        generated.push(text);
      }
      for (let sample = 0; sample < 600; sample++) {
        let text = "";
        for (let index = 3 + next(14); index > 0; index--) {
          text += tokens[next(tokens.length)] ?? "x";
        }
        generated.push(text);
      }

      // Muestras estructuradas: de 0 a 3 tramos «nombre. », un nombre, la `Q`,
      // un dominio y un resto, todo con piezas que a veces se corrompen. Sin
      // ellas casi ninguna muestra al azar llega a ser una coincidencia.
      const nameParts = ["a", "bc", "x9", "a.b", "m-n", "q_r", "Ab", "9", "z.", ".z"];
      const domainParts = ["example.org", "x.co", "a.b.cd", "d.e", "ex-ample.com", "a.b", "e.c1"];
      const separators = [" ", "  ", ", ", " y ", "\n", ""];
      const pick = (list: ReadonlyArray<string>): string => list[next(list.length)] ?? "";
      for (let sample = 0; sample < 600; sample++) {
        let text = "";
        for (let item = 1 + next(3); item > 0; item--) {
          for (let segment = next(4); segment > 0; segment--) {
            text += `${pick(nameParts)}${next(8) === 0 ? "" : ". "}`;
          }
          text += `${pick(nameParts)}${next(10) === 0 ? "q" : "Q"}${pick(domainParts)}`;
          text += next(3) === 0 ? pick(["@x.org", "1", "_", "-", ".", "Q"]) : "";
          text += pick(separators);
        }
        generated.push(text);
      }

      const corpus = [
        "juanQgmail.com",
        "contacto. estudioQexample.org",
        "uno. dos. tres. estudioQexample.org",
        "a. b. c. dQexample.org",
        "aQb.comQc.org",
        "aQb.com. cQd.org",
        "aQb.com.ar y cQd.net",
        "ProQuest.com BanQ.com.ar JUAN.PEREZQGMAIL.COM",
        "-Qexample.org juanQ.example.org Qexample.org",
        "a.b.cQd.e.fg",
        "x. yQa.bc,z. wQd.ef",
        "juanQexample.org@example.net",
        "Pro.xQa.com",
        "name.Qa.com",
        "name. Qa.com",
        "contacto.  estudioQexample.org",
        "contacto.\nestudioQexample.org",
        "juanQexample.com1 juanQexample.com_ juanQexample.com-",
        "éjuanQexample.com juanQexample.comé",
        ...generated,
      ];

      let totalMatches = 0;
      let matchesWithSegments = 0;
      for (const text of corpus) {
        const expected = expectedFor(text);
        const actual = scanEmailReadWithQ(text).map((span) => ({
          ...span,
          value: text.slice(span.startIndex, span.endIndexExclusive),
        }));
        expect(actual, JSON.stringify(text)).toEqual(expected);
        totalMatches += expected.length;
        matchesWithSegments += expected.filter((match) => match.value.includes(". ")).length;
      }
      // El corpus no es vacuo: encuentra coincidencias, y con tramos previos.
      expect(totalMatches).toBeGreaterThan(300);
      expect(matchesWithSegments).toBeGreaterThan(100);
    });

    // El costo lineal se mide en `tests/perf/regex-worst-case.ts` (caso 35, en
    // otro commit). Acá, sin umbral temporal, se corre texto adverso de 200 KiB
    // con muchísimas `Q` y tramos largos: con un escáner cuadrático esto tarda
    // minutos y revienta el timeout de la suite.
    it("Q email scanner finishes on long adversarial text", () => {
      const size = 200_000;
      const adversarial = [
        `${"a".repeat(size)}Q`,
        `${"aQ".repeat(size / 2)}`,
        `${"a.".repeat(size / 2)}Qexample.org`,
        `${"a. ".repeat(size / 3)}bQexample.org`,
        `${"a-".repeat(size / 2)}Qa.b`,
        `${"aQb.".repeat(size / 4)}`,
        `${"x. yQz.".repeat(size / 7)}`,
      ];
      for (const text of adversarial) {
        expect(scanEmailReadWithQ(text).length).toBeGreaterThanOrEqual(0);
      }
      // Control: el texto adverso con un email legible al final lo encuentra.
      const withEmail = `${"a. ".repeat(size / 3)}contacto. estudioQexample.org`;
      const spans = scanEmailReadWithQ(withEmail);
      expect(spans).toHaveLength(1);
      expect(withEmail.slice(spans[0]?.startIndex, spans[0]?.endIndexExclusive)).toMatch(
        /estudioQexample\.org$/,
      );
    });
  });

  /*
   * Caso 36 (§13, ADR-217): dirección con palabra clave. Las oraciones llevan
   * contexto antes y después en minúsculas, para fijar dónde empieza y dónde
   * termina el `value` y no solo que algo se detectó.
   */
  describe("Caso 36: dirección con palabra clave (ADR-217)", () => {
    type AddressCase = readonly [sentence: string, expectedValue: string];

    // Palabra de vía: forma parte del valor. Las abreviaturas, con y sin punto.
    const streetTypeCases: ReadonlyArray<AddressCase> = [
      ["El imputado vive en Av. Corrientes 1980 desde hace años", "Av. Corrientes 1980"],
      ["Reside en avenida Pueyrredón 1999 junto a su familia", "avenida Pueyrredón 1999"],
      ["Reside en la calle Tucumán 1650 junto a su familia", "calle Tucumán 1650"],
      ["Notifíquese en Avda. Rivadavia 4520 de esta ciudad", "Avda. Rivadavia 4520"],
      ["El hecho ocurrió en pasaje Rauch 742 de noche", "pasaje Rauch 742"],
      ["El hecho ocurrió en Pje. Güemes 315 de noche", "Pje. Güemes 315"],
      ["Se constituyó en boulevard Oroño 1260 para notificar", "boulevard Oroño 1260"],
      ["Se constituyó en Bv. Gálvez 2150 para notificar", "Bv. Gálvez 2150"],
      ["Se constituyó en diagonal Norte 615 para notificar", "diagonal Norte 615"],
      ["El imputado vive en Av Corrientes 1980 desde hace años", "Av Corrientes 1980"],
      ["Notifíquese en Avda Rivadavia 4520 de esta ciudad", "Avda Rivadavia 4520"],
      ["El hecho ocurrió en Pje Güemes 315 de noche", "Pje Güemes 315"],
      ["Se constituyó en Bv Gálvez 2150 para notificar", "Bv Gálvez 2150"],
    ];

    // Palabra de domicilio: no forma parte del valor, que arranca en la calle.
    const domicileCases: ReadonlyArray<AddressCase> = [
      ["El actor, con domicilio en Maipú 1434 de esta ciudad", "Maipú 1434"],
      ["La demandada, domiciliada en Sarmiento 742 de Rosario", "Sarmiento 742"],
      ["El demandado, domiciliado en Belgrano 1950 de Rosario", "Belgrano 1950"],
      ["El actor, con domicilio real en Lavalle 385 de esta ciudad", "Lavalle 385"],
      ["El inmueble sito en Mitre 1985 de esta ciudad", "Mitre 1985"],
      ["La finca sita en Alsina 455 de esta ciudad", "Alsina 455"],
      ["Fijó domicilio legal en Viamonte 867 a estos efectos", "Viamonte 867"],
    ];

    it("keyword address is detected after a street-type word", async () => {
      for (const [sentence, expectedValue] of streetTypeCases) {
        expect(await addressValuesOf(engine, ctx, sentence), sentence).toEqual([expectedValue]);
      }
    });

    it("keyword address after a domicile phrase starts at the street name", async () => {
      for (const [sentence, expectedValue] of domicileCases) {
        expect(await addressValuesOf(engine, ctx, sentence), sentence).toEqual([expectedValue]);
      }
    });

    it("keyword address is detected in all-caps text with and without accents", async () => {
      const withoutAccents = (text: string): string => text.normalize("NFD").replace(/\p{M}/gu, "");

      for (const [sentence, expectedValue] of [...streetTypeCases, ...domicileCases]) {
        const withAccents = sentence.toUpperCase();
        expect(await addressValuesOf(engine, ctx, withAccents), withAccents).toEqual([
          expectedValue.toUpperCase(),
        ]);

        const plain = withoutAccents(withAccents);
        expect(await addressValuesOf(engine, ctx, plain), plain).toEqual([
          withoutAccents(expectedValue.toUpperCase()),
        ]);
      }
    });
  });

  // ─── 1.1, F1: el generador de formatos (ADR-220, ADR-221 §2) ───

  describe("Catálogo (ADR-221 §2)", () => {
    it("getCatalog returns the AR and universal formats in run order", () => {
      const catalog = getCatalog("AR");
      expect(catalog.map((info) => info.id)).toEqual(DEFAULT_PATTERNS_AR.map((p) => p.id));
      expect(BASE_CATALOG.map(({ info }) => info)).toEqual(catalog);
      // El patrón envuelto es el mismo objeto de DEFAULT_PATTERNS_AR.
      expect(BASE_CATALOG.map(({ pattern }) => pattern)).toEqual([...DEFAULT_PATTERNS_AR]);

      const byId = new Map(catalog.map((info) => [info.id, info]));
      expect(byId.get("phone-mobile-ar")).toMatchObject({
        country: "AR",
        name: "Celular",
        kind: "control",
      });
      expect(byId.get("email")).toMatchObject({ country: "universal", kind: "control" });
      expect(byId.get("caratula-ar")?.country).toBe("universal");

      // Cinco `structure`, con su definición; el resto no la lleva.
      const structure = catalog.filter((info) => info.kind === "structure");
      expect(structure.map((info) => info.id)).toEqual([
        "dni-ar",
        "phone-landline-ar",
        "plate-vieja-ar",
        "plate-mercosur-ar",
        "plate-mercosur-moto-ar",
      ]);
      for (const info of structure) {
        expect(info.definition?.id).toBe(`fmt:base:${info.id}`);
        expect(info.definition?.entityType).toBe(info.entityType);
        expect(info.definition?.variants).toHaveLength(1);
      }
      expect(catalog.filter((info) => info.kind === "control").every((i) => !i.definition)).toBe(
        true,
      );
    });
  });

  describe("Formatos del generador (ADR-220)", () => {
    // Caso 40: el texto de la ocurrencia de cada pieza. Las páginas se arman
    // con `Page.text` partido por espacios; cada ejemplo va en su propia página.
    const values = async (format: FormatDefinition, text: string): Promise<ReadonlyArray<string>> =>
      (await userFormatOccurrences([format], text)).map((occurrence) => occurrence.value);

    it("user format pieces: context, fixed text, optional part, separators and variants", async () => {
      // Contexto.
      const cbu = makeFormat(1, CBU_TYPE.id, [digits(22)], { contextBefore: ["CBU"] });
      const account = "0170099220000067797370";
      expect(await values(cbu, `CBU: ${account}`)).toEqual([account]);
      expect(await values(cbu, `cbu ${account}`)).toEqual([account]);
      expect(await values(cbu, account)).toEqual([]);
      expect(await values(cbu, `CBU${account}`)).toEqual([]);
      // La palabra de contexto no forma parte del match, y tiene borde.
      expect(await values(cbu, `XCBU ${account}`)).toEqual([]);

      // Texto fijo, con pliegue de mayúsculas.
      const fixed = makeFormat(2, CBU_TYPE.id, [fixedText("AR-"), digits(6)]);
      expect(await values(fixed, "ar-123456")).toEqual(["ar-123456"]);
      expect(await values(fixed, "AR-123456")).toEqual(["AR-123456"]);

      // Parte opcional.
      const withOptional = makeFormat(3, CBU_TYPE.id, [
        digits(4),
        optionalOf(separator(["/"]), digits(4)),
      ]);
      expect(await values(withOptional, "1234/2024")).toEqual(["1234/2024"]);
      expect(await values(withOptional, "1234")).toEqual(["1234"]);

      // Separadores: el opcional con dos caracteres. Con el origen en el orden, el
      // formato propio emite junto a `phone-mobile-ar` (tipos distintos, caso 46).
      const separators = makeFormat(4, CBU_TYPE.id, [
        digits(2),
        separator([" ", "-"], true),
        digits(8),
      ]);
      expect(await values(separators, "20 12345678")).toEqual(["20 12345678"]);
      expect(await values(separators, "20-12345678")).toEqual(["20-12345678"]);
      expect(await values(separators, "2012345678")).toEqual(["2012345678"]);

      // Variantes: cualquiera de las dos emite.
      const variants = makeFormat(5, CBU_TYPE.id, [digits(5), separator(["/"]), letters(2)], {
        variants: [
          [digits(5), separator(["/"]), letters(2)],
          [letters(3), separator(["-"]), digits(4)],
        ],
      });
      expect(await values(variants, "12345/ab")).toEqual(["12345/ab"]);
      expect(await values(variants, "abc-1234")).toEqual(["abc-1234"]);
    });

    it("user format takes the leftmost longest match", async () => {
      const format = makeFormat(1, CBU_TYPE.id, [digits(4)], {
        variants: [[digits(4)], [digits(4), separator(["-"]), digits(4)]],
      });
      // Un solo match, el más largo desde la izquierda; no "1234" más "5678".
      expect(await userFormatOccurrences([format], "1234-5678")).toHaveLength(1);
      expect((await userFormatOccurrences([format], "1234-5678")).map((o) => o.value)).toEqual([
        "1234-5678",
      ]);

      // Sigue desde el final del match: dos matches seguidos, sin solaparse.
      expect((await userFormatOccurrences([format], "1234-5678 9012")).map((o) => o.value)).toEqual(
        ["1234-5678", "9012"],
      );

      // Más largo gana aunque la variante corta aparezca primero en la definición.
      expect(testFormat(format, "x 1234-5678 y")).toEqual([{ start: 2, end: 11 }]);
    });

    it("user format normalizes like its type and masks by characters", async () => {
      // Bajo un tipo propio: alphanumericKey, sin maskFormat.
      const own = makeFormat(1, CBU_TYPE.id, [
        digits(4),
        separator(["-"]),
        digits(4),
        separator([" "]),
        digits(2),
      ]);
      const [ownOccurrence] = await userFormatOccurrences([own], "0170-0994 11");
      expect(ownOccurrence?.value).toBe("0170-0994 11");
      expect(ownOccurrence?.normalizedValue).toBe("0170099411");
      expect(ownOccurrence?.maskFormat).toBeUndefined();
      expect(ownOccurrence).not.toHaveProperty("maskFormat");
      expect(ownOccurrence?.formatId).toBe(own.id);
      expect(ownOccurrence?.formatOrigin).toBe("user");

      // Bajo DNI: el normalizador del tipo, tras quitar los separadores del
      // generador, y la máscara por caracteres.
      const dni = makeFormat(2, EntityType.DNI, [
        digits(2),
        separator(["-"]),
        digits(3),
        separator(["-"]),
        digits(3),
      ]);
      const [dniOccurrence] = await userFormatOccurrences([dni], "34-567-891");
      expect(dniOccurrence?.entityType).toBe(EntityType.DNI);
      expect(dniOccurrence?.normalizedValue).toBe("34567891");
      expect(dniOccurrence?.maskFormat).toBe("XX-XXX-XXX");

      // Los demás tipos base que admiten formatos propios.
      const cases: ReadonlyArray<
        readonly [EntityType, ReadonlyArray<FormatPiece>, string, string]
      > = [
        [
          EntityType.CUIT,
          [digits(2), separator(["-"]), digits(8), separator(["-"]), digits(1)],
          "20-12345678-1",
          "20123456781",
        ],
        [
          EntityType.Phone,
          [digits(3), separator([" ", "-"]), digits(6)],
          "221 456789",
          "221456789",
        ],
        [EntityType.License, [letters(2), separator(["-"]), digits(5)], "mp-12345", "MP12345"],
        [
          EntityType.Plate,
          [letters(3), separator([" "]), digits(3), separator([" "]), letters(1)],
          "abc 123 d",
          "ABC123D",
        ],
      ];
      for (const [type, pieces, text, expected] of cases) {
        const occurrences = await userFormatOccurrences([makeFormat(3, type, pieces)], text);
        expect(occurrences[0]?.normalizedValue, `${type}: ${text}`).toBe(expected);
        expect(occurrences[0]?.maskFormat, `${type}: ${text}`).toBe(
          text.replace(/[\p{L}\p{N}]/gu, "X"),
        );
      }
    });
  });

  describe("Catálogo y colisiones (ADR-221 §2, ADR-222, ADR-223 §2)", () => {
    // Corre `process` sobre una página (el texto se parte por espacios, como
    // `Page.text`) con la configuración dada y devuelve las ocurrencias.
    const run = async (
      detection: Parameters<typeof createDetectionContext>[0],
      text: string,
    ): Promise<ReadonlyArray<EntityFound["occurrence"]>> => {
      const runEngine = new RegexEngine();
      const runCtx = createDetectionContext(detection);
      await runEngine.init(runCtx);
      const occurrences = await processPage(runEngine, runCtx, makePage(0, text.split(" ")));
      await runEngine.dispose();
      return occurrences;
    };
    const summary = (occurrences: ReadonlyArray<EntityFound["occurrence"]>) =>
      occurrences.map((o) => [o.value, o.entityType, o.formatId, o.formatOrigin]);

    // Caso 38.
    it("a disabled base format does not run", async () => {
      const text = "0221-4567890 DNI 34.567.891";
      const all = await run({}, text);
      expect(all.filter((o) => o.entityType === EntityType.Phone)).toHaveLength(1);

      const withoutLandline = await run(
        { baseFormats: [{ formatId: "phone-landline-ar", enabled: false }] },
        text,
      );
      expect(withoutLandline.filter((o) => o.entityType === EntityType.Phone)).toEqual([]);
      // El resto del catálogo sigue igual: lo que emitía otro formato sigue ahí.
      // (Sin el fijo, "4567890" deja de quedar tapado y sale como DNI.)
      for (const kept of summary(all.filter((o) => o.formatId !== "phone-landline-ar"))) {
        expect(summary(withoutLandline)).toContainEqual(kept);
      }
      expect(withoutLandline.map((o) => o.formatId)).toContain("dni-ar");

      // Un formato con `enabled: true` explícito corre como uno sin entrada.
      const explicit = await run(
        { baseFormats: [{ formatId: "phone-landline-ar", enabled: true }] },
        text,
      );
      expect(summary(explicit)).toEqual(summary(all));
    });

    // Caso 39.
    it("an enabled edited copy replaces its base format", async () => {
      const dniCopy = (enabled: boolean) =>
        makeFormat(
          1,
          EntityType.DNI,
          [digits(1, 2), separator(["."], true), digits(3), separator(["."], true), digits(3)],
          { basedOn: "dni-ar", enabled },
        );
      const dniOccurrences = async (enabled: boolean) =>
        (await run({ userFormats: [dniCopy(enabled)] }, "DNI 34.567.891")).filter(
          (o) => o.entityType === EntityType.DNI,
        );

      // Prendida: corre la copia y no el original, aunque `baseFormats` no lo apague.
      const replaced = await dniOccurrences(true);
      expect(replaced).toHaveLength(1);
      expect(replaced[0]?.value).toBe("34.567.891");
      expect(replaced[0]?.formatId).toBe(formatIdOf(1));
      expect(replaced[0]?.formatOrigin).toBe("user");

      // Apagada: vuelve a correr el original.
      const original = await dniOccurrences(false);
      expect(original).toHaveLength(1);
      expect(original[0]?.formatId).toBe("dni-ar");
      expect(original[0]?.formatOrigin).toBe("base");
      expect(original[0]?.normalizedValue).toBe(replaced[0]?.normalizedValue);
    });

    // Caso 46.
    it("a user format and a base format of different types on the same span are both emitted", async () => {
      const cbu = makeFormat(1, CBU_TYPE.id, [digits(8)]);
      const occurrences = await run({ userTypes: [CBU_TYPE], userFormats: [cbu] }, "34567891");
      expect(summary(occurrences)).toEqual([
        ["34567891", CBU_TYPE.id, cbu.id, "user"],
        ["34567891", EntityType.DNI, "dni-ar", "base"],
      ]);
    });

    it("a user format that contains a base match wins without conflict", async () => {
      const legajo = makeFormat(1, LEGAJO_TYPE.id, [digits(4), separator(["/"]), digits(8)]);
      const occurrences = await run(
        { userTypes: [LEGAJO_TYPE], userFormats: [legajo] },
        "2024/34567891",
      );
      expect(summary(occurrences)).toEqual([["2024/34567891", LEGAJO_TYPE.id, legajo.id, "user"]]);
    });

    it("same type and same length: the user format wins", async () => {
      const own = makeFormat(1, EntityType.Phone, [
        fixedText("0"),
        digits(3),
        separator(["-"]),
        digits(7),
      ]);
      const occurrences = await run({ userFormats: [own] }, "0221-4567890");
      expect(summary(occurrences)).toEqual([["0221-4567890", EntityType.Phone, own.id, "user"]]);
    });

    it("two crossing base formats resolve as before", async () => {
      // `phone-mobile-ar` matchea "+54 20-34567891" y `cuit-ar` "20-34567891-4":
      // se cruzan, ninguno contiene al otro y los dos son base. Gana el más
      // largo (caso 10); sin un formato propio, `emitirAmbos` es falso.
      const occurrences = await run({}, "+54 20-34567891-4");
      expect(summary(occurrences)).toEqual([
        ["+54 20-34567891", EntityType.Phone, "phone-mobile-ar", "base"],
      ]);
    });
  });

  // Caso 50: las definiciones `structure` dan los mismos tramos que su `RegExp`.
  describe("Equivalencia de los formatos structure (ADR-220 §4)", () => {
    const structureFormats = BASE_CATALOG.filter(({ info }) => info.kind === "structure");
    const allBaseIds = BASE_CATALOG.map(({ info }) => info.id);

    // Lo que emite `process` con el formato base solo, y con su copia sola: los
    // dos lados pasan por la guarda de corrida y el recorte.
    const emit = async (
      formatId: string,
      side: "base" | "copy",
      text: string,
    ): Promise<ReadonlyArray<ReadonlyArray<unknown>>> => {
      const info = structureFormats.find((entry) => entry.info.id === formatId)?.info;
      if (info?.definition === undefined) throw new Error(`sin definición: ${formatId}`);
      const runEngine = new RegexEngine();
      const runCtx = createDetectionContext(
        side === "base"
          ? {
              baseFormats: allBaseIds
                .filter((id) => id !== formatId)
                .map((id) => ({ formatId: id, enabled: false })),
            }
          : {
              baseFormats: allBaseIds.map((id) => ({ formatId: id, enabled: false })),
              userFormats: [
                { ...info.definition, id: formatIdOf(1), basedOn: formatId, enabled: true },
              ],
            },
      );
      await runEngine.init(runCtx);
      const occurrences = await processPage(runEngine, runCtx, makePage(0, text.split(" ")));
      await runEngine.dispose();
      // Los tramos: valor, tipo y palabras (la máscara de un base es fija; la de la copia, por caracteres).
      return occurrences.map((o) => [o.value, o.entityType, o.wordSpan, o.bbox]);
    };

    // Los textos de §13 y los de los casos de los formatos base.
    const corpus: ReadonlyArray<string> = [
      "DNI 34.567.891",
      "34.567.891",
      "34567891",
      "1.234.567",
      "12.345.678,",
      "X12345678",
      "12345678Y",
      "123456789",
      "(12345678)",
      "12345678.",
      "CUIT 20-12345678-9",
      "20-34567891-4",
      "0221-4567890",
      "011 4567-8902",
      "0221 456 7890",
      "02965 123 4567",
      "011-4567-8902",
      "0221-4567890.",
      "+54 11 1234-5678",
      "ABC 123",
      "ABC-123",
      "ABC123",
      "abc 123",
      "AB 123 CD",
      "AB-123-CD",
      "AB123CD",
      "A 123 BCD",
      "A123BCD",
      "patente ABC 123, vence 15/03/2030.",
      "Matrícula profesional MP-12345-6",
      "ley 24.240 art. 5",
      "PP-13-00-000000-24/00",
      "CBU 0170099220000067797370",
      "34-567-891",
      "2024/34567891",
      "34567891 0221-4567890 ABC 123",
    ];

    it("structure definitions match their RegExp on the regex corpus", async () => {
      expect(structureFormats.map(({ info }) => info.id)).toEqual([
        "dni-ar",
        "phone-landline-ar",
        "plate-vieja-ar",
        "plate-mercosur-ar",
        "plate-mercosur-moto-ar",
      ]);
      let compared = 0;
      for (const { info } of structureFormats) {
        for (const text of corpus) {
          const fromBase = await emit(info.id, "base", text);
          const fromCopy = await emit(info.id, "copy", text);
          expect(fromCopy, `${info.id}: ${text}`).toEqual(fromBase);
          compared += fromBase.length;
        }
      }
      // El corpus ejercita de verdad a los cinco formatos.
      expect(compared).toBeGreaterThan(10);

      // Las diferencias de borde que quedan fuera del corpus («Definiciones
      // equivalentes»): un dato pegado a `_`, y uno con letras pegado a una
      // letra no ASCII.
      expect(await emit("dni-ar", "copy", "_12345678")).toHaveLength(1);
      expect(await emit("dni-ar", "base", "_12345678")).toHaveLength(0);
      expect(await emit("plate-vieja-ar", "base", "ÑABC 123")).toHaveLength(1);
      expect(await emit("plate-vieja-ar", "copy", "ÑABC 123")).toHaveLength(0);
    });
  });

  describe("Funciones puras del generador (ADR-220 §3)", () => {
    const valid = makeFormat(1, CBU_TYPE.id, [digits(4)]);
    const context: FormatValidationContext = { userTypes: [CBU_TYPE], existingFormats: [] };
    const codesOf = (definition: FormatDefinition, ctx = context): FormatIssueCode[] =>
      validateFormat(definition, ctx).issues.map((issue) => issue.code);

    it("validateFormat reports each issue code", () => {
      expect(validateFormat(valid, context)).toEqual({ ok: true, issues: [] });

      // Nombre.
      expect(validateFormat({ ...valid, name: "  " }, context).issues).toEqual([
        { code: "name_empty" },
      ]);
      expect(codesOf({ ...valid, name: "x".repeat(FORMAT_MAX_TEXT + 1) })).toEqual([
        "name_too_long",
      ]);
      expect(
        codesOf(
          { ...valid, name: "Mi fórmato" },
          {
            userTypes: [CBU_TYPE],
            existingFormats: [{ id: formatIdOf(9), name: "MI FORMATO" }],
          },
        ),
      ).toEqual(["name_taken"]);

      // Variantes.
      expect(codesOf({ ...valid, variants: [] })).toEqual(["no_variants"]);
      expect(
        codesOf({
          ...valid,
          variants: Array.from({ length: FORMAT_MAX_VARIANTS + 1 }, () => [digits(1)]),
        }),
      ).toEqual(["too_many_variants"]);
      expect(validateFormat({ ...valid, variants: [[digits(1)], []] }, context).issues).toEqual([
        { code: "variant_empty", variantIndex: 1 },
      ]);
      expect(
        validateFormat({ ...valid, variants: [[digits(1)], [fixedText("A")]] }, context).issues,
      ).toEqual([{ code: "variant_without_chars", variantIndex: 1 }]);
      expect(
        validateFormat(
          {
            ...valid,
            variants: [
              [digits(1), ...Array.from({ length: FORMAT_MAX_PIECES }, () => separator(["-"]))],
            ],
          },
          context,
        ).issues,
      ).toEqual([{ code: "too_many_pieces", variantIndex: 0 }]);

      // Piezas: con su variantIndex y pieceIndex.
      const withPiece = (piece: FormatPiece): FormatDefinition => ({
        ...valid,
        variants: [[digits(1), piece]],
      });
      expect(validateFormat(withPiece(digits(0, 3)), context).issues).toEqual([
        { code: "chars_range_invalid", variantIndex: 0, pieceIndex: 1 },
      ]);
      expect(validateFormat(withPiece(digits(5, 3)), context).issues).toEqual([
        { code: "chars_range_invalid", variantIndex: 0, pieceIndex: 1 },
      ]);
      expect(validateFormat(withPiece(digits(1, FORMAT_MAX_REPEAT + 1)), context).issues).toEqual([
        { code: "chars_repeat_too_large", variantIndex: 0, pieceIndex: 1 },
      ]);
      expect(validateFormat(withPiece(fixedText("")), context).issues).toEqual([
        { code: "text_empty", variantIndex: 0, pieceIndex: 1 },
      ]);
      expect(
        validateFormat(withPiece(fixedText("x".repeat(FORMAT_MAX_TEXT + 1))), context).issues,
      ).toEqual([{ code: "text_too_long", variantIndex: 0, pieceIndex: 1 }]);
      expect(validateFormat(withPiece(separator([])), context).issues).toEqual([
        { code: "separator_empty", variantIndex: 0, pieceIndex: 1 },
      ]);
      expect(validateFormat(withPiece(optionalOf()), context).issues).toEqual([
        { code: "optional_empty", variantIndex: 0, pieceIndex: 1 },
      ]);
      // El índice cuenta las piezas de un optional en orden: el anidado es la 3.ª.
      expect(validateFormat(withPiece(optionalOf(optionalOf(digits(1)))), context).issues).toEqual([
        { code: "optional_nested", variantIndex: 0, pieceIndex: 2 },
      ]);

      // Contexto.
      expect(codesOf({ ...valid, contextBefore: [""] })).toEqual(["context_empty"]);
      expect(codesOf({ ...valid, contextBefore: [] })).toEqual(["context_empty"]);
      expect(codesOf({ ...valid, contextBefore: ["x".repeat(FORMAT_MAX_TEXT + 1)] })).toEqual([
        "context_too_long",
      ]);
      expect(
        codesOf({
          ...valid,
          contextBefore: Array.from({ length: FORMAT_MAX_CONTEXT + 1 }, (_, i) => `w${i}`),
        }),
      ).toEqual(["too_many_context_words"]);

      // Nombres de variante (ADR-233).
      const twoVariants: FormatDefinition = { ...valid, variants: [[digits(1)], [digits(2)]] };
      expect(
        validateFormat({ ...twoVariants, variantNames: ["Con guiones", "Con guiones"] }, context),
      ).toEqual({ ok: true, issues: [] });
      expect(validateFormat({ ...twoVariants, variantNames: ["", "   "] }, context).ok).toBe(true);
      // En blanco, de cualquier largo, es el automático: no se mide (revisión de ADR-233).
      expect(
        validateFormat(
          { ...twoVariants, variantNames: [" ".repeat(FORMAT_MAX_TEXT + 1), " ".repeat(41)] },
          context,
        ).ok,
      ).toBe(true);
      // Los que sobran no se miden: alcanza con variant_names_mismatch.
      expect(
        validateFormat({ ...twoVariants, variantNames: ["a", "b", "x".repeat(41)] }, context)
          .issues,
      ).toEqual([{ code: "variant_names_mismatch" }]);
      expect(
        validateFormat(
          { ...twoVariants, variantNames: ["a", "x".repeat(FORMAT_MAX_TEXT + 1)] },
          context,
        ).issues,
      ).toEqual([{ code: "variant_name_too_long", variantIndex: 1 }]);
      expect(
        validateFormat({ ...twoVariants, variantNames: ["x".repeat(FORMAT_MAX_TEXT)] }, context)
          .issues,
      ).toEqual([{ code: "variant_names_mismatch" }]);
      expect(codesOf({ ...twoVariants, variantNames: ["a", "b", "c"] })).toEqual([
        "variant_names_mismatch",
      ]);

      // Estados: ocho variantes de 64 dígitos pasan de FORMAT_MAX_STATES; siete no.
      const wide = (count: number): FormatDefinition => ({
        ...valid,
        variants: Array.from({ length: count }, () => [digits(FORMAT_MAX_REPEAT)]),
      });
      expect(codesOf(wide(FORMAT_MAX_VARIANTS))).toEqual(["too_many_states"]);
      expect(codesOf(wide(7))).toEqual([]);

      // Tipo.
      expect(
        codesOf({ ...valid, entityType: "user:00000000-0000-4000-8000-00000000ffff" }),
      ).toEqual(["type_unknown"]);
      expect(codesOf({ ...valid, entityType: EntityType.Email })).toEqual(["type_not_admitted"]);
      expect(codesOf({ ...valid, entityType: EntityType.DNI })).toEqual([]);

      // Id.
      expect(codesOf({ ...valid, id: "fmt:123" })).toEqual(["id_invalid"]);
      expect(codesOf({ ...valid, id: "fmt:base:dni-ar" })).toEqual(["id_invalid"]);
      expect(codesOf({ ...valid, id: formatIdOf(1).replace("-4000-", "-1000-") })).toEqual([
        "id_invalid",
      ]);
    });

    it("testFormat finds the same spans as process", async () => {
      const format = makeFormat(1, CBU_TYPE.id, [digits(5)]);
      // La guarda de corrida y los bordes valen para las dos entradas.
      const text = "Ref 12345 y 67890. EXP-11111 ok (22222) 123456 x12345";
      const spans = testFormat(format, text);
      const occurrences = await userFormatOccurrences([format], text);

      expect(spans.map(({ start, end }) => text.slice(start, end))).toEqual([
        "12345",
        "67890",
        "22222",
      ]);
      expect(occurrences.map((o) => o.value)).toEqual(
        spans.map(({ start, end }) => text.slice(start, end)),
      );

      // `enabled` no cuenta, y un problema de forma da `[]`.
      expect(testFormat({ ...format, enabled: false }, text)).toEqual(spans);
      expect(testFormat({ ...format, variants: [[fixedText("A")]] }, "A")).toEqual([]);
      // Nombre y tipo no cambian qué se reconoce.
      expect(testFormat({ ...format, name: "", entityType: EntityType.Email }, text)).toEqual(
        spans,
      );

      // Contexto y borde con el ejemplo de la ficha: 8 dígitos, sin base de por medio.
      const eight = makeFormat(2, CBU_TYPE.id, [digits(8)]);
      expect(testFormat(eight, "(12345678) 12345678. 123456789 X12345678 12345678Y")).toEqual([
        { start: 1, end: 9 },
        { start: 11, end: 19 },
      ]);
    });

    it("variant names do not change what testFormat finds", () => {
      const base = makeFormat(1, CBU_TYPE.id, [digits(5)], {
        variants: [[digits(5)], [fixedText("N-"), digits(3)]],
      });
      const text = "Ref 12345 y N-678 y 67890.";
      const expected = testFormat(base, text);
      expect(expected.length).toBeGreaterThan(0);

      expect(testFormat({ ...base, variantNames: ["Cinco", "Con N"] }, text)).toEqual(expected);
      expect(testFormat({ ...base, variantNames: ["", "  "] }, text)).toEqual(expected);
      // Un nombre demasiado largo no impide probar.
      const long = "x".repeat(FORMAT_MAX_TEXT + 1);
      expect(testFormat({ ...base, variantNames: [long, "b"] }, text)).toEqual(expected);
      expect(testFormat({ ...base, variantNames: ["solo uno"] }, text)).toEqual(expected);
    });

    it("compareFormat ignores variant names", () => {
      const a = makeFormat(1, CBU_TYPE.id, [digits(5)], { variantNames: ["Cinco"] });
      const b = makeFormat(2, CBU_TYPE.id, [digits(5)], { variantNames: ["Otro nombre"] });
      const others = { country: "AR" as const, baseFormats: [], userFormats: [b], catalogRefs: [] };

      expect(compareFormat(a, others).identicalTo).toBe(b.id);
      // Sin el campo, también: el nombre no entra en la forma canónica.
      const unnamed = makeFormat(1, CBU_TYPE.id, [digits(5)]);
      expect(compareFormat(unnamed, others).identicalTo).toBe(b.id);
    });

    it("compareFormat detects identical structure regardless of order and case", () => {
      const a = makeFormat(
        1,
        CBU_TYPE.id,
        [fixedText("AR-"), digits(6), separator([" ", "-"], true), letters(2)],
        {
          variants: [
            [fixedText("AR-"), digits(6), separator([" ", "-"], true), letters(2)],
            [digits(3), separator(["/", "-", "/"]), digits(4)],
          ],
          contextBefore: ["Cuenta", "CBU"],
        },
      );
      const b = makeFormat(2, EntityType.DNI, [], {
        name: "Otro nombre",
        enabled: false,
        basedOn: "dni-ar",
        variants: [
          [digits(3), separator(["-", "/"]), digits(4)],
          [fixedText("ar-"), digits(6), separator(["-", " "], true), letters(2)],
        ],
        contextBefore: ["cbu", "CUENTA", "cuenta"],
      });
      const others = { country: "AR" as const, baseFormats: [], userFormats: [b], catalogRefs: [] };

      const result = compareFormat(a, others);
      expect(result.identicalTo).toBe(b.id);
      // Un formato idéntico figura solo en identicalTo.
      expect(result.overlaps.map((overlap) => overlap.formatId)).not.toContain(b.id);

      // Una diferencia de estructura ya no es idéntico.
      const c = { ...b, variants: [[digits(3), separator(["-"]), digits(4)]] };
      expect(compareFormat(a, { ...others, userFormats: [c] }).identicalTo).toBeNull();
    });

    it("compareFormat gives the shortest shared text against an automaton format", () => {
      const eightDigits = makeFormat(1, CBU_TYPE.id, [digits(8)]);
      const none = { country: "AR" as const, baseFormats: [], userFormats: [], catalogRefs: [] };

      const result = compareFormat(eightDigits, none);
      expect(result.identicalTo).toBeNull();
      // dni-ar es `structure`: el texto más corto que reconocen los dos.
      expect(result.overlaps).toContainEqual({ formatId: "dni-ar", example: "11111111" });

      // Un formato base apagado no se compara.
      const dniOff = { ...none, baseFormats: [{ formatId: "dni-ar", enabled: false }] };
      expect(
        compareFormat(eightDigits, dniOff).overlaps.map((overlap) => overlap.formatId),
      ).not.toContain("dni-ar");

      // Con una copia editada prendida, se compara contra la copia (propia), no contra el original.
      const copy = makeFormat(2, EntityType.DNI, [digits(7, 9)], { basedOn: "dni-ar" });
      const withCopy = compareFormat(eightDigits, { ...none, userFormats: [copy] });
      const ids = withCopy.overlaps.map((overlap) => overlap.formatId);
      expect(ids).toContain(copy.id);
      expect(ids).not.toContain("dni-ar");
      expect(withCopy.overlaps.find((o) => o.formatId === copy.id)?.example).toBe("11111111");

      // Los propios apagados también se comparan, y las referencias también.
      const off = makeFormat(3, EntityType.Phone, [digits(8)], { enabled: false });
      expect(compareFormat(eightDigits, { ...none, userFormats: [off] }).identicalTo).toBe(off.id);
      const ref = {
        id: "ref:00000000-0000-4000-8000-000000000001",
        country: "AR" as const,
        catalogFormatId: "dni-ar",
        enabled: false,
      };
      expect(compareFormat(eightDigits, { ...none, catalogRefs: [ref] }).overlaps).toContainEqual({
        formatId: ref.id,
        example: "11111111",
      });

      // Formatos que no comparten ningún texto, y nunca contra sí mismo.
      const letters3 = makeFormat(4, CBU_TYPE.id, [letters(3)]);
      expect(
        compareFormat(eightDigits, { ...none, userFormats: [letters3] }).overlaps.map(
          (overlap) => overlap.formatId,
        ),
      ).not.toContain(letters3.id);
      expect(
        compareFormat(eightDigits, { ...none, userFormats: [eightDigits] }).identicalTo,
      ).toBeNull();
    });

    it("compareFormat finds overlap with a control format by examples", () => {
      const email = makeFormat(1, CBU_TYPE.id, [
        letters(3, 10),
        fixedText("@"),
        letters(3, 10),
        fixedText(".com"),
      ]);
      const none = { country: "AR" as const, baseFormats: [], userFormats: [], catalogRefs: [] };

      const result = compareFormat(email, none);
      expect(result.overlaps).toContainEqual({ formatId: "email", example: "AAA@AAA.com" });

      // Apagar el control lo saca de la comparación.
      const emailOff = { ...none, baseFormats: [{ formatId: "email", enabled: false }] };
      expect(
        compareFormat(email, emailOff).overlaps.map((overlap) => overlap.formatId),
      ).not.toContain("email");

      // Un formato que ningún control reconoce no tiene solapamiento con ellos.
      const lettersOnly = makeFormat(2, CBU_TYPE.id, [letters(4, 6)]);
      const controlIds = ["cuit-ar", "email", "iban", "credit-card", "date-ar", "license-ar"];
      const overlapIds = compareFormat(lettersOnly, none).overlaps.map((o) => o.formatId);
      expect(overlapIds.filter((id) => controlIds.includes(id))).toEqual([]);
    });
  });

  describe("la capa invisible de un escaneo (ADR-245 §4)", () => {
    it("findLiteral searches the hidden layer and searchText does not (ADR-245)", async () => {
      // "Ana Gómez" solo está en la capa; el OCR la leyó mal.
      const page = makeHiddenLayerPage(0, ["Aha", "Gomez"], ["Firma", "de", "Ana", "Gómez", "hoy"]);
      const document = makeDocument("doc-hidden-literal", [page]);
      const busEmitSpy = vi.spyOn(ctx.bus, "emit");
      busEmitSpy.mockClear();

      const output = await engine.findLiteral(
        { document, value: "Ana Gómez", entityType: EntityType.Person },
        ctx,
      );

      const found = busEmitSpy.mock.calls
        .filter(([, event]) => event === EngineEvents.ENTITY_FOUND)
        .map(([, , payload]) => (payload as EntityFound).occurrence);
      expect(output.occurrenceCount).toBe(1);
      expect(found).toHaveLength(1);
      expect(found[0]?.fromHiddenLayer).toBe(true);
      expect(found[0]?.wordSpan).toEqual({ startIndex: 2, endIndexExclusive: 4 });
      expect(found[0]?.bbox).toMatchObject({ y: 300 });
      expect(found[0]?.source).toBe("manual");

      // La lupa muestra lo que se ve: no mira la capa.
      expect(engine.searchText({ document, query: "Ana Gómez" })).toEqual([]);
      // Un literal que el OCR sí leyó se encuentra en la fuente del OCR, sin marca.
      busEmitSpy.mockClear();
      await engine.findLiteral({ document, value: "Gomez", entityType: EntityType.Person }, ctx);
      const fromOcr = busEmitSpy.mock.calls
        .filter(([, event]) => event === EngineEvents.ENTITY_FOUND)
        .map(([, , payload]) => (payload as EntityFound).occurrence);
      expect(fromOcr.map((o) => o.fromHiddenLayer)).toEqual([undefined, true]);
    });

    it("pages without a hidden layer give the same output as before (ADR-245)", async () => {
      const page = makePage(0, ["DNI", "34.567.891", "y", "juan.perez@example.com"]);
      const occurrences = await processPage(engine, ctx, page);
      expect(occurrences.map((o) => o.entityType)).toEqual([EntityType.DNI, EntityType.Email]);
      expect(occurrences.every((o) => !("fromHiddenLayer" in o))).toBe(true);

      // Una página con la capa vacía sigue su camino: solo cuenta lo que dice el texto.
      const emptyLayer = {
        ...makeHiddenLayerPage(0, ["DNI", "34.567.891"], []),
        hiddenLayer: { words: [], text: "" },
      };
      const fromOcrOnly = await processPage(engine, ctx, emptyLayer);
      expect(fromOcrOnly).toHaveLength(1);
      expect(fromOcrOnly[0]?.fromHiddenLayer).toBeUndefined();

      // Sin texto de OCR pero con capa: se recorre la capa.
      const ocrFailed = {
        ...makeHiddenLayerPage(0, [], ["DNI", "34.567.891"]),
        words: [],
        text: "",
      };
      const fromLayerOnly = await processPage(engine, ctx, ocrFailed);
      expect(fromLayerOnly).toHaveLength(1);
      expect(fromLayerOnly[0]?.fromHiddenLayer).toBe(true);
    });
  });

  describe("Montos, citas y más formas de escribir un dato (ADR-275)", () => {
    const occurrencesOf = (sentence: string) =>
      processPage(engine, ctx, makePage(0, sentence.split(" ")));

    async function found(sentence: string, entityType: EntityType) {
      const occurrences = await occurrencesOf(sentence);
      return occurrences.filter((o) => o.entityType === entityType);
    }

    // Caso 58.
    it("an amount of money is not a DNI", async () => {
      for (const amount of [
        "$ 12.345.678,50",
        "$12.345.678",
        "US$ 12.345.678",
        "U$S 12.345.678",
        "€ 12.345.678",
        "ARS 12.345.678",
        "USD 12.345.678",
        "12.345.678 pesos",
        "12.345.678 DÓLARES",
        "12.345.678 dolares",
        "12.345.678 DOLARES",
        "12.345.678 euros",
        "12.345.678,50",
        "12.345.678,5",
      ]) {
        await expect(found(amount, EntityType.DNI), amount).resolves.toEqual([]);
      }
      for (const dni of [
        "DNI 12.345.678, 30 años",
        "12.345.678, de",
        "DNI 12.345.678",
        "D.N.I. 12.345.678 pesos",
        "documento Nro: 12.345.678,50",
        "L.E. 12.345.678,5",
        "12.345.678 pesoscortos",
      ]) {
        const occurrences = await found(dni, EntityType.DNI);
        expect(
          occurrences.map((o) => [o.value, o.formatId]),
          dni,
        ).toEqual([["12.345.678", "dni-ar"]]);
      }
    });

    // Caso 58: la guarda no alcanza a la copia del usuario.
    it("a user copy of dni-ar skips the context guard", async () => {
      const definition = BASE_CATALOG.find(({ info }) => info.id === "dni-ar")?.info.definition;
      if (definition === undefined) throw new Error("dni-ar sin definición");
      const copy = { ...definition, id: formatIdOf(1), basedOn: "dni-ar" };
      const copyCtx = createDetectionContext({ userFormats: [copy] });
      await engine.init(copyCtx);
      const occurrences = await processPage(engine, copyCtx, makePage(0, ["$", "12.345.678"]));
      expect(occurrences.map((o) => [o.value, o.formatId, o.formatOrigin])).toEqual([
        ["12.345.678", copy.id, "user"],
      ]);
    });

    // Caso 59.
    it("a law or article citation is not a plate", async () => {
      for (const citation of ["LEY 123", "ART 245", "LCT 245", "ART-245", "condominio ART 245"]) {
        await expect(found(citation, EntityType.Plate), citation).resolves.toEqual([]);
      }
      for (const [sentence, value] of [
        ["dominio ART 245", "ART 245"],
        ["Patente: LEY 123", "LEY 123"],
        ["la chapa INT 123", "INT 123"],
        ["ABC 123", "ABC 123"],
      ] as const) {
        const occurrences = await found(sentence, EntityType.Plate);
        expect(
          occurrences.map((o) => o.value),
          sentence,
        ).toEqual([value]);
      }
    });

    // Caso 60.
    it("alternative spellings give the canonical normalized value", async () => {
      const cases: ReadonlyArray<readonly [string, EntityType, string]> = [
        ["CUIT 20-12.345.678-6", EntityType.CUIT, "20123456786"],
        ["CUIT 20 12345678 6", EntityType.CUIT, "20123456786"],
        ["DNI 12 345 678", EntityType.DNI, "12345678"],
        ["D.N.I. 12.345. 678", EntityType.DNI, "12345678"],
        ["Tel. (011) 4567-8901", EntityType.Phone, "01145678901"],
        ["(0351) 15 422 7788", EntityType.Phone, "0351154227788"],
        ["05.03.2021", EntityType.Date, "05/03/2021"],
        ["1ro de marzo de 2021", EntityType.Date, "01/03/2021"],
        ["14 días del mes de julio de 2022", EntityType.Date, "14/07/2022"],
        ["14 de julio del año 2022", EntityType.Date, "14/07/2022"],
        ["Matrícula N° 12345", EntityType.License, "12345"],
        ["Mat. 12345", EntityType.License, "MAT.12345"],
        ["MP N° 12345", EntityType.License, "MPN°12345"],
        // La guarda de corrida mira solo hacia la derecha (ADR-275 §5).
        ["Tel.(011) 4567-8901", EntityType.Phone, "01145678901"],
        ["D.N.I.12 345 678", EntityType.DNI, "12345678"],
        ["DNI Nº12 345 678", EntityType.DNI, "12345678"],
        ["Matrícula Nº12345", EntityType.License, "12345"],
        ["T° 45 F° 123", EntityType.License, "T°45F°123"],
        ["Tomo 45, Folio 123", EntityType.License, "TOMO45,FOLIO123"],
      ];
      for (const [sentence, entityType, normalized] of cases) {
        const occurrences = await occurrencesOf(sentence);
        expect(
          occurrences.map((o) => [o.entityType, o.normalizedValue]),
          sentence,
        ).toEqual([[entityType, normalized]]);
      }
    });

    // Caso 60.
    it("alternative spellings do not match without their cue", async () => {
      for (const sentence of [
        "son 12 345 678",
        "art. (12) 2020",
        "1.2.2020.4",
        "12.345.2021",
        "Nro.05.03.2021",
        // Hacia la derecha la guarda sigue mirando.
        "DNI 12 345 678/ab",
      ]) {
        await expect(occurrencesOf(sentence), sentence).resolves.toEqual([]);
      }
    });

    // Caso 61.
    it("captions carry the whole name and nothing else", async () => {
      const cases: ReadonlyArray<readonly [string, string, string]> = [
        ["Gómez Paz, Ana c/", "Gómez Paz, Ana", "ana gomez paz"],
        ["Gómez, Ana Y OTRO C/", "Gómez, Ana", "ana gomez"],
        ["Firmado: GOMEZ, ANA", "GOMEZ, ANA", "ana gomez"],
        ["causa Gómez, Ana María", "Gómez, Ana", "ana gomez"],
        ["DE LA CRUZ, JUAN C/", "DE LA CRUZ, JUAN", "juan de la cruz"],
        ["GOMEZ ANA MARIA C/", "GOMEZ ANA MARIA", "ana maria gomez"],
        ["ANA MARIA GOMEZ C/", "ANA MARIA GOMEZ", "ana maria gomez"],
        ["Firmado: GOMEZ, ANA JUEZA", "GOMEZ, ANA", "ana gomez"],
        ["Autos Gómez, Ana c/", "Gómez, Ana", "ana gomez"],
        ["En Autos Gómez, Ana c/", "Gómez, Ana", "ana gomez"],
        ["Señor Juez Gómez, Ana c/", "Gómez, Ana", "ana gomez"],
        ["DE LOS SANTOS, JUAN C/", "DE LOS SANTOS, JUAN", "juan de los santos"],
        ["EN AUTOS GOMEZ ANA C/", "GOMEZ ANA", "ana gomez"],
      ];
      for (const [sentence, value, normalized] of cases) {
        const occurrences = await found(sentence, EntityType.Person);
        expect(
          occurrences.map((o) => [o.value, o.normalizedValue]),
          sentence,
        ).toEqual([[value, normalized]]);
      }
      // «Cruz» también es un nombre del léxico: emite entero, y la inversión corta ahí.
      const compound = await found("DE LA CRUZ JUAN C/", EntityType.Person);
      expect(compound.map((o) => o.value)).toEqual(["DE LA CRUZ JUAN"]);
      await expect(found("BANCO SANTA FE C/", EntityType.Person)).resolves.toEqual([]);
    });
  });
});
