import { bits, count } from './waf-proof.ts'

export function challengePage(seed: string) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Browser check · Abstract</title><style>
:root{color-scheme:light dark;font:16px/1.5 system-ui}body{min-height:100dvh;display:grid;place-items:center;margin:0}
main{max-width:28rem;padding:24px}h1{font-size:1.5rem;margin:0 0 8px}p{margin:0}button{font:inherit;margin-top:16px}
</style></head><body><main><h1>Checking your browser</h1><p role="status">Preparing your session…</p><noscript>Enable JavaScript to continue.</noscript><button hidden>Try again</button></main>
<script>
const retry=document.querySelector('button');retry.onclick=()=>location.reload();
const failed=()=>{document.querySelector('[role=status]').textContent='The check could not finish.';retry.hidden=false};
try {
 const worker=new Worker('/firewall/worker.js',{type:'module'});
 worker.onerror=()=>{worker.terminate();failed()};
 worker.onmessage=async({data:answers})=>{worker.terminate();try{
 const response=await fetch('/__waf/verify',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({seed:${JSON.stringify(seed)},answers})});
 if(response.ok)location.reload();else failed()
 }catch{failed()}};
 worker.postMessage({seed:${JSON.stringify(seed)},bits:${bits},count:${count}});
}catch{failed()}
</script></body></html>`
}
