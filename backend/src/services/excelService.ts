import ExcelJS from 'exceljs';
import csv from 'csv-parser';
import { Readable } from 'stream';
import { ContactRow } from '../types';

/**
 * Parse an Excel (.xlsx / .xls) or CSV buffer into contact rows.
 * Columns are matched case-insensitively. Accepts:
 *   Name / Phone (or Phone Number) / Remarks (optional)
 */
export async function parseContactFile(
  buffer: Buffer,
  mimetype: string,
  originalname: string
): Promise<ContactRow[]> {
  const ext = originalname.split('.').pop()?.toLowerCase();

  if (ext === 'csv' || mimetype === 'text/csv') {
    return parseCSV(buffer);
  }
  return parseExcel(buffer);
}

async function parseExcel(buffer: Buffer): Promise<ContactRow[]> {
  const workbook = new ExcelJS.Workbook();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  await workbook.xlsx.load(buffer as any);

  const sheet = workbook.worksheets[0];
  if (!sheet) throw new Error('No worksheet found in the uploaded file');

  const rows: ContactRow[] = [];
  let headers: string[] = [];
  let nameIdx = -1;
  let phoneIdx = -1;
  let remarksIdx = -1;

  sheet.eachRow((row, rowNumber) => {
    const values = row.values as (string | null | undefined)[];
    // ExcelJS row.values is 1-indexed (index 0 is null)
    const cells = values.slice(1).map((v) => (v == null ? '' : String(v).trim()));

    if (rowNumber === 1) {
      headers = cells.map((h) => h.toLowerCase());
      // Resolve column indexes once, right after the header row
      nameIdx = headers.findIndex((h) => h.includes('name'));
      phoneIdx = headers.findIndex(
        (h) => h.includes('phone') || h.includes('mobile') || h.includes('number')
      );
      remarksIdx = headers.findIndex((h) => h.includes('remark') || h.includes('note'));
      return;
    }

    if (cells.every((c) => c === '')) return; // skip empty rows

    rows.push({
      name: cells[nameIdx] || '',
      phone: cells[phoneIdx] || '',
      remarks: remarksIdx >= 0 ? cells[remarksIdx] || '' : '',
    });
  });

  // Header validation runs once, after the header row is parsed
  if (nameIdx === -1 || phoneIdx === -1) {
    throw new Error(
      'Could not find Name and Phone columns. ' +
        'Please ensure your file has columns named "Name" and "Phone".'
    );
  }

  const filtered = rows.filter((r) => r.name && r.phone);

  // Prevent DoS: reject files with more than 10,000 contacts
  if (filtered.length > 10000) {
    throw new Error(
      'File contains too many contacts (maximum 10,000). ' +
        'Please split your contact list into smaller files and upload separately.'
    );
  }

  return filtered;
}

function parseCSV(buffer: Buffer): Promise<ContactRow[]> {
  return new Promise((resolve, reject) => {
    const rows: ContactRow[] = [];
    const stream = Readable.from(buffer.toString('utf8'));

    stream
      .pipe(csv())
      .on('data', (data: Record<string, string>) => {
        // Prevent DoS: stop parsing if we exceed 10,000 rows
        if (rows.length >= 10000) {
          stream.destroy();
          reject(new Error(
            'File contains too many contacts (maximum 10,000). ' +
              'Please split your contact list into smaller files and upload separately.'
          ));
          return;
        }

        const keys = Object.keys(data).map((k) => k.toLowerCase().trim());
        const original = Object.keys(data);

        const getVal = (matcher: (k: string) => boolean): string => {
          const idx = keys.findIndex(matcher);
          return idx >= 0 ? (data[original[idx]] || '').trim() : '';
        };

        rows.push({
          name: getVal((k) => k.includes('name')),
          phone: getVal((k) => k.includes('phone') || k.includes('mobile') || k.includes('number')),
          remarks: getVal((k) => k.includes('remark') || k.includes('note')),
        });
      })
      .on('end', () => resolve(rows.filter((r) => r.name && r.phone)))
      .on('error', reject);
  });
}

/**
 * Build an Excel workbook for a campaign download.
 * Columns: Name | Phone | Original Remarks | Attempt 1 Remarks | Attempt 2 Remarks | ...
 * Each call attempt gets its own column — the original remarks are never overwritten.
 */
