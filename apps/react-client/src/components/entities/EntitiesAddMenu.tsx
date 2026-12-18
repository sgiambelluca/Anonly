/**
 * `EntitiesAddMenu` — el «Agregar ▾» del panel de entidades (ADR-250 §3,
 * `Components.md` §13d.2). Reemplaza al botón «Agregar entidad» y a la banda
 * punteada «Nuevo tipo». Ofrece, en este orden:
 *
 * - «Tipo de entidad — Una categoría nueva, como Legajo»: abre `UserTypeDialog`
 *   con `scope: "document"`;
 * - «Entidad — Un dato del documento que no se encontró»: abre `AddEntityDialog`.
 *
 * Lo usan la cabecera del panel y la de su estado vacío; los diálogos los
 * monta cada una.
 */

import { TagIcon, TypeIcon } from "lucide-react";

import { AddMenu } from "../common/AddMenu.js";

export interface EntitiesAddMenuProps {
  readonly onAddType: () => void;
  readonly onAddEntity: () => void;
}

export function EntitiesAddMenu({ onAddType, onAddEntity }: EntitiesAddMenuProps) {
  return (
    <AddMenu
      menuLabel="Qué agregar"
      options={[
        {
          key: "type",
          icon: TagIcon,
          title: "Tipo de entidad",
          description: "Una categoría nueva, como Legajo",
          onSelect: onAddType,
        },
        {
          key: "entity",
          icon: TypeIcon,
          title: "Entidad",
          description: "Un dato del documento que no se encontró",
          onSelect: onAddEntity,
        },
      ]}
    />
  );
}
