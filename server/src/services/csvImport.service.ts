import { parse } from 'csv-parse/sync';
import { and, eq, inArray } from 'drizzle-orm';
import ExcelJS from 'exceljs';
import type { CsvImportSummary } from '@barcode-stocktake/shared';
import type { AppDatabase } from '../db/client';
import { products, sessionExpectedQuantities } from '../db/schema';
import { barcodeKey, linkUnknownScans } from './scan.service';

type Field = 'barcode' | 'name' | 'qty' | 'cost' | 'sku' | 'category';

/**
 * Header names accepted for each column, compared after lowercasing and removing accents,
 * spaces and punctuation ("Código de barras" → "codigodebarras"). Pharmacy files come from
 * different systems, so both Spanish and English names are accepted.
 */
const HEADER_ALIASES: Record<Field, string[]> = {
  barcode: [
    'barcode',
    'upc',
    'upccode',
    'ean',
    'codigo',
    'codigodebarra',
    'codigodebarras',
    'codigobarra',
    'codigobarras',
    'codbarra',
    'codbarras',
  ],
  name: ['name', 'nombre', 'descripcion', 'description', 'producto', 'product', 'item', 'articulo'],
  qty: [
    'expectedqty',
    'qty',
    'quantity',
    'cantidad',
    'cantidadsistema',
    'cantidadesperada',
    'cantidadenstock',
    'systemquantity',
    'expectedquantity',
    'cant',
    'existencia',
    'existencias',
    'inventario',
    'onhand',
    'stock',
  ],
  cost: [
    'cost',
    'costo',
    'unitcost',
    'costounitario',
    'costounidad',
    'costoporunidad',
    'costounitariousd',
  ],
  sku: ['sku', 'itemnumber', 'itemno', 'numerodearticulo', 'codigointerno'],
  category: ['category', 'categoria', 'departamento', 'department'],
};

const MAX_HEADER_SEARCH_ROWS = 10;

export function normalizeHeader(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

function mapHeader(row: string[]): Partial<Record<Field, number>> {
  const columns: Partial<Record<Field, number>> = {};
  row.forEach((cell, index) => {
    const key = normalizeHeader(cell);
    for (const field of Object.keys(HEADER_ALIASES) as Field[]) {
      if (columns[field] === undefined && HEADER_ALIASES[field].includes(key)) {
        columns[field] = index;
      }
    }
  });
  return columns;
}

/**
 * Turns a number as written in the file into plain "1234.5" form, or null if it's unclear.
 * With decimalComma (semicolon CSVs from Spanish-language Excel) "12,50" is 12.5 and
 * "1.234,50" is 1234.5. Otherwise "1,234.50" is 1234.5, and "12,50" (two digits after the
 * comma, so it can't be a thousands separator) is 12.5. Anything ambiguous returns null so
 * the row is reported instead of being read as a value 100 times too big.
 */
export function normalizeNumber(raw: string, decimalComma = false): string | null {
  const cleaned = raw.replace(/[$\s]/g, '');
  if (/^\d+$/.test(cleaned)) return cleaned;
  if (decimalComma) {
    if (/^\d+,\d+$/.test(cleaned)) return cleaned.replace(',', '.');
    if (/^\d{1,3}(\.\d{3})+(,\d+)?$/.test(cleaned)) {
      return cleaned.replace(/\./g, '').replace(',', '.');
    }
    // "12.5" / "12.50": one or two decimals can't be a thousands group.
    if (/^\d+\.\d{1,2}$/.test(cleaned)) return cleaned;
    return null;
  }
  if (/^\d+\.\d+$/.test(cleaned)) return cleaned;
  if (/^\d{1,3}(,\d{3})+(\.\d+)?$/.test(cleaned)) return cleaned.replace(/,/g, '');
  if (/^\d+,\d{1,2}$/.test(cleaned)) return cleaned.replace(',', '.');
  return null;
}

/** "1,200" → 1200, "12.0" → 12. Returns null when the text isn't a whole non-negative number. */
export function parseQuantity(raw: string, decimalComma = false): number | null {
  const normalized = normalizeNumber(raw, decimalComma);
  if (normalized === null || !/^\d+(\.0+)?$/.test(normalized)) return null;
  return Number.parseInt(normalized, 10);
}

/** "$1,234.50" → 123450 cents. Returns null for blanks or text that isn't an amount. */
export function parseCostCents(raw: string, decimalComma = false): number | null | 'invalid' {
  if (raw.replace(/[$\s]/g, '') === '') return null;
  const normalized = normalizeNumber(raw, decimalComma);
  if (normalized === null) return 'invalid';
  return Math.round(Number(normalized) * 100);
}

function emptySummary(): CsvImportSummary {
  return {
    productsCreated: 0,
    productsUpdated: 0,
    expectedQuantitiesWritten: 0,
    rowsSkipped: 0,
    errors: [],
  };
}

function parseCsvRows(fileBuffer: Buffer): { rows: string[][]; delimiter: string } {
  const text = fileBuffer.toString('utf8').replace(/^\ufeff/, '');
  const options = { skip_empty_lines: true, trim: true, relax_column_count: true };
  const delimiter = [',', ';', '\t'].find((candidate) => {
    try {
      const preview = parse(text, {
        ...options,
        delimiter: candidate,
        to: MAX_HEADER_SEARCH_ROWS,
      }) as string[][];
      return preview.some((row) => {
        const header = mapHeader(row);
        return header.barcode !== undefined && header.name !== undefined;
      });
    } catch {
      return false;
    }
  });
  const firstLine = text.split(/\r?\n/, 1)[0] ?? '';
  const fallback =
    (firstLine.match(/;/g)?.length ?? 0) > (firstLine.match(/,/g)?.length ?? 0) ? ';' : ',';
  const chosen = delimiter ?? fallback;
  return { rows: parse(text, { ...options, delimiter: chosen }) as string[][], delimiter: chosen };
}

function cellText(value: ExcelJS.CellValue): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'object') {
    if ('richText' in value) return value.richText.map((part) => part.text).join('');
    if ('result' in value) return cellText(value.result as ExcelJS.CellValue);
    if ('text' in value) return String(value.text);
    if (value instanceof Date) return value.toISOString().slice(0, 10);
    return '';
  }
  return String(value).trim();
}