export async function buildCampaignExcel(contacts: ExportContact[]): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet('Contacts');

  // Determine max attempts across all contacts
  const maxAttempts = contacts.reduce((max, c) => Math.max(max, c.attempts.length), 0);

  // Header row: original remarks first, then one column per attempt
  const headers: string[] = ['Name', 'Phone', 'Original Remarks'];
  for (let i = 1; i <= maxAttempts; i++) {
    headers.push(`Attempt ${i} Remarks`);
  }

  sheet.addRow(headers);

  // Style header row
  const headerRow = sheet.getRow(1);
  headerRow.font = { bold: true };
  headerRow.fill = {
    type: 'pattern',
    pattern: 'solid',
    fgColor: { argb: 'FFE0E7FF' },
  };
  // Colour attempt columns differently so they're visually distinct from the
  // original remarks column.
  for (let i = 1; i <= maxAttempts; i++) {
    const cell = headerRow.getCell(4 + i - 1); // 4th column onward
    cell.fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: 'FFDBEAFE' }, // light blue
    };
  }
  headerRow.commit();

  // Data rows — sorted by sort_order
  const sorted = [...contacts].sort((a, b) => a.sort_order - b.sort_order);

  for (const contact of sorted) {
    const row: (string | number | null)[] = [
      contact.name,
      contact.phone_number,
      contact.original_remarks || '',
    ];

    // Each attempt gets its own column in attempt_number order
    for (let i = 1; i <= maxAttempts; i++) {
      const attempt = contact.attempts.find((a) => a.attempt_number === i);
      row.push(attempt?.remarks || '');
    }

    sheet.addRow(row);
  }

  // Auto-width columns
  sheet.columns.forEach((col) => {
    let maxLen = 10;
    col.eachCell?.({ includeEmpty: true }, (cell) => {
      const len = cell.value ? String(cell.value).length : 0;
      if (len > maxLen) maxLen = len;
    });
    col.width = Math.min(maxLen + 2, 60);
  });

  const arrayBuffer = await workbook.xlsx.writeBuffer();
  return Buffer.from(arrayBuffer);
}

/**
 * Build a blank contact-list template for uploads.
 * Columns: Name | Phone | Remarks — with two example rows.
 */
export async function buildTemplateExcel(): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet('Contacts');

  sheet.addRow(['Name', 'Phone', 'Remarks']);
  sheet.addRow(['John Doe', '+919876543210', 'Follow up on quote']);
  sheet.addRow(['Jane Smith', '+919812345678', '']);

  const headerRow = sheet.getRow(1);
  headerRow.font = { bold: true };
  headerRow.fill = {
    type: 'pattern',
    pattern: 'solid',
    fgColor: { argb: 'FFE0E7FF' },
  };
  headerRow.commit();

  sheet.getColumn(1).width = 24;
  sheet.getColumn(2).width = 20;
  sheet.getColumn(3).width = 40;

  const arrayBuffer = await workbook.xlsx.writeBuffer();
  return Buffer.from(arrayBuffer);
}

export interface ExportContact {
  name: string;
  phone_number: string;
  original_remarks: string | null;
  sort_order: number;
  attempts: Array<{ attempt_number: number; remarks: string | null }>;
}

/**
 * Build a CSV string for a campaign export, suitable for Google Sheets import.
 * Columns: Name | Phone | Original Remarks | Attempt 1 Remarks | Attempt 2 Remarks | ...
 */
export function buildCampaignCSV(contacts: ExportContact[]): string {
  const maxAttempts = contacts.reduce((max, c) => Math.max(max, c.attempts.length), 0);

  const headers = ['Name', 'Phone', 'Original Remarks'];
  for (let i = 1; i <= maxAttempts; i++) {
    headers.push(`Attempt ${i} Remarks`);
  }

  const escapeCSV = (val: string | number | null): string => {
    const s = val == null ? '' : String(val);
    // Quote fields that contain commas, quotes, or newlines
    if (s.includes(',') || s.includes('"') || s.includes('\n')) {
      return `"${s.replace(/"/g, '""')}"`;
    }
    return s;
  };

  const sorted = [...contacts].sort((a, b) => a.sort_order - b.sort_order);

  const rows: string[] = [headers.map(escapeCSV).join(',')];

  for (const contact of sorted) {
    const cols: (string | null)[] = [
      contact.name,
      contact.phone_number,
      contact.original_remarks || '',
    ];
    for (let i = 1; i <= maxAttempts; i++) {
      const attempt = contact.attempts.find((a) => a.attempt_number === i);
      cols.push(attempt?.remarks || '');
    }
    rows.push(cols.map(escapeCSV).join(','));
  }

  return rows.join('\r\n');
}
