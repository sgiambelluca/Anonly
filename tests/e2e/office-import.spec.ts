import { readFile } from "node:fs/promises";

import { readZip } from "../../packages/anonymization-core/ooxml/src/index.js";
import { DNI, excelFile, officeMime, powerPointFile, wordFile } from "../fixtures/office.js";

import { expect, openApp, test } from "./support/electronApp.js";
import { checkRedaction, exportRedacted } from "./support/formatExport.js";

test.setTimeout(300_000);

test.describe("un Word, un Excel y un PowerPoint se importan, se anonimizan y se exportan en PDF", () => {
  for (const [kind, build] of [
    ["docx", wordFile],
    ["xlsx", excelFile],
    ["pptx", powerPointFile],
  ] as const) {
    test(kind, async ({ page, electronApp }, info) => {
      await openApp(page, "networkidle");
      const file = {
        name: "prueba." + kind,
        mimeType: officeMime[kind],
        buffer: Buffer.from(await build()),
      };
      await exportRedacted(page, electronApp, file, "PDF con texto", info.outputPath("salida.pdf"));
    });
  }
});

test("el Word limpio conserva el texto vecino y elimina el DNI del paquete", async ({
  page,
  electronApp,
}, info) => {
  await openApp(page, "networkidle");
  const file = {
    name: "prueba.docx",
    mimeType: officeMime.docx,
    buffer: Buffer.from(await wordFile()),
  };
  const bytes = await exportRedacted(
    page,
    electronApp,
    file,
    "Word limpio",
    info.outputPath("salida.docx"),
  );
  const entries = await readZip(Uint8Array.from(bytes).buffer);
  expect(entries.some((e) => e.name === "word/document.xml")).toBe(true);
  const decoder = new TextDecoder();
  const digits = DNI.replace(/\D/g, "");
  for (const part of entries) {
    if (!/\.(xml|rels)$/i.test(part.name)) continue;
    // El DOM decodifica las referencias XML y reúne el texto partido entre runs.
    const { text, attributes } = await page.evaluate((xml) => {
      const doc = new DOMParser().parseFromString(xml, "application/xml");
      if (doc.querySelector("parsererror")) throw new Error("XML inválido en el Word limpio");
      const attributes = Array.from(doc.querySelectorAll("*")).flatMap((node) =>
        Array.from(node.attributes, (attr) => attr.value),
      );
      return { text: doc.documentElement.textContent ?? "", attributes };
    }, decoder.decode(part.data));
    if (part.name === "word/document.xml") checkRedaction(text);
    expect(text.replace(/\D/g, ""), part.name).not.toContain(digits);
    for (const value of attributes) {
      expect(value.replace(/\D/g, ""), part.name).not.toContain(digits);
    }
  }
});

test("un Word cifrado pide la contraseña, rechaza la equivocada y abre con la correcta", async ({
  page,
}) => {
  await openApp(page, "networkidle");
  const buffer = await readFile(
    "packages/anonymization-core/convert-engine/src/__tests__/fixtures/office-encrypted/Encrypted_MSO2013_abc.docx",
  );
  await page
    .locator('input[type="file"]')
    .setInputFiles({ name: "cifrado.docx", mimeType: officeMime.docx, buffer });
  const dialog = page.getByRole("dialog", { name: "El documento tiene contraseña" });
  const input = dialog.locator("#pdf-password");
  const submit = dialog.getByRole("button", { name: "Abrir" });
  await expect(dialog).toBeVisible({ timeout: 30_000 });
  await input.fill("incorrecta");
  await submit.click();
  await expect(dialog.getByRole("alert")).toContainText("La contraseña no es correcta", {
    timeout: 15_000,
  });
  await input.fill("abc");
  await submit.click();
  await expect(dialog).toBeHidden({ timeout: 30_000 });
  await expect(page.getByRole("button", { name: "Exportar", exact: true })).toBeVisible({
    timeout: 90_000,
  });
  await expect(page.getByRole("img", { name: /Página 1, original/ })).toBeVisible();
});
