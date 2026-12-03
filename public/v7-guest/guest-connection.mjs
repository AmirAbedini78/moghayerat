import {json} from './audit.mjs';
const form=document.getElementById('guest-connection'),status=document.getElementById('guest-message');
form.onsubmit=async event=>{event.preventDefault();const button=form.querySelector('button');button.disabled=true;status.textContent='در حال تنظیم اتصال…';try{const session=await json('./account.php?action=session');await json('./account.php?action=connection',{csrf:session.csrf,uri:form.elements.uri.value.trim(),label:'اتصال مهمان'});form.reset();status.textContent='اتصال تنظیم شد؛ از «وضعیت اتصال»، مسیر کانفیگ شخصی و آزمون تولید پاسخ را انتخاب کنید. ذخیرهٔ کانفیگ به معنی اتصال موفق نیست.';}catch(error){status.textContent=error.message;}finally{button.disabled=false;}};

document.getElementById('guest-open').onclick=()=>{document.getElementById('settings').close();document.getElementById('guest-dialog').showModal();};
