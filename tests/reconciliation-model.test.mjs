import assert from 'node:assert/strict';
import {applyModelReport, packSheet} from '../public/reconciliation-model.mjs';

const bank = {name:'bank.csv', book:{epoch1904:false}, rows:[
  {number:1, cells:['تاریخ','مبلغ','شرح']},
  {number:2, cells:['1405/08/01','100000','واریز اول']},
  {number:3, cells:['1405/08/30','-50000','کارمزد']},
]};
const book = {name:'book.csv', book:{epoch1904:false}, rows:[
  {number:1, cells:['تاریخ','مبلغ','شرح']},
  {number:2, cells:['1405/08/30','-50000','کارمزد بانکی']},
  {number:3, cells:['1405/08/31','90000','ثبت دیگر']},
]};
const packed = packSheet(bank);
assert.equal(packed.rows.length, 3);
const built = applyModelReport({
  bank:{headerRow:1, date:0, amount:1, ref:null, desc:2, unit:'rial', calendar:'jalali'},
  book:{headerRow:1, date:0, amount:1, ref:null, desc:2, unit:'rial', calendar:'jalali'},
  matched:[[3,2,'کارمزد با وجود تاریخ یکسان']],
  amountDiff:[],
  review:[],
  notes:'بازهٔ تاریخ دو فایل یکی نیست.',
}, {bank, book});
assert.equal(built.result.matched.length, 1);
assert.equal(built.result.left.length, 1);
assert.equal(built.result.right.length, 1);
assert.equal(built.result.left[0].row, 2);
assert.equal(built.result.modelDifferences.differences.some(item => item.kind === 'bank' && item.bank.row === 2), true);
console.log('Model report mapping passed');