async function parseXlsxRows(fileBuffer: Buffer): Promise<string[][]> {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(fileBuffer as unknown as ArrayBuffer);
  const sheet = workbook.worksheets[0];
  if (!sheet) return [];
  const rows: string[][] = [];
  sheet.eachRow({ includeEmpty: false }, (row) => {
    const values: string[] = [];
    for (let col = 1; col <= row.cellCount; col += 1) {
      values.push(cellText(row.getCell(col).value));
    }
    rows.push(values);
  });
  return rows;
}

function isXlsx(fileBuffer: Buffer, filename?: string): boolean {
  if (filename && /\.xlsx$/i.test(filename)) return true;
  // .xlsx files are zip archives ("PK\x03\x04").
  return fileBuffer.length > 4 && fileBuffer.readUInt32LE(0) === 0x04034b50;
}

interface QuantityMapping {
  requireQuantity?: boolean;
  quantityColumn?: number;
  /** Numbers use a decimal comma ("12,50"); true for semicolon-separated CSVs. */
  decimalComma?: boolean;
}

/**
 * Imports the pharmacy's inventory file (CSV or Excel) into a session: every product with its
 * barcode (UPC), name, expected quantity and unit cost. Only the barcode and name are required;
 * without a quantity column the products are added to the catalog with no expected quantity.
 */
export async function importInventoryFile(
  db: AppDatabase,
  sessionId: number,
  fileBuffer: Buffer,
  filename?: string,
  mapping?: QuantityMapping,
): Promise<CsvImportSummary> {
  if (isXlsx(fileBuffer, filename)) {
    let rows: string[][];
    try {
      rows = await parseXlsxRows(fileBuffer);
    } catch (err) {
      const summary = emptySummary();
      summary.errors.push({
        row: 0,
        message: `No se pudo leer el Excel: ${(err as Error).message}`,
      });
      return summary;
    }
    return importRows(db, sessionId, rows, mapping);
  }
  return importCsv(db, sessionId, fileBuffer, mapping);
}

/** CSV-only entry point (also used by the demo seed). */
export function importCsv(
  db: AppDatabase,
  sessionId: number,
  fileBuffer: Buffer,
  mapping?: QuantityMapping,
): CsvImportSummary {
  let parsed: { rows: string[][]; delimiter: string };
  try {
    parsed = parseCsvRows(fileBuffer);
  } catch (err) {
    const summary = emptySummary();
    summary.errors.push({ row: 0, message: `No se pudo leer el CSV: ${(err as Error).message}` });
    return summary;
  }
  return importRows(db, sessionId, parsed.rows, {
    ...mapping,
    decimalComma: parsed.delimiter === ';',
  });
}

