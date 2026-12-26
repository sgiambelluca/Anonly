/**
 * Ataja un error al dibujar (ADR-281 §7). Los documentos y las ediciones viven
 * en los stores y en el Core, no en la pantalla: volver a dibujar los conserva.
 */

import { Component, type ReactNode } from "react";

import { CenteredMessage } from "./CenteredMessage.js";

interface ErrorBoundaryProps {
  readonly children: ReactNode;
  /** Qué hay detrás: con documentos abiertos se promete que siguen. */
  readonly hasDocuments: boolean;
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, { readonly failed: boolean }> {
  override state = { failed: false };

  static getDerivedStateFromError(): { readonly failed: boolean } {
    return { failed: true };
  }

  override render(): ReactNode {
    if (!this.state.failed) return this.props.children;
    const { hasDocuments } = this.props;
    return (
      <div className="h-screen">
        <CenteredMessage
          title="Algo falló al mostrar esta pantalla"
          message={
            hasDocuments
              ? "Tus documentos y tus cambios siguen abiertos."
              : "Podés seguir desde el inicio."
          }
          action={{
            label: hasDocuments ? "Volver al documento" : "Volver al inicio",
            run: () => this.setState({ failed: false }),
          }}
        />
      </div>
    );
  }
}
