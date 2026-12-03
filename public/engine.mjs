const MAX_AMOUNT = 900_000_000_000_000n;
export const MAX_ROWS = 12000;
export const MAX_FILE = 8 * 1024 * 1024;
export function latin(value) {
  return String(value ?? '').normalize('NFKC')
    .replace(/[۰-۹٠-٩]/g, c => String(c.charCodeAt(0) % 16))
    .replace(/[\u200E\u200F\u202A-\u202E\u2066-\u2069]/g, '').trim();
}
export function label(value) {
  return latin(value).toLowerCase().replace(/ي/g, 'ی').replace(/ك/g, 'ک')
    .replace(/[\s_\u200c-]+/g, ' ').trim();
}
const day = 86400000;
const persian = new Intl.DateTimeFormat('en-US-u-ca-persian-nu-latn', {
  timeZone: 'UTC', year: 'numeric', month: 'numeric', day: 'numeric'
});
const dateCache = new Map();
function persianParts(d) {
  return Object.fromEntries(persian.formatToParts(d * day).map(p => [p.type, +p.value]));
}
export function dateValue(value, calendar = 'auto', epoch1904 = false) {
  const input = latin(value);
  if (/^\d{5}(?:\.\d+)?$/.test(input)) {
    const serial = Math.floor(Number(input));
    return Math.floor(Date.UTC(epoch1904 ? 1904 : 1899, epoch1904 ? 0 : 11, epoch1904 ? 1 : 30) / day) + serial;
  }
  const parts = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[ T]\d{1,2}:\d{2}(?::\d{2})?(?:\.\d+)?Z?)?$/.exec(input);
  if (!parts) throw Error('تاریخ را با قالب سال/ماه/روز وارد کنید.');
  const [y,m,d] = parts.slice(1).map(Number);
  const jalali = calendar === 'jalali' || (calendar === 'auto' && y >= 1300 && y <= 1499);
  if (m < 1 || m > 12 || d < 1 || d > 31 || (jalali ? (y < 1200 || y > 1600) : (y < 1700 || y > 2400))) {
    throw Error('تاریخ خارج از بازهٔ معتبر است.');
  }
  if (!jalali) {
    const utc = new Date(Date.UTC(y,m-1,d));
    if (utc.getUTCDate() === d && utc.getUTCMonth() === m-1) return +utc / day;
    throw Error('تاریخ میلادی معتبر نیست.');
  }
  const key = y*10000+m*100+d;
  if (dateCache.has(key)) return dateCache.get(key);
  let low = Date.UTC(y+621,2,17) / day;
  let high = low + 370;
  while (low <= high) {
    const middle = Math.floor((low + high)/2);
    const p = persianParts(middle);
    const value = p.year*10000+p.month*100+p.day;
    if (value === key) {
      if (dateCache.size > 20000) dateCache.clear();
      dateCache.set(key, middle);
      return middle;
    }
    if (value < key) low = middle + 1;
    else high = middle - 1;
  }
  throw Error('تاریخ شمسی معتبر نیست.');
}
export function amount(value, unit) {
  let input = latin(value).replace(/\s*(ریال|تومان)$/, (_, explicit) => {
    if ((unit === 'toman') !== (explicit === 'تومان')) throw Error('واحد درج‌شده در سلول با تنظیم فایل یکسان نیست.');
    return '';
  });
  input = input.replace(/[−–]/g, '-').replace(/^\((.+)\)$/, '-$1')
    .replace(/^(\d[\d,٬ ]*)-$/, '-$1').replace(/٫/g, '.');
  if (!/^[+-]?(?:\d+|\d{1,3}(?:[,٬ ]\d{3})+)(?:\.\d+)?$/.test(input)) throw Error('مبلغ معتبر نیست.');
  const [integer, fraction=''] = input.replace(/[,٬ ]/g,'').split('.');
  if (integer.length > 17 || fraction.length > 12) throw Error('مبلغ بیش از حد بزرگ یا دقیق است.');
  const mult = unit === 'toman' ? 10n : 1n;
  const divisor = 10n ** BigInt(fraction.length);
  const scaled = (BigInt(integer) * divisor + (integer.startsWith('-') ? -1n : 1n) * BigInt(fraction || '0')) * mult;
  if (scaled % divisor) throw Error('مبلغ پس از تبدیل باید به ریال صحیح باشد.');
  const result = scaled / divisor;
  if (result > MAX_AMOUNT || result < -MAX_AMOUNT) throw Error('مبلغ از محدودهٔ مجاز بزرگ‌تر است.');
  return result;
}
export function normalize(rows, config, epoch1904) {
  const clean = [], errors = [];
  const get = (row, key) => row.cells[config[key]] ?? '';
  const header = Number(config.header);
  for (const row of rows) {
    if (row.number <= header || !row.cells.some(c => latin(c))) continue;
    try {
      let signed;
      if (config.type === 'split') {
        const credit = latin(get(row,'credit')) ? amount(get(row,'credit'),config.unit) : 0n;
        const debit = latin(get(row,'debit')) ? amount(get(row,'debit'),config.unit) : 0n;
        if (credit < 0n || debit < 0n || (credit && debit)) throw Error('در هر ردیف فقط یکی از دریافت و پرداخت باید مبلغ مثبت داشته باشد.');
        signed = credit-debit;
      } else signed = amount(get(row,'amount'),config.unit);
      if (!signed) throw Error('مبلغ تراکنش صفر است.');
      clean.push({ row: row.number, amount:config.flip ? -signed : signed,
        date:dateValue(get(row,'date'),config.calendar,epoch1904),
        ref:latin(get(row,'ref')).toLowerCase(), description:String(get(row,'desc')).slice(0,180) });
    } catch (err) {
      errors.push({ row:row.number, message:err.message });
    }
  }
  return { clean, errors };
}
const key = (a,d,r='') => a + '|' + d + '|' + r;
function index(rows, by) {
  const map = new Map();
  rows.forEach((row,i) => {
    const k = by(row);
    if (k === null) return;
    if (!map.has(k)) map.set(k,[]);
    map.get(k).push(i);
  });
  return map;
}
export function reconcile(bank, book, window, manual = new Map()) {
  const usedBank = new Set(), usedBook = new Set(), matched = [];
  function add(a,b,reason) {
    usedBank.add(a); usedBook.add(b);
    matched.push({ bank:bank[a], book:book[b], reason });
  }
  for (const [a,b] of manual) if (bank[a] && book[b] && !usedBank.has(a) && !usedBook.has(b) &&
     bank[a].amount === book[b].amount && Math.abs(bank[a].date-book[b].date) <= window) add(a,b,'manual');
  function stage(by, probe, days, accept, reason) {
    const left = index(bank, by), right = index(book, by);
    function unique(source, target, ix, used) {
      let candidate = null;
      const row = source[ix];
      for (let offset=-days;offset<=days;offset++) {
        const k = probe(row,offset);
        if (k === null) break;
        for (const other of target.get(k) ?? []) {
          if (used.has(other)) continue;
          if (candidate !== null) return null;
          candidate = other;
        }
      }
      return candidate;
    }
    const pairs = [];
    bank.forEach((row,a) => {
      if (usedBank.has(a)) return;
      const b = unique(bank,right,a,usedBook);
      if (b !== null && accept(row,book[b]) && unique(book,left,b,usedBank) === a) pairs.push([a,b]);
    });
    pairs.forEach(([a,b]) => add(a,b,reason));
  }
  stage(r => r.ref ? key(r.amount,r.date,r.ref) : null,
    (r,n) => r.ref ? key(r.amount,r.date+n,r.ref) : null, window, () => true, 'reference');
  stage(r => key(r.amount,r.date), (r,n) => key(r.amount,r.date+n), 0,
    (a,b) => !(a.ref && b.ref && a.ref !== b.ref), 'date');
  const left = bank.map((t,i)=>({...t,i})).filter(t=>!usedBank.has(t.i));
  const right = book.map((t,i)=>({...t,i})).filter(t=>!usedBook.has(t.i));
  const remaining = index(right,r=>key(r.amount,r.date));
  const candidates = new Map();
  left.forEach(a => {
    let total = 0;
    const choices = [];
    for (let offset=-window;offset<=window;offset++) {
      const found = remaining.get(key(a.amount,a.date+offset)) ?? [];
      total += found.length;
      for (let i=0; i<found.length && choices.length<30; i++) choices.push(right[found[i]]);
    }
    if (total) candidates.set(a.i,{ choices,total });
  });
  return { matched,left,right,candidates };
}
