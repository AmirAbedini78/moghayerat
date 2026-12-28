const account = document.querySelector('.account-link');
if (account) {
  const phone = matchMedia('(max-width:760px)');
  const appChrome = matchMedia('(max-width:1024px)');
  const paintAccount = signed => {
    if (!signed) return;
    account.textContent = phone.matches ? 'پنل کاربری' : 'پنل کاربری و گزارش‌ها';
  };
  const placeStats = stats => {
    const tabs = document.querySelector('#inline-account .panel-tabs');
    if (appChrome.matches && tabs) tabs.before(stats);
    else account.after(stats);
  };
  fetch('./account.php?action=session',{cache:'no-store'})
    .then(response=>response.ok ? response.json() : null)
    .then(session=>{
      if (session?.user) {
        document.querySelector('.top')?.classList.add('is-signed');
        paintAccount(true);
        phone.addEventListener('change',()=>paintAccount(true));
      }
      if (session?.admin) {
        const stats=document.createElement('a');
        stats.href='./service-usage.html';
        stats.className='ghost';
        stats.target='_blank';stats.rel='noopener';
        stats.textContent='آمار سرویس‌ها';
        placeStats(stats);
        appChrome.addEventListener('change',()=>placeStats(stats));
        document.querySelector('.top')?.classList.add('is-admin');
      }
    })
    .catch(()=>{});
}
if (navigator.doNotTrack !== '1' && navigator.globalPrivacyControl !== true) {
  const record=async()=>{
    let model='';
    try { model=(await navigator.userAgentData?.getHighEntropyValues(['model']))?.model || ''; } catch {}
    await fetch('./service-usage.php',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({model}),keepalive:true});
  };
  record().catch(()=>{});
}
