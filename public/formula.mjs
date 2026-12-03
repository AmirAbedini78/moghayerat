import {latin} from './engine.mjs';
function cell(raw) {
  const match=/^(\$?[A-Z]{1,3})\$?(\d{1,7})$/.exec(raw);
  if (!match) throw Error('نشانی سلول باید مانند A2 باشد.');
  const column=[...match[1].replace('$','')].reduce((n,x)=>n*26+x.charCodeAt(0)-64,0);
  const row=Number(match[2]);
  if (column>16384 || row<1 || row>1048576) throw Error('نشانی خارج از محدودهٔ اکسل است.');
  return {column,row};
}
function range(raw) {
  const value=latin(raw).toUpperCase();
  const parts=value.split(':');
  if (parts.length!==2) throw Error('بازه باید مانند A2:A100 باشد.');
  const [first,last]=parts.map(cell);
  if (first.column!==last.column || last.row<first.row) throw Error('یک بازهٔ ستونی از بالا به پایین وارد کنید.');
  return {value,length:last.row-first.row+1};
}
const string = input => '"'+input.replace(/"/g,'""')+'"';
export function formula(type, sep, input, search, target) {
  const a=range(search);
  const criteria=latin(input);
  if (!criteria) throw Error('معیار شرط یا سلول جست‌وجو لازم است.');
  let lookup=string(criteria);
  // Criteria syntax is intentional in COUNTIF and SUMIF, e.g. >=100.
  if (type==='lookup') {
    lookup=criteria.toUpperCase();
    cell(lookup);
  }
  if (type==='count') return '=COUNTIF('+[a.value,lookup].join(sep)+')';
  const b=range(target);
  if (a.length!==b.length) throw Error('بازه‌ها باید تعداد ردیف یکسانی داشته باشند.');
  return type==='lookup' ? '=XLOOKUP('+[lookup,a.value,b.value,string('یافت نشد'),0].join(sep)+')' :
    '=SUMIF('+[a.value,lookup,b.value].join(sep)+')';
}
