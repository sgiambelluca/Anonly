import { existsSync } from "node:fs";
import { stat } from "node:fs/promises";
import { totalmem } from "node:os";
import { basename, join } from "node:path";
import { pathToFileURL } from "node:url";

import { app, BrowserWindow, dialog, ipcMain, Menu, net, protocol, session, shell } from "electron";

import { appMenuTemplate } from "./app-menu";
import { createCloseGuard } from "./close-guard";
import { convertPathsFrom, createConvertRequests } from "./convert-requests";
import { createCrashPolicy } from "./crash-policy";
import { PLATFORM_ARG, toDevicePlatform } from "./device-platform";
import { rendererRoot, resolveAssetPath } from "./paths";
import { createSaveFolder } from "./save-folder";
import { headersFor, opensExternally } from "./security";
import { createMacUpdateCheckPolicy } from "./update-check-policy";
import { loadBridge, toUpdateEventPayload, type UpdateEventPayload } from "./updater";
import { cleanupInstallRecovery } from "./windows-install-recovery";
import { checkWindowsUpdates, startWindowsUpdater } from "./windows-updater";

const SCHEME = "app";
const ORIGIN = `${SCHEME}://local`;

/**
 * De dónde se lee la lista de versiones (ADR-131 §1). Es un asset del último
 * release: no hay servidor ni dominio propio.
 *
 * **La clave pública no está acá y no puede estarlo.** Sparkle no expone un
 * setter de runtime para `SUPublicEDKey`: la lee del `Info.plist`, horneada al
 * empaquetar (`electron-builder.yml`, `mac.extendInfo`). Medido el 2026-09-04:
 * pasarla por `init()` produce `publicEdKey was supplied but Info.plist has no
 * SUPublicEDKey` y el arranque muere con `SUSparkleErrorDomain Code=1`.
 *
 * Y está bien que sea así: en el `Info.plist` la clave queda cubierta por la
 * firma del bundle; como constante en JS viviría adentro del asar, que
 * cualquiera reemplaza sin romper ninguna firma.
 */
const APPCAST_URL = "https://github.com/sgiambelluca/Anonly/releases/latest/download/appcast.xml";

/**
 * `standard` y `secure` no son decorativos (ADR-132 §2, verificado en el
 * spike): sin `standard` el esquema no tiene origen y los module workers no
 * cargan; sin `secure` no es contexto seguro y no hay `SharedArrayBuffer`, o
 * sea que `onnxruntime-web` cae a un hilo.
 *
 * Va antes de `whenReady`: Electron exige registrarlo con el runtime todavía
 * sin arrancar.
 */
/*
 * Chromium apagado hacia afuera (ADR-132 §4).
 *
 * Medido antes de tocar nada: durante un pipeline completo la app no emitió
 * **ninguna** request a un host de red — los 29 pedidos que la sesión registra
 * son `file://` del propio handler de `app://` leyendo el disco. Así que esto
 * no arregla un problema observado: cierra caminos que Chromium puede abrir
 * por su cuenta en otra versión, en otra plataforma o ante otra configuración.
 *
 * En un producto cuyo argumento central es "esto no habla con internet", la
 * diferencia entre "hoy no lo hace" y "no puede hacerlo" es la que importa.
 *
 * `--disable-background-networking` es el paraguas (variations, component
 * updater, sincronización de tiempo); los otros cierran cosas que no cubre.
 */
for (const flag of [
  "disable-background-networking",
  "disable-component-update",
  "disable-domain-reliability",
  "disable-breakpad",
  "no-pings",
]) {
  app.commandLine.appendSwitch(flag);
}

protocol.registerSchemesAsPrivileged([
  {
    scheme: SCHEME,
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
      stream: true,
    },
  },
]);

