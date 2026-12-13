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
  setPropertyValue(name: string, value: boolean): void;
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

const ANNOTATION_SERVICE = "com.sun.star.text.TextField.Annotation";
const PAGE_STYLES = "PageStyles";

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

  const transformUrl = (unoUrl: string): UnoUrl => {
    const inout = { val: new css.util.URL({ Complete: `.uno:${unoUrl}` }) };
    css.util.URLTransformer.create(thread.context).parseStrict(inout);
    return inout.val;
  };

  const writerComments = (doc: UnoDocument): UnoTextField[] =>
    collect(doc.getTextFields().createEnumeration()).filter((field) =>
      Array.from(field.getSupportedServiceNames()).includes(ANNOTATION_SERVICE),
    );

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
    acceptAllTrackedChanges: () =>
      guard(() => {
        const frame = doc.getCurrentController()?.getFrame() ?? null;
        if (frame === null) throw new Error("el documento no tiene un marco para despachar");
        const url = transformUrl("AcceptAllTrackedChanges");
        const dispatch = frame.queryDispatch(url, "_self", 0);
        if (dispatch === null) throw new Error("LibreOffice no ofrece AcceptAllTrackedChanges");
        dispatch.dispatch(url, []);
      }),
    writerCommentCount: () => guard(() => writerComments(doc).length),
    disposeWriterComment: (index) =>
      guard(() => {
        writerComments(doc)[index]?.dispose();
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
    close: () => guard(() => doc.close(false)),
  });

  return {
    loadHidden(path) {
      const doc = guard(() =>
        desktop.loadComponentFromURL(`file://${path}`, "_blank", 0, [property("Hidden", true)]),
      );
      return doc === null ? null : documentApi(doc);
    },
  };
}
