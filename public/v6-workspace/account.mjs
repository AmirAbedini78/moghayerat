import {json,el,exportLog} from './audit.mjs';
export function mountAccount(root) {
const $=id=>root.querySelector('#'+id);
let loading;
const message=$('account-message');
const auth=$('authentication');
const adminForm=$('provider-settings');
const api=(action,data)=>json('./account.php?action='+action,data);
let session,next,settings;
let serviceEnabled=false;
let reports=[],reportTotal=0;
const fa=new Intl.NumberFormat('fa-IR');
const stamp=new Intl.DateTimeFormat('fa-IR',{dateStyle:'medium',timeStyle:'short'});
function reportScore(stats={}) {
  const matched=Number(stats.matched)||0;
  const open=(Number(stats.bankOpen)||0)+(Number(stats.bookOpen)||0)+(Number(stats.review)||0);
  const total=matched+open;
  return {matched,open,total,rate:total?Math.round(matched*100/total):0,errors:Number(stats.errors)||0,bankOpen:Number(stats.bankOpen)||0,bookOpen:Number(stats.bookOpen)||0,review:Number(stats.review)||0};
}
function renderOverview() {
  const latest=reports[0];
  const score=latest?reportScore(latest.stats):null;
  if($('usage-reports')) $('usage-reports').textContent=fa.format(reportTotal);
  if($('usage-match')) $('usage-match').textContent=score?fa.format(score.rate)+'٪':'—';
  if($('usage-match-copy')) $('usage-match-copy').textContent=score?fa.format(score.matched)+' تطبیق از '+fa.format(score.total)+' ردیف قابل شمارش':'پس از ذخیرهٔ خلاصه محاسبه می‌شود.';
  if($('progress-title')) $('progress-title').textContent=score?'آخرین خلاصهٔ ذخیره‌شده':'هنوز گزارشی ذخیره نشده';
  if($('progress-copy')) $('progress-copy').textContent=score?'تطبیق‌شده '+fa.format(score.matched)+' · باز بانک '+fa.format(score.bankOpen)+' · باز دفتر '+fa.format(score.bookOpen)+' · بررسی '+fa.format(score.review)+' · خطا '+fa.format(score.errors):'بعد از ذخیرهٔ خلاصه، سهم ردیف‌های تطبیق‌شده اینجا می‌آید.';
  if($('progress-rate')) $('progress-rate').textContent=fa.format(score?.rate||0)+'٪';
  if($('progress-bar')) $('progress-bar').style.inlineSize=(score?.rate||0)+'%';
  const milestones=$('account-milestones');
  if(!milestones) return;
  const items=[
    ['شروع میز',reportTotal>=1,'اولین خلاصه در حساب ذخیره شد.'],
    ['پیگیری منظم',reportTotal>=5,fa.format(reportTotal)+' گزارش ذخیره‌شده.'],
    ['تطبیق روشن',!!score&&score.rate>=80&&score.errors===0,'آخرین گزارش دست‌کم ۸۰٪ تطبیق دارد و خطای داده ندارد.']
  ];
  milestones.replaceChildren(...items.map(([title,done,copy])=>{
    const item=el('li',undefined,done?'is-done':'');
    item.append(el('strong',title),el('span',done?copy:'هنوز باز نشده'));
    return item;
  }));
}
function renderReports() {
  const root=$('history');
  root.replaceChildren();
  for(const record of reports) {
    const score=reportScore(record.stats);
    const card=el('article',undefined,'report-card');
    const head=el('div',undefined,'report-card-head');
    head.append(el('h3',record.title||'خلاصهٔ مغایرت‌گیری'),el('time',stamp.format(new Date(record.at))));
    const stats=el('div',undefined,'report-card-stats');
    [['تطبیق',score.matched],['باز بانک',score.bankOpen],['باز دفتر',score.bookOpen],['بررسی',score.review],['خطا',score.errors]].forEach(([label,value])=>{
      const item=el('div');item.append(el('strong',fa.format(value)),el('span',label));stats.append(item);
    });
    const detail=el('details');
    detail.append(el('summary','روش و شمارش کامل'));
    const method=el('p',record.summary||'خلاصهٔ شمارش این عملیات.');
    const extra=el('div',undefined,'report-card-stats');
    const labels={rows:'ردیف ورودی',updated:'فرمول ثبت‌شده',manual:'تأیید دستی'};
    for(const [key,label] of Object.entries(labels)){
      if(record.stats?.[key]==null) continue;
      const item=el('div');item.append(el('strong',fa.format(Number(record.stats[key])||0)),el('span',label));extra.append(item);
    }
    detail.append(method,el('p','نام فایل و متن ردیف در حساب ذخیره نشده است.'));
    if(extra.children.length) detail.append(extra);
    if(record.formula){const code=el('code',record.formula);code.dir='ltr';detail.append(code);}
    if(record.shortcut) detail.append(el('p',record.shortcut));
    const button=el('button','دانلود خلاصه','secondary');
    button.type='button';button.onclick=()=>exportLog(record);
    card.append(head,el('p',record.summary||'خلاصهٔ شمارش این عملیات.'),stats,detail,button);
    root.append(card);
  }
  if(!reports.length) root.append(el('p','هنوز گزارشی در این حساب ذخیره نشده است. بعد از نتیجه، «ذخیرهٔ خلاصه در حساب» را بزنید.'));
}
async function history(before) {
  const data=await api('history'+(before?'&before='+before:''));
  if(!before) reports=[];
  reports.push(...(data.items||[]));
  reportTotal=Number.isInteger(data.total)?data.total:reports.length;
  renderReports();
  renderOverview();
  next=data.next;
  $('history-more').hidden=!next;
}
let discovered=[];
function renderModels(models,selected=[]) {
  const root=adminForm.elements.models, test=adminForm.elements.test_model;
  root.replaceChildren();test.replaceChildren();
  const cards=$('model-options');cards.replaceChildren();
  const chosen=selected.length?selected:models.slice(0,1);
  for (const id of models) {
    const option=el('option',id);option.value=id;option.selected=chosen.includes(id);root.append(option);
    const card=el('label',undefined,'model-option');const check=document.createElement('input');check.type='checkbox';check.checked=option.selected;
    card.append(check,el('span',id));cards.append(card);
    check.onchange=()=>{if(check.checked&&root.selectedOptions.length>=30){check.checked=false;$('provider-state').textContent='حداکثر ۳۰ مدل انتخاب کنید.';return;}option.selected=check.checked;updateCount();};
    const candidate=el('option',id);candidate.value=id;test.append(candidate);
  }
  if(!models.length) cards.append(el('p','برای مشاهدهٔ مدل‌ها، کلید را بررسی کنید.','empty-state'));
  updateCount();
}
function updateCount() {$('model-count').textContent=adminForm.elements.models.selectedOptions.length+' مدل انتخاب شده';}
function showProvider() {
  const current=settings[adminForm.elements.provider.value];
  adminForm.elements.key.value='';discovered=[];renderModels(current.models,current.models);
  $('provider-state').textContent=current.configured?'کلید ذخیره شده است. برای تغییر مدل‌ها «بررسی کلید» را بزنید.':'کلید را وارد و بررسی کنید.';
}
const statuses={forbidden:'کلید نامعتبر است یا دسترسی از این سرور مجاز نیست. مسیر رله یا کانفیگ شخصی را امتحان کنید.',rate:'سهمیه یا محدودیت تعداد درخواست سرویس اجازه نمی‌دهد.',unavailable:'اتصال به سرویس برقرار نشد؛ مسیر اتصال را بررسی کنید.',runtime:'امکانات اتصال سرور آماده نیست.',incomplete:'پاسخ معتبر یا مدل سازگار دریافت نشد.',rejected:'سرویس درخواست این مدل را نپذیرفت.',unconfigured:'کلید یا مسیر اتصال تنظیم نشده است.'};
const transportMessages={python_runtime_unavailable:'اجرای پایتون روی میزبان آماده نیست.',python_process_unavailable:'اجرای فرایند روی میزبان ممکن نیست.',relay_unavailable:'رلهٔ خروجی تنظیم نشده است.',relay_unreachable:'رلهٔ خروجی پاسخ نداد.',relay_forbidden:'رمز رله پذیرفته نشد.',target_not_allowed:'مقصد این اتصال مجاز نیست.'};
async function providerAction(action,button) {
  const provider=adminForm.elements.provider.value;
  const key=adminForm.elements.key.value.trim(), route=adminForm.elements.route.value;
  const state=$('provider-state');button.disabled=true;const started=performance.now();state.dataset.state='loading';
  state.textContent=action==='discover'?'در حال بررسی کلید و دریافت مدل‌ها…':'در حال تست تولید پاسخ با مدل انتخابی…';
  try {
    const answer=await api(action,{csrf:session.csrf,provider,key,route,model:adminForm.elements.test_model.value});
    if (answer.status!=='ok') throw new Error((statuses[answer.status]||'سرویس پاسخ قابل استفاده نداد.')+(answer.transport_error?' · '+(transportMessages[answer.transport_error]||answer.transport_error):'')+(answer.http_code?' · HTTP '+answer.http_code:''));
    if (provider!==adminForm.elements.provider.value || key!==adminForm.elements.key.value.trim() || route!==adminForm.elements.route.value) return;
    if (action==='discover') {
      discovered=answer.models;
      renderModels(discovered,settings[provider].models);
      state.textContent=discovered.length+' مدل دریافت شد. مدل‌ها را انتخاب، تست و ذخیره کنید.';
    } else state.textContent='✓ تولید پاسخ واقعی موفق بود · '+answer.model+' · '+Math.round(performance.now()-started)+' ms';
    state.dataset.state='success';
  } catch(error){state.textContent=error.message;state.dataset.state='error';}
  finally {button.disabled=false;}
}
$('provider-discover').onclick=event=>providerAction('discover',event.currentTarget);
$('provider-test').onclick=event=>providerAction('test-provider',event.currentTarget);
adminForm.elements.key.oninput=()=>{discovered=[];renderModels([]);};
adminForm.elements.route.onchange=()=>{discovered=[];renderModels([]);};
function setAuthMode(register) {
  $('auth-login-tab')?.setAttribute('aria-pressed',String(!register));
  $('auth-register-tab')?.setAttribute('aria-pressed',String(register));
  if($('auth-submit')) $('auth-submit').hidden=register;
  if($('auth-register-submit')) $('auth-register-submit').hidden=!register;
  if(auth?.elements.password) auth.elements.password.autocomplete=register?'new-password':'current-password';
}
$('auth-login-tab')&&($('auth-login-tab').onclick=()=>setAuthMode(false));
$('auth-register-tab')&&($('auth-register-tab').onclick=()=>setAuthMode(true));
function renderCredits() {
  const credits=session?.user?.credits??0;
  if($('account-credits')) $('account-credits').textContent='اعتبار: '+fa.format(credits);
  if($('usage-credits')) $('usage-credits').textContent=fa.format(credits);
}
async function init() {
  session=await api('session');
  if(root.classList.contains('account-shell'))document.body.classList.toggle('signed-in',!!session.user);
  $('account-tools').hidden=!session.user;
  auth.hidden=!!session.user;
  if($('account-auth')) $('account-auth').hidden=!!session.user;
  message.textContent=session.preview?'این حساب آزمایشی است. برای ورود یا ثبت‌نام فقط از ایمیل نمونه با پسوند @example.test و رمزی تازه استفاده کنید.':'';
  if(session.preview && $('connection-form')) $('connection-form').hidden=true;
  const intro=root.querySelector('.account-intro');if(intro)intro.hidden=!!session.user;
  const title=root.querySelector('.section-title');if(title)title.hidden=!!session.user;
  if (!session.user) return;
  $('identity').textContent=session.user.email;
  renderCredits();
  $('admin-panel').hidden=!session.admin;
  if($('users-panel')) $('users-panel').hidden=!session.admin;
  switchPanel('usage');
  if (session.admin) {
    {const info=await api('admin');settings=info.providers;serviceEnabled=info.enabled;renderService();renderServiceConnection(info.service_connection);}
    showProvider();
    await loadUsers();
  }
  await history();
}
function report(error) {
  message.textContent=error instanceof SyntaxError ? 'ارتباط با پنل حساب برقرار نشد. کمی بعد دوباره تلاش کنید.' : error.message;
}
auth.onsubmit=async event=>{
  event.preventDefault();
  const action=event.submitter?.value||'login';
  const fields=new FormData(auth);
  try {
    await api(action,{csrf:session.csrf,email:fields.get('email'),password:fields.get('password')});
    auth.reset();await init();
  } catch(error){report(error);}
};
$('logout').onclick=async()=>{
  try {await api('logout',{csrf:session.csrf});reports=[];reportTotal=0;$('history').replaceChildren();await init();}
  catch(error){report(error);}
};
$('history-more').onclick=()=>history(next).catch(report);
adminForm.elements.provider.onchange=showProvider;
adminForm.onsubmit=async event=>{
  event.preventDefault();
  const form=new FormData(adminForm);
  if (!discovered.length) {$('provider-state').textContent='ابتدا بررسی کلید و دریافت مدل‌ها را اجرا کنید.';return;}
  try {
    await api('provider',{csrf:session.csrf,provider:form.get('provider'),key:form.get('key').trim(),
      models:form.getAll('models')});
    adminForm.elements.key.value='';
    {const info=await api('admin');settings=info.providers;serviceEnabled=info.enabled;renderService();}
    showProvider();
    $('provider-state').textContent='کلید و مدل‌های انتخابی ذخیره شدند. برای اطمینان، تولید پاسخ را تست کنید.';
  } catch(error){$('provider-state').textContent=error.message;}
};

const connectionForm=$('connection-form');
const connectionStatus=$('connection-state');
function runtimeText(runtime) {
  if (!runtime) return 'وضعیت میزبان نامشخص است.';
  if (runtime.relay && runtime.error) return 'پایتون میزبان آماده نیست؛ رلهٔ خروجی آماده است و می‌تواند جای کانفیگ شخصی را بگیرد.';
  if (runtime.error) return (transportMessages[runtime.error]||'اجرای مسیر شخصی روی میزبان آماده نیست.')+' ('+runtime.error+')';
  return 'پایتون و TLS آماده‌اند · موتور چندپروتکلی: '+(runtime.engine?'راه‌اندازی آزمایشی موفق':(runtime.engine_status||'آماده نیست'))+(runtime.relay?' · رلهٔ خروجی هم آماده است':'')+'؛ آزمون تولید پاسخ را اجرا کنید.';
}
async function connectionInfo() {
  const info=await api('connection');
  const configured=info.profile ? 'کانفیگ ذخیره شده · '+(info.profile.supported?(info.profile.protocol||'VLESS')+' · آمادهٔ آزمون':'نیازمند موتور پروتکل') : 'کانفیگی ذخیره نشده است.';
  connectionStatus.textContent=configured+' · '+runtimeText(info.runtime);
}
$('connection-runtime').onclick=()=>connectionInfo().catch(error=>{connectionStatus.textContent=error.message;});
connectionForm.onsubmit=async event=>{
  event.preventDefault();
  const values=new FormData(connectionForm);
  try {
    await api('connection',{csrf:session.csrf,label:values.get('label'),uri:values.get('uri').trim()});
    connectionForm.elements.uri.value='';
    await connectionInfo();
  } catch(error){connectionStatus.textContent=error.message;}
};

function switchPanel(name){
  root.querySelectorAll('[data-view]').forEach(node=>node.hidden=node.dataset.view!==name||((node.id==='admin-panel'||node.id==='users-panel')&&!session?.admin));
  root.querySelectorAll('[data-panel]').forEach(button=>{button.hidden=(button.dataset.panel==='models'||button.dataset.panel==='users')&&!session?.admin;button.setAttribute('aria-pressed',String(button.dataset.panel===name));});
}
root.querySelectorAll('[data-panel]').forEach(button=>button.onclick=()=>switchPanel(button.dataset.panel));
$('model-search').oninput=event=>{const q=event.target.value.toLowerCase();root.querySelectorAll('.model-option').forEach(card=>card.hidden=!card.textContent.toLowerCase().includes(q));};
function renderService(){$('service-status').textContent=serviceEnabled?'● سرویس AI فعال است':'○ سرویس AI متوقف است';$('service-toggle').textContent=serviceEnabled?'توقف سرویس':'فعال‌کردن سرویس';}
$('service-toggle').onclick=async()=>{try{const r=await api('service',{csrf:session.csrf,enabled:!serviceEnabled});serviceEnabled=r.enabled;renderService();}catch(error){report(error);}};
function renderServiceConnection(profile){
  const state=$('service-connection-state'); if(!state) return;
  state.textContent=profile ? 'مسیر اشتراکی فعال است · '+(profile.label||'مسیر اشتراکی')+' · '+(profile.protocol||'VLESS')+(profile.supported?' · آماده برای همهٔ کاربران':' · نیازمند موتور پروتکل') : 'مسیر اشتراکی تنظیم نشده است.';
}
if($('service-connection-form')) $('service-connection-form').onsubmit=async event=>{
  event.preventDefault();
  const values=new FormData(event.currentTarget);
  const uri=String(values.get('uri')||'').trim();
  if(!uri){$('service-connection-state').textContent='لینک اتصال را وارد کنید.';return;}
  try{
    const r=await api('service-connection',{csrf:session.csrf,label:values.get('label'),uri});
    event.currentTarget.elements.uri.value='';
    renderServiceConnection(r.profile);
  }catch(error){$('service-connection-state').textContent=error.message;}
};
if($('service-connection-clear')) $('service-connection-clear').onclick=async()=>{
  try{await api('service-connection',{csrf:session.csrf,uri:''});renderServiceConnection(null);}
  catch(error){$('service-connection-state').textContent=error.message;}
};

async function loadUsers() {
  const list=$('user-list'); if(!list) return;
  const data=await api('users');
  list.replaceChildren();
  for (const user of data.users) {
    const card=el('article',undefined,'account-user-card');
    const meta=el('div');
    meta.append(el('p',user.email),el('small',(user.admin?'مدیر · ':'')+(user.disabled?'غیرفعال':'فعال')+(user.created_at?' · '+user.created_at.slice(0,10):'')));
    const credits=document.createElement('input'); credits.type='number'; credits.min='0'; credits.max='1000000'; credits.value=String(user.credits); credits.setAttribute('aria-label','اعتبار '+user.email);
    const password=document.createElement('input'); password.type='password'; password.minLength=12; password.maxLength=72; password.placeholder='رمز تازه'; password.autocomplete='new-password'; password.setAttribute('aria-label','رمز تازه '+user.email);
    const actions=el('div',undefined,'account-user-actions');
    const save=el('button','ذخیره اعتبار','secondary'); save.type='button';
    save.onclick=async()=>{try{await api('user-update',{csrf:session.csrf,id:user.id,credits:Number(credits.value)});$('user-admin-state').textContent='اعتبار '+user.email+' ذخیره شد.';await loadUsers();}catch(error){$('user-admin-state').textContent=error.message;}};
    actions.append(save);
    if(!user.admin){
      const toggle=el('button',user.disabled?'فعال‌سازی':'غیرفعال','secondary'); toggle.type='button';
      toggle.onclick=async()=>{try{await api('user-update',{csrf:session.csrf,id:user.id,disabled:!user.disabled});await loadUsers();}catch(error){$('user-admin-state').textContent=error.message;}};
      const reset=el('button','تغییر رمز','secondary'); reset.type='button';
      reset.onclick=async()=>{try{await api('user-update',{csrf:session.csrf,id:user.id,password:password.value});password.value='';$('user-admin-state').textContent='رمز به‌روز شد.';}catch(error){$('user-admin-state').textContent=error.message;}};
      actions.append(toggle,reset);
    }
    card.append(meta,credits,password,actions);
    list.append(card);
  }
  if(!data.users.length) list.append(el('p','هنوز کاربری ساخته نشده است.'));
}
if($('user-create')) $('user-create').onsubmit=async event=>{
  event.preventDefault();
  const fields=new FormData(event.currentTarget);
  try{
    await api('user-create',{csrf:session.csrf,email:fields.get('email'),password:fields.get('password'),credits:Number(fields.get('credits')||0)});
    event.currentTarget.reset();
    $('user-admin-state').textContent='کاربر ساخته شد.';
    await loadUsers();
  }catch(error){$('user-admin-state').textContent=error.message;}
};

function refresh(){if(!loading)loading=init().catch(error=>{auth.hidden=false;if($('account-auth'))$('account-auth').hidden=false;report(error);}).finally(()=>{loading=null;});return loading;}
refresh();
return {refresh,async trial(){if(loading)await loading;if(!session)throw Error('ارتباط با حساب آزمایشی برقرار نشد.');const response=await api('trial',{csrf:session.csrf});return response.remaining;},async save(record){if(loading)await loading;if(!session?.user)return false;await api('save',{csrf:session.csrf,record});history().catch(report);return true;}};
}
const standalone=document.querySelector('body.account-page .account-shell');if(standalone)mountAccount(standalone);
