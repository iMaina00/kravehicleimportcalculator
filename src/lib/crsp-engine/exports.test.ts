import { describe, expect, it } from "vitest";
import { unzipSync } from "fflate";
import { toCsv, toXlsx, type ExportSheet } from "./exports";

const sample: ExportSheet = {
  name: "References",
  columns: [{ key: "vehicle", label: "Vehicle" }, { key: "tax", label: "Tax KES" }],
  rows: [{ vehicle: '=HYPERLINK("https://example.test")', tax: 17_000_000 }],
};

describe("Intelligence exports", () => {
  it("quotes CSV values and protects text that could be treated as a formula", () => {
    expect(toCsv(sample)).toContain('"\'=HYPERLINK(""https://example.test"")"');
    expect(toCsv(sample)).toContain("17000000");
  });

  it("creates an Excel workbook with a safe inline-text cell and numeric cell", () => {
    const files = unzipSync(toXlsx([sample]));
    const sheet = new TextDecoder().decode(files["xl/worksheets/sheet1.xml"]);
    expect(sheet).toContain("<c r=\"A2\" t=\"inlineStr\"><is><t xml:space=\"preserve\">=HYPERLINK(\"https://example.test\")</t></is></c>");
    expect(sheet).not.toContain("<f>");
    expect(sheet).toContain("<c r=\"B2\"><v>17000000</v></c>");
  });

  it("rejects duplicate worksheet names", () => {
    expect(() => toXlsx([sample, { ...sample, name: "references" }])).toThrow("Worksheet name is repeated");
  });
});