function registerProtocol(root: string): void {
  protocol.handle(SCHEME, async (request) => {
    const { pathname } = new URL(request.url);
    const filePath = resolveAssetPath(root, pathname);
    if (filePath === null) return new Response("Forbidden", { status: 403 });

    let response: Response;
    try {
      response = await net.fetch(pathToFileURL(filePath).toString());
    } catch {
      // Archivo inexistente: `net.fetch` sobre `file://` tira en vez de dar un
      // status. Sin este catch, el handler rechaza la promesa y el renderer ve
      // un error de red opaco en lugar de un 404.
      return new Response("Not Found", { status: 404, headers: headersFor(pathname) });
    }

    const headers = new Headers(response.headers);
    for (const [key, value] of Object.entries(headersFor(pathname))) headers.set(key, value);

    /*
     * **`Content-Length` explícito, y no es un detalle.**
     *
     * `net.fetch` sobre `file://` no lo manda. Sin ese header, quien consume
     * la respuesta no sabe cuánto va a recibir y hace crecer su buffer a los
     * tirones: reasignar y copiar, una y otra vez, hasta 178 MB. Transformers.js
     * lo avisa por consola —"Unable to determine content-length from response
     * headers. Will expand buffer when needed"— y el costo es brutal.
     *
     * Medido sobre el modelo NER, de importar a `NER_MODEL_READY`:
     *
     *     sin Content-Length   31.000 ms
     *     con Content-Length      948 ms
     *
     * 33× más rápido, y por debajo del mismo camino servido por HTTP
     * (1.076 ms) — o sea que el contenedor pasa de ser mucho peor que la web a
     * ser levemente mejor.
     *
     * Se descartaron antes, midiendo: la transferencia (245 ms para los 178 MB),
     * el tamaño de la pool (31 s con un worker, 32,6 s con dos), el build de
     * wasm y el aislamiento de origen (idénticos en los dos entornos), y leer
     * el archivo a memoria en vez de streamearlo (37,7 s, peor).
     */
    if (headers.get("content-length") === null) {
      try {
        const { size } = await stat(filePath);
        headers.set("Content-Length", String(size));
      } catch {
        // sin tamaño: se sirve igual
      }
    }
    return new Response(response.body, { status: response.status, headers });
  });
}

/**
 * Nada que no sea `app://` se carga adentro de la app: una navegación externa
 * dentro de la ventana correría contenido remoto con el mismo origen que el
 * documento del usuario. Los links legítimos (releases, repo) se delegan al
 * navegador del sistema, que es donde el usuario puede ver a dónde va, y el
 * `mailto:` de «Acerca de», al programa de correo (ADR-234 §4).
 */
function lockNavigation(window: BrowserWindow): void {
  window.webContents.on("will-navigate", (event, url) => {
    if (!url.startsWith(`${ORIGIN}/`)) event.preventDefault();
  });
  window.webContents.setWindowOpenHandler(({ url }) => {
    if (opensExternally(url)) void shell.openExternal(url);
    return { action: "deny" };
  });
}

/**
 * «Convertir con Anonly» (ADR-258 §12). El renderer recibe tokens y nombres; las
 * rutas quedan en `convert-requests.ts`.
 */
const convertRequests = createConvertRequests((entries) => {
  BrowserWindow.getAllWindows()[0]?.webContents.send("convert:files", entries);
});

function listenConvertRequests(): void {
  ipcMain.on("convert:ready", () => convertRequests.ready());
  ipcMain.handle("convert:read", (_event, token: unknown) => convertRequests.read(token));
  convertRequests.add(convertPathsFrom(process.argv));

  // Otro proceso de Anonly: deja sus archivos y termina. Esta ventana pasa al frente.
  app.on("second-instance", (_event, _argv, _cwd, data: unknown) => {
    const { argv } = data as { readonly argv: ReadonlyArray<string> };
    convertRequests.add(convertPathsFrom(argv));
    const window = BrowserWindow.getAllWindows()[0];
    if (window === undefined) return;
    if (window.isMinimized()) window.restore();
    window.focus();
  });
}

/** La ventana de Anonly, si está. En macOS puede cerrarse y volver a abrirse. */
function currentWindow(): BrowserWindow | undefined {
  return BrowserWindow.getAllWindows()[0];
}

/** Cerrar con trabajo sin exportar pregunta antes (ADR-280 §1). */
const closeGuard = createCloseGuard({
  ask: () => currentWindow()?.webContents.send("app:close-request"),
  closeWindow: () => currentWindow()?.close(),
  quit: () => app.quit(),
});

function listenCloseRequests(): void {
  ipcMain.on("app:unsaved-work", (_event, value: unknown) => closeGuard.setUnsavedWork(value));
  ipcMain.on("app:close-answer", (_event, accepted: unknown) => closeGuard.answer(accepted));
}

/** «Exportar varios» elige la carpeta una sola vez (ADR-280 §2). */
const saveFolder = createSaveFolder({
  async ask() {
    const window = currentWindow();
    if (window === undefined) return null;
    const { canceled, filePaths } = await dialog.showOpenDialog(window, {
      title: "Elegí dónde guardar las copias",
      buttonLabel: "Guardar acá",
      properties: ["openDirectory", "createDirectory"],
    });
    return canceled ? null : (filePaths[0] ?? null);
  },
  exists: existsSync,
  // La raíz de un disco no tiene nombre: se muestra tal cual.
  nameOf: (path) => basename(path) || path,
});

