/**
 * Abre Electron una vez y lo cierra. En una máquina recién creada, el primer
 * arranque incluye la descarga del binario y la revisión que le hace macOS, y a
 * veces pasa del plazo del primer test. Acá se hace antes de empezar.
 */
const { app, BrowserWindow } = require("electron");

void app.whenReady().then(async () => {
  const window = new BrowserWindow({ show: false });
  await window.loadURL("about:blank");
  app.quit();
});
