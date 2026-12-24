# Privacidad

_English version below._

Anonly procesa tus documentos **solo en tu computadora**. No hay cuenta, ni
servidor propio, ni telemetría, ni analíticas, ni reporte de errores
automático. El proyecto no recibe ningún dato tuyo.

## Qué sale de tu computadora

La única conexión automática es **la consulta de actualizaciones**. Al abrirse, la app le
pregunta a GitHub Releases si hay una versión nueva y, si la hay, la
descarga. En macOS, mientras la app sigue abierta, repite la consulta una vez
por día. También podés pedirlo a mano desde _Configuración → Actualizaciones
→ Buscar actualizaciones ahora_.

- Como en cualquier conexión, **GitHub ve desde dónde llega la consulta (tu
  IP) y qué versión tenés instalada**. Lo que GitHub hace con eso se rige por
  su [declaración de privacidad](https://docs.github.com/site-policy/privacy-policies/github-general-privacy-statement).
- **Nunca** viaja el contenido, el nombre ni ningún metadato de un documento.
  El motor de anonimización no tiene acceso a la red, y un control automático
  del proyecto lo verifica sobre el código en cada cambio.
- Cada actualización se verifica con una clave propia del proyecto antes de
  instalarse.

En _Configuración → Actualizaciones_ elegís una de tres opciones:

- _Instalar automáticamente_: busca versiones nuevas y las instala al
  reiniciar.
- _Avisarme_ (la opción inicial): busca versiones nuevas y te avisa; vos
  decidís cuándo instalarlas.
- _No buscar_: Anonly no se conecta a internet salvo que toques _Buscar
  actualizaciones ahora_; todo lo demás funciona sin conexión.

Ese control existe a partir de la versión 1.0.0: en la 0.9.2 y anteriores la
consulta no se puede apagar desde la app, y la única forma de cortarla es
bloquear Anonly en el firewall del sistema.

Al abrir un enlace externo desde la app (por ejemplo, el repositorio), se abre
en tu navegador, fuera de Anonly. Si elegís escribir al desarrollador,
se abre tu aplicación de correo. No adjuntes documentos ni datos reales.

## Qué queda en tu computadora

- **Documentos y contraseñas.** La lectura, el OCR y la conversión de Office
  se hacen en memoria. Anonly no guarda una copia del original ni conserva
  la contraseña al cerrar el documento. Si abrís un archivo protegido,
  **el PDF o Word que exportes no lleva contraseña**.
- **Convertir archivos.** El resultado conserva todo el contenido del original:
  no se anonimiza. Un PDF con contraseña la mantiene si solo cambiás ese PDF, y
  la pantalla avisa cuando el archivo nuevo sale sin ella. La firma que
  dibujes en _Completar y firmar_ no se guarda: dura mientras esa pantalla está
  abierta.
- **Archivos que elegís guardar.** Anonly guarda la copia en PDF/A o Word
  en la ubicación que elijas. También podés exportar tus tipos y formatos
  de detección a un archivo aparte. Revisá su contenido antes de compartirlo,
  especialmente si escribiste nombres o valores propios en las reglas.
- **Tu configuración** (las opciones del diálogo _Configuración_ y los
  avisos que cerraste): en la carpeta de datos de la app, dentro de tu perfil de usuario — en
  Windows bajo `%APPDATA%`, en macOS bajo `~/Library/Application Support`.
  Chromium, el motor sobre el que corre la app, guarda en esa misma carpeta
  sus cachés y archivos temporales.
- **La actualización descargada**, hasta que se instala: en Windows, bajo
  `%LOCALAPPDATA%`.

Para borrar todo: desinstalá la app (Windows: _Configuración → Aplicaciones →
Aplicaciones instaladas → Anonly → Desinstalar_; macOS: arrastrá Anonly desde
_Aplicaciones_ a la papelera) y después borrá la carpeta de datos de la app en
las ubicaciones de arriba. El desinstalador de Windows no la borra, para que
una reinstalación conserve tu configuración.

## Cambios

Si alguna versión cambia algo de lo anterior, este archivo se actualiza en el
mismo cambio y la nota de la versión lo dice. El historial completo está en
el [repositorio](https://github.com/sgiambelluca/Anonly/commits/main/PRIVACY.md).

Preguntas o problemas: [`SECURITY.md`](./SECURITY.md).

---

# Privacy (English)

Anonly processes your documents **only on your computer**. There is no
account, no project server, no telemetry, no analytics and no automatic error
reporting. The project receives no data from you.

## What leaves your computer

The only automatic connection is **the update check**. When it starts, the app asks GitHub
Releases whether a new version exists and, if so, downloads it. On macOS,
while the app stays open, it repeats the check once a day. You can also
trigger it from _Configuración → Actualizaciones → Buscar actualizaciones
ahora_ (the app's interface is in Spanish: _Settings → Updates → Check for
updates now_).

- As with any connection, **GitHub sees where the request comes from (your IP
  address) and which version you have installed**. GitHub's handling of that
  is governed by its
  [privacy statement](https://docs.github.com/site-policy/privacy-policies/github-general-privacy-statement).
- The content, name or metadata of a document is **never** sent. The
  anonymization engine has no network access, and an automated project check
  enforces that on the code with every change.
- Every update is verified with a project key before it is installed.

Under _Configuración → Actualizaciones_ (Settings → Updates) you choose one
of three options:

- _Instalar automáticamente_ (install automatically): checks for new
  versions and installs them on restart.
- _Avisarme_ (notify me, the initial option): checks for new versions and
  notifies you; you decide when to install them.
- _No buscar_ (do not check): Anonly does not connect to the internet unless
  you press _Buscar actualizaciones ahora_; everything else works offline.

That control exists from version 1.0.0 onwards: in 0.9.2 and earlier the
check cannot be turned off from the app, and the only way to stop it is to
block Anonly in your system firewall.

Links opened from the app (for example, to the repository) open in your web
browser, outside Anonly. Choosing to email the developer opens your mail
app. Please do not attach real documents or personal data.

## What stays on your computer

- **Documents and passwords.** Reading, OCR and Office conversion take
  place in memory. Anonly keeps no copy of the original and does not retain
  the password after you close the document. If you open a protected file,
  **the exported PDF or Word document has no password**.
- **Converting files** (_Convertir archivos_). The result keeps all of the
  original content: nothing is anonymized. A password-protected PDF keeps its
  password when you only change that PDF, and the screen tells you when the new
  file has none. The signature you draw in _Completar y firmar_ is not stored: it
  lasts while that screen is open.
- **Files you choose to save.** You choose where to save the PDF/A or Word
  copy. You can also export your custom detection types and patterns to a
  separate file. Check it before sharing, especially if you included names
  or other personal values in your rules.
- **Your settings** (the options of the _Configuración_ dialog and the hints
  you dismissed): in the app's data
  folder inside your user profile — under `%APPDATA%` on Windows and
  `~/Library/Application Support` on macOS. Chromium, the engine the app runs
  on, keeps its caches and temporary files in that same folder.
- **A downloaded update**, until it is installed: under `%LOCALAPPDATA%` on
  Windows.

To remove everything: uninstall the app (Windows: _Settings → Apps →
Installed apps → Anonly → Uninstall_; macOS: drag Anonly from _Applications_
to the Trash), then delete the app's data folder from the locations above.
The Windows uninstaller keeps it, so that a reinstall keeps your settings.

## Changes

If a version changes any of the above, this file is updated in the same
change and the release notes say so. The full history is in the
[repository](https://github.com/sgiambelluca/Anonly/commits/main/PRIVACY.md).

Questions or problems: [`SECURITY.md`](./SECURITY.md).
