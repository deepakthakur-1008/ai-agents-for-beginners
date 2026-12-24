/** Reads a table saved from Excel, Google Sheets or Google Contacts. */
export function parseCsv(text: string): string[][] {
  const plain = text.replace(/^\uFEFF/, '');
  const first = plain.slice(0, plain.indexOf('\n') + 1 || undefined);
  const separator = [',', ';', '\t'].sort((a, b) => first.split(b).length - first.split(a).length)[0]!;
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  const endCell = () => {
    row.push(cell.trim());
    cell = '';
  };
  const endRow = () => {
    endCell();
    if (row.some(Boolean)) rows.push(row);
    row = [];
  };
  for (let i = 0; i < plain.length; i++) {
    const char = plain[i]!;
    if (quoted) {
      if (char !== '"') cell += char;
      else if (plain[i + 1] === '"') cell += plain[++i];
      else quoted = false;
    } else if (char === '"' && !cell.trim()) {
      cell = '';
      quoted = true;
    } else if (char === separator) endCell();
    else if (char === '\n') endRow();
    else if (char !== '\r') cell += char;
  }
  endRow();
  return rows;
}

export interface ImportRow { name: string; phone: string; email: string; labels: string }

// "Phone 1 - Label" in a Google Contacts file says what kind of number it is, not the number.
const COLUMNS = {
  phone: /^(?!.*(label|type)$).*(phone|mobile|whats\s?app|number|contact no|tel)/i,
  email: /^(?!.*(label|type)$).*e-?mail/i,
  labels: /^(labels?|tags?|groups?( membership)?)$/i,
};

/** Works out which column is which from the headings. A file with only numbers works too. */
export function readContacts(text: string): ImportRow[] {
  const rows = parseCsv(text);
  const heads = rows[0] ?? [];
  const hasHeads = !heads.some((h) => h.replace(/\D/g, '').length > 6);
  const find = (pattern: RegExp) => (hasHeads ? heads.flatMap((h, index) => (pattern.test(h) ? [index] : [])) : []);
  const at = { phone: find(COLUMNS.phone), email: find(COLUMNS.email), labels: find(COLUMNS.labels) };
  if (!hasHeads) at.phone = [Math.max(0, heads.findIndex((h) => h.replace(/\D/g, '').length > 6))];
  const full = heads.findIndex((h) => /^(full |display |customer |contact )?name$/i.test(h));
  const parts = heads.map((h, index) => (/^(first|given|last|family) ?name$/i.test(h) ? index : -1)).filter((index) => index >= 0);
  const nameAt = !hasHeads ? [at.phone[0] === 0 ? 1 : 0] : full >= 0 ? [full] : parts.length ? parts : [heads.findIndex((h) => /name/i.test(h))];
  const read = (row: string[], columns: number[], join: string) => columns.map((index) => row[index]).filter(Boolean).join(join);
  return rows.slice(hasHeads ? 1 : 0).map((row) => ({
    name: read(row, nameAt, ' '),
    // Google Contacts puts several numbers in one box, split by :::
    phone: at.phone.map((index) => row[index]).find(Boolean)?.split(':::')[0]!.trim() ?? '',
    email: at.email.map((index) => row[index]).find(Boolean) ?? '',
    // Google adds "* myContacts" to everyone.
    labels: read(row, at.labels, ',').split(/,|:::/).map((l) => l.trim()).filter((l) => l && !l.startsWith('*')).join(','),
  }));
}

/** Text that a spreadsheet would run as a formula gets a harmless mark in front. */
const safe = (value: unknown) => {
  const text = String(value ?? '');
  const cell = /^[=+\-@\t\r]/.test(text) && !/^[+-]?[\d\s().,-]+$/.test(text) ? `'${text}` : text;
  return `"${cell.replaceAll('"', '""')}"`;
};

export function downloadCsv(filename: string, rows: unknown[][]) {
  const blob = new Blob([`\uFEFF${rows.map((row) => row.map(safe).join(',')).join('\r\n')}`], { type: 'text/csv;charset=utf-8' });
  const link = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: filename });
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 10_000);
}
