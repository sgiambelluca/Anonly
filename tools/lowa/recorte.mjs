// Recorta soffice.data sin recompilar y arma el perfil `rec-C` (ADR-240 §4).
//
// Uso: node tools/lowa/recorte.mjs <dir con soffice.{js,wasm,data,data.js.metadata}> <dir de salida>
//
// Parte de los archivos que deja `build.sh export` y escribe en <dir de salida> los cuatro que se publican
// en el release (ADR-240 §6). `soffice.js` y `soffice.wasm` pasan sin tocarse: solo se reescribe
// `soffice.data` y su `.metadata`. Pasa de 97 MB a 36 MB y el arranque baja de 3,5 a 2,9 s.
//
// Se saca:
//  - la interfaz que no se usa: soffice.cfg salvo `modules/simpress` (sin él Impress no abre) y `desktop`,
//    `editeng`, `filter`, `formula`, `fps`, `svt`, `uui`, `vcl`, `writerperfect` y `xmlsec`;
//  - los íconos (`images_*.zip`), la galería, `/android` y la imagen de bienvenida;
//  - las fuentes que no son Liberation, Carlito, Caladea, OpenSymbol, DejaVu Sans/Sans Mono/Serif
//    (sin Condensed, ExtraLight ni Math) ni Noto Sans/Serif latinas. Las fuentes no latinas quedan fuera
//    por decisión del mantenedor (ADR-240 §4).
// Se vuelve a poner lo que el recorte por fuentes se llevaba sin querer: DejaVuMathTeXGyre.ttf (la fuente
// de "Cambria Math") y fc_local.conf, con los alias de fontconfig al final: Verdana, Tahoma, Segoe UI,
// Aptos, Calibri Light, Trebuchet MS, Century Gothic, Comic Sans MS, Impact y Lucida Console van a Noto Sans, y
// Consolas va a DejaVu Sans Mono. Sin los alias, LibreOffice 26.8 las reemplaza por una fuente con serifa.
import fs from "node:fs";
import path from "node:path";

const [src, dst] = process.argv.slice(2);
if (!src || !dst) {
  console.error("uso: node recorte.mjs <dir con los archivos de LibreOffice> <dir de salida>");
  process.exit(2);
}

const CFG = "/instdir/share/config/soffice.cfg/";
// Lo que se saca de la interfaz: subcarpetas de soffice.cfg, por prefijo.
const DROP_CFG = [
  "modules/scalc",
  "modules/schart",
  "modules/sdraw",
  "modules/swriter",
  "cui/ui",
  "sfx/ui",
  "svx/ui",
];
const dropUi = (file) =>
  DROP_CFG.some((prefix) => file.startsWith(CFG + prefix)) ||
  /^\/instdir\/share\/config\/images_.*\.zip$/.test(file) ||
  file.startsWith("/instdir/share/gallery/") ||
  file.startsWith("/android/") ||
  /^\/instdir\/program\/(intro|intro-highres)\.png$/.test(file) ||
  file.startsWith("/instdir/program/shell/");

const FONTS = "/instdir/share/fonts/truetype/";
const keepFont = (file) => {
  if (!file.startsWith(FONTS)) return true;
  const base = path.basename(file);
  if (/^(Liberation|Carlito|Caladea|opens___)/.test(base)) return true;
  if (/^DejaVu(Sans|SansMono|Serif)(-|\.)/.test(base) && !/Condensed|ExtraLight|Math/.test(base))
    return true;
  return /^Noto(Sans|Serif)-/.test(base);
};

const SANS = [
  "Verdana",
  "Tahoma",
  "Segoe UI",
  "Aptos",
  "Calibri Light",
  "Trebuchet MS",
  "Century Gothic",
  "Comic Sans MS",
  "Impact",
  "Lucida Console",
];
const MONO = ["Consolas"];
const alias = (from, to) =>
  `\n\t<alias binding="same">\n\t  <family>${from}</family>\n\t  <accept>\n\t  <family>${to}</family>\n\t  </accept>\n\t</alias>\n`;
const ALIAS_XML =
  "\n<!-- Anonly rec-C: reemplazo de fuentes como ZetaOffice (sans -> Noto Sans, Consolas -> DejaVu Sans Mono) -->\n" +
  SANS.map((font) => alias(font, "Noto Sans")).join("") +
  MONO.map((font) => alias(font, "DejaVu Sans Mono")).join("");

const meta = JSON.parse(fs.readFileSync(path.join(src, "soffice.data.js.metadata"), "utf8"));
const fd = fs.openSync(path.join(src, "soffice.data"), "r");
const read = (entry) => {
  const buffer = Buffer.alloc(entry.end - entry.start);
  fs.readSync(fd, buffer, 0, buffer.length, entry.start);
  return buffer;
};
const find = (name) => {
  const entry = meta.files.find((candidate) => candidate.filename === name);
  if (!entry) throw new Error(`falta ${name} en soffice.data`);
  return entry;
};

const files = [];
const parts = [];
let offset = 0;
const add = (filename, buffer) => {
  parts.push(buffer);
  files.push({ filename, start: offset, end: offset + buffer.length });
  offset += buffer.length;
};

// Todo menos lo que se saca; fc_local.conf y la fuente matemática se agregan al final, ya con su contenido final.
const MATH = FONTS + "DejaVuMathTeXGyre.ttf";
const FC = FONTS + "fc_local.conf";
let dropped = 0;
for (const entry of meta.files) {
  if (dropUi(entry.filename) || !keepFont(entry.filename)) {
    dropped += 1;
    continue;
  }
  add(entry.filename, read(entry));
}
add(MATH, read(find(MATH)));
let fc = read(find(FC)).toString("utf8");
const end = fc.lastIndexOf("</fontconfig>");
fc = fc.slice(0, end) + ALIAS_XML + fc.slice(end);
add(FC, Buffer.from(fc, "utf8"));

fs.mkdirSync(dst, { recursive: true });
fs.writeFileSync(path.join(dst, "soffice.data"), Buffer.concat(parts));
fs.writeFileSync(
  path.join(dst, "soffice.data.js.metadata"),
  JSON.stringify({ ...meta, files, remote_package_size: offset }),
);
for (const file of ["soffice.js", "soffice.wasm"])
  fs.copyFileSync(path.join(src, file), path.join(dst, file));
console.log(JSON.stringify({ archivos: files.length, sacados: dropped, dataBytes: offset }));
