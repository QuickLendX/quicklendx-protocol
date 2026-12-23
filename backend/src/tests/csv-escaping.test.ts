import fs from "fs/promises";
import os from "os";
import path from "path";
import { ExportFormat, exportService } from "../services/exportService";
import { csvCell, csvRow } from "../utils/csv";

/**
 * Minimal RFC 4180 CSV parser for round-trip assertions.
 */
function parseCsvRow(line: string): string[] {
  const fields: string[] = [];
  let i = 0;
  while (i <= line.length) {
    if (line[i] === '"') {
      i++;
      let field = "";
      while (i < line.length) {
        if (line[i] === '"') {
          if (line[i + 1] === '"') {
            field += '"';
            i += 2;
          } else {
            i++;
            break;
          }
        } else {
          field += line[i++];
        }
      }
      fields.push(field);
      if (line[i] === ",") {
        i++;
      } else {
        break;
      }
    } else {
      const nextComma = line.indexOf(",", i);
      if (nextComma === -1) {
        fields.push(line.slice(i));
        break;
      }
      fields.push(line.slice(i, nextComma));
      i = nextComma + 1;
    }
  }
  return fields;
}

describe("CSV cell encoder", () => {
  it("encodes plain values without quoting", () => {
    expect(csvCell("hello")).toBe("hello");
    expect(csvCell(123)).toBe("123");
    expect(csvCell(true)).toBe("true");
  });

  it("encodes null and undefined as empty string", () => {
    expect(csvCell(null)).toBe("");
    expect(csvCell(undefined)).toBe("");
  });

  it("quotes cells containing commas, quotes, CR, or LF and doubles embedded quotes", () => {
    expect(csvCell("a,b")).toBe('"a,b"');
    expect(csvCell('say "hi"')).toBe('"say ""hi"""');
    expect(csvCell("line1\nline2")).toBe('"line1\nline2"');
    expect(csvCell("line1\r\nline2")).toBe('"line1\r\nline2"');
  });

  it("round-trips commas, quotes, and newlines through an RFC 4180 parser", () => {
    const input = ["a,b", 'has "quotes"', "line1\nline2", "plain"];
    const encoded = csvRow(input);
    expect(parseCsvRow(encoded)).toEqual(input);
  });

  it("prefixes formula-leading values with a single quote", () => {
    expect(csvCell("=1+1")).toBe("'=1+1");
    expect(csvCell("+1+1")).toBe("'+1+1");
    expect(csvCell("-1+1")).toBe("'-1+1");
    expect(csvCell("@SUM(A1:A2)")).toBe("'@SUM(A1:A2)");
    expect(csvCell("\tfoo")).toBe("'\tfoo");
    expect(csvCell("\rfoo")).toBe('"\'\rfoo"');
  });

  it("neutralizes and quotes formula values containing special characters", () => {
    const formula = '=HYPERLINK("https://evil.example","click")';
    expect(csvCell(formula)).toBe('"\'=HYPERLINK(""https://evil.example"",""click"")"');
    expect(parseCsvRow(csvRow([formula]))).toEqual([`'${formula}`]);
  });
});

describe("ExportService CSV escaping", () => {
  it("escapes formula injection, commas, and newlines in CSV exports", async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "qlx-csv-test-"));
    const filePath = path.join(tmpDir, "export.csv");
    const data = {
      invoices: [
        {
          id: '=HYPERLINK("https://evil.example","click")',
          amount: "a,b",
          currency: "USDC",
          status: "line1\nline2",
          due_date: 0,
        },
      ],
      bids: [],
      settlements: [],
    };

    try {
      await (exportService as any).streamToFile(data, ExportFormat.CSV, filePath);
      const content = await fs.readFile(filePath, "utf8");

      expect(content).toContain('"\'=HYPERLINK(""https://evil.example"",""click"")"');
      expect(content).toContain('"a,b"');
      expect(content).toContain('"line1\nline2"');
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });
});
