# tools/lowa — LibreOffice compilado a WebAssembly

La receta del conversor de Word, Excel y PowerPoint (ADR-240 §1). Se corre a mano, en una máquina con WSL o Linux. El resultado no va al repo: se publica en un release y se fija en `assets.lock.json` (ADR-240 §6, ADR-018).

## Versiones fijas

| Qué | Valor |
|---|---|
| LibreOffice | **26.8.3.1**, tag `libreoffice-26.8.3.1` |
| Commit de LibreOffice | `861effc5289d539f15c4c18d1ba8579ffd78728b` |
| Emscripten | **4.0.10** (`static/README.wasm.md` del tag pide esa) |
| Sistema | Ubuntu 24.04, gcc 13.3.0 |
| Tag del release de Anonly | `lowa-26.8.3.1-1` (el `-1` es la revisión del paquete publicado) |

## Qué hay acá

| Archivo | Para qué |
|---|---|
| `autogen.input` | Las opciones de `./autogen.sh`: sin interfaz gráfica (`--disable-gui`, sin Qt), módulos `calc impress writer`, sin Java, sin scripting, sin ayuda y sin diccionarios. OpenSSL sí, NSS no. |
| `lo-core.patch` | Una línea en `solenv/gbuild/platform/EMSCRIPTEN_INTEL_GCC.mk`: `gb_LinkTarget_LDFLAGS += $(EXTRA_LO_WASM_LDFLAGS)`, para pasarle flags de enlace. |
| `build.sh` | Los pasos: `deps`, `clone`, `emsdk`, `configure`, `build`, `relink` y `export`. |
| `recorte.mjs` | Recorta `soffice.data` sin recompilar (perfil `rec-C`, ADR-240 §4). |

## Cómo se compila

```bash
tools/lowa/build.sh deps          # como root
tools/lowa/build.sh clone         # ~2 min, 1,9 GB; verifica el commit
tools/lowa/build.sh emsdk
tools/lowa/build.sh configure     # aplica el parche y corre autogen.sh (~5 min)
tools/lowa/build.sh build         # 75 a 85 min con 12 hilos (JOBS=10)
tools/lowa/build.sh export out/base
node tools/lowa/recorte.mjs out/base out/rec-C
```

- **`-sDYNAMIC_EXECUTION=0`** es el flag que hace que corra sin `unsafe-eval`: saca el `new Function` de Embind. `build` lo exporta en `EXTRA_LO_WASM_LDFLAGS` antes de enlazar. Reenlazar con otros flags sin recompilar tarda ~11 min: `EXTRA_LO_WASM_LDFLAGS="..." tools/lowa/build.sh relink`.
- **Espacio**: ~9,5 GB (el árbol de LibreOffice 8,1 GB, Emscripten 1,4 GB, ccache 0,5 GB). En WSL, con 7,8 GB de RAM más swap alcanzó.
- **Trampas**: configure aborta si el `PATH` trae `/mnt/c/...` (el script lo limpia); `make build-nocheck` no existe; el `git clone` en segundo plano falla con «hung up», por eso se hace en primer plano.
- **Correrlo en CI** queda fuera hasta que se mida: en un runner gratuito se estiman 3 a 4 horas, sin probar.

## Qué se publica

Cuatro archivos, los que deja `recorte.mjs`:

- `soffice.js`, `soffice.wasm`, `soffice.data` y `soffice.data.js.metadata`.

El perfil `rec-C` (ADR-240 §4) se verificó contra los artefactos del spike: `recorte.mjs`, aplicado a la variante `dynexec0` (la base reenlazada con `-sDYNAMIC_EXECUTION=0`), da **byte por byte** el mismo `soffice.data` y el mismo `.metadata` que el `rec-C` medido. `soffice.js` y `soffice.wasm` no cambian con el recorte.

Los hashes y tamaños que fija `assets.lock.json` salen de esos cuatro archivos.

## Cómo se actualiza

1. Cambiar `LO_TAG`, `LO_COMMIT` y, si la receta oficial lo pide, `EMSDK_VERSION` en `build.sh`, y esta tabla.
2. Compilar, exportar y recortar como arriba.
3. Publicar un release nuevo en el repo de Anonly (por ejemplo `lowa-26.8.4-1`) con los cuatro archivos.
4. Cambiar el pin en `assets.lock.json` (URL, `revision`, `sha256` y `sizeBytes`) y las versiones de `apps/react-client/scripts/third-party-licenses.ts`, en un PR.
5. Repetir lo que cambia con cada versión (ADR-240 §6): fidelidad y casos borde con el harness del spike, tamaño del PDF (etiquetas) y mapeo de fuentes.

## Licencias

LibreOffice es MPL 2.0, sin Qt (no hay LGPL por enlace estático de Qt). Su texto y los de las fuentes que quedan van en el aviso de terceros del instalador (`apps/react-client/licenses/`, ADR-196). Los textos de las fuentes salen de los tarballs que baja esta misma compilación (`workdir/UnpackedTarball/` del árbol compilado).

## Lo que esta carpeta no verificó

- `build.sh` es la receta del spike pasada a un solo script con variables: **no se corrió entero** en esta ronda (son 75 a 85 minutos). Sí se verificaron `recorte.mjs`, `autogen.input` y `lo-core.patch` contra el spike.
- Que `build` con `-sDYNAMIC_EXECUTION=0` desde el principio dé el mismo `soffice.js` que el reenlace del spike. El spike lo midió con el reenlace (`dynexec0`).
