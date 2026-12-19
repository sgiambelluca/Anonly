/**
 * `whatItFindsExamples.ts` — los ejemplos de «Qué encuentra» (ADR-250 §2,
 * `Components.md` §13d.1). Datos, no componente.
 *
 * **Son textos fijos inventados**, nunca datos de un documento: muestran la
 * forma de cada tipo. Van en el orden del catálogo, sin `Custom`.
 */

import { EntityType } from "@anonly/anonymization-core";

export interface WhatItFindsRow {
  readonly type: EntityType;
  readonly example: string;
}

export const WHAT_IT_FINDS: ReadonlyArray<WhatItFindsRow> = [
  { type: EntityType.Person, example: "Martina Ferreyra" },
  { type: EntityType.Organization, example: "La Locadora S.A." },
  { type: EntityType.Address, example: "Bv. Oroño 845" },
  { type: EntityType.DNI, example: "12.345.678" },
  { type: EntityType.CUIT, example: "20-12345678-9" },
  { type: EntityType.Phone, example: "11 2345-6789" },
  { type: EntityType.Email, example: "nombre@correo.com" },
  { type: EntityType.IBAN, example: "0110 5995 2000…" },
  { type: EntityType.CreditCard, example: "4509 •••• 1234" },
  { type: EntityType.Date, example: "14/03/2024" },
  { type: EntityType.License, example: "MP 12.345" },
  { type: EntityType.Plate, example: "AB 123 CD" },
];
