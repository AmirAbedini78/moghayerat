import {workbook} from './spreadsheet.mjs';
import {operations,applyOperation,columnName,ExcelFormula} from './operations.mjs';
import {exportSheets} from './export.mjs';
import {el,showAudit,auditRows,download,json,fa} from './audit.mjs';

const form=document.querySelector('#file-workbench');
const $=id=>document.getElementById(id);
const slots=[null,null];
const revision=[0,0];
let output;
let planning=false;
function resetResult() {
  output=null;
  $('file-result').hidden=true;
}
function choices(node,headers,selected) {
  node.replaceChildren(new Option('انتخاب ستون',''));
  headers.forEach((name,i)=>node.add(new Option(columnName(i)+' · '+name,i)));
  if (selected!=='' && Number(selected)<headers.length) node.value=selected;
}
function columns() {
  const lookup=$('file-op').value==='lookup';
  const previous=[$('file-left').value,$('file-right').value,$('file-value').value];
  choices($('file-left'),slots[0]?.table?.headers??[],previous[0]);
  choices($('file-right'),slots[lookup?1:0]?.table?.headers??[],previous[1]);
  choices($('file-value'),slots[1]?.table?.headers??[],previous[2]);
  $('file-value-field').hidden=!lookup;
  $('file-value').required=lookup;
  $('file-run').disabled=!slots[0]?.table || (lookup && !slots[1]?.table);
  $('file-plan').disabled=planning||!slots[0]?.table;
}
async function sheet(index,selected) {
  const ticket=++revision[index];
  const slot=slots[index];
  slot.table=null;
  columns();resetResult();
  try {
    const records=await slot.book.read(selected,{typed:true});
    if (revision[index]!==ticket) return;
    const head=records.findIndex(r=>r.cells.some(v=>String(v??'').trim()));
    if (head<0) throw Error('شیت خالی است.');
    const width=records.reduce((max,row)=>Math.max(max,row.cells.length),0);
    const header=records[head].cells;
    const rows=records.slice(head+1).filter(r=>r.cells.some(v=>String(v??'').trim())).map(r=>r.cells);
    if (!rows.length) throw Error('بعد از سرستون‌ها ردیف داده وجود ندارد.');
    const headers=Array.from({length:width},(_,i)=>String(header[i]??'').trim().slice(0,100)||'ستون '+columnName(i));
    slot.table={name:slot.file.name+' / '+slot.book.sheets[selected],headers,rows};
    $('file-info-'+index).textContent=fa.format(rows.length)+' ردیف · '+fa.format(width)+' ستون';
  } catch(error) {
    if (revision[index]===ticket) $('file-info-'+index).textContent=error.message;
  }
  columns();
}
async function load(index,file) {
  const ticket=++revision[index];
  slots[index]=null;resetResult();columns();
  const select=$('file-sheet-'+index);
  select.parentElement.hidden=true;
  $('file-info-'+index).textContent=file?'در حال باز کردن فایل…':'';
  if (!file) return;
  try {
    const book=await workbook(file);
    if (revision[index]!==ticket) return;
    slots[index]={file,book};
    select.replaceChildren(...book.sheets.map((name,i)=>new Option(name,i)));
    select.parentElement.hidden=false;
    await sheet(index,0);
  } catch(error) {
    if (revision[index]===ticket) $('file-info-'+index).textContent=error.message;
  }
}
function render() {
  const root=$('file-result');
  root.replaceChildren(el('h3','پیش‌نمایش خروجی'));
  const wrapper=el('div',undefined,'table-wrap');
  const table=el('table');
  const header=table.createTHead().insertRow();
  output.headers.forEach(title=>{const th=el('th',title);th.scope='col';header.append(th);});
  const body=table.createTBody();
  for (const row of output.rows.slice(0,8)) {
    const tr=body.insertRow();
    for (const entry of row) tr.insertCell().textContent=entry instanceof ExcelFormula ? entry.value : entry;
  }
  wrapper.append(table);
  const button=el('button','دانلود فایل اکسل','primary');
  button.type='button';
  button.onclick=async()=>{
    button.disabled=true;
    const current=output;
    try {
      const sheets=[['نتیجه',[current.headers,...current.rows]]];
      if(current.reference) sheets.push(['مرجع',[current.reference.headers,...current.reference.rows]]);
      sheets.push(['گزارش عملیات',auditRows(current.record)]);
      download(await exportSheets(sheets),'BCSRP-Formula-Result.xlsx');
    } catch { $('file-message').textContent='دانلود خروجی ناموفق بود.'; }
    finally {button.disabled=false;}
  };
  root.append(wrapper,button);
  showAudit(output.record,root,true);
  root.hidden=false;
}
for (let i=0;i<2;i++) {
  $('work-file-'+i).onchange=event=>load(i,event.target.files[0]);
  $('file-sheet-'+i).onchange=event=>sheet(i,+event.target.value);
}
$('file-demo').onclick=()=>Promise.all([
  load(0,new File(['کد,فروش,هزینه\nA01,120000,45000\nA02,98000,21000\nA03,44000,19000'],'نمونه فروش.csv')),
  load(1,new File(['کد,مشتری\nA01,بهار\nA02,سپهر\nA03,آبان'],'نمونه مشتری.csv')),
]);
for (const [id,label] of Object.entries(operations)) $('file-op').add(new Option(label,id));
$('file-op').onchange=()=>{columns();resetResult();};
for (const id of ['file-left','file-right','file-value','file-output']) $(id).oninput=resetResult;
form.onsubmit=event=>{
  event.preventDefault();
  const index=id=>$(id).value==='' ? -1 : Number($(id).value);
  try {
    output=applyOperation(slots[0]?.table,slots[1]?.table,{
      op:$('file-op').value,left:index('file-left'),right:index('file-right'),value:index('file-value'),name:$('file-output').value,
    });
    $('file-message').textContent='';
    render();
  } catch(error){$('file-message').textContent=error.message;}
};
$('file-plan').onclick=async()=>{
  const prompt=$('file-prompt').value.trim();
  const status=$('file-message');
  if (!prompt || !$('file-consent').checked) {
    status.textContent='درخواست را بنویسید و ارسال متن و نام ستون‌ها را تأیید کنید.';return;
  }
  const requestRevision=revision.join(':');
  planning=true;columns();status.textContent='در حال پیشنهاد عملیات…';
  try {
    const response=await json('./api.php?action=chat',{
      tool:'operation',prompt,provider:$('provider').value,route:$('route').value||'direct',
      model:$('model').value,consent:true,
      schemas:slots.map(slot=>slot?.table?.headers??[]),
    });
    if(requestRevision!==revision.join(':')) return;
    const proposed=JSON.parse(response.answer.trim().replace(/^\x60\x60\x60(?:json)?\s*|\s*\x60\x60\x60$/g,''));
    if (!Object.hasOwn(operations,proposed.op) || typeof proposed.name!=='string') throw Error('پیشنهاد معتبر دریافت نشد.');
    $('file-op').value=proposed.op;columns();
    $('file-left').value=String(proposed.left);$('file-right').value=String(proposed.right);
    $('file-value').value=String(proposed.value);
    $('file-output').value=proposed.name.slice(0,80);resetResult();
    status.textContent='پیشنهاد آماده است. ستون‌ها را بررسی کنید و «اجرای عملیات» را بزنید.';
  } catch(error){status.textContent=error instanceof SyntaxError?'پیشنهاد قابل اجرا دریافت نشد.':error.message;}
  finally {planning=false;columns();}
};
columns();
