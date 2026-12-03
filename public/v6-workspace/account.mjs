import {json,el,showAudit,exportLog} from './audit.mjs';
export function mountAccount(root) {
const $=id=>root.querySelector('#'+id);
let loading;
const message=$('account-message');
const auth=$('authentication');
const adminForm=$('provider-settings');
const api=(action,data)=>json('./account.php?action='+action,data);
let session,next,settings;
let serviceEnabled=false;
async function history(before) {
  const data=await api('history'+(before?'&before='+before:''));
  const root=$('history');
  if (!before) root.replaceChildren();
  for(const record of data.items) {
    const item=el('details');
    item.append(el('summary',record.title+' · '+record.files.join('، ')));
    showAudit(record,item,false);
    const button=el('button','دانلود لاگ JSON','secondary');
    button.type='button';button.onclick=()=>exportLog(record);
    item.append(button);
    root.append(item);
  }
  if (!root.children.length) root.append(el('p','هنوز گزارشی در این حساب ذخیره نشده است.'));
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
const statuses={forbidden:'کلید نامعتبر است یا دسترسی از این سرور مجاز نیست.',rate:'سهمیه یا محدودیت تعداد درخواست سرویس اجازه نمی‌دهد.',unavailable:'اتصال به سرویس برقرار نشد؛ مسیر اتصال را بررسی کنید.',runtime:'امکانات اتصال سرور آماده نیست.',incomplete:'پاسخ معتبر یا مدل سازگار دریافت نشد.',rejected:'سرویس درخواست این مدل را نپذیرفت.',unconfigured:'کلید یا مسیر اتصال تنظیم نشده است.'};
async function providerAction(action,button) {
  const provider=adminForm.elements.provider.value;
  const key=adminForm.elements.key.value.trim(), route=adminForm.elements.route.value;
  const state=$('provider-state');button.disabled=true;const started=performance.now();state.dataset.state='loading';
  state.textContent=action==='discover'?'در حال بررسی کلید و دریافت مدل‌ها…':'در حال تست تولید پاسخ با مدل انتخابی…';
  try {
    const answer=await api(action,{csrf:session.csrf,provider,key,route,model:adminForm.elements.test_model.value});
    if (answer.status!=='ok') throw new Error((statuses[answer.status]||'سرویس پاسخ قابل استفاده نداد.')+(answer.transport_error?' · '+answer.transport_error:'')+(answer.http_code?' · HTTP '+answer.http_code:''));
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
async function init() {
  session=await api('session');
  if(root.classList.contains('account-shell'))document.body.classList.toggle('signed-in',!!session.user);
  $('account-tools').hidden=!session.user;
  auth.hidden=!!session.user;
  message.textContent=session.preview?'این حساب آزمایشی است. برای ورود یا ثبت‌نام فقط از ایمیل نمونه با پسوند @example.test و رمزی تازه استفاده کنید.':'';
  if(session.preview) $('connection-form').hidden=true;
  const intro=root.querySelector('.account-intro');if(intro)intro.hidden=!!session.user;
  const title=root.querySelector('.section-title');if(title)title.hidden=!!session.user;
  if (!session.user) return;
  $('identity').textContent=session.user.email;
  $('admin-panel').hidden=!session.admin;
  switchPanel(session.admin?'models':'history');
  if (session.admin) {
    {const info=await api('admin');settings=info.providers;serviceEnabled=info.enabled;renderService();}
    showProvider();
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
  try {await api('logout',{csrf:session.csrf});$('history').replaceChildren();await init();}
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
async function connectionInfo() {
  const info=await api('connection');
  const configured=info.profile ? 'کانفیگ ذخیره شده · '+(info.profile.supported?(info.profile.protocol||'VLESS')+' · آمادهٔ آزمون':'نیازمند موتور پروتکل') : 'کانفیگی ذخیره نشده است.';
  connectionStatus.textContent=configured+' · '+(info.runtime.error ? 'اجرای Python در میزبان آماده نیست ('+info.runtime.error+')' : 'Python و TLS آماده‌اند · موتور چندپروتکلی: '+(info.runtime.engine?'راه‌اندازی آزمایشی موفق':(info.runtime.engine_status||'آماده نیست'))+'؛ آزمون تولید پاسخ را اجرا کنید.');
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
  root.querySelectorAll('[data-view]').forEach(node=>node.hidden=node.dataset.view!==name||(node.id==='admin-panel'&&!session?.admin));
  root.querySelectorAll('[data-panel]').forEach(button=>{button.hidden=button.dataset.panel==='models'&&!session?.admin;button.setAttribute('aria-pressed',String(button.dataset.panel===name));});
}
root.querySelectorAll('[data-panel]').forEach(button=>button.onclick=()=>switchPanel(button.dataset.panel));
$('model-search').oninput=event=>{const q=event.target.value.toLowerCase();root.querySelectorAll('.model-option').forEach(card=>card.hidden=!card.textContent.toLowerCase().includes(q));};
function renderService(){$('service-status').textContent=serviceEnabled?'● سرویس AI فعال است':'○ سرویس AI متوقف است';$('service-toggle').textContent=serviceEnabled?'توقف سرویس':'فعال‌کردن سرویس';}
$('service-toggle').onclick=async()=>{try{const r=await api('service',{csrf:session.csrf,enabled:!serviceEnabled});serviceEnabled=r.enabled;renderService();}catch(error){report(error);}};

function refresh(){if(!loading)loading=init().catch(report).finally(()=>{loading=null;});return loading;}
refresh();
return {refresh,async trial(){if(loading)await loading;if(!session)throw Error('ارتباط با حساب آزمایشی برقرار نشد.');const response=await api('trial',{csrf:session.csrf});return response.remaining;},async save(record){if(loading)await loading;if(!session?.user)return false;await api('save',{csrf:session.csrf,record});history().catch(report);return true;}};
}
const standalone=document.querySelector('body.account-page .account-shell');if(standalone)mountAccount(standalone);
