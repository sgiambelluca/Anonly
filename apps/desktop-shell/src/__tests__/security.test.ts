import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";

import { describe, expect, it } from "vitest";

import { resolveAssetPath } from "../paths";
import {
  CONTENT_SECURITY_POLICY,
  headersFor,
  ISOLATION_HEADERS,
  opensExternally,
} from "../security";

import { desdeLaRaiz } from "./repoRoot";

describe("CONTENT_SECURITY_POLICY", () => {
  it("mantiene las directivas que 08_Security_Model.md §3.2 declara", () => {
    const directives = new Map(
      CONTENT_SECURITY_POLICY.split("; ").map((d) => {
        const [name, ...rest] = d.split(" ");
        return [name ?? "", rest.join(" ")];
      }),
    );

    expect(directives.get("default-src")).toBe("'self'");
    expect(directives.get("object-src")).toBe("'none'");
    expect(directives.get("frame-src")).toBe("'none'");
    expect(directives.get("base-uri")).toBe("'self'");
  });

  it("no le abre un destino de red al renderer: el updater vive en el main (ADR-132 §1)", () => {
    expect(CONTENT_SECURITY_POLICY).toContain("connect-src 'self'");
    expect(CONTENT_SECURITY_POLICY).not.toMatch(/connect-src[^;]*(https?:|\*)/);
  });

  it("conserva las dos concesiones que ADR-039 justificó, y ninguna más", () => {
    expect(CONTENT_SECURITY_POLICY).toContain("'wasm-unsafe-eval'");
    expect(CONTENT_SECURITY_POLICY).toContain("worker-src 'self' blob:");
    // `unsafe-eval` completo habilitaría eval()/new Function(): nunca.
    expect(CONTENT_SECURITY_POLICY).not.toContain("'unsafe-eval';");
    expect(CONTENT_SECURITY_POLICY).not.toContain("script-src 'self' 'unsafe-inline'");
  });
});

describe("ISOLATION_HEADERS", () => {
  it("son los dos de ADR-100 más el CORP que require-corp necesita", () => {
    expect(ISOLATION_HEADERS["Cross-Origin-Opener-Policy"]).toBe("same-origin");
    expect(ISOLATION_HEADERS["Cross-Origin-Embedder-Policy"]).toBe("require-corp");
    expect(ISOLATION_HEADERS["Cross-Origin-Resource-Policy"]).toBe("same-origin");
  });

  it("es inmutable: nada puede aflojar el aislamiento en runtime", () => {
    expect(Object.isFrozen(ISOLATION_HEADERS)).toBe(true);
  });
});

describe("headersFor", () => {
  it("pone la CSP en los documentos", () => {
    expect(headersFor("/index.html")["Content-Security-Policy"]).toBe(CONTENT_SECURITY_POLICY);
  });

  it("no la pone en assets, donde no significa nada", () => {
    for (const p of [
      "/assets/ort-wasm-simd-threaded.wasm",
      "/models/ner/model_quantized.onnx",
      "/a.js",
    ]) {
      expect(headersFor(p)["Content-Security-Policy"]).toBeUndefined();
    }
  });

  it("manda el aislamiento en TODA respuesta, no solo en el documento", () => {
    // Un asset sin CORP lo bloquea COEP, y el pipeline se cae en el worker
    // que lo pide, no acá.
    for (const p of ["/index.html", "/assets/x.wasm", "/models/y.onnx"]) {
      expect(headersFor(p)["Cross-Origin-Embedder-Policy"]).toBe("require-corp");
      expect(headersFor(p)["Cross-Origin-Resource-Policy"]).toBe("same-origin");
    }
  });

  it("marca los assets como inmutables: sus bytes viajan adentro del instalador", () => {
    for (const p of [
      "/assets/ort-wasm-simd-threaded.wasm",
      "/models/ner/model_quantized.onnx",
      "/assets/index-a1b2c3.js",
    ]) {
      expect(headersFor(p)["Cache-Control"]).toBe("public, max-age=31536000, immutable");
    }
  });

  it("no cachea el documento, que es lo único que puede quedar viejo", () => {
    // Un index.html cacheado entre versiones apunta a chunks con hash que la
    // versión nueva ya no trae: la app abriría rota y sin forma de recuperarse.
    expect(headersFor("/index.html")["Cache-Control"]).toBeUndefined();
  });

  it("devuelve un objeto nuevo cada vez, sin alias al congelado", () => {
    const first = headersFor("/index.html");
    first["Cross-Origin-Embedder-Policy"] = "unsafe-none";
    expect(headersFor("/index.html")["Cross-Origin-Embedder-Policy"]).toBe("require-corp");
  });
});

