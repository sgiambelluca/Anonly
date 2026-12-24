/**
 * El diálogo que pide la contraseña de un archivo: el del documento por
 * analizar (`PasswordDialog`) y el de «Convertir archivos» (ADR-257 §4).
 *
 * Seguridad (`architecture/08_Security_Model.md` §7): lo escrito vive solo en
 * el estado de este componente y se descarta apenas se envía o se cierra.
 */

import { useEffect, useState } from "react";

import { Button } from "./Button.js";
import { Dialog } from "./Dialog.js";
import { FieldHint } from "./FieldHint.js";
import { fieldBorderClass } from "./fieldHintText.js";

export interface PasswordFormDialogProps {
  readonly open: boolean;
  readonly fileName: string;
  /** La que se envió no es la correcta. */
  readonly wrong: boolean;
  readonly dismissLabel: string;
  readonly onDismiss: () => void;
  readonly onSubmit: (password: string) => void;
}

export function PasswordFormDialog({
  open,
  fileName,
  wrong,
  dismissLabel,
  onDismiss,
  onSubmit,
}: PasswordFormDialogProps) {
  const [password, setPassword] = useState("");

  useEffect(() => {
    if (!open) setPassword("");
  }, [open]);

  return (
    <Dialog
      open={open}
      onClose={onDismiss}
      title={`${fileName} tiene contraseña`}
      description="Anonly la usa solo para abrir el archivo y no la guarda."
      hideCloseButton
    >
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (password.length === 0) return;
          onSubmit(password);
          setPassword("");
        }}
        className="flex flex-col gap-3"
      >
        <div className="flex flex-col gap-1">
          <label htmlFor="pdf-password" className="text-sm font-medium text-text-secondary">
            Contraseña
          </label>
          <input
            id="pdf-password"
            type="password"
            autoComplete="off"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            aria-invalid={wrong}
            aria-describedby="pdf-password-hint"
            className={`rounded-md border ${fieldBorderClass(wrong)} px-3 py-1.5 text-sm text-text-primary focus:outline-none focus:ring-2 focus:ring-accent`}
          />
          {/* Línea de ayuda (§11b.17): siempre ocupa su renglón. */}
          <FieldHint
            id="pdf-password-hint"
            help="Distingue mayúsculas de minúsculas."
            error={wrong ? "La contraseña no es correcta. Probá de nuevo." : null}
          />
        </div>
        <div className="flex justify-end gap-2 pt-1">
          <Button type="button" variant="secondary" onClick={onDismiss}>
            {dismissLabel}
          </Button>
          <Button type="submit" variant="primary" disabled={password.length === 0}>
            Abrir
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
