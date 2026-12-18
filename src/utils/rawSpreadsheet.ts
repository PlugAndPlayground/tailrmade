import type * as XLSX from 'xlsx';
import { DynamicImport } from './dynamicImport';

// SheetJS publishes only to its own CDN; npm's xlsx stopped at 0.18.5, which
// has known vulnerabilities. Keep this version the same as package.json's,
// which provides the types.
export const XLSX_URL = 'https://cdn.sheetjs.com/xlsx-0.20.3/package/xlsx.mjs';

export const loadXLSX = (): Promise<typeof XLSX> =>
  DynamicImport.dynamicImport(XLSX_URL);

export async function readRawWorkbook(
  input: ArrayBuffer,
): Promise<XLSX.WorkBook> {
  const xlsx = await loadXLSX();
  return xlsx.read(input, {
    type: 'array',
    dense: false,
    cellFormula: true,
    cellNF: true,
    cellStyles: true,
    sheetStubs: true,
    cellDates: false,
  });
}

export async function rawSheetToTable(
  sheet: XLSX.WorkSheet,
  headerRow: number,
) {
  if (!sheet['!ref']) return [];
  const xlsx = await loadXLSX();
  const range = xlsx.utils.decode_range(sheet['!ref']);
  if (headerRow < 1 || headerRow > range.e.r + 1) return [];
  // Conversion is explicit; the source worksheet is never normalized or mutated.
  return xlsx.utils.sheet_to_json(structuredClone(sheet), {
    range: { s: { r: headerRow - 1, c: 0 }, e: range.e },
    raw: true,
    defval: null,
    blankrows: true,
  });
}
