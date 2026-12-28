import {amount, dateValue, latin} from './engine.mjs';

const MAX_ROWS = 800;
const MAX_COLS = 16;
const MAX_CELL = 120;

export function packSample(entry, limit = 24) {
  const rows = entry.rows.slice(0, limit).map(row => ({
    n: row.number,
    c: row.cells.slice(0, MAX_COLS).map(value => String(value ?? '').slice(0, MAX_CELL)),
  }));
  return {name: String(entry.name || '').slice(0, 180), truncated: entry.rows.length > limit, rows};
}

export function packSheet(entry) {
  const rows = [];
  let truncated = entry.rows.length > MAX_ROWS;
  for (const row of entry.rows.slice(0, MAX_ROWS)) {
    rows.push({n: row.number, c: row.cells.slice(0, MAX_COLS).map(value => String(value ?? '').slice(0, MAX_CELL))});
  }
  return {name: String(entry.name || '').slice(0, 180), truncated, rows};
}

function indexOf(value, width) {
  if (value === null || value === undefined || value === '') return -1;
  const number = Number(value);
  if (!Number.isInteger(number)) return -1;
  if (number >= 0 && number < width) return number;
  if (number >= 1 && number <= width) return number - 1;
  return -1;
}

function specOf(raw, width) {
  const spec = raw && typeof raw === 'object' ? raw : {};
  return {
    header: Number.isInteger(Number(spec.headerRow)) ? Number(spec.headerRow) : 0,
    date: indexOf(spec.date, width),
    amount: indexOf(spec.amount, width),
    credit: indexOf(spec.credit, width),
    debit: indexOf(spec.debit, width),
    ref: indexOf(spec.ref, width),
    desc: indexOf(spec.desc, width),
    unit: spec.unit === 'toman' ? 'toman' : 'rial',
    calendar: ['jalali', 'gregorian', 'auto'].includes(spec.calendar) ? spec.calendar : 'auto',
  };
}

function cell(row, index) {
  return index >= 0 ? row.cells[index] ?? '' : '';
}

function readSide(entry, raw) {
  const width = entry.rows.reduce((max, row) => Math.max(max, row.cells.length), 0);
  const spec = specOf(raw, width);
  const byNumber = new Map(entry.rows.map(row => [row.number, row]));
  const clean = [], errors = [];
  for (const row of entry.rows) {
    if (row.number <= spec.header || !row.cells.some(value => latin(value))) continue;
    try {
      let signed;
      if (spec.amount < 0 && spec.credit >= 0 && spec.debit >= 0) {
        const credit = latin(cell(row, spec.credit)) ? amount(cell(row, spec.credit), spec.unit) : 0n;
        const debit = latin(cell(row, spec.debit)) ? amount(cell(row, spec.debit), spec.unit) : 0n;
        signed = credit - debit;
      } else if (spec.amount >= 0) signed = amount(cell(row, spec.amount), spec.unit);
      else throw Error('ستون مبلغ در پاسخ مدل مشخص نیست.');
      if (!signed) throw Error('مبلغ تراکنش صفر است.');
      const rawDate = String(cell(row, spec.date) || '');
      let date = 0;
      for (const calendar of [spec.calendar, 'auto', 'jalali', 'gregorian']) {
        try { date = dateValue(rawDate, calendar, entry.book.epoch1904); break; }
        catch { date = 0; }
      }
      clean.push({
        row: row.number, amount: signed, date, rawDate,
        ref: latin(cell(row, spec.ref)).toLowerCase(),
        description: String(cell(row, spec.desc) || rawDate || '').slice(0, 180),
      });
    } catch (error) {
      errors.push({row: row.number, message: error.message});
    }
  }
  clean.forEach((row, i) => { row.i = i; });
  return {clean, errors, spec, byNumber};
}

function pairRows(list, bank, book, usedBank, usedBook) {
  const pairs = [];
  if (!Array.isArray(list)) return pairs;
  for (const item of list) {
    if (!Array.isArray(item) || item.length < 2) continue;
    const left = bank.get(Number(item[0])), right = book.get(Number(item[1]));
    if (!left || !right || usedBank.has(left.row) || usedBook.has(right.row)) continue;
    usedBank.add(left.row); usedBook.add(right.row);
    pairs.push({bank: left, book: right, note: String(item[2] ?? '').slice(0, 240)});
  }
  return pairs;
}

export function applyModelReport(report, files) {
  if (!report || typeof report !== 'object') throw Error('پاسخ مدل قابل خواندن نبود.');
  const bank = readSide(files.bank, report.bank);
  const book = readSide(files.book, report.book);
  const bankByRow = new Map(bank.clean.map(row => [row.row, row]));
  const bookByRow = new Map(book.clean.map(row => [row.row, row]));
  const usedBank = new Set(), usedBook = new Set();
  const matched = pairRows(report.matched, bankByRow, bookByRow, usedBank, usedBook).map(pair => ({...pair, reason: 'model'}));
  const diffs = pairRows(report.amountDiff, bankByRow, bookByRow, usedBank, usedBook);
  const reviews = pairRows(report.review, bankByRow, bookByRow, usedBank, usedBook);
  const left = bank.clean.filter(row => !usedBank.has(row.row));
  const right = book.clean.filter(row => !usedBook.has(row.row));
  const candidates = new Map();
  for (const pair of reviews) {
    const open = left.find(row => row.row === pair.bank.row);
    if (!open) continue;
    candidates.set(open.i, {choices: [pair.book], total: 1, note: pair.note});
  }
  const differences = [
    ...diffs.map(pair => ({bank: pair.bank, book: pair.book, kind: 'amount', note: pair.note})),
    ...left.map(row => ({bank: row, kind: candidates.has(row.i) ? 'review' : 'bank', note: candidates.get(row.i)?.note || ''})),
    ...right.map(row => ({book: row, kind: 'book'})),
    ...bank.errors.map(row => ({bank: row, kind: 'error'})),
    ...book.errors.map(row => ({book: row, kind: 'error'})),
  ];
  const notes = String(report.notes ?? '').slice(0, 1500);
  return {
    current: {bank: {clean: bank.clean, errors: bank.errors}, book: {clean: book.clean, errors: book.errors}, window: 0},
    result: {
      matched, left, right, candidates, notes, model: true,
      modelDifferences: {differences, all: [...differences, ...matched.map(pair => ({...pair, kind: 'matched'}))]},
    },
  };
}

export function askContext(files, current, result, packed) {
  const side = (rows, key) => rows.slice(0, 400).map(row => ({
    row: row.row, date: row.date, amount: row.amount?.toString?.() ?? null, ref: row.ref || '', description: row.description || row.message || '',
  }));
  return {
    notes: result?.notes || '',
    bank: side(current.bank.clean, 'bank'),
    book: side(current.book.clean, 'book'),
    matched: result.matched.slice(0, 200).map(pair => ({bank: pair.bank.row, book: pair.book.row, amount: pair.bank.amount.toString(), note: pair.note || ''})),
    differences: (result.modelDifferences?.differences || []).slice(0, 200).map(item => ({
      kind: item.kind, note: item.note || '',
      bank: item.bank ? {row: item.bank.row, amount: item.bank.amount?.toString?.() ?? null, description: item.bank.description || item.bank.message || ''} : null,
      book: item.book ? {row: item.book.row, amount: item.book.amount?.toString?.() ?? null, description: item.book.description || item.book.message || ''} : null,
    })),
    source: packed,
    files: {bank: files.bank?.name || '', book: files.book?.name || ''},
  };
}