describe("opensExternally", () => {
  it("le pasa al sistema las https:// y el mailto: de «Acerca de» (ADR-234 §4)", () => {
    expect(opensExternally("https://github.com/sgiambelluca/Anonly")).toBe(true);
    expect(opensExternally("mailto:santinogiambe@gmail.com?subject=Anonly")).toBe(true);
  });

  it("deniega todo otro esquema", () => {
    for (const url of [
      "http://example.com",
      "file:///C:/Windows/System32/calc.exe",
      "javascript:alert(1)",
      "app://anonly/index.html",
      "ms-settings:privacy",
      "",
    ]) {
      expect(opensExternally(url)).toBe(false);
    }
  });
});

/**
 * ADR-240 §2 y §6: LibreOffice corre en un Worker clásico anidado y se sirve desde
 * el origen propio. El shell no cambia: la CSP de ADR-132 ya cubre los hilos
 * `blob:` y el WebAssembly, y `app://` ya sirve lo que cae en el `dist` del renderer.
 */
describe("LibreOffice servido desde app:// (ADR-240 §2 y §6)", () => {
  const LOWA_FILES = [
    "office-host.js",
    "office-thread.js",
    "office-thread-wrap.js",
    "zeta.js",
    "zetaHelper.js",
    "soffice.js",
    "soffice.wasm",
    "soffice.data",
    "soffice.data.js.metadata",
  ];

  // Los arma el build de la app (no son del mirror): office-host.js, el hilo y su envoltorio, y los dos de zetajs.
  const GENERATED_BY_THE_BUILD = [
    "office-host.js",
    "office-thread.js",
    "office-thread-wrap.js",
    "zeta.js",
    "zetaHelper.js",
  ];

  it("resuelve cada archivo del conversor adentro de la raíz que sirve el protocolo", () => {
    const root = join("/", "app", "dist");
    for (const file of LOWA_FILES) {
      const resolved = resolveAssetPath(root, `/lowa/${file}`);
      expect(resolved, file).toBe(resolve(root, "lowa", file));
    }
  });

  it("los sirve con el aislamiento de origen y sin CSP, como a cualquier asset", () => {
    for (const file of LOWA_FILES) {
      const headers = headersFor(`/lowa/${file}`);
      expect(headers["Cross-Origin-Embedder-Policy"], file).toBe("require-corp");
      expect(headers["Cross-Origin-Resource-Policy"], file).toBe("same-origin");
      expect(headers["Content-Security-Policy"], file).toBeUndefined();
    }
  });

  it("la CSP no cambia: los hilos de LibreOffice son workers blob: y el wasm ya está permitido", () => {
    expect(CONTENT_SECURITY_POLICY).toContain("script-src 'self' blob: 'wasm-unsafe-eval'");
    expect(CONTENT_SECURITY_POLICY).toContain("worker-src 'self' blob:");
    expect(CONTENT_SECURITY_POLICY).not.toContain("'unsafe-eval';");
  });

  it("assets.lock.json los fija al release del propio repo, nunca a un CDN, y en public/lowa/", () => {
    const lock = JSON.parse(readFileSync(desdeLaRaiz("assets.lock.json"), "utf-8")) as {
      readonly assets: ReadonlyArray<{
        readonly id: string;
        readonly url: string;
        readonly destination: string;
      }>;
    };
    const lowa = lock.assets.filter((asset) => asset.id.startsWith("lowa-"));
    expect(lowa.map((asset) => asset.destination.split("/").at(-1)).sort()).toEqual(
      LOWA_FILES.filter((file) => !GENERATED_BY_THE_BUILD.includes(file)).sort(),
    );
    for (const asset of lowa) {
      expect(asset.url, asset.id).toMatch(
        /^https:\/\/github\.com\/sgiambelluca\/Anonly\/releases\/download\/lowa-[\d.]+-\d+\/[^/]+$/,
      );
      expect(asset.destination, asset.id).toMatch(/^apps\/react-client\/public\/lowa\/[^/]+$/);
    }
  });
});