/**
 * In-memory index of the catalog for one import, so each row's lookup doesn't scan the whole
 * products table (an 8,000-row file used to block the server for seconds). Same matching as
 * findProductByBarcode: exact barcode first, then the same digits with other leading zeros.
 */
class CatalogIndex {
  private exact = new Map<string, number>();
  private byKey = new Map<string, number>();

  constructor(db: AppDatabase) {
    for (const row of db
      .select({ id: products.id, barcode: products.barcode })
      .from(products)
      .all()) {
      this.add(row.id, row.barcode);
    }
  }

  add(id: number, barcode: string) {
    if (!this.exact.has(barcode)) this.exact.set(barcode, id);
    const key = barcodeKey(barcode);
    if (/^\d+$/.test(key) && !this.byKey.has(key)) this.byKey.set(key, id);
  }

  find(barcode: string): number | undefined {
    const exact = this.exact.get(barcode);
    if (exact !== undefined) return exact;
    const key = barcodeKey(barcode);
    return /^\d+$/.test(key) ? this.byKey.get(key) : undefined;
  }
}

function uniqueSku(db: AppDatabase, wanted: string, barcode: string, productId?: number): string {
  for (const candidate of [wanted, barcode, `${wanted}-${barcode}`]) {
    const owner = db.select().from(products).where(eq(products.sku, candidate)).get();
    if (!owner || owner.id === productId) return candidate;
  }
  return `${barcode}-${Date.now()}`;
}

