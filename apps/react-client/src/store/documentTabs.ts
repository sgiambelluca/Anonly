import { create, type StateCreator, type StoreApi, type UseBoundStore } from "zustand";

export interface DocumentTab {
  readonly id: string;
  readonly name: string;
  /** null para un documento abierto por la vía individual antes de agregar otro. */
  readonly scope: object | null;
}

export interface PendingDocument {
  readonly tab: DocumentTab;
  readonly file: File;
}

interface TabsState {
  readonly tabs: readonly DocumentTab[];
  readonly pending: readonly PendingDocument[];
  readonly running: DocumentTab | null;
  readonly cancelling: DocumentTab | null;
  readonly recent: DocumentTab | null;
  readonly restoring: "loading" | "failed" | null;
  readonly selected: DocumentTab | null;
  readonly paused: boolean;
  readonly pausedAnalysis: DocumentTab | null;
  /** ADR-256 §5. El turno en curso espera la contraseña de esta pestaña. */
  readonly awaitingPassword: DocumentTab | null;
  /** ADR-256 §1. Las que ya se abrieron: un resultado nuevo se anuncia. */
  readonly viewed: readonly DocumentTab[];
}

export const useDocumentTabs = create<TabsState>(() => ({
  tabs: [],
  pending: [],
  running: null,
  cancelling: null,
  selected: null,
  recent: null,
  restoring: null,
  paused: false,
  pausedAnalysis: null,
  awaitingPassword: null,
  viewed: [],
}));

export function visibleTab(state: TabsState): DocumentTab | null {
  return state.selected ?? state.running;
}

type Bound<T> = UseBoundStore<StoreApi<T>>;

/**
 * ADR-252. Cada pestaña tiene su propia instancia de Zustand, incluidas las
 * acciones que cierran sobre set/get. El bus usa forTab y los componentes
 * leen la pestaña visible. Al cerrar se suelta la clave del WeakMap.
 */
export function bindTabStore<T>(make: () => Bound<T>) {
  const single = make();
  const instances = new WeakMap<object, Bound<T>>();

  function forTab(tab: DocumentTab | null): Bound<T> {
    if (!tab?.scope) return single;
    let store = instances.get(tab.scope);
    if (!store) {
      store = make();
      instances.set(tab.scope, store);
    }
    return store;
  }

  function current() {
    return forTab(visibleTab(useDocumentTabs.getState()));
  }

  function useActiveStore<U>(selector: (state: T) => U): U {
    const useSelectedStore = forTab(useDocumentTabs(visibleTab));
    return useSelectedStore(selector);
  }

  return Object.assign(useActiveStore, {
    forTab,
    getState: () => current().getState(),
    getInitialState: () => current().getInitialState(),
    subscribe: (listener: (state: T, previous: T) => void) => current().subscribe(listener),
    setState: (patch: Partial<T> | ((state: T) => Partial<T>)) => current().setState(patch),
  });
}

export function createTabStore<T>(initialize: StateCreator<T>) {
  return bindTabStore(() => create<T>(initialize));
}
