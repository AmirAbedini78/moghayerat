const status=document.querySelector('#usage-state');
const table=document.querySelector('#usage-table');
const numbers=new Intl.NumberFormat('fa-IR');
const days=new Intl.DateTimeFormat('fa-IR',{dateStyle:'medium',timeZone:'UTC'});
const devices={desktop:'رایانه',mobile:'موبایل',tablet:'تبلت'};
try {
  const response=await fetch('./service-usage.php',{cache:'no-store'});
  if (response.status===403) throw Error('برای دیدن آمار با حساب مدیر وارد شوید.');
  if (!response.ok) throw Error('دریافت آمار ممکن نشد.');
  const {rows,events,more}=await response.json();
  showEvents(events,more);
  if (!rows.length) status.textContent='هنوز بازدیدی ثبت نشده است.';
  else {
    const views=rows.reduce((sum,row)=>sum+Number(row.views),0);
    const sessions=rows.reduce((sum,row)=>sum+Number(row.observed_sessions),0);
    status.textContent=numbers.format(views)+' بازدید · '+numbers.format(sessions)+' نشست واردشده';
    for (const row of rows) {
      const tr=table.tBodies[0].insertRow();
      const values=[days.format(new Date(row.day+'T00:00:00Z')),row.service==='bank'?'مغایرت‌گیری':'فرمول‌ساز',
        devices[row.device],...['views','signed_in_views','observed_sessions'].map(key=>numbers.format(row[key]))];
      for (const value of values) tr.insertCell().textContent=value;
    }
    table.hidden=false;
  }
} catch (error) {status.textContent=error.message;}

function showEvents(events,more){
  const countries=new Intl.DisplayNames(['fa'],{type:'region'});
  const clock=new Intl.DateTimeFormat('fa-IR',{dateStyle:'short',timeStyle:'medium',timeZone:'Asia/Tehran'});
  const tbody=document.querySelector('#visits'),button=document.querySelector('#older');
  for(const e of events){
    const tr=tbody.insertRow();
    for(const v of [clock.format(e.at*1000),e.service==='bank'?'مغایرت‌گیری':'فرمول‌ساز',e.ip,e.country?countries.of(e.country):'',devices[e.device],e.model,e.os,e.browser,Number(e.login_seen)?'اولین بازدید پس از ورود':Number(e.signed)?'واردشده':'مهمان']){
      const cell=tr.insertCell();cell.textContent=v||'نامشخص';cell.dir='auto';
    }
  }
  document.querySelector('#visit-state').textContent=tbody.rows.length?numbers.format(tbody.rows.length)+' بازدید نمایش داده شده':'هنوز جزئیاتی ثبت نشده است.';
  button.hidden=!more;
  button.onclick=async()=>{
    button.disabled=true;
    try{
      const r=await fetch('./service-usage.php?before='+events.at(-1).id,{cache:'no-store'});
      if(!r.ok) throw Error();
      const next=await r.json(); showEvents(next.events,next.more);
    }catch{document.querySelector('#visit-state').textContent='دریافت ادامهٔ گزارش ممکن نشد.'}
    finally{button.disabled=false;}
  };
}
