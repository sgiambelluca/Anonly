/**
 * `EntityTypeIcon` — el ícono de un tipo de entidad en su color (ADR-250 §8,
 * `Components.md` §13d). Reemplaza al punto (`TypeDot`): donde hay que
 * reconocer un tipo, va su ícono, no un punto de color suelto (F-2 de
 * `Interfaz_Sin_Ruido.md`).
 *
 * Cada tipo del catálogo tiene su ícono; los tipos propios comparten la
 * etiqueta, en el color de acento (el mismo de su banda, `entityTypeColors.ts`).
 * Son de `lucide-react`, que ya es dependencia del cliente (R-12).
 *
 * Es decorativo (`aria-hidden`): al lado siempre va el nombre del tipo.
 */

import { EntityType, isUserEntityType, type EntityTypeId } from "@anonly/anonymization-core";
import {
  AwardIcon,
  Building2Icon,
  CalendarIcon,
  CarIcon,
  CreditCardIcon,
  FileTextIcon,
  IdCardIcon,
  LandmarkIcon,
  MailIcon,
  MapPinIcon,
  PhoneIcon,
  TagIcon,
  UserIcon,
  type LucideIcon,
} from "lucide-react";

import { typeColor, USER_TYPE_COLOR } from "../entities/entityTypeColors.js";

export const ENTITY_TYPE_ICON: Readonly<Record<EntityType, LucideIcon>> = {
  [EntityType.Person]: UserIcon,
  [EntityType.Organization]: Building2Icon,
  [EntityType.Address]: MapPinIcon,
  [EntityType.DNI]: IdCardIcon,
  [EntityType.CUIT]: FileTextIcon,
  [EntityType.Phone]: PhoneIcon,
  [EntityType.Email]: MailIcon,
  [EntityType.IBAN]: LandmarkIcon,
  [EntityType.CreditCard]: CreditCardIcon,
  [EntityType.Date]: CalendarIcon,
  [EntityType.License]: AwardIcon,
  [EntityType.Plate]: CarIcon,
  [EntityType.Custom]: TagIcon,
};

/** El ícono de cualquier tipo: el del catálogo, o la etiqueta de los tipos propios. */
export function entityTypeIcon(type: EntityTypeId): LucideIcon {
  return isUserEntityType(type) ? TagIcon : ENTITY_TYPE_ICON[type];
}

export interface EntityTypeIconProps {
  readonly type: EntityTypeId;
  /** El tamaño lo pone quien lo usa; por defecto, 16 px. */
  readonly className?: string;
}

export function EntityTypeIcon({ type, className = "h-4 w-4" }: EntityTypeIconProps) {
  const Icon = entityTypeIcon(type);
  return (
    <Icon aria-hidden className={`shrink-0 ${className}`} style={{ color: typeColor(type) }} />
  );
}

/** La etiqueta de un tipo propio cuando no se conoce el tipo (p. ej. los formatos salteados). */
export function UserTypeIcon({ className = "h-4 w-4" }: { readonly className?: string }) {
  return (
    <TagIcon aria-hidden className={`shrink-0 ${className}`} style={{ color: USER_TYPE_COLOR }} />
  );
}
