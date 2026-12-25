import {mountAccount} from './v6-workspace/account.mjs?v=account3';
const account=document.getElementById('inline-account');
const trigger=document.getElementById('inline-account-open');
if(account&&trigger){
  const example=account.querySelector('#account-demo'), real=account.querySelector('.account-inline-real');
  const flag=document.documentElement.dataset.previewShell==='true';
  let instance;
  function open(){
    if(!account.open)account.showModal();
    account.querySelector('.flow-close').focus();
    if(flag)example.hidden=false;
    real.hidden=false;
    if(!instance)instance=mountAccount(real);
    else instance.refresh();
  }
  trigger.addEventListener('click',open);
  account.querySelector('#account-preview-notice')?.setAttribute('role','note');
  document.getElementById('guest-account-open')?.addEventListener('click',()=>{document.getElementById('guest-dialog')?.close();open();});
  if(location.hash==='#account')open();
  document.addEventListener('reconciliation:authorize-run',async event=>{
    const {resolve,reject}=event.detail;
    if(!flag){resolve(null);return;}
    if(!instance)instance=mountAccount(real);
    try{resolve(await instance.trial());}catch(error){reject(error);}
  });
  document.addEventListener('reconciliation:open-account',open);
  document.addEventListener('reconciliation:save-audit',async event=>{
    const {record,reply}=event.detail;
    if(!instance){real.hidden=false;instance=mountAccount(real);}
    try{
      const saved=await instance.save(record);
      if(!saved){open();reply('برای ذخیرهٔ خلاصهٔ گزارش وارد حساب شوید. سپس دوباره «ذخیره در حساب» را بزنید.');return;}
      reply('خلاصه در «گزارش‌های من» ذخیره شد.');
    }catch(error){reply(error.message);}
  });
}
