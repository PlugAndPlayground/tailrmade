import type * as XLSX from 'xlsx';

// xlsx is about 900 KB, so it loads the first time a spreadsheet is read or
// shown instead of with the app.
export const loadXLSX = (): Promise<typeof XLSX> => import('xlsx');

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
