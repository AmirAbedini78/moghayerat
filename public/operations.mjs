import { amount } from './engine.mjs';

export const operations = {
  add: 'جمع', subtract: 'تفریق', multiply: 'ضرب', divide: 'تقسیم', lookup: 'جست‌وجوی کد در فایل دوم',
};
const operators = {add:'+', subtract:'-', multiply:'*', divide:'/'};
export function columnName(index) {
  let name = '';
  for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) {
    name = String.fromCharCode(65 + (n - 1) % 26) + name;
  }
  return name;
}
export class ExcelFormula {
  constructor(expression, value) {
    this.expression = expression;
    this.value = value;
  }
}
const textKey = value => String(value ?? '').trim();
const asNumber = value => {
  if (!textKey(value)) throw Error('سلول خالی');
  return Number(amount(value, 'rial'));
};
export function applyOperation(a, b, plan) {
  const {op, left, right, value, name} = plan;
  if (!Object.hasOwn(operations, op) || typeof name !== 'string' || !name.trim() || name.length > 80 ||
      a.headers.includes(name.trim())) throw Error('نوع عملیات یا نام ستون خروجی معتبر نیست.');
  const valid = (index, table) => Number.isInteger(index) && index >= 0 && index < (table?.headers.length ?? 0);
  const lookup = op === 'lookup';
  if (!valid(left,a) || !valid(right,lookup ? b : a) || (lookup && !valid(value,b))) {
    throw Error('ستون‌های عملیات را بررسی کنید.');
  }
  const width = a.headers.length;
  const keyRows = new Map();
  if (lookup) b.rows.forEach((r,i) => {
    const key = textKey(r[right]);
    if (key) keyRows.set(key,keyRows.has(key) ? -1 : i);
  });
  const reference = (index,row) => columnName(index)+(row+2);
  let errors = 0;
  const rows = a.rows.map((row,i) => {
    const result = Array.from({length:width},(_,index)=>row[index] ?? '');
    try {
      if (lookup) {
        const target = keyRows.get(textKey(row[left]));
        if (target === undefined || target < 0) throw Error('کد یکتا پیدا نشد');
        result.push(new ExcelFormula("'مرجع'!"+reference(value,target), b.rows[target][value] ?? ''));
      } else {
        const x = asNumber(row[left]), y = asNumber(row[right]);
        const computed = {add:()=>x+y,subtract:()=>x-y,multiply:()=>x*y,divide:()=>x/y}[op]();
        if (!Number.isFinite(computed) || Math.abs(computed) >= 1e15) throw Error('نتیجه خارج از دقت اکسل است');
        result[left]=x; result[right]=y;
        result.push(new ExcelFormula(reference(left,i)+operators[op]+reference(right,i),computed));
      }
    } catch {
      errors++;
      result.push('');
    }
    return result;
  });
  const example = rows.map(r=>r[width]).find(c=>c instanceof ExcelFormula)?.expression ?? '';
  const record = {
    at: new Date().toISOString(), title:operations[op],
    summary:lookup ? 'جست‌وجوی دقیق کد و درج ارجاع به ردیف مرجع هنگام اجرا' : 'محاسبهٔ مبالغ صحیح ریالی و درج فرمول سطری',
    formula:example ? '='+example : '', shortcut:'F2 · ویرایش فرمول در اکسل',
    files:[a.name,...(lookup?[b.name]:[])], stats:{rows:rows.length,updated:rows.length-errors,review:errors},
    columns:[a.headers[left],lookup ? b.headers[right] : a.headers[right],...(lookup?[b.headers[value]]:[]),name.trim()],
  };
  return {headers:[...a.headers,name.trim()],rows,record,reference:lookup ? b : null};
}