function listenSaveFolder(): void {
  ipcMain.handle("app:choose-save-folder", () => saveFolder.choose());
  ipcMain.on("app:end-save-folder", () => saveFolder.end());
}

/** Cómo terminó cada descarga (ADR-280 §2). Va el nombre elegido, nunca la carpeta. */
function reportDownloads(): void {
  session.defaultSession.on("will-download", (_event, item, webContents) => {
    const url = item.getURL();
    const path = saveFolder.pathFor(url, item.getFilename());
    if (path !== null) item.setSavePath(path);
    item.once("done", (_done, state) => {
      if (webContents.isDestroyed()) return;
      const name = basename(item.getSavePath() || item.getFilename());
      webContents.send("app:download-done", { url, state, name });
    });
  });
}

/** Si se cae el proceso de la pantalla, se carga de nuevo (ADR-280 §4). */
const onCrash = createCrashPolicy(Date.now);

function recoverFromCrashes(window: BrowserWindow): void {
  window.webContents.on("render-process-gone", (_event, { reason }) => {
    const action = onCrash(reason);
    if (action === "ignore" || window.isDestroyed()) return;
    // Lo que había en memoria ya no está: no queda nada por lo que preguntar.
    closeGuard.reset();
    saveFolder.end();
    if (action === "recover") {
      void window.loadURL(`${ORIGIN}/index.html?recovered=1`);
      return;
    }
    dialog.showErrorBox(
      "Anonly se tuvo que cerrar",
      "Algo falló dos veces seguidas. Abrilo de nuevo. Los archivos originales no cambiaron.",
    );
    app.exit(1);
  });
  window.on("unresponsive", () => closeGuard.setResponsive(false));
  window.on("responsive", () => closeGuard.setResponsive(true));
}

function createWindow(): BrowserWindow {
  const window = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1024,
    minHeight: 700,
    show: false,
    backgroundColor: "#ffffff",
    title: "Anonly",
    /*
     * El `preload` expone cuatro mensajes salientes y un suscriptor del
     * actualizador (ver `preload.ts`; el tercer saliente, `setAutomaticChecks`,
     * lo agregó ADR-188) y un dato de solo lectura, `anonlyDevice` (ADR-194
     * §4). `contextIsolation` y `sandbox` siguen puestos: el preload corre aislado y no le da al
     * renderer acceso a Node ni a `ipcRenderer` crudo.
     */
    webPreferences: {
      preload: join(__dirname, "preload.js"),
      /*
       * La RAM instalada llega al preload como argumento, sin canal de IPC
       * (ADR-194 §4): es un valor fijo del equipo y el perfil Automático lo
       * necesita porque `navigator.deviceMemory` no informa más de 8 GB. La
       * plataforma viaja igual (ADR-197 §6): la interfaz la necesita para saber
       * cuándo se instala una actualización, sin leer `navigator.userAgent`.
       */
      additionalArguments: [
        `--anonly-total-memory-bytes=${Math.trunc(totalmem())}`,
        `${PLATFORM_ARG}${toDevicePlatform(process.platform)}`,
      ],
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      // ADR-132 §4: baja sus diccionarios de internet en Windows y Linux.
      spellcheck: false,
      devTools: !app.isPackaged,
    },
  });

  lockNavigation(window);
  closeGuard.reset();
  window.on("close", (event) => closeGuard.onWindowClose(event));
  window.on("closed", () => {
    closeGuard.reset();
    saveFolder.end();
  });
  recoverFromCrashes(window);
  window.once("ready-to-show", () => window.show());
  return window;
}

