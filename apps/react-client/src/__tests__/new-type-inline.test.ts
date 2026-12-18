/**
 * «Nuevo tipo de entidad» del `EntityTypePicker` (`Components.md` §13d.4,
 * ADR-250 §5): la validación del nombre, la vista previa de la etiqueta, la
 * definición que crea y las flechas del selector.
 */

import { EntityType } from "@anonly/anonymization-core";
import { describe, expect, it } from "vitest";

import {
  createNewTypeDefinition,
  evaluateNewType,
  previewOfNewType,
} from "../components/entities/newTypeInline.js";
import { typeByArrow } from "../components/entities/typeChoice.js";

import { userType, uuid } from "./helpers/detectionFixtures.js";

const legajo = userType(0, "Legajo");

describe("evaluateNewType", () => {
  it("un nombre válido deja confirmar y muestra cómo se va a reemplazar", () => {
    const result = evaluateNewType({ name: "Número de afiliado" }, [], "AR");
    expect(result).toEqual({ error: null, canSubmit: true, preview: "[NUMERO DE AFILIADO 01]" });
  });

  it("sin nombre todavía no hay error que mostrar, pero no se puede confirmar", () => {
    expect(evaluateNewType({ name: "" }, [], "AR")).toEqual({
      error: null,
      canSubmit: false,
      preview: "",
    });
    expect(evaluateNewType({ name: "   " }, [], "AR").error).toBeNull();
  });

  it("un nombre repetido dice por qué, en la línea de pie, y apaga el botón", () => {
    const result = evaluateNewType({ name: "legajo" }, [legajo], "AR");
    expect(result.canSubmit).toBe(false);
    expect(result.error).toBeTypeOf("string");
    expect(result.error).not.toBe("");
  });

  it("un nombre que ya es el de un tipo del catálogo se rechaza", () => {
    const result = evaluateNewType({ name: "Teléfono" }, [], "AR");
    expect(result.canSubmit).toBe(false);
    expect(result.error).not.toBeNull();
  });

  it("previewOfNewType normaliza la etiqueta (mayúsculas, sin tildes)", () => {
    expect(previewOfNewType({ name: "historia clínica" })).toBe("[HISTORIA CLINICA 01]");
    expect(previewOfNewType({ name: "" })).toBe("");
  });
});

describe("createNewTypeDefinition", () => {
  it("arma la definición con un id nuevo y sin versiones cortas (se arman solas)", () => {
    const definition = createNewTypeDefinition({ name: "  Legajo interno " }, () => uuid(5));
    expect(definition).toEqual({ id: `user:${uuid(5)}`, name: "Legajo interno" });
  });

  it("sin generador de ids usa un UUID de verdad", () => {
    expect(createNewTypeDefinition({ name: "Legajo" }).id).toMatch(
      /^user:[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    );
  });
});

describe("las flechas del selector de tipo", () => {
  const list = [EntityType.Person, EntityType.Organization, EntityType.Address];

  it("avanzan y retroceden en ronda desde el elegido", () => {
    expect(typeByArrow(list, EntityType.Organization, 1)).toBe(EntityType.Address);
    expect(typeByArrow(list, EntityType.Organization, -1)).toBe(EntityType.Person);
    expect(typeByArrow(list, EntityType.Address, 1)).toBe(EntityType.Person);
    expect(typeByArrow(list, EntityType.Person, -1)).toBe(EntityType.Address);
  });

  it("sin un elegido de la lista, → va al primero y ← al último", () => {
    expect(typeByArrow(list, EntityType.Email, 1)).toBe(EntityType.Person);
    expect(typeByArrow(list, EntityType.Email, -1)).toBe(EntityType.Address);
  });

  it("sin tipos elegibles no llevan a ninguno", () => {
    expect(typeByArrow([], EntityType.Person, 1)).toBeUndefined();
  });
});