function importRows(
  db: AppDatabase,
  sessionId: number,
  rows: string[][],
  mapping: QuantityMapping = {},
): CsvImportSummary {
  const summary = emptySummary();

  const headerIndex = rows
    .slice(0, MAX_HEADER_SEARCH_ROWS)
    .findIndex((row) => mapHeader(row).barcode !== undefined);
  if (headerIndex === -1) {
    summary.errors.push({
      row: 1,
      message:
        'No encontré la columna del código. El archivo debe tener una columna "UPC" o "Código" y otra "Nombre".',
    });
    return summary;
  }
  const columns = mapHeader(rows[headerIndex] ?? []);
  if (columns.name === undefined) {
    summary.errors.push({
      row: headerIndex + 1,
      message: 'Falta la columna "Nombre" o "Descripción".',
    });
    return summary;
  }
  const header = rows[headerIndex] ?? [];
  const quantityCandidates = header.filter((cell) =>
    HEADER_ALIASES.qty.includes(normalizeHeader(cell)),
  );
  if (mapping.quantityColumn !== undefined) {
    const index = mapping.quantityColumn;
    if (!header[index]?.trim() || index === columns.barcode || index === columns.name) {
      summary.errors.push({
        row: headerIndex + 1,
        message: 'Selecciona una columna válida de cantidad esperada.',
      });
      return summary;
    }
    columns.qty = index;
  } else if (
    mapping.requireQuantity &&
    (columns.qty === undefined || quantityCandidates.length > 1)
  ) {
    summary.quantityHeaders = header;
    return summary;
  }
  const hasQty = columns.qty !== undefined;
  const get = (row: string[], field: Field) => {
    const index = columns[field];
    return index === undefined ? '' : (row[index] ?? '').trim();
  };

  // Totals per product for this file, so a UPC listed twice (e.g. two lots) adds up.
  const expected = new Map<number, { qty: number; unitCostCents: number | null }>();
  const touched = new Set<number>();
  // Products whose row was skipped for a bad quantity or cost: keep their previous expected
  // quantity rather than dropping it on re-import.
  const keepPrevious = new Set<number>();
  const decimalComma = mapping.decimalComma ?? false;

  return db.transaction(() => {
    const catalog = new CatalogIndex(db);
    rows.slice(headerIndex + 1).forEach((row, offset) => {
      const rowNumber = headerIndex + offset + 2; // 1-based, after the header row
      // "8 01108 11003 1" or "8-01108-11003-1" (as printed on the box) → "801108110031".
      const rawBarcode = get(row, 'barcode');
      const barcode = /^[\d\s-]+$/.test(rawBarcode) ? rawBarcode.replace(/[\s-]/g, '') : rawBarcode;
      const name = get(row, 'name');
      if (row.every((cell) => cell.trim() === '')) return;

      const skip = (message: string) => {
        summary.rowsSkipped += 1;
        summary.errors.push({ row: rowNumber, message });
        const known = barcode ? catalog.find(barcode) : undefined;
        if (known !== undefined) keepPrevious.add(known);
      };

      if (/^\d+(\.\d+)?e\+\d+$/i.test(barcode)) {
        skip(
          `El código "${barcode}" quedó en notación científica (Excel lo convirtió). Guarda la columna de código como texto y vuelve a exportar.`,
        );
        return;
      }

      if (!barcode || !name) {
        skip('Falta el código o el nombre.');
        return;
      }

      let qty: number | null = null;
      if (hasQty) {
        const rawQty = get(row, 'qty');
        qty = rawQty === '' ? 0 : parseQuantity(rawQty, decimalComma);
        if (qty === null) {
          skip(`Cantidad no válida "${rawQty}" (debe ser un número entero, 0 o más).`);
          return;
        }
      }

      const cost = parseCostCents(get(row, 'cost'), decimalComma);
      if (cost === 'invalid') {
        skip(`Costo no válido "${get(row, 'cost')}".`);
        return;
      }

      const sku = get(row, 'sku');
      const category = get(row, 'category') || null;
      const now = new Date().toISOString();
      const existingId = catalog.find(barcode);
      const existing =
        existingId === undefined
          ? undefined
          : db.select().from(products).where(eq(products.id, existingId)).get();

      let productId: number;
      if (existing) {
        db.update(products)
          .set({
            name,
            ...(category ? { category } : {}),
            ...(sku ? { sku: uniqueSku(db, sku, existing.barcode, existing.id) } : {}),
            updatedAt: now,
          })
          .where(eq(products.id, existing.id))
          .run();
        productId = existing.id;
        if (!touched.has(productId)) summary.productsUpdated += 1;
      } else {
        const inserted = db
          .insert(products)
          .values({ sku: uniqueSku(db, sku || barcode, barcode), barcode, name, category })
          .returning()
          .get();
        productId = inserted.id;
        catalog.add(inserted.id, barcode);
        summary.productsCreated += 1;
      }
      touched.add(productId);

      if (qty !== null) {
        const prev = expected.get(productId);
        expected.set(productId, {
          qty: (prev?.qty ?? 0) + qty,
          unitCostCents: cost ?? prev?.unitCostCents ?? null,
        });
      }
    });

    // A corrected file replaces the previous one: expected quantities that came from an
    // earlier import and are no longer in this file are removed (manual entries stay).
    // (Only when the file brought at least one valid quantity, so an unreadable file can't
    // wipe the previous one.)
    if (hasQty && expected.size > 0) {
      const stale = db
        .select({
          id: sessionExpectedQuantities.id,
          productId: sessionExpectedQuantities.productId,
        })
        .from(sessionExpectedQuantities)
        .where(
          and(
            eq(sessionExpectedQuantities.sessionId, sessionId),
            eq(sessionExpectedQuantities.source, 'csv_import'),
          ),
        )
        .all()
        .filter((row) => !expected.has(row.productId) && !keepPrevious.has(row.productId))
        .map((row) => row.id);
      for (let i = 0; i < stale.length; i += 500) {
        db.delete(sessionExpectedQuantities)
          .where(inArray(sessionExpectedQuantities.id, stale.slice(i, i + 500)))
          .run();
      }
    }

    for (const [productId, { qty, unitCostCents }] of expected) {
      db.insert(sessionExpectedQuantities)
        .values({ sessionId, productId, expectedQty: qty, unitCostCents, source: 'csv_import' })
        .onConflictDoUpdate({
          target: [sessionExpectedQuantities.sessionId, sessionExpectedQuantities.productId],
          set: {
            expectedQty: qty,
            unitCostCents,
            source: 'csv_import',
            updatedAt: new Date().toISOString(),
          },
        })
        .run();
      summary.expectedQuantitiesWritten += 1;
    }

    // Codes scanned before the file was uploaded now match their imported product.
    linkUnknownScans(db, sessionId);

    return summary;
  });
}
