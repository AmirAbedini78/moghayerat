import {json,el,showAudit,exportLog} from './audit.mjs';
const $=id=>document.getElementById(id);
const message=$('account-message');
const auth=$('authentication');
const adminForm=$('provider-settings');
const api=(action,data)=>json('./account.php?action='+action,data);
let session,next,settings;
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
function showProvider() {
  const current=settings[adminForm.elements.provider.value];
  adminForm.elements.models.value=current.models.join(', ');
  $('provider-state').textContent=current.configured?'کلید تنظیم شده است.':'کلیدی تنظیم نشده است.';
}
async function init() {
  session=await api('session');
  $('account-tools').hidden=!session.user;
  auth.hidden=!!session.user;
  message.textContent='';
  if (!session.user) return;
  $('identity').textContent=session.user.email;
  $('admin-panel').hidden=!session.admin;
  if (session.admin) {
    settings=(await api('admin')).providers;
    showProvider();
  }
  await history();
}
function report(error) {
  message.textContent=error instanceof SyntaxError ? 'پاسخ پنل معتبر نیست. تنظیمات PHP میزبان را بررسی کنید.' : error.message;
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
  try {
    await api('provider',{csrf:session.csrf,provider:form.get('provider'),key:form.get('key').trim(),
      models:form.get('models').split(/[,،]/).map(s=>s.trim()).filter(Boolean)});
    adminForm.elements.key.value='';
    settings=(await api('admin')).providers;
    showProvider();
    $('provider-state').textContent='تنظیمات ذخیره شد. از پنجرهٔ اتصال مدل‌ها، آزمون تولید پاسخ را اجرا کنید.';
  } catch(error){$('provider-state').textContent=error.message;}
};
init().catch(report);
