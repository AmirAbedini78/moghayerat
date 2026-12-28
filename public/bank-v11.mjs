import {comparisonRows} from './reconciliation-comparison.mjs';
import {applyModelReport, askContext, packSample, packSheet} from './reconciliation-model.mjs?v=model3';
import {SheetEditor} from './sheet-editor.mjs?v=mobile4';
import {latin,label,normalize,reconcile} from './engine.mjs';
import {workbook} from './spreadsheet.mjs';
import {formula} from './formula.mjs';
import {exportSheets} from './export.mjs';
import {auditRows,showAudit} from './audit.mjs';
const bankTool=document.body.dataset.tool==='bank';
const $=id=>document.getElementById(id);
const number=new Intl.NumberFormat('fa-IR');
const date=new Intl.DateTimeFormat('fa-IR-u-ca-persian',{timeZone:'UTC'});
const isoDate=new Intl.DateTimeFormat('en-CA',{timeZone:'UTC',year:'numeric',month:'2-digit',day:'2-digit'});
const formatDate=d=>date.format(d*86400000);
const showDate=row=>row?.date?formatDate(row.date):(row?.rawDate||'—');
const formatIso=d=>isoDate.format(d*86400000);
const make=(tag,value,cls)=>{
  const node=document.createElement(tag);
  if (value!==undefined) node.textContent=value;
  if (cls) node.className=cls;
  return node;
};
function button(text, action, cls='secondary') {
  const element=make('button',text,cls);element.type='button';element.addEventListener('click',action);
  return element;
}
function select(title, values, current, action) {
  const field=make('label',title);
  const input=make('select');
  for (const [value,text] of values) input.add(new Option(text,value));
  input.value=current;
  input.addEventListener('change',()=>action(input.value));
  field.append(input);return field;
}
const aliases={
  date:['تاریخ','تاریخ تراکنش','تاریخ سند','تاریخ ثبت','تاریخ عملیات','date','transaction date'],
  amount:['مبلغ','مبلغ ریال','مبلغ ریالی','مبلغ (ریال)','مبلغ تومان','مبلغ (تومان)','amount','net','value'],
  credit:['واریز','واریزی','مبلغ واریز','دریافت','بستانکار','credit','deposit'],
  debit:['برداشت','مبلغ برداشت','پرداخت','بدهکار','debit','withdrawal'],
  ref:['پیگیری','شماره پیگیری','شماره مرجع','کد رهگیری','شماره رهگیری','شناسه تراکنش','ref','reference','tracking'],
  desc:['شرح','شرح تراکنش','شرح سند','توضیحات','description']
};
const files={bank:null,book:null}, pending={}, manual=new Map();
let current=null, result=null, bankAudit=null, tab='matched', page=0;
const PAGE=25;
const explanations={
  reference:'شناسهٔ پیگیری و مبلغ یکسان',date:'مبلغ و تاریخ یکسان',manual:'تأیید دستی',
  bank:'فقط بانک',book:'فقط دفتر',review:'نیازمند بررسی',model:'تطبیق مدل'
};
let view='upload', staleResult=false, reading=false;
function paintFiles(){
  const ready=$('file-ready');if(!ready)return;
  ready.hidden=!files.bank&&!files.book;
  for(const key of mappingKeys){
    const entry=files[key],meta=$(key+'-meta'),field=$(key+'-sheet-field'),sheet=$(''+key+'-sheet');
    if(!meta)continue;
    if(!entry?.rows?.length){
      meta.textContent=key==='bank'?'صورت‌حساب بانک هنوز انتخاب نشده':'دفتر حسابداری هنوز انتخاب نشده';
      if(field)field.hidden=true;
      continue;
    }
    const sheetName=entry.book?.sheets?.[entry.sheet]||'شیت اول';
    meta.textContent=number.format(entry.rows.length)+' ردیف · '+sheetName;
    if(field&&sheet){
      field.hidden=(entry.book?.sheets?.length||0)<2;
      sheet.replaceChildren(...(entry.book.sheets||[]).map((name,i)=>new Option(name,String(i))));
      sheet.value=String(entry.sheet??0);
    }
  }
}
function paintNav() {
  const nav=$('flow-nav');if(!nav)return;
  const ready=['bank','book'].every(k=>files[k]?.rows?.length);
  $('crumb-current').textContent=view==='result'?'نتیجهٔ مغایرت‌گیری':reading?'خواندن مدل':'بارگذاری فایل‌ها';
  for(const step of nav.querySelectorAll('[data-step]')){
    const name=step.dataset.step;
    step.disabled=name==='read'?!ready||reading:name==='result'?!result:false;
    const current=name==='result'?view==='result':name==='read'?reading:view==='upload'&&!reading;
    if(current)step.setAttribute('aria-current','step');else step.removeAttribute('aria-current');
    step.classList.toggle('is-done',name==='upload'?ready&&(reading||view==='result'):name==='read'?!!result:false);
  }
}
function setView(next,push=true) {
  if(next==='result'&&!result)next='upload';
  const changed=next!==view;view=next;
  $('upload-view').hidden=next!=='upload';$('results').hidden=next!=='result';
  const assistant=$('result-assistant'),launch=$('assistant-launch');
  if(assistant){assistant.hidden=next!=='result';if(next!=='result')assistant.open=false;}
  if(launch){launch.hidden=next!=='result';launch.setAttribute('aria-expanded',String(!!assistant?.open));}
  paintNav();paintFiles();
  const hash='#'+next;
  if(changed&&location.hash!==hash){
    if(push)history.pushState({view:next},'',hash);
    else if(/^#(upload|result)$/.test(location.hash))history.replaceState({view:next},'',hash);
  }
}
function invalidate() {
  if($('file-review')?.open&&result){staleResult=true;return;}
  current=null; result=null; manual.clear(); columnsConfirmed=false; columnsFromModel=false;
  $('match-status').textContent='';
  if($('answer'))$('answer').hidden=true;
  const assistant=$('result-assistant');if(assistant){assistant.open=false;$('guide-answer').hidden=true;$('report-question').value='';if($('ask-thread'))$('ask-thread').replaceChildren();}
  setView('upload',false);
}
function stored(key,fallback) {
  try {return JSON.parse(localStorage.getItem(key)) ?? fallback;} catch {return fallback;}
}
function signature(key,headers) {
  return 'mizehesab:v1:'+key+':'+JSON.stringify(headers.map(label));
}
function initColumns(entry,key,header,loadMemory=true) {
  const headerRow=entry.rows.find(r=>r.number===+header);
  const width=entry.rows.reduce((max,r)=>Math.max(max,r.cells.length),0);
  entry.headers=Array.from({length:width},(_,i)=>headerRow?.cells[i]??'');
  const guess=Object.fromEntries(Object.entries(aliases).map(([name,names])=>[
    name,String(entry.headers.findIndex(v=>names.includes(label(v))))
  ]));
  const memory=loadMemory?stored(signature(key,entry.headers),{}):{};
  entry.config={...guess, header:String(header),type:guess.amount==='-1'&&guess.credit!=='-1'&&guess.debit!=='-1'?'split':'single',
    calendar:'auto',unit:/تومان/.test(entry.headers[guess.amount]??'')?'toman':'rial',flip:false,...memory};
  entry.config.header=String(header);
}
const columnRoles={date:'تاریخ',amount:'مبلغ',credit:'واریز',debit:'برداشت',ref:'شمارهٔ پیگیری',desc:'شرح'};
const rolesFor=c=>['date',...(c.type==='split'?['credit','debit']:['amount']),'ref','desc'];
const mappingKeys=['bank','book'];
const mappingSources={bank:'صورت‌حساب بانک',book:'دفتر حسابداری'};
const mappingIcons={bank:'▤',book:'▥'};
let columnDraft=null;
let filePairChecked=false;
let columnsConfirmed=false;
let columnsFromModel=false;
let detectTicket=0;
let exampleOnly=false;
let sampleLoading=false;
function setEditorSide(key){
  for(const name of mappingKeys){$(name+'-map').hidden=key!==name;$('edit-'+name).setAttribute('aria-pressed',String(key===name));}
  const entry=files[key],meta=$('editor-file-meta');
  if(meta)meta.textContent=entry?((key==='bank'?'صورت‌حساب بانک':'دفتر حسابداری')+' · '+entry.name+' · '+number.format(entry.rows.length)+' ردیف · '+entry.book.sheets[entry.sheet]):'';
}
function openFileEditor(){setEditorSide('bank');$('file-review').showModal();}
let settingsSnapshot;
function openMatchOptions(){
  settingsSnapshot={window:$('date-window').value,remember:$('remember').checked};
  $('match-options').returnValue='';$('match-options').showModal();
}
function openUploads(){setView('upload');$('upload-view').scrollIntoView({block:'start'});$('run').focus({preventScroll:true});}
function openResults(){setView('result');$('results').focus();}
function formatColumn(index){
  let n=index+1,s='';
  while(n){n--;s=String.fromCharCode(65+n%26)+s;n=Math.floor(n/26);}
  return s;
}
function mappedName(key,i){
  return String(files[key].headers[i]??'').trim()||'ستون '+formatColumn(i);
}
function changeDraft(key,role,value){
  const cfg=columnDraft[key];
  const old=cfg[role];
  if(+value>=0){
    const conflict=rolesFor(cfg).find(name=>name!==role&&+cfg[name]===+value);
    if(conflict)cfg[conflict]=String(old??-1);
  }
  cfg[role]=String(value);
  paintMapping();
  [...$('map-body').querySelectorAll('select')].find(el=>el.dataset.side===key&&(el.dataset.role===role||(+value>=0&&+el.dataset.column===+value)))?.focus();
}
function pairSelect(key,role){
  const c=columnDraft[key],wrap=make('label',undefined,'map-choice');
  const field=make('select');
  wrap.append(make('span',mappingSources[key],'map-side'));
  field.setAttribute('aria-label',mappingSources[key]+'، '+columnRoles[role]);
  field.dataset.side=key;field.dataset.role=role;
  field.add(new Option('بدون انتخاب','-1'));
  files[key].headers.forEach((_,i)=>field.add(new Option(mappedName(key,i),String(i))));
  field.value=String(c[role]??-1);
  field.disabled=!rolesFor(c).includes(role);
  field.addEventListener('change',()=>changeDraft(key,role,field.value));
  wrap.append(field);
  return wrap;
}
function advancedSheet(key){
  const entry=files[key],c=columnDraft[key],a=make('section',undefined,'map-sheet');
  a.append(make('h3',mappingIcons[key]+'  '+mappingSources[key]));
  const scroll=make('div',undefined,'map-sheet-scroll'),table=make('table'),head=table.createTHead();
  const letters=head.insertRow(),roles=head.insertRow(),rowNo=make('th','#');
  letters.append(rowNo);roles.append(make('th','ردیف'));
  for(let i=0;i<entry.headers.length;i++){
    letters.append(make('th',formatColumn(i)));
    const role=rolesFor(c).find(name=>+c[name]===i)??'';
    const th=make('th',undefined,role?'map-assigned':'');th.scope='col';
    const input=make('select');
    input.dataset.side=key;input.dataset.column=String(i);
    input.setAttribute('aria-label',mappingSources[key]+'، نقش ستون '+mappedName(key,i));
    input.add(new Option('نادیده بگیر',''));
    rolesFor(c).forEach(name=>input.add(new Option(columnRoles[name],name)));
    input.value=role;
    input.addEventListener('change',()=>{
      if(input.value)changeDraft(key,input.value,i);
      else if(role)changeDraft(key,role,-1);
    });
    th.append(make('span',mappedName(key,i)),input);roles.append(th);
  }
  const body=table.createTBody();
  for(const row of entry.rows.filter(r=>r.number>+c.header).slice(0,5)){
    const tr=body.insertRow(),num=make('th',number.format(row.number));num.scope='row';tr.append(num);
    for(let i=0;i<entry.headers.length;i++){
      const td=tr.insertCell();td.textContent=String(row.cells[i]??'');if(rolesFor(c).some(name=>+c[name]===i))td.className='map-assigned';
    }
  }
  scroll.append(table);a.append(scroll,make('div',entry.book.sheets[entry.sheet],'map-sheet-tab'));
  const opts=make('details',undefined,'map-source-options');opts.append(make('summary','قالب و واحد این فایل'));
  opts.append(select('قالب مبلغ',[['single','مبلغ علامت‌دار'],['split','دریافت و پرداخت جدا']],c.type,v=>{c.type=v;paintMapping();}),
    select('واحد مبلغ',[['rial','ریال'],['toman','تومان']],c.unit,v=>{c.unit=v;}),
    select('نوع تاریخ',[['auto','تشخیص خودکار'],['jalali','شمسی'],['gregorian','میلادی']],c.calendar,v=>{c.calendar=v;}));
  a.append(opts);
  return a;
}
function paintMapping(){
  const root=$('map-body'), confirm=$('map-confirm'), toggle=$('map-mode'), draft=columnDraft;
  const advanced=draft.advanced;
  const review=draft.source==='model';
  $('map-title').textContent=advanced?'تنظیم ستون‌ها روی جدول':'ستون‌های پیشنهادی';
  $('map-subtitle').textContent=advanced
    ?(review?'نقش هر ستون تشخیص‌داده‌شده را از سربرگ همان جدول اصلاح کنید.':'نقش هر ستون را از سربرگ همان جدول انتخاب کنید.')
    :(review?'مدل ستون‌های نظیر بانک و دفتر را تشخیص داده است. فقط بررسی کنید و اگر لازم بود اصلاح کنید.':'پیشنهاد محلی را بررسی کنید و اگر لازم بود اصلاح کنید.');
  const eyebrow=document.querySelector('.map-eyebrow');
  if(eyebrow) eyebrow.textContent=review?'تشخیص مدل':'مسیر جایگزین مدل';
  const steps=document.querySelector('.map-steps');
  if(steps) steps.innerHTML=review
    ?'<span>بارگذاری فایل</span><strong aria-current="step">بررسی ستون‌های نظیر</strong><span>مغایرت</span>'
    :'<span>مسیر جایگزین</span><strong aria-current="step">تنظیم دستی ستون‌ها</strong><span>تطبیق محلی</span>';
  toggle.textContent=advanced?'بازگشت به پیشنهاد':'تنظیم پیشرفته در جدول';
  toggle.setAttribute('aria-pressed',String(advanced));
  confirm.textContent=review?(advanced?'تأیید ستون‌ها و بررسی مغایرت':'تأیید ستون‌ها و بررسی مغایرت'):(advanced?'اعمال تطبیق محلی':'تطبیق محلی و نمایش نتیجه');
  if(advanced){const sheets=make('div',undefined,'map-sheets');mappingKeys.forEach(k=>sheets.append(advancedSheet(k)));root.replaceChildren(sheets);return;}
  const grid=make('div',undefined,'map-grid');
  const headings=make('div',undefined,'map-pair map-headings');
  headings.append(make('strong',mappingIcons.bank+'  '+mappingSources.bank),make('span'),make('strong',mappingIcons.book+'  '+mappingSources.book));
  grid.append(headings);
  for(const role of Object.keys(columnRoles)){
    if(!mappingKeys.some(k=>rolesFor(draft[k]).includes(role))||role==='desc'&&mappingKeys.every(k=>+draft[k][role]<0))continue;
    const complete=mappingKeys.every(k=>rolesFor(draft[k]).includes(role)&&+draft[k][role]>=0);
    const line=make('div',undefined,'map-pair');
    const link=make('span',undefined,'map-connector'+(complete?'':' pending'));
    const l=make('span',complete?columnRoles[role]:'نیازمند بررسی','map-tag');
    link.append(l);link.setAttribute('aria-label',columnRoles[role]+(complete?'، ستون‌ها انتخاب شده‌اند':'، نیازمند بررسی'));
    line.append(pairSelect('bank',role),link,pairSelect('book',role));grid.append(line);
  }
  root.replaceChildren(grid);
}
function showColumnEditor(advanced=false, source='local'){
  if(!mappingKeys.every(k=>files[k]?.config)){
    $('match-status').textContent='برای هر دو طرف یک فایل و شیت معتبر انتخاب کنید.';return;
  }
  columnDraft={advanced:advanced===true,source,bank:{...files.bank.config},book:{...files.book.config}};
  $('map-error').textContent='';
  paintMapping();
  if(!$('mapping-dialog').open) $('mapping-dialog').showModal();
  $('map-title').focus();
}
function columnIndex(value, width){
  if(value===null||value===undefined||value==='') return '-1';
  const number=Number(value);
  if(!Number.isInteger(number)) return '-1';
  if(number>=0 && number<width) return String(number);
  if(number>=1 && number<=width) return String(number-1);
  return '-1';
}
function applyDetectedColumns(key, spec){
  const entry=files[key];
  if(!entry || !spec || typeof spec!=='object') return false;
  const header=Number(spec.headerRow);
  const headerRow=entry.rows.some(row=>row.number===header)?header:Number(entry.config?.header||0);
  initColumns(entry,key,headerRow,false);
  const width=entry.headers.length;
  const amount=columnIndex(spec.amount,width);
  const credit=columnIndex(spec.credit,width);
  const debit=columnIndex(spec.debit,width);
  entry.config.date=columnIndex(spec.date,width);
  entry.config.amount=amount;
  entry.config.credit=credit;
  entry.config.debit=debit;
  entry.config.ref=columnIndex(spec.ref,width);
  entry.config.desc=columnIndex(spec.desc,width);
  entry.config.type=amount==='-1'&&credit!=='-1'&&debit!=='-1'?'split':'single';
  entry.config.unit=spec.unit==='toman'?'toman':'rial';
  entry.config.calendar=['jalali','gregorian','auto'].includes(spec.calendar)?spec.calendar:'auto';
  mapping(key,entry);
  return entry.config.date!=='-1' && (entry.config.type==='split'?entry.config.credit!=='-1'&&entry.config.debit!=='-1':entry.config.amount!=='-1');
}
function confirmedSpec(entry){
  const config=entry.config;
  const index=value=>Number(value)>=0?Number(value):null;
  return {
    headerRow:Number(config.header)||0,
    date:index(config.date),
    amount:config.type==='split'?null:index(config.amount),
    credit:config.type==='split'?index(config.credit):null,
    debit:config.type==='split'?index(config.debit):null,
    ref:index(config.ref),
    desc:index(config.desc),
    unit:config.unit==='toman'?'toman':'rial',
    calendar:config.calendar||'auto',
  };
}
async function detectColumns(){
  if(exampleOnly || !files.bank?.rows?.length || !files.book?.rows?.length) return false;
  if(!$('model-consent')?.checked){
    $('match-status').textContent='برای تشخیص ستون‌های نظیر، رضایت ارسال به مدل را فعال کنید.';
    return false;
  }
  const ticket=++detectTicket;
  $('match-status').textContent='مدل در حال تشخیص ستون‌های نظیر بانک و دفتر است…';
  if($('model-progress')){$('model-progress').hidden=false;$('model-progress').textContent='مدل ستون‌های دو فایل را می‌خواند. بعد از آن فقط بررسی و اصلاح با شماست.';}
  try{
    const data=await modelPost('columns',{consent:true,...modelChoice(),bank:packSample(files.bank),book:packSample(files.book)});
    if(ticket!==detectTicket) return false;
    const bankOk=applyDetectedColumns('bank', data.report?.bank);
    const bookOk=applyDetectedColumns('book', data.report?.book);
    columnsConfirmed=false;
    columnsFromModel=true;
    if(!bankOk||!bookOk) $('match-status').textContent='مدل همهٔ ستون‌های ضروری را قطعی نکرد. پیشنهاد را بررسی و در صورت نیاز اصلاح کنید.';
    else $('match-status').textContent=data.report?.notes||'ستون‌های نظیر تشخیص داده شد. بررسی کنید و تأیید کنید.';
    showColumnEditor(false,'model');
    return true;
  }catch(error){
    if(ticket!==detectTicket) return false;
    columnsFromModel=false;
    $('match-status').textContent=error.message+' پیشنهاد محلی را بررسی کنید یا دوباره تلاش کنید.';
    showColumnEditor(false,'local');
    return false;
  }finally{
    if(ticket===detectTicket && $('model-progress')) $('model-progress').hidden=true;
  }
}
function mapping(key,entry) {
  const c=entry.config;
  const root=$(key+'-map');
  const details=make('details',undefined,'mapping');
  details.open=false;
  details.append(make('summary','تنظیمات شیت و فرمت فایل'));
  const fields=make('div',undefined,'fields');
  const dispatch=(k,value)=>{c[k]=value;invalidate();if(k==='type') mapping(key,entry);else columnOverview();};
  if (entry.book.sheets.length>1) fields.append(select('شیت',
    entry.book.sheets.map((s,i)=>[i,s]),entry.sheet,i=>changeSheet(key,entry,+i)));
  const rowOptions=entry.rows.filter(r=>r.cells.some(Boolean)).slice(0,12)
    .map(r=>[r.number,number.format(r.number)+' · '+r.cells.filter(Boolean).slice(0,3).join(' / ').slice(0,75)]);
  fields.append(select('ردیف عنوان ستون‌ها',[[0,'بدون عنوان'],...rowOptions],c.header,value=>{
    initColumns(entry,key,value);invalidate();mapping(key,entry);
  }));
  fields.append(select('قالب مبلغ',[['single','مبلغ علامت‌دار'],['split','دریافت و پرداخت جدا']],c.type,value=>dispatch('type',value)));
  fields.append(select('واحد مبلغ',[['rial','ریال'],['toman','تومان']],c.unit,value=>dispatch('unit',value)));
  fields.append(select('نوع تاریخ',[['auto','تشخیص شمسی یا میلادی'],['jalali','شمسی'],['gregorian','میلادی']],c.calendar,value=>dispatch('calendar',value)));
  const choices=[[-1,'انتخاب نشده'],...entry.headers.map((x,i)=>[i,String(x).slice(0,80)||'ستون '+number.format(i+1)])];
  const visible=[['date','ستون تاریخ'],...(c.type==='split'?[['credit','ستون دریافت'],['debit','ستون پرداخت']]:[['amount','ستون مبلغ']]),['ref','ستون شناسهٔ پیگیری'],['desc','ستون شرح']];
  visible.forEach(([name,title])=>fields.append(select(title,choices,c[name],value=>dispatch(name,value))));
  const flip=make('label',undefined,'consent wide'), input=make('input');
  input.type='checkbox';input.checked=c.flip;
  input.addEventListener('change',()=>dispatch('flip',input.checked));
  flip.append(input,make('span','علامت دریافت و پرداخت را معکوس کن'));fields.append(flip);
  details.append(fields);root.replaceChildren(details);
  const selectedRows=entry.rows.filter(r=>r.number>Number(entry.config.header));
  const model={name:entry.name,headers:entry.headers,rows:selectedRows.map(r=>r.cells.slice())};
  const mount=make('section',undefined,'flow-sheet-editor');root.prepend(mount);
  new SheetEditor(model,mount,{onChange:log=>{
    model.rows.forEach((row,i)=>{selectedRows[i].cells=row.map(v=>v&&typeof v==='object'&&'expression' in v?v.value:v);});
    entry.editLog=log;
    invalidate();
  }});
}
function errorFor(key,message) {
  const el=make('p',message,'message');el.setAttribute('role','status');
  $(key+'-map').replaceChildren(el);
}
async function changeSheet(key,entry,sheet) {
  invalidate();
  const ticket=Symbol();
  pending[key]=ticket;
  delete entry.config;
  try {
    const rows=await entry.book.read(sheet);
    if (pending[key]!==ticket) return;
    if (!rows.length) throw Error('این شیت خالی است.');
    entry.rows=rows;entry.sheet=sheet;
    const header=rows.slice(0,12).find(r=>r.cells.some(c=>aliases.date.includes(label(c))))?.number ??
      rows.find(r=>r.cells.some(Boolean))?.number ?? 0;
    initColumns(entry,key,header);
    mapping(key,entry);
    paintFiles();

  } catch (e) {
    if (pending[key]===ticket) {
      errorFor(key,e instanceof RangeError ? 'فایل اکسل آسیب‌دیده یا نامعتبر است.' : e.message);
      if (entry.book.sheets.length>1) {
        $(key+'-map').prepend(select('شیت دیگر',entry.book.sheets.map((s,i)=>[i,s]),sheet,i=>changeSheet(key,entry,+i)));
      }
    }
  }
}
async function load(key,file) {
  invalidate();
  files[key]=null;
  filePairChecked=false;
  if(!sampleLoading)exampleOnly=false;
  const filename=$(key+'-filename');
  if(filename) filename.textContent=file?.name||(key==='bank'?'انتخاب فایل بانک':'انتخاب فایل دفتر');
  filename?.closest('.drop')?.classList.toggle('is-filled',!!file?.name);
  const ticket=Symbol();
  pending[key]=ticket;
  $(key+'-map').replaceChildren();
  if (!file) return;
  try {
    const book=await workbook(file);
    if (pending[key]!==ticket) return;
    const entry={name:file.name,book};
    files[key]=entry;
    await changeSheet(key,entry,0);
  } catch(e) {
    if (pending[key]===ticket) errorFor(key,e instanceof RangeError ? 'فایل اکسل آسیب‌دیده یا نامعتبر است.' : e.message);
  }
}
function required(config) {
  const keys=config.type==='split'?['date','credit','debit']:['date','amount'];
  const fields=keys.map(k=>Number(config[k]));
  return fields.every(i=>i>=0)&&new Set(fields).size===fields.length;
}
function calculate() {
  result=reconcile(current.bank.clean,current.book.clean,current.window,manual);
  bankAudit={
    at:new Date().toISOString(),title:'مغایرت‌گیری بانکی',
    summary:'تطبیق یک‌به‌یک با شناسه، مبلغ و تاریخ. فاصلهٔ مجاز تاریخ: '+current.window+' روز.',
    files:['bank','book'].map(key=>files[key].name+' / '+files[key].book.sheets[files[key].sheet]),
    columns:['bank','book'].flatMap(key=>{
      const {config,headers}=files[key];
      const side=key==='bank'?'بانک':'دفتر';
      const fields=config.type==='split'?['date','credit','debit']:['date','amount'];
      if (+config.ref>=0) fields.push('ref');
      return fields.map(field=>side+' · '+(headers[config[field]]||('ستون '+(+config[field]+1))));
    }),
    stats:{matched:result.matched.length,bankOpen:result.left.length,bookOpen:result.right.length,
      review:result.candidates.size,errors:current.bank.errors.length+current.book.errors.length,
      manual:result.matched.filter(row=>row.reason==='manual').length},
  };
  page=0;draw();
}
const askHistory=[];
let packedSheets=null;
const modelStatus={ok:'انجام شد.',unconfigured:'کلید مدل روی میزبان تنظیم نشده است.',unavailable:'اتصال به مدل برقرار نشد.',forbidden:'ارائه‌دهنده دسترسی را رد کرد.',rate:'سقف درخواست این ساعت پر شده است.',rejected:'درخواست پذیرفته نشد.',runtime:'اتصال خروجی میزبان در دسترس نیست.',incomplete:'مدل پاسخ قابل استفاده نداد.',disabled:'سرویس مدل فعلاً غیرفعال است.'};
async function modelPost(action,body){
  const response=await fetch('./api.php?action='+action,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
  let value;
  try{value=await response.json();}
  catch{throw Error('سرویس مدل پاسخ معتبر نداد.');}
  if(!response.ok||value.status!=='ok') throw Error(value.message||modelStatus[value.status]||'درخواست مدل انجام نشد.');
  return value;
}
function modelChoice(){
  return {provider:$('provider')?.value||'auto',model:$('model')?.value||'',route:stored('bcsrp:route',$('route')?.value||'direct')};
}
async function runModel(){
  $('match-status').textContent='';
  if(!files.bank?.rows?.length||!files.book?.rows?.length){
    $('match-status').textContent='برای هر دو طرف یک فایل و شیت معتبر انتخاب کنید.';return false;
  }
  if(!$('model-consent')?.checked){
    $('match-status').textContent='برای فرستادن محتوای فایل‌ها به مدل، رضایت را فعال کنید.';return false;
  }
  const run=$('run');run.disabled=true;reading=true;paintNav();
  $('match-status').textContent='مدل در حال خواندن هر دو فایل و گرفتن مغایرت است…';
  if($('model-progress'))$('model-progress').hidden=false;
  try{
    packedSheets={bank:packSheet(files.bank),book:packSheet(files.book)};
    const data=await modelPost('reconcile',{consent:true,...modelChoice(),bank:packedSheets.bank,book:packedSheets.book});
    const report=columnsConfirmed?{...data.report,bank:confirmedSpec(files.bank),book:confirmedSpec(files.book)}:data.report;
    const built=applyModelReport(report,files);
    current=built.current;result=built.result;manual.clear();tab='differences';page=0;
    bankAudit={at:new Date().toISOString(),title:'مغایرت‌گیری بانکی با مدل',summary:result.notes||'مدل هر دو فایل را خواند و مغایرت را گزارش کرد.',
      files:['bank','book'].map(key=>files[key].name),columns:[],
      stats:{matched:result.matched.length,bankOpen:result.left.length,bookOpen:result.right.length,review:result.candidates.size,errors:current.bank.errors.length+current.book.errors.length,manual:0}};
    askHistory.length=0;
    if($('ask-thread'))$('ask-thread').replaceChildren();
    draw();$('results').focus();
    $('match-status').textContent='';
    return true;
  }catch(error){
    $('match-status').textContent=error.message;return false;
  }finally{reading=false;run.disabled=false;if($('model-progress'))$('model-progress').hidden=true;paintNav();}
}
async function askModel(question){
  const out=$('guide-answer');
  if(!question){out.textContent='سؤال خود را بنویسید.';out.hidden=false;return;}
  if(!result||!current){out.textContent='ابتدا مغایرت‌گیری را اجرا کنید.';out.hidden=false;return;}
  out.hidden=false;out.textContent='در حال پرسش از مدل…';
  const thread=$('ask-thread');
  if(thread){const mine=make('p',question,'ask-me');thread.append(mine);}
  try{
    const data=await modelPost('ask',{consent:true,...modelChoice(),question,history:askHistory.slice(-4),context:askContext(files,current,result,packedSheets)});
    askHistory.push({question,answer:data.answer});
    out.textContent=data.answer;
    if(thread)thread.append(make('p',data.answer,'ask-model'));
    out.hidden=true;
    $('report-question').value='';
  }catch(error){out.textContent=error.message;out.hidden=false;}
  $('guide-source').hidden=true;
}
function start(moveFocus=true) {
  $('match-status').textContent='';
  if (!files.bank?.config || !files.book?.config) {
    $('match-status').textContent='برای هر دو طرف یک فایل و شیت معتبر انتخاب کنید.';return;
  }
  if (![files.bank,files.book].every(e=>required(e.config))) {
    $('match-status').textContent='ستون تاریخ و مبلغ هر فایل را تعیین کنید. ستون‌های ضروری باید مجزا باشند.';return;
  }
  if ($('remember').checked) {
    try {
      for(const [key,entry] of Object.entries(files)) {
        const {header,...memory}=entry.config;
        localStorage.setItem(signature(key,entry.headers),JSON.stringify(memory));
      }
    } catch { $('match-status').textContent='مرورگر ذخیرهٔ نگاشت‌ها را مسدود کرده است.'; }
  }
  current={bank:normalize(files.bank.rows,files.bank.config,files.bank.book.epoch1904),
    book:normalize(files.book.rows,files.book.config,files.book.book.epoch1904),window:+$('date-window').value};
  manual.clear();tab='differences';page=0;calculate();
  if (moveFocus) $('results').focus();
  return true;
}
function metric(title,value) {
  const item=make('div',undefined,'metric');
  item.append(make('strong',number.format(value)),make('span',title));return item;
}
function transaction(r, withRef=false) {
  return 'ردیف '+number.format(r.row)+' · '+showDate(r)+(r.description?' · '+r.description:'')+
    (withRef&&r.ref?' · پیگیری '+r.ref.slice(0,45):'');
}
function manualSelect(a) {
  const group=result.candidates.get(a.i);
  if (!group) return 'بدون جفت پیشنهادی';
  const wrapper=make('div');
  const choice=make('select');
  choice.setAttribute('aria-label','ردیف پیشنهادی دفتر برای بانک ردیف '+a.row);
  for(const r of group.choices) {
    choice.add(new Option(transaction(r,true),r.i));
  }
  wrapper.append(choice);
  if (group.total>group.choices.length) wrapper.append(make('div','نمایش ۳۰ مورد از '+number.format(group.total),'field-note'));
  wrapper.append(button('تأیید جفت',()=>{manual.set(a.i,+choice.value);calculate();$('results').focus();}));
  return wrapper;
}
let reportSelection=null;
function draw() {
  const root=$('results');setView('result');
  reportSelection=null;
  const comparison=result.modelDifferences??comparisonRows(result,current);
  const header=make('div',undefined,'result-top');
  const download=button('دانلود گزارش XLSX',async()=>{
    download.disabled=true;
    try {await exportReport();}
    catch { $('match-status').textContent='ساخت گزارش ممکن نشد. دوباره تلاش کنید.'; }
    finally {download.disabled=false;}
  });
  const title=make('div',undefined,'report-heading');
  title.append(make('span','میز حساب','report-kicker'),make('h2','نتیجهٔ مغایرت‌گیری'));
  const headerActions=make('div',undefined,'flow-header-actions');
  headerActions.append(button('تغییر فایل‌ها',openUploads,'result-button'),download,
    button('اصلاح ستون‌ها',()=>showColumnEditor(false, result?.model?'model':'local'),'result-button'),
    button('تنظیمات تطبیق',openMatchOptions,'result-button'));
  const more=make('details',undefined,'result-more');
  more.open=window.innerWidth>1024;
  more.append(make('summary','کارهای نتیجه'),headerActions);
  header.append(title,more);
  if (manual.size) header.append(button('پاک کردن تأییدهای دستی',()=>{manual.clear();calculate();root.focus();}));
  const metrics=make('div',undefined,'metrics');
  const errors=current.bank.errors.length+current.book.errors.length;
  const reviews=comparison.differences.filter(d=>d.kind==='review').length;
  const issues=comparison.differences.length-errors-reviews;
  const gapMetric=metric('مغایرت',issues);gapMetric.classList.add('result-mismatch-count');
  metrics.append(gapMetric,metric('نیازمند بررسی',reviews),metric('تطبیق‌شده',result.matched.length));
  if(errors) metrics.append(metric('خطای داده',errors));
  const openCount=result.left.length+result.right.length+reviews;
  const countable=result.matched.length+openCount;
  const rate=countable?Math.round(result.matched.length*100/countable):0;
  const score=make('section',undefined,'result-score');
  score.setAttribute('aria-label','پیشرفت تطبیق');
  const ring=make('div',undefined,'result-score-ring');
  ring.style.setProperty('--rate',String(rate));
  ring.append(make('strong',number.format(rate)+'٪'),make('span','تطبیق'));
  const scoreCopy=make('div',undefined,'result-score-copy');
  const badge=rate>=80&&errors===0?'تطبیق روشن':openCount?'رسیدگی باز':'رسیدگی تمام';
  scoreCopy.append(make('p',badge,'result-score-kicker'),make('h3',openCount?number.format(openCount)+' مورد هنوز باز است':'مورد بازی نمانده'),make('p',number.format(result.matched.length)+' ردیف تطبیق شد · '+number.format(issues)+' مغایرت'));
  const meter=make('div',undefined,'result-score-bar');
  const meterFill=make('span');meterFill.style.inlineSize=rate+'%';meter.append(meterFill);
  scoreCopy.append(meter);
  score.append(ring,scoreCopy);
  const filters=make('div',undefined,'filters');
  filters.setAttribute('role','group');filters.setAttribute('aria-label','نمای نتیجه');
  const labels={differences:'اختلاف‌ها',all:'همهٔ ردیف‌ها',matched:'تطبیق‌ها',review:'بررسی دستی',bank:'باز در بانک',book:'باز در دفتر',errors:'خطاهای خواندن'};
  const counts={differences:comparison.differences.length,all:comparison.all.length,matched:result.matched.length,
    review:result.left.filter(r=>result.candidates.has(r.i)).length,bank:result.left.length,book:result.right.length,errors};
  Object.entries(labels).forEach(([k,title])=>{
    if(k==='errors'&&!errors&&tab!=='errors')return;
    const toggle=button(undefined,()=>{tab=k;page=0;draw();root.querySelector('.filters [aria-pressed="true"]')?.focus();});
    toggle.append(make('span',title),make('span',number.format(counts[k]),'filter-count'));
    toggle.setAttribute('aria-pressed',String(k===tab));filters.append(toggle);
  });
  const amountText=r=>typeof r?.amount==='bigint'?number.format(r.amount):'—';
  const sourceRow=r=>Number.isFinite(r?.row)?number.format(r.row):'—';
  const statusText={amount:'اختلاف مبلغ',review:'نیازمند بررسی',bank:'فقط در بانک',book:'فقط در دفتر',error:'خطای داده',matched:'تطبیق‌شده'};
  const sides={bank:'صورت‌حساب بانک',book:'دفتر حسابداری'};
  function details(record, trigger){
    const box=make('dialog',undefined,'row-detail');
    const title=make('h3',statusText[record.kind]);title.id='row-detail-title';box.setAttribute('aria-labelledby',title.id);
    const {bank,book,kind}=record;
    const why={
      amount:'شناسهٔ پیگیری یکسان است، اما مبلغ‌ها متفاوت‌اند. این دو ردیف هنوز تطبیق نشده‌اند.',
      review:'یک یا چند ردیف با همان مبلغ در بازهٔ تاریخ پیدا شد؛ هیچ‌کدام هنوز تأیید نشده است.',
      bank:'این ردیف در صورت‌حساب بانک است و ردیف متناظر آن پیدا نشد.',
      book:'این ردیف در دفتر حسابداری است و ردیف متناظر آن پیدا نشد.',
      error:(bank||book).message,
      matched:record.note||explanations[record.reason],
    };
    const close=button('×',()=>box.close(),'report-close');close.setAttribute('aria-label','بستن');
    const cap=make('div',undefined,'row-detail-header');cap.append(title,close);
    box.append(cap,make('p',why[kind],'row-detail-explanation'));
    const operands=make('dl',undefined,'detail-operands');
    for(const key of ['bank','book']){
      operands.append(make('dt',sides[key]),make('dd',record[key]?amountText(record[key])+' ریال':'ردیف متناظر پیدا نشد'));
      if (record[key]?.message) operands.lastChild.textContent='مبلغ قابل خواندن نیست';
    }
    if(kind==='amount'||kind==='matched') operands.append(make('dt','میزان اختلاف مبلغ','detail-delta'),make('dd',number.format(bank.amount<book.amount?book.amount-bank.amount:bank.amount-book.amount)+' ریال','detail-delta'));
    box.append(operands);
    const formula=make('details',undefined,'row-audit');
    formula.append(make('summary','فرمول و مراحل محاسبه'),make('p',why[kind]));
    const audit=make('details',undefined,'row-audit');
    audit.append(make('summary','ردیف‌های منبع'));
    if(bank&&book){
      formula.append(make('p','مبلغ بانک − مبلغ دفتر = '+number.format(bank.amount-book.amount)+' ریال'));
      formula.append(make('p','فاصلهٔ تاریخ: '+number.format(Math.abs(bank.date-book.date))+' روز'));
    }
    for(const key of ['bank','book']){
      const row=record[key];if(!row)continue;
      const {name,book:workbook,config,sheet,headers}=files[key];
      audit.append(make('h4',sides[key]));
      audit.append(make('p',name+' · '+workbook.sheets[sheet]+' · ردیف '+sourceRow(row)));
      const normalized=row.message?'':(' · تاریخ: '+showDate(row)+(row.ref?' · پیگیری: '+row.ref:''));
      const fields=config.type==='split'?['credit','debit']:['amount'];
      const amountColumns=fields.map(field=>headers[config[field]]||'ستون '+number.format(+config[field]+1)).join('، ');
      audit.append(make('p','ستون مبلغ: '+amountColumns+' · واحد ورودی: '+(config.unit==='toman'?'تومان (×۱۰ برای تبدیل به ریال)':'ریال')+normalized));
      if(config.type==='split') audit.append(make('p','محاسبه: دریافت − پرداخت.'));
      if(config.flip) audit.append(make('p','علامت مبلغ طبق تنظیم فایل معکوس شد.'));
      const source=files[key].rows.find(item=>item.number===row.row);
      if(source){
        const raw=make('dl',undefined,'detail-operands');
        source.cells.forEach((value,i)=>{
          if(value!==''&&value!=null)raw.append(make('dt',headers[i]||'ستون '+number.format(i+1)),make('dd',String(value)));
        });
        audit.append(raw);
      }
    }
    box.append(formula,audit);box.addEventListener('close',()=>{box.remove();if(trigger.isConnected)trigger.focus();},{once:true});
    document.body.append(box);box.showModal();
  }
  function comparisonTable(scroller,rows){
    const table=make('table',undefined,'paired-sheet');
    const head=table.createTHead(),groups=head.insertRow(),letters=head.insertRow(),columns=head.insertRow(),body=table.createTBody();
    for(const [name,span,cls] of [[sides.bank,4,'sheet-bank'],['',1,'sheet-link'],[sides.book,4,'sheet-book']]){
      const group=document.createElement('colgroup');group.span=span;table.insertBefore(group,head);
      const h=make('th',name,cls);h.scope='colgroup';h.colSpan=span;groups.append(h);
    }
    ['','A','B','C','','','A','B','C'].forEach((name,i)=>{
      const h=make('th',name,i===4?'sheet-link':'');h.setAttribute('aria-hidden','true');letters.append(h);
    });
    ['ردیف','تاریخ','شرح / پیگیری','مبلغ (ریال)','','ردیف','تاریخ','شرح / پیگیری','مبلغ (ریال)'].forEach((name,i)=>{
      const h=make('th',name,i===4?'sheet-link':'');h.scope='col';columns.append(h);
    });
    function side(tr,row,key,kind,choose){
      const cls='sheet-data '+key+(row?'':' sheet-empty');
      const values=row?[sourceRow(row),row.message?'—':showDate(row),row.message?'خطای خواندن':(row.description||row.ref||'—'),amountText(row)]:['','—','—','—'];
      values.forEach((value,i)=>{
        const cell=tr.insertCell();cell.className=cls+(i===3?' sheet-amount':'')+(i===3&&kind==='amount'?' amount-gap':'');cell.textContent=value;
      if(row&&i===2&&!['amount','matched'].includes(kind)){
        const rowDetails=button(statusText[kind],event=>{event?.stopPropagation();choose();reportSelection?.open(rowDetails);},'sheet-inline-status');
        rowDetails.setAttribute('aria-label','مشاهدهٔ جزئیات: '+statusText[kind]+'، '+sides[key]+'، ردیف '+sourceRow(row));
        cell.append(rowDetails);
      }
      if(row)cell.addEventListener('click',choose);
      });
    }
    const cards=make('div',undefined,'result-cards');
    let initial=null;
    for(const record of rows){
      const tr=body.insertRow();
      const card=make('article',undefined,'result-card');
      const choose=()=>{
        body.querySelector('.selected-pair')?.classList.remove('selected-pair');tr.classList.add('selected-pair');
        cards.querySelector('.is-selected')?.classList.remove('is-selected');card.classList.add('is-selected');
        reportSelection={record,why:statusText[record.kind],open:trigger=>details(record,trigger)};
        selectedText.textContent=record.kind==='amount'?'میزان اختلاف این ردیف: '+number.format(record.bank.amount<record.book.amount?record.book.amount-record.bank.amount:record.bank.amount-record.book.amount)+' ریال':statusText[record.kind];
        detailAction.disabled=false;
        $('guide-source').hidden=true;
      };
      side(tr,record.bank,'bank',record.kind,choose);
      const middle=tr.insertCell();middle.className='sheet-link'+(record.kind==='matched'?' is-linked':record.kind==='amount'?' is-difference':'');
      const action=button(statusText[record.kind],()=>details(record,action),'sheet-status status-'+record.kind);
      action.setAttribute('aria-label','مشاهدهٔ جزئیات: '+statusText[record.kind]+
        (record.bank?'، ردیف بانک '+sourceRow(record.bank):'')+(record.book?'، ردیف دفتر '+sourceRow(record.book):''));
      if(record.bank&&record.book)middle.append(action);
      side(tr,record.book,'book',record.kind,choose);
      const cardHead=make('div',undefined,'result-card-head');
      const cardAction=button(statusText[record.kind],event=>{event.stopPropagation();choose();details(record,cardAction);},'sheet-status status-'+record.kind);
      cardAction.setAttribute('aria-label',action.getAttribute('aria-label'));
      cardAction.textContent='جزئیات';
      cardHead.append(make('strong',statusText[record.kind]),cardAction);
      card.append(cardHead);
      for(const key of ['bank','book']){
        const row=record[key],block=make('div',undefined,'result-card-side');
        block.append(make('span',sides[key]));
        if(!row) block.append(make('p','ردیف متناظر پیدا نشد'));
        else {
          block.append(make('p','ردیف '+sourceRow(row)+' · '+(row.message?'خطای خواندن':showDate(row))));
          block.append(make('p',row.message||[row.description,row.ref].filter(Boolean).join(' · ')||'—'));
          block.append(make('strong',row.message?'مبلغ قابل خواندن نیست':amountText(row)+' ریال'));
        }
        card.append(block);
      }
      card.addEventListener('click',choose);
      cards.append(card);
      if(!initial||record.kind==='amount'&&!initial.amount)initial={choose,amount:record.kind==='amount'};
    }
    initial?.choose();
    scroller.tabIndex=0;scroller.setAttribute('role','region');scroller.setAttribute('aria-label','مقایسهٔ ردیف‌های صورت‌حساب بانک و دفتر حسابداری');
    scroller.append(table,cards);
  }
  const data={
    differences:[null,[...comparison.differences].sort((a,b)=>Number(b.kind==='amount')-Number(a.kind==='amount')),null],
    all:[null,comparison.all,null],
    matched:[['بانک','دفتر','مبلغ (ریال)','علت'],result.matched,r=>[transaction(r.bank),transaction(r.book),number.format(r.bank.amount),explanations[r.reason]]],
    review:[['بانک','مبلغ (ریال)','ردیف پیشنهادی دفتر'],result.left.filter(r=>result.candidates.has(r.i)),r=>[transaction(r,true),number.format(r.amount),manualSelect(r)]],
    bank:[['ردیف و تاریخ','مبلغ (ریال)','پیگیری'],result.left,r=>[transaction(r),number.format(r.amount),r.ref]],
    book:[['ردیف و تاریخ','مبلغ (ریال)','پیگیری'],result.right,r=>[transaction(r),number.format(r.amount),r.ref]],
    errors:[['فایل','ردیف','علت'],[...current.bank.errors.map(r=>({...r,source:'بانک'})),...current.book.errors.map(r=>({...r,source:'دفتر'}))],r=>[r.source,number.format(r.row),r.message]]
  };
  const [headers,rows,render]=data[tab];
  const scroller=make('div',undefined,'table-wrap');
  const selectedText=make('p','یک ردیف را انتخاب کنید','result-selection');
  selectedText.setAttribute('role','status');
  const detailAction=button('مشاهدهٔ جزئیات',()=>reportSelection?.open(detailAction),'result-button');
  detailAction.disabled=true;
  const controls=make('div',undefined,'result-control-row');
  controls.append(filters);
  const scrollHint=make('p','برای دیدن هر دو فایل، جدول را به طرفین بکشید.','table-scroll-hint');
  const actions=make('div',undefined,'result-actions');
  const fileEdit=button('ویرایش جدول',openFileEditor,'result-button');
  const reportTools=button('اطلاعات پردازش',()=>$('report-tools').showModal(),'result-button');reportTools.id='report-tools-open';
  const saveStatus=make('p',undefined,'result-selection result-save-status');saveStatus.setAttribute('role','status');
  const saveSummary=button('ذخیرهٔ خلاصه در حساب',()=>{
    if(!bankAudit)return;
    const stats=bankAudit.stats;
    const summary=(bankAudit.summary+' تطبیق‌شده: '+stats.matched+'، باز در بانک: '+stats.bankOpen+'، باز در دفتر: '+stats.bookOpen+'، نیازمند بررسی: '+stats.review+'، خطای داده: '+stats.errors+'.').slice(0,1200);
    const record={title:'خلاصهٔ مغایرت‌گیری بانکی',summary,at:bankAudit.at,stats:{...stats},files:[],columns:[]};
    saveSummary.disabled=true;
    document.dispatchEvent(new CustomEvent('reconciliation:save-audit',{detail:{record,reply:message=>{saveStatus.textContent=message;saveSummary.disabled=false;}}}));
  },'result-button');
  const primaryActions=make('div',undefined,'result-action-group');
  const secondaryActions=make('div',undefined,'result-action-group result-action-secondary');
  primaryActions.append(detailAction,fileEdit);
  secondaryActions.append(reportTools,saveSummary);
  actions.append(primaryActions,selectedText,secondaryActions,saveStatus);
  if (rows.length && !headers) comparisonTable(scroller,rows.slice(page*PAGE,(page+1)*PAGE));
  else if (rows.length) {
    const table=make('table'), headRow=table.createTHead().insertRow(), body=table.createTBody();
    const cards=make('div',undefined,'result-cards');
    headers.forEach(title=>{const cell=make('th',title);cell.scope='col';headRow.append(cell);});
    rows.slice(page*PAGE,(page+1)*PAGE).forEach(record=>{
      const tableRow=body.insertRow();
      render(record).forEach(value=>{
        const td=tableRow.insertCell();
        if (value instanceof Node) td.append(value);else td.textContent=value;
      });
      const card=make('article',undefined,'result-card');
      render(record).forEach((value,index)=>{
        const line=make('div',undefined,'result-card-side');
        line.append(make('span',headers[index]));
        if (value instanceof Node) line.append(value);else line.append(make('p',String(value)));
        card.append(line);
      });
      cards.append(card);
    });
    scroller.append(table,cards);
  } else scroller.append(make('p','این بخش ردیفی ندارد.','message'));
  const notes=make('div',undefined,'field-note');
  if (result.notes) notes.append(make('p',result.notes));
  if (errors) notes.append(make('p','ردیف‌های دارای خطای داده در تطبیق شرکت نکرده‌اند. پیش از استفاده از گزارش، آن‌ها را در بخش خطاهای خواندن بررسی کنید.'));
  root.replaceChildren(header,score,metrics,notes,controls,...(!headers&&rows.length?[scrollHint]:[]),scroller,actions);
  if (rows.length>PAGE) {
    const pagination=make('div',undefined,'pagination');
    const previous=button('قبلی',()=>{page--;draw();root.querySelector('.pagination button:last-child:not(:disabled), .pagination button:first-child:not(:disabled)')?.focus();});
    const next=button('بعدی',()=>{page++;draw();root.querySelector('.pagination button:last-child:not(:disabled), .pagination button:first-child:not(:disabled)')?.focus();});
    previous.disabled=page===0;next.disabled=(page+1)*PAGE>=rows.length;
    pagination.append(previous,make('span',number.format(page+1)+' از '+number.format(Math.ceil(rows.length/PAGE))),next);
    root.append(pagination);
  }
  const trace=make('section',undefined,'flow-report-audit');trace.append(make('h3','اطلاعات پردازش'));
  $('report-tools-body').replaceChildren(trace);showAudit(bankAudit,trace,true);
}
async function exportReport() {
  const txHeader=['ردیف','تاریخ شمسی','تاریخ میلادی','مبلغ (ریال)','پیگیری','شرح'];
  const tx=r=>[r.row,r.date?formatDate(r.date):(r.rawDate||''),r.date?formatIso(r.date):'',r.amount,r.ref,r.description];
  const bankHeader=txHeader.map(name=>'بانک · '+name);
  const bookHeader=txHeader.map(name=>'دفتر · '+name);
  const sheets=[
    ['خلاصه',[['شاخص','تعداد'],['جفت تطبیق‌شده',result.matched.length],['ردیف باز بانک',result.left.length],
      ['ردیف باز دفتر',result.right.length],['خطاهای داده',current.bank.errors.length+current.book.errors.length],
      ['بازه اختلاف تاریخ (روز)',current.window]]],
    ['تطبیق‌ها',[[...bankHeader,...bookHeader,'علت'],...result.matched.map(r=>[...tx(r.bank),...tx(r.book),explanations[r.reason]])]],
    ['ردیف باز بانک',[[...txHeader,'تعداد پیشنهاد'],...result.left.map(r=>[...tx(r),result.candidates.get(r.i)?.total??0])]],
    ['ردیف باز دفتر',[txHeader,...result.right.map(tx)]],
    ['گزارش عملیات',auditRows(bankAudit)],
    ['ویرایش داده‌ها',[['طرف','زمان','سلول','قبل','بعد'],...['bank','book'].flatMap(key=>
      (files[key].editLog??[]).map(e=>[key,e.at,e.cell,e.before,e.after]))]],
    ['خطاهای داده',[['طرف','ردیف','علت'],...['bank','book'].flatMap(key=>current[key].errors.map(r=>[key==='bank'?'بانک':'دفتر',r.row,r.message]))]]
  ];
  const url=URL.createObjectURL(await exportSheets(sheets));
  const a=make('a');a.href=url;a.download='BCSRP-Bank-Reconciliation.xlsx';document.body.append(a);a.click();a.remove();
  setTimeout(()=>URL.revokeObjectURL(url),30000);
}
if (bankTool) {
  $('assistant-launch').addEventListener('click',()=>{
    const panel=$('result-assistant');
    panel.open=true;
    $('report-question').focus({preventScroll:true});
  });
  $('assistant-close').addEventListener('click',()=>{$('result-assistant').open=false;$('assistant-launch')?.focus();});
  $('result-assistant').addEventListener('toggle',()=>{$('assistant-launch')?.setAttribute('aria-expanded',String($('result-assistant').open));});
  document.addEventListener('keydown',event=>{
    if(event.key!=='Escape'||document.querySelector('dialog[open]'))return;
    const panel=$('result-assistant');
    if(panel?.open){panel.open=false;$('assistant-launch')?.focus();}
  });
  $('guide-source').addEventListener('click',event=>reportSelection?.open(event.currentTarget));
  document.querySelectorAll('.report-quick button').forEach(button=>button.addEventListener('click',()=>{
    $('report-question').value=button.textContent;
    $('report-guide').requestSubmit();
  }));
  $('report-guide').addEventListener('submit', event=>{
    event.preventDefault();
    askModel($('report-question').value.trim());
  });
  for(const key of ['bank','book']) {
    const input=$(key+'-file'),zone=input.closest('.drop');
    const readFile=async chosen=>{
      await load(key,chosen);
      if (files[key]?.name!==chosen?.name) return;
      paintNav();paintFiles();
      if (!files.bank?.config || !files.book?.config) return;
      paintFiles();
      if($('model-consent')?.checked) detectColumns();
      else $('match-status').textContent='فایل‌ها آماده‌اند. رضایت را فعال کنید تا مدل ستون‌های نظیر را تشخیص دهد.';
    };
    input.addEventListener('change',()=>readFile(input.files[0]));
    zone.addEventListener('dragover',event=>{event.preventDefault();zone.classList.add('is-dragging');});
    zone.addEventListener('dragleave',()=>zone.classList.remove('is-dragging'));
    zone.addEventListener('drop',event=>{
      event.preventDefault();zone.classList.remove('is-dragging');
      const list=event.dataTransfer?.files;
      if(list?.length!==1){$('match-status').textContent='برای هر طرف یک فایل انتخاب کنید.';return;}
      input.files=list;readFile(list[0]);
    });
  }
  $('options-open').addEventListener('click',openMatchOptions);
  $('connection-open')?.addEventListener('click',()=>$('settings-open').click());
  for(const key of mappingKeys)$(key+'-sheet')?.addEventListener('change',()=>{
    const entry=files[key];
    if(entry)changeSheet(key,entry,+$(key+'-sheet').value);
  });
  $('help-open').addEventListener('click',()=>$('reconciliation-help').showModal());
  $('match-options').addEventListener('close',()=>{
    if($('match-options').returnValue==='apply'||!settingsSnapshot)return;
    $('date-window').value=settingsSnapshot.window;$('remember').checked=settingsSnapshot.remember;
  });
  $('options-apply').addEventListener('click',()=>{
    const recalc=!!result;$('match-options').close('apply');
    if(recalc&&!start())invalidate();
  });
  for(const key of mappingKeys)$('edit-'+key).addEventListener('click',()=>setEditorSide(key));
  $('edit-recheck').addEventListener('click',()=>$('file-review').close());
  $('file-review').addEventListener('close',()=>{
    if(!staleResult)return;
    staleResult=false;
    if(result?.model){runModel();return;}
    if(!start(false)){result=null;setView('upload');}
    else $('results').focus();
  });
  document.querySelectorAll('#flow-nav [data-step]').forEach(step=>step.addEventListener('click',()=>{
    ({upload:openUploads,read:()=>runModel(),result:openResults})[step.dataset.step]();
  }));
  addEventListener('popstate',()=>{
    if(location.hash==='#result')setView('result',false);
    else if(['','#upload','#workspace'].includes(location.hash)){setView('upload',false);if(location.hash==='#upload')$('upload-view').scrollIntoView({block:'start'});}
  });
  if(location.hash==='#result')history.replaceState(null,'','#upload');
  paintNav();
  $('match-form').addEventListener('submit',event=>{
    event.preventDefault();
    if(exampleOnly){showColumnEditor();return;}
    if(columnsConfirmed){runModel();return;}
    detectColumns();
  });
  $('model-consent')?.addEventListener('change',()=>{
    if($('model-consent').checked && files.bank?.rows?.length && files.book?.rows?.length && !exampleOnly) detectColumns();
  });
  $('map-open').addEventListener('click',()=>showColumnEditor(false, columnsFromModel&&!exampleOnly?'model':'local'));
  $('map-mode').addEventListener('click',()=>{columnDraft.advanced=!columnDraft.advanced;paintMapping();});
  $('map-cancel').addEventListener('click',()=>$('mapping-dialog').close());
  $('mapping-dialog').addEventListener('close',()=>{if(!$('mapping-dialog').open)columnDraft=null;});
  $('map-confirm').addEventListener('click',async()=>{
    if(!columnDraft||!mappingKeys.every(k=>required(columnDraft[k]))){
      $('map-error').textContent='برای هر فایل، ستون تاریخ و مبلغ را مشخص کنید. ستون‌های ضروری باید جدا باشند.';return;
    }
    const confirm=$('map-confirm'),draft=columnDraft;
    if(document.documentElement.dataset.previewShell==='true'&&!exampleOnly&&!filePairChecked){
      confirm.disabled=true;
      try{await new Promise((resolve,reject)=>document.dispatchEvent(new CustomEvent('reconciliation:authorize-run',{detail:{resolve,reject}})));filePairChecked=true;}
      catch(error){$('map-error').textContent=error.message;const go=button('حساب کاربری',()=>{$('mapping-dialog').close();document.dispatchEvent(new Event('reconciliation:open-account'));},'flow-secondary');$('map-error').append(' ',go);return;}
      finally{confirm.disabled=false;}
    }
    if(!$('mapping-dialog').open||columnDraft!==draft)return;
    for(const k of mappingKeys){files[k].config={...draft[k]};mapping(k,files[k]);}
    const review=draft.source==='model'&&!exampleOnly;
    if(review) columnsConfirmed=true;
    $('mapping-dialog').close();
    if(review) runModel();
    else start();
  });
  $('demo').addEventListener('click',async()=>{
    const demo=$('demo');demo.disabled=true;sampleLoading=true;
    try {
      for(const key of ['bank','book']) $(key+'-file').value='';
      const bank='تاریخ,مبلغ,شماره پیگیری,شرح\n۱۴۰۵/۰۸/۲۵,۳۰۰۰۰,۴۴۱,واریز مشتری\n۱۴۰۵/۰۸/۲۶,-۳۰۰۰,,کارمزد\n۱۴۰۵/۰۸/۲۶,۱۱۰۰۰,,واریز فروش\n۱۴۰۵/۰۸/۲۷,۱۱۰۰۰,,واریز فروش دوم\n۱۴۰۵/۰۸/۲۸,۹۰۰۰,۷۰۲,واریز مشتری\n۱۴۰۵/۰۸/۲۹,-۲۵۰۰۰۰۰,910,پرداخت به تأمین‌کننده\n';
      const book='تاریخ,مبلغ,شماره پیگیری,شرح\n۱۴۰۵/۰۸/۲۶,۳۰۰۰۰,۴۴۱,ثبت دریافت\n۱۴۰۵/۰۸/۲۷,۱۱۰۰۰,,فروش اول\n۱۴۰۵/۰۸/۲۷,۱۱۰۰۰,,فروش دوم\n۱۴۰۵/۰۸/۲۸,۹۰۰۰,۷۰۲,ثبت دریافت\n۱۴۰۵/۰۸/۳۰,۶۰۰۰,۷۰۳,ثبت در دفتر\n۱۴۰۵/۰۸/۲۹,-۲۳۰۰۰۰۰,910,پرداخت به تأمین‌کننده\n';
      await Promise.all([load('bank',new File([bank],'نمونهٔ بانک.csv')),load('book',new File([book],'نمونهٔ دفتر.csv'))]);
      for(const key of ['bank','book']) initColumns(files[key],key,1,false);
      for(const key of ['bank','book']) mapping(key,files[key]);
      exampleOnly=true;columnsConfirmed=false;columnsFromModel=false;$('date-window').value='3';paintNav();showColumnEditor(false,'local');
    } finally { sampleLoading=false;demo.disabled=false; }
  });
} else {
  function refreshTemplate() {
    const type=$('template').value;
    $('return-label').hidden=type==='count';
    $('criteria-label').textContent=type==='lookup'?'سلول مقدار جست‌وجو':'معیار شرط';
    if(type==='lookup') $('criteria').value='E2';
    else if($('criteria').value==='E2') $('criteria').value='تهران';
  }
  $('template').addEventListener('change',refreshTemplate);
  $('formula-form').addEventListener('input',()=>{$('formula-output').hidden=true;$('formula-error').textContent='';});
  $('formula-form').addEventListener('submit',event=>{
    event.preventDefault();$('formula-error').textContent='';$('formula-output').hidden=true;$('copy-status').textContent='';
    try {
      $('formula-code').textContent=formula($('template').value,$('separator').value,
        $('criteria').value,$('lookup-range').value,$('return-range').value);
      $('formula-note').textContent=({
        sum:'مبلغ ردیف‌هایی را جمع می‌زند که شرط را دارند.',
        count:'تعداد ردیف‌های دارای این شرط را می‌شمارد.',
        lookup:'اولین تطبیق دقیق را در نسخه‌های دارای XLOOKUP پیدا می‌کند.'
      })[$('template').value];
      $('formula-output').hidden=false;
    } catch(e) {$('formula-error').textContent=e.message;}
  });
  $('copy').addEventListener('click',async()=>{
    try {await navigator.clipboard.writeText($('formula-code').textContent);$('copy-status').textContent='فرمول کپی شد.';}
    catch {$('copy-status').textContent='برای کپی، متن فرمول را انتخاب کنید.';}
  });
}
const modelStates=new Map();
let routes=[{id:'direct',label:'مستقیم'}], availability={groq:false,gemini:false,xai:false}, aiEnabled=false;
const formulaHistory=[];
const names={groq:'Groq',gemini:'Gemini',xai:'Grok'};
const statusText={ok:'فهرست مدل‌ها دریافت شد.',unconfigured:'کلید روی میزبان تنظیم نشده است.',
  unavailable:'اتصال از میزبان برقرار نشد.',forbidden:'ارائه‌دهنده دسترسی را رد کرد.',rate:'سقف درخواست پر شده است.',
  rejected:'ارائه‌دهنده درخواست را نپذیرفت.',runtime:'افزونهٔ cURL میزبان در دسترس نیست.',
  incomplete:'مدل فعال برای تولید متن پیدا نشد.',disabled:'دستیار عمومی فعلاً غیرفعال است.'};
async function request(action,body) {
  const response=await fetch('./api.php?action='+action,body?{
    method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)
  }:undefined);
  let value;
  try { value=await response.json(); }
  catch { throw Error('سرویس هوش مصنوعی روی این میزبان پاسخ معتبر نداد.'); }
  if (!response.ok) throw Error(statusText[value.status]??'درخواست انجام نشد. ورودی یا اتصال را بررسی کنید.');
  return value;
}
function renderModels() {
  const select=$('model'), selected=select.value;
  select.replaceChildren(new Option('پیش‌فرض',''));
  const state=modelStates.get($('route').value+'|'+$('provider').value);
  for(const name of state?.models??[]) select.add(new Option(name,name));
  if ([...select.options].some(option=>option.value===selected)) select.value=selected;
}
function settings() {
  const root=$('providers');
  root.replaceChildren(...Object.keys(names).map(provider=>{
    const card=make('article'), line=make('div'), details=make('p');
    const id=$('route').value;
    const cached=modelStates.get(id+'|'+provider);
    details.textContent=cached ? statusText[cached.status] : !aiEnabled ? statusText.disabled :
      availability[provider] ? 'آزمون نشده است.' : statusText.unconfigured;
    const check=button('آزمون اتصال',async()=>{
      check.disabled=true;details.textContent='در حال بررسی…';
      try {
        const value=await request('probe',{provider,route:id});modelStates.set(id+'|'+provider,value);
        renderModels();if ($('route').value===id) settings();
      } catch(e) {details.textContent=e.message;}
      finally {check.disabled=false;}
    });
    check.disabled=!availability[provider];
    const generate=button('آزمون تولید پاسخ',async()=>{
      generate.disabled=true;details.textContent='در حال ارسال پیام آزمایشی ثابت…';
      try {
        const tested=await request('probe',{provider,route:id,generate:true,model:$('provider').value===provider?$('model').value:''});
        details.textContent=tested.status==='ok' ? 'تولید پاسخ موفق بود · '+tested.model : statusText[tested.status];
      } catch(error){details.textContent=error.message;}
      finally{generate.disabled=false;}
    });
    generate.disabled=check.disabled;
    line.append(make('strong',names[provider]),check,generate);card.append(line,details);
    if (cached?.models?.length) {
      const list=make('ul');
      cached.models.forEach(name=>list.append(make('li',name)));
      const extra=make('details');extra.append(make('summary','مدل‌های مجاز'),list);card.append(extra);
    }
    return card;
  }));
}
function routesUI() {
  const id=stored('bcsrp:route',$('route').value);
  $('route').replaceChildren(...routes.map(r=>new Option(r.label,r.id)));
  if (routes.some(r=>r.id===id)) $('route').value=id;
}
routesUI();
request('config').then(config=>{
  routes=config.routes;availability=config.providers;aiEnabled=config.enabled;routesUI();
}).catch(()=>{});
$('settings-open').addEventListener('click',async()=>{
  $('settings').showModal();$('providers').replaceChildren(make('p','در حال دریافت وضعیت…'));
  try {const config=await request('config');routes=config.routes;availability=config.providers;aiEnabled=config.enabled;routesUI();settings();}
  catch(e) {$('providers').replaceChildren(make('p',e.message));}
});
$('route').addEventListener('change',()=>{
  try {localStorage.setItem('bcsrp:route',JSON.stringify($('route').value));} catch {}
  settings();renderModels();
});
$('provider').addEventListener('change',renderModels);
if (!bankTool) $('clear-chat').addEventListener('click',()=>{
  formulaHistory.length=0;
  $('answer').hidden=true;
  $('clear-chat').hidden=true;
  $('consent').checked=false;
});
if ($('ask')) $('ask').addEventListener('click',async()=>{
  const answer=$('answer');
  function show(value) {answer.textContent=value;answer.hidden=false;}
  if (!$('consent').checked) {show('برای ارسال این درخواست، رضایت را فعال کنید.');return;}
  const body={tool:bankTool?'bank':'formula',provider:$('provider').value,model:$('model').value,route:$('route').value,consent:true};
  if(bankTool) {
    if (!result) {show('ابتدا مغایرت‌گیری را اجرا کنید.');return;}
    body.question=$('question').value;
    body.summary={matched:result.matched.length,bankOpen:result.left.length,bookOpen:result.right.length,
      review:result.candidates.size,errors:current.bank.errors.length+current.book.errors.length};
  } else {
    body.prompt=$('prompt').value.trim();
    body.history=formulaHistory.slice(-2);
    if (!body.prompt) {show('درخواست ساخت فرمول را بنویسید.');return;}
  }
  const ask=$('ask'), snapshot=result;
  ask.disabled=true;
  if (!bankTool) $('clear-chat').disabled=true;
  show('در حال دریافت پاسخ…');
  try {
    const data=await request('chat',body);
    if (bankTool && snapshot!==result) return;
    if (!bankTool) {
      formulaHistory.push({question:body.prompt,answer:[...data.answer].slice(0,500).join('')});
      if (formulaHistory.length>2) formulaHistory.shift();
      if ($('prompt').value.trim()===body.prompt) $('prompt').value='';
      $('clear-chat').hidden=false;
    }
    show(data.answer+'\n\n'+names[data.provider]+' · '+data.model+(data.sources.length?'\nراهنمای بازیابی‌شده: '+data.sources.join('، '):''));
  } catch(e) {if (!bankTool || snapshot===result) show(e.message);}
  finally {
    ask.disabled=false;
    if (!bankTool) $('clear-chat').disabled=false;
    $('consent').checked=false;
  }
});
