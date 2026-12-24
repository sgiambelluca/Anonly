/**
 * El adaptador UNO del hilo de LibreOffice (`Convert_Engine.md` §6.4, ADR-248):
 * implementa `LibreOfficeApi` (`office-conversion.ts`) con la API que `zeta.js`
 * le da a JavaScript. **Solo corre dentro del hilo de LibreOffice**, donde la
 * API UNO es síncrona; fuera de ahí no hay con qué probarlo y los tests lo
 * corren contra un doble de `zetajs` (§14).
 *
 * `zetajs` no trae tipos que este paquete pueda importar (no se importa desde
 * `packages/`, ADR-248 §1): lo que sigue declara solo la parte de UNO que el
 * conversor usa.
 */

import type {
  LibreOfficeApi,
  OfficeDocumentApi,
  SheetApi,
  SlideApi,
} from "../office-conversion.js";

// ─── La parte de UNO que se usa ───

export interface UnoPropertyValue {
  readonly Name: string;
}

export interface UnoEnumeration<T> {
  hasMoreElements(): boolean;
  nextElement(): T;
}

export interface UnoIndexed<T> {
  getCount(): number;
  getByIndex(index: number): T;
}

export interface UnoTextField {
  getSupportedServiceNames(): Iterable<string>;
  dispose(): void;
}

export interface UnoComment {
  setString(text: string): void;
  setIsVisible(visible: boolean): void;
}

export interface UnoAnnotations extends UnoIndexed<UnoComment> {
  removeByIndex(index: number): void;
}

export interface UnoSheet {
  isProtected(): boolean;
  getAnnotations(): UnoAnnotations;
}

export interface UnoDrawPage {
  createAnnotationEnumeration(): UnoEnumeration<unknown>;
  removeAnnotation(annotation: unknown): void;
}

export interface UnoNamedContainer<T> {
  getElementNames(): Iterable<string>;
  getByName(name: string): T;
}

export interface UnoPageStyle {
  setPropertyValue(name: string, value: unknown): void;
}

export interface UnoUrl {
  readonly Complete: string;
}

export interface UnoDispatch {
  dispatch(url: UnoUrl, args: readonly UnoPropertyValue[]): void;
}

export interface UnoFrame {
  queryDispatch(url: UnoUrl, target: string, flags: number): UnoDispatch | null;
}

export interface UnoDocument {
  getPropertyValue(name: string): unknown;
  setPropertyValue(name: string, value: unknown): void;
  getRedlines(): { hasElements(): boolean };
  getCurrentController(): { getFrame(): UnoFrame | null } | null;
  getTextFields(): { createEnumeration(): UnoEnumeration<UnoTextField> };
  getSheets(): UnoIndexed<UnoSheet>;
  getDrawPages(): UnoIndexed<UnoDrawPage>;
  getStyleFamilies(): { getByName(name: string): UnoNamedContainer<UnoPageStyle> };
  storeToURL(url: string, args: readonly unknown[]): void;
  close(deliverOwnership: boolean): void;
}

export interface UnoDesktop {
  loadComponentFromURL(
    url: string,
    target: string,
    flags: number,
    args: readonly UnoPropertyValue[],
  ): UnoDocument | null;
}

/** Lo que `zeta.js` expone: los tipos de UNO, los structs y cómo decodificar una excepción. */
export interface Zetajs {
  readonly type: {
    readonly byte: unknown;
    readonly short: unknown;
    sequence(element: unknown): unknown;
    struct(constructor: unknown): unknown;
  };
  readonly Any: new (type: unknown, value: unknown) => unknown;
  catchUnoException(error: unknown): { readonly Message: string };
  getAnyType(value: unknown): unknown;
}

export interface UnoUtil {
  readonly URL: new (init: { readonly Complete: string }) => UnoUrl;
  readonly URLTransformer: {
    create(context: unknown): { parseStrict(inout: { val: UnoUrl }): boolean };
  };
}

export interface UnoNamespace {
  readonly beans: {
    readonly PropertyValue: new (init: UnoPropertyValue & { Value: unknown }) => UnoPropertyValue;
  };
  readonly util: UnoUtil;
}

export interface UnoThreadContext {
  readonly zetajs: Zetajs;
  readonly css: UnoNamespace;
  readonly context: unknown;
  readonly desktop: UnoDesktop;
}

const PAGE_STYLES = "PageStyles";
/** `com.sun.star.document.MacroExecMode.NEVER_EXECUTE`. */
const NEVER_EXECUTE_MACROS = 0;
/** `com.sun.star.document.UpdateDocMode.NO_UPDATE`. */
const NO_LINK_UPDATE = 0;
/** `com.sun.star.document.RedlineDisplayType`: `NONE` e `INSERTED_AND_REMOVED`. */
const HIDE_CHANGES = 0;
const SHOW_CHANGES = 2;

/**
 * Una excepción UNO llega como un valor opaco de WebAssembly; sin decodificarla
 * el mensaje no dice nada. Lo que no es UNO se deja como está.
 */
export function describeUnoError(zetajs: Zetajs, error: unknown): Error {
  try {
    const exception = zetajs.catchUnoException(error);
    return new Error(`${String(zetajs.getAnyType(exception))}: ${exception.Message}`);
  } catch {
    return error instanceof Error ? error : new Error(String(error));
  }
}