async function bootstrap(): Promise<void> {
  await app.whenReady();

  const root = rendererRoot({
    isPackaged: app.isPackaged,
    resourcesPath: process.resourcesPath,
    shellDir: __dirname,
  });

  registerProtocol(root);
  session.defaultSession.setSpellCheckerEnabled(false);
  Menu.setApplicationMenu(
    Menu.buildFromTemplate(
      appMenuTemplate({ platform: process.platform, isPackaged: app.isPackaged }),
    ),
  );
  listenSaveFolder();
  reportDownloads();
  // Antes que el actualizador: su cierre para instalar espera a la respuesta.
  app.on("before-quit", (event) => closeGuard.onBeforeQuit(event));
  listenCloseRequests();
  const window = createWindow();

  /*
   * `startUpdater` va ANTES de `loadURL`, y no después: registra los
   * `ipcMain.on` del actualizador de forma síncrona, mientras que `loadURL`
   * resuelve recién en `did-finish-load`. `App.tsx` manda
   * `updater:set-automatic-checks` apenas monta —justo después de
   * `settings.load()`—, típicamente antes de que `loadURL` resuelva. Con el
   * orden viejo (`startUpdater` después del `await`) ese primer mensaje
   * llegaba sin que hubiera ningún listener escuchando y se perdía: la app se
   * quedaba sin buscar actualizaciones automáticas para toda la ejecución, sin
   * ningún aviso (ADR-188 §2, que depende de que ese primer mensaje llegue).
   *
   * Es seguro: sin la búsqueda automática al arrancar (ADR-188 §3), ya no hay
   * ningún evento que `emitir` pueda mandar antes de que el renderer esté
   * suscripto, y `emitir` no hace nada sin ventana.
   */
  startUpdater();
  listenConvertRequests();
  await window.loadURL(`${ORIGIN}/index.html`);

  // En macOS la app sigue viva sin ventanas; el click en el dock la reabre.
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      const reopened = createWindow();
      void reopened.loadURL(`${ORIGIN}/index.html`);
    }
  });
}

/**
 * Arranca el actualizador que corresponda a la plataforma, o ninguno.
 *
 * En Windows es `electron-updater`; en macOS, Sparkle. El renderer no sabe
 * cuál está abajo: los dos emiten los mismos eventos (ADR-131 §2/§3).
 *
 * Ninguna falla acá puede impedir que la app abra: Anonly anonimiza documentos
 * sin tocar la red, así que quedarse sin actualizarse solo es mucho menos
 * grave que no arrancar. En macOS sin clave pública no arranca, y eso es un
 * caso normal —la app desempaquetada de los E2E—, no un error.
 */
