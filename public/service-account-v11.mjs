const account = document.querySelector('.account-link');
if (account) {
  fetch('./account.php?action=session',{cache:'no-store'})
    .then(response=>response.ok ? response.json() : null)
    .then(session=>{
      if (session?.user) account.textContent='پنل کاربری و گزارش‌ها';
      if (session?.admin) {
        const stats=document.createElement('a');
        stats.href='./service-usage.html';
        stats.className='ghost';
        stats.target='_blank';stats.rel='noopener';
        stats.textContent='آمار سرویس‌ها';
        account.after(stats);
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