export function createUnoLibreOffice(thread: UnoThreadContext): LibreOfficeApi {
  const { zetajs, css, desktop } = thread;

  const property = (name: string, value: unknown): UnoPropertyValue =>
    new css.beans.PropertyValue({ Name: name, Value: value });

  const guard = <T>(action: () => T): T => {
    try {
      return action();
    } catch (error: unknown) {
      throw describeUnoError(zetajs, error);
    }
  };

  const collect = <T>(enumeration: UnoEnumeration<T>): T[] => {
    const items: T[] = [];
    while (enumeration.hasMoreElements()) items.push(enumeration.nextElement());
    return items;
  };

  const atIndex = <T>(container: UnoIndexed<T>): T[] => {
    const items: T[] = [];
    for (let index = 0; index < container.getCount(); index += 1) {
      items.push(container.getByIndex(index));
    }
    return items;
  };

  const slideComments = (page: UnoDrawPage): unknown[] =>
    collect(page.createAnnotationEnumeration());

  const hidePrintedNotes = (doc: UnoDocument, print: boolean): void => {
    const styles = doc.getStyleFamilies().getByName(PAGE_STYLES);
    for (const name of Array.from(styles.getElementNames())) {
      styles.getByName(name).setPropertyValue("PrintAnnotations", print);
    }
  };

  const sheetApi = (doc: UnoDocument, sheet: UnoSheet): SheetApi => ({
    isProtected: () => guard(() => sheet.isProtected()),
    commentCount: () => guard(() => sheet.getAnnotations().getCount()),
    removeComment: (index) => guard(() => sheet.getAnnotations().removeByIndex(index)),
    blankAndHideComment: (index) =>
      guard(() => {
        const comment = sheet.getAnnotations().getByIndex(index);
        comment.setString("");
        comment.setIsVisible(false);
      }),
    setPrintAnnotations: (print) => guard(() => hidePrintedNotes(doc, print)),
  });

  const slideApi = (page: UnoDrawPage): SlideApi => ({
    commentCount: () => guard(() => slideComments(page).length),
    removeComment: (index) =>
      guard(() => {
        const comment = slideComments(page)[index];
        if (comment !== undefined) page.removeAnnotation(comment);
      }),
  });

  const documentApi = (doc: UnoDocument): OfficeDocumentApi => ({
    disableChangeTracking: () =>
      guard(() => {
        doc.setPropertyValue("RecordChanges", false);
        doc.setPropertyValue(
          "RedlineProtectionKey",
          new zetajs.Any(zetajs.type.sequence(zetajs.type.byte), []),
        );
      }),
    hasTrackedChanges: () => guard(() => doc.getRedlines().hasElements()),
    // Es del documento, no de la vista: vale con el documento oculto. Escribir
    // `ShowChanges` no sirve: LibreOffice lo acepta y no lo aplica. Por eso se relee.
    showTrackedChanges: (show) =>
      guard(() => {
        const display = show ? SHOW_CHANGES : HIDE_CHANGES;
        doc.setPropertyValue("RedlineDisplayType", new zetajs.Any(zetajs.type.short, display));
        if (doc.getPropertyValue("ShowChanges") !== show) {
          throw new Error("LibreOffice no aplicó cómo mostrar los cambios");
        }
      }),
    fitSheetsToWidth: () =>
      guard(() => {
        // `short`: un número suelto viajaría como `long` y LibreOffice lo ignoraría.
        const styles = doc.getStyleFamilies().getByName(PAGE_STYLES);
        for (const name of Array.from(styles.getElementNames())) {
          const style = styles.getByName(name);
          style.setPropertyValue("ScaleToPagesX", new zetajs.Any(zetajs.type.short, 1));
          style.setPropertyValue("ScaleToPagesY", new zetajs.Any(zetajs.type.short, 0));
        }
      }),
    sheets: () => guard(() => atIndex(doc.getSheets()).map((sheet) => sheetApi(doc, sheet))),
    slides: () => guard(() => atIndex(doc.getDrawPages()).map(slideApi)),
    exportPdf: (path, filterName, filterData) =>
      guard(() => {
        const entries = Object.entries(filterData).map(([name, value]) => property(name, value));
        const propertyValue = zetajs.type.struct(css.beans.PropertyValue);
        doc.storeToURL(`file://${path}`, [
          property("Overwrite", true),
          property("FilterName", filterName),
          property("FilterData", new zetajs.Any(zetajs.type.sequence(propertyValue), entries)),
        ]);
      }),
    saveAs: (path, filterName) =>
      guard(() =>
        doc.storeToURL(`file://${path}`, [
          property("Overwrite", true),
          property("FilterName", filterName),
        ]),
      ),
    close: () => guard(() => doc.close(false)),
  });

  return {
    loadHidden(path, options) {
      const doc = guard(() => {
        const args = [property("Hidden", true)];
        if (options?.untrusted === true) {
          // Los dos son `short`: un número suelto viajaría como `long` y LibreOffice lo ignoraría.
          args.push(
            property("MacroExecutionMode", new zetajs.Any(zetajs.type.short, NEVER_EXECUTE_MACROS)),
            property("UpdateDocMode", new zetajs.Any(zetajs.type.short, NO_LINK_UPDATE)),
          );
        }
        return desktop.loadComponentFromURL(`file://${path}`, "_blank", 0, args);
      });
      return doc === null ? null : documentApi(doc);
    },
  };
}