function startUpdater(): void {
  /*
   * Solo el ciclo de vida de la actualización: tipo, versión y progreso.
   * Nunca contenido, nombre ni metadato de un documento (ADR-131 §5).
   */
  const emitir = (payload: UpdateEventPayload): void => {
    // El instalador no se lanzó: el próximo cierre vuelve a preguntar.
    if (payload.type === "update-rejected") closeGuard.revoke();
    currentWindow()?.webContents.send("updater:event", payload);
  };
  const anotar = (message: string): void => {
    process.stdout.write(`${message}\n`);
  };

  /*
   * Dos actualizadores, un solo contrato hacia el renderer (ADR-131 §2/§3).
   *
   * Windows va por `electron-updater` con la verificación Ed25519 propia de
   * ADR-137; no exige certificado para reemplazar la app, pero tampoco acepta
   * bytes que no correspondan a la clave horneada. macOS necesita Sparkle
   * porque Squirrel.Mac **sí** exige certificado y falla con
   * `Could not get code signature for running application`.
   *
   * El renderer no sabe cuál está abajo: los dos emiten los mismos eventos, y
   * el aviso, el toggle y `UpdateNotice` son los mismos en los dos sistemas.
   */
  if (process.platform === "win32") {
    /*
     * ADR-197 §5.c: si una instalación anterior dejó marca y entrada
     * `RunOnce`, se limpian ahora, sea cual sea la versión que arrancó. Nunca
     * tira (`windows-install-recovery.ts`).
     */
    cleanupInstallRecovery(app.getPath("userData"), app.getVersion(), anotar);

    const windowsUpdater = startWindowsUpdater(emitir, anotar, {
      userDataDir: app.getPath("userData"),
      quit: () => app.quit(),
    });
    ipcMain.on("updater:check", () => checkWindowsUpdates(emitir));
    // ADR-197: el usuario aceptó el aviso. Verifica, instala en silencio y reabre.
    ipcMain.on("updater:install", () => {
      closeGuard.approve();
      windowsUpdater.installNow();
    });
    // ADR-188: el main no busca nada hasta que este mensaje llegue.
    ipcMain.on("updater:set-automatic-checks", (_event, payload: unknown) => {
      windowsUpdater.setAutomaticChecks(payload);
    });
    // ADR-197 §3: sin este mensaje el contenedor no instala al cerrar.
    ipcMain.on("updater:set-install-on-quit", (_event, payload: unknown) => {
      windowsUpdater.setInstallOnQuit(payload);
    });
    // ADR-197 §1: instalar al cerrar. Cancela el cierre, verifica, instala y cierra.
    app.on("before-quit", (event) => {
      if (!event.defaultPrevented) windowsUpdater.onBeforeQuit(event);
    });
    return;
  }

  const bridge = loadBridge(
    {
      isPackaged: app.isPackaged,
      resourcesPath: process.resourcesPath,
      shellDir: __dirname,
    },
    anotar,
  );
  if (bridge === null) return;

  bridge.setEventHandler((event) => {
    const payload = toUpdateEventPayload(event);
    // Sparkle no pudo instalar: el próximo cierre vuelve a preguntar.
    if (payload.type === "error") closeGuard.revoke();
    emitir(payload);
  });

  /*
   * ADR-188: `init` se difiere hasta el primer mensaje del renderer en vez de
   * llamarse acá. Motivo (ADR-188 §3): `setAutomaticChecks` fija
   * `automaticallyChecksForUpdates`, que Sparkle **persiste** en las
   * preferencias del usuario —las instalaciones actuales lo tienen en
   * `true`—, y `init` no consulta de forma sincrónica: agenda la búsqueda en
   * el run loop, que no corre hasta que este tick de JavaScript termina. Con
   * `init` y `setAutomaticChecks(valor)` en el mismo tick, la preferencia real
   * ya está aplicada para cuando esa consulta agendada se ejecuta.
   *
   * `bridgeReady` guarda si `init` llegó a tener éxito: sin eso, "Buscar
   * actualizaciones ahora" podría invocar al bridge antes de inicializarlo
   * (renderer que nunca llega a mandar el mensaje) o después de que fallara
   * (típicamente porque el `Info.plist` no tiene `SUPublicEDKey`, el caso
   * normal de los E2E, que corren desempaquetados). En los dos casos la app
   * sigue igual: Anonly anonimiza sin tocar la red, así que quedarse sin
   * actualizarse es mucho menos grave que no abrir.
   *
   * La decisión de CUÁNDO corresponde `init` (primera vez) o solo
   * `setAutomaticChecks` (después) sale a `update-check-policy.ts`, puro y
   * testeable sin Electron.
   */
  const policy = createMacUpdateCheckPolicy();
  let bridgeReady = false;

  ipcMain.on("updater:set-automatic-checks", (_event, payload: unknown) => {
    const action = policy.onPreference(payload);
    if (action.kind === "ignore") return;

    if (action.kind === "init-and-set") {
      bridgeReady = bridge.init({ appcastUrl: APPCAST_URL, publicEdKey: "" });
      if (!bridgeReady) {
        anotar("[anonly] actualizador no arrancó (¿falta SUPublicEDKey?)");
        return;
      }
    }
    // `bridgeReady` de nuevo acá y no solo arriba: un mensaje `"set"` (no el
    // primero) puede llegar después de que el `"init-and-set"` haya fallado
    // —init nunca tuvo éxito—, y sin este guard llamaría al bridge sin
    // inicializar.
    if (bridgeReady) bridge.setAutomaticChecks(action.enabled);
  });

  // ADR-197 §6: en macOS la instalación es al abrir y la decide la interfaz.
  // El mensaje se recibe y se ignora.
  ipcMain.on("updater:set-install-on-quit", () => undefined);

  ipcMain.on("updater:check", () => {
    if (bridgeReady) bridge.checkForUpdates();
  });
  ipcMain.on("updater:install", () => {
    if (!bridgeReady) return;
    closeGuard.approve();
    bridge.installUpdateNow();
  });
}

/*
 * Si el arranque falla no hay UI donde mostrarlo —la ventana es justamente lo
 * que no llegó a existir—, así que se reporta por stderr y se sale con código
 * distinto de cero. Tragarlo dejaría un proceso vivo sin ventana, que desde
 * afuera se ve como "la app no abre" y no deja rastro.
 */
function start(): void {
  bootstrap().catch((error: unknown) => {
    process.stderr.write(`[anonly] fallo al arrancar el shell: ${String(error)}\n`);
    app.exit(1);
  });
}

/*
 * Una sola ventana de Anonly (ADR-258 §12): la segunda le pasa sus argumentos a
 * la primera y termina antes de crear nada. Van como dato y no por `argv`, que
 * Chromium reordena.
 */
if (app.requestSingleInstanceLock({ argv: process.argv })) {
  start();
} else {
  app.quit();
}

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
