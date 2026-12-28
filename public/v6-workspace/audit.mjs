export const stamp = new Intl.DateTimeFormat('fa-IR',{dateStyle:'medium',timeStyle:'short'});
export const fa = new Intl.NumberFormat('fa-IR');
export function el(tag, text, cls) {
  const node=document.createElement(tag);
  if (text !== undefined) node.textContent=text;
  if (cls) node.className=cls;
  return node;
}
export function download(blob,name) {
  const link=el('a');
  link.href=URL.createObjectURL(blob);
  link.download=name;
  link.click();
  setTimeout(()=>URL.revokeObjectURL(link.href),30000);
}
export async function json(endpoint,body) {
  const response = await fetch(endpoint,body===undefined ? {} : {
    method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),
  });
  const data = await response.json();
  if (!response.ok) throw Error(data.message ?? 'درخواست انجام نشد.');
  return data;
}
export function exportLog(record) {
  download(new Blob([JSON.stringify(record,null,2)],{type:'application/json'}),'BCSRP-operation.json');
}
export function auditRows(record) {
  return [['عملیات','زمان','فایل‌ها','ستون‌ها','روش','فرمول نمونه','میان‌بر','نتیجه'],
    [record.title,record.at,record.files.join('، '),(record.columns??[]).join('، '),record.summary,
      record.formula??'',record.shortcut??'',Object.entries(record.stats).map(([k,v])=>k+': '+v).join(' | ')]];
}
export function showAudit(record,mount,tools) {
  const box=el('section',undefined,'audit-log');
  box.append(el('h3','گزارش عملیات'),el('p',stamp.format(new Date(record.at)),'audit-time'),
    el('strong',record.title),el('p',record.summary));
  if (record.files?.length) box.append(el('p',record.files.join('، '),'audit-time'));
  else box.append(el('p','نام فایل و متن ردیف در این خلاصه ذخیره نشده است.','audit-time'));
  if (record.columns?.length) box.append(el('p',record.columns.join(' ← '),'audit-time'));
  const labels={rows:'ردیف ورودی',updated:'فرمول ثبت شد',review:'نیازمند بررسی',matched:'جفت تطبیق‌یافته',
    bankOpen:'باز بانک',bookOpen:'باز دفتر',errors:'خطای ورودی',manual:'تأیید دستی'};
  const stats=el('div',undefined,'audit-stats');
  for (const [key,value] of Object.entries(record.stats)) {
    const item=el('div');
    item.append(el('strong',fa.format(value)),el('span',labels[key]??key));
    stats.append(item);
  }
  box.append(stats);
  if (record.formula) {
    const code=el('code',record.formula); code.dir='ltr';box.append(code);
  }
  if (record.shortcut) box.append(el('p',record.shortcut,'audit-time'));
  if (tools) {
    const actions=el('div',undefined,'audit-actions');
    const save=el('button','ذخیره در تاریخچه','primary');
    const exportBtn=el('button','دانلود لاگ JSON','secondary');
    const message=el('p');
    message.setAttribute('role','status');
    save.type=exportBtn.type='button';
    exportBtn.onclick=()=>exportLog(record);
    save.onclick=async()=>{
      save.disabled=true;
      try {
        const session=await json('./account.php?action=session');
        if (!session.user) throw Error('ابتدا از «حساب کاربری» وارد شوید.');
        await json('./account.php?action=save',{csrf:session.csrf,record});
        message.textContent='گزارش در تاریخچهٔ حساب ذخیره شد.';
      } catch(error){message.textContent=error instanceof SyntaxError?'پنل حساب هنوز راه‌اندازی نشده است.':error.message;}
      finally {save.disabled=false;}
    };
    actions.append(save,exportBtn);box.append(actions,message);
  }
  mount.append(box);
}
