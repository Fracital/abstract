/** The "checking your browser" interstitial, served once per visitor. */
export function challengePage(seed: string, difficulty: number): string {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Just a moment…</title>
<style>
*{box-sizing:border-box;margin:0}
html,body{height:100%;background:#0a0a0b;color:#f4f4f5;font-family:'Lexend',system-ui,sans-serif}
body{display:grid;place-items:center}
.card{display:flex;flex-direction:column;align-items:center;gap:18px;padding:36px 44px;border-radius:28px;background:#131316;animation:in .4s cubic-bezier(.22,1,.36,1)}
.ring{width:34px;height:34px;border-radius:50%;border:3px solid #26262c;border-top-color:#f4f4f5;animation:spin .8s linear infinite}
h1{font-size:17px;font-weight:500;letter-spacing:-.01em}
p{font-size:12.5px;color:#8a8a93;text-align:center;max-width:260px;line-height:1.5}
.ok .ring{animation:none;border-color:#f4f4f5}
@keyframes spin{to{transform:rotate(360deg)}}
@keyframes in{from{opacity:0;transform:translateY(8px) scale(.98)}to{opacity:1;transform:none}}
</style></head><body>
<div class="card" id="card"><div class="ring"></div><h1 id="t">Checking your browser</h1><p id="s">This only takes a moment and happens once.</p></div>
<script>
(async()=>{
  const seed=${JSON.stringify(seed)},diff=${difficulty};
  const t=document.getElementById('t'),s=document.getElementById('s');
  const fail=m=>{t.textContent='Verification failed';s.textContent=m;document.getElementById('card').classList.remove('ok')};
  try{
    const sig={
      wd:!!navigator.webdriver,
      lang:(navigator.languages||[]).length,
      ua:/HeadlessChrome|PhantomJS|Electron/i.test(navigator.userAgent),
      w:screen.width,h:screen.height,
      tz:Intl.DateTimeFormat().resolvedOptions().timeZone||'',
      gl:(()=>{try{const c=document.createElement('canvas');return !!(c.getContext('webgl')||c.getContext('2d'))}catch(e){return false}})()
    };
    const enc=new TextEncoder();
    const prefix='0'.repeat(diff);
    let n=0;
    for(;;n++){
      const buf=await crypto.subtle.digest('SHA-256',enc.encode(seed+':'+n));
      const hex=Array.from(new Uint8Array(buf),b=>b.toString(16).padStart(2,'0')).join('');
      if(hex.startsWith(prefix))break;
    }
    const r=await fetch('/__waf/verify',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({seed,nonce:n,sig})});
    if(!r.ok)return fail('Please reload and try again.');
    document.getElementById('card').classList.add('ok');t.textContent='Verified';s.textContent='Taking you in…';
    setTimeout(()=>location.replace(location.pathname+location.search),250);
  }catch(e){fail('Your browser could not complete the check.')}
})();
</script></body></html>`
}

export function blockedPage(reason: string): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Access denied</title>
<style>html,body{height:100%;margin:0;background:#0a0a0b;color:#f4f4f5;font-family:system-ui,sans-serif}body{display:grid;place-items:center}
.c{text-align:center;padding:32px 40px;border-radius:28px;background:#131316}h1{font-size:18px;font-weight:500;margin-bottom:8px}p{font-size:13px;color:#8a8a93}</style></head>
<body><div class="c"><h1>Access denied</h1><p>${reason}</p></div></body></html>`
}
