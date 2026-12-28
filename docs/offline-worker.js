'use strict';
const base=new URL(self.registration.scope);
const url=name=>new URL(name,base).href;
const prefix='recipe-notebook-v1-'+encodeURIComponent(base.pathname)+'-';
const metaName=prefix+'meta',pointer=url('.offline-snapshot');
const shell=['','index.html','style.css','app.js','offline.js','manifest.webmanifest','favicon.svg','favicon.ico','favicon-32.png','no-image.svg','apple-touch-icon.png','apple-touch-icon-120.png','pwa-192.png','pwa-512.png'];
const photoName=/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,99}\.(?:png|jpe?g|webp|gif|avif|svg)$/i;
let saving=false;
self.addEventListener('install',e=>e.waitUntil(self.skipWaiting()));
self.addEventListener('activate',e=>e.waitUntil(self.clients.claim()));
async function snapshot(){const res=await (await caches.open(metaName)).match(pointer);return res?res.json():null;}
async function savePointer(state){await (await caches.open(metaName)).put(pointer,new Response(JSON.stringify(state),{headers:{'Content-Type':'application/json'}}));}
async function download(path,ms=15000){
 const abort=new AbortController();const timer=setTimeout(()=>abort.abort(),ms);
 try{const res=await fetch(url(path),{cache:'no-store',signal:abort.signal,redirect:'error'});if(!res.ok)throw Error('download');
  const type=res.headers.get('Content-Type')||'';if(path.startsWith('photos/')&&!type.startsWith('image/'))throw Error('photo');
  if(path==='recipes.json'&&!/json/i.test(type))throw Error('recipes');
  const headers=new Headers(res.headers);headers.delete('Content-Encoding');headers.delete('Content-Length');
  return new Response(await res.arrayBuffer(),{headers});
 }finally{clearTimeout(timer)}
}
async function save(port){
 if(saving){port.postMessage({state:'busy'});return;}
 saving=true;const name=prefix+'snapshot-'+Date.now()+'-'+Math.random().toString(36).slice(2);let committed=false;
 try{
  const old=await snapshot();const data=await download('recipes.json');const parsed=await data.clone().json();
  if(!Array.isArray(parsed.recipes))throw Error('recipes');
  const photos=new Set();for(const recipe of parsed.recipes){for(const row of [recipe,...(recipe.steps||[])])for(const id of row.photos||[]){if(!photoName.test(id))throw Error('photo name');photos.add('photos/'+id);}}
  const cache=await caches.open(name);await cache.put(url('recipes.json'),data);
  const paths=[...shell,...photos];let next=0,done=0;port.postMessage({state:'progress',done,total:paths.length});
  const tasks=await Promise.allSettled(Array.from({length:4},async()=>{for(let i=next++;i<paths.length;i=next++){const key=paths[i];await cache.put(url(key),await download(key,20000));port.postMessage({state:'progress',done:++done,total:paths.length});}}));
  if(tasks.some(r=>r.status==='rejected'))throw Error('incomplete');
  const state={name,at:new Date().toISOString(),recipes:parsed.recipes.length,photos:photos.size};
  await savePointer(state);committed=true;port.postMessage({state:'saved',...state});if(old&&old.name!==name)await caches.delete(old.name).catch(()=>{});
 }catch{if(!committed){await caches.delete(name).catch(()=>{});port.postMessage({state:'error'});}}
 finally{saving=false;}
}
self.addEventListener('message',e=>{const port=e.ports[0];if(!port)return;if(e.data?.type==='SAVE')e.waitUntil(save(port));if(e.data?.type==='STATUS')e.waitUntil(snapshot().then(info=>port.postMessage({state:'status',info}),()=>port.postMessage({state:'status',info:null})));});
async function respond(request,path){
 let cached;try{const info=await snapshot();if(info)cached=await (await caches.open(info.name)).match(url(path));}catch{}
 const fallback=async()=>{if(path!=='recipes.json')return cached;const h=new Headers(cached.headers);h.set('X-NK-Offline','1');return new Response(await cached.arrayBuffer(),{headers:h});};
 if(cached&&self.navigator?.onLine===false)return fallback();
 if(!cached)return fetch(request);
 // A saved snapshot remains available if online refresh fails; never mix partial saves.
 const ac=new AbortController();const timer=setTimeout(()=>ac.abort(),2500);
 try{const res=await fetch(request,{signal:ac.signal});if(!res.ok)return fallback();return res;}catch{return fallback();}finally{clearTimeout(timer);}
}
self.addEventListener('fetch',e=>{const req=e.request,u=new URL(req.url);if(req.method!=='GET'||u.origin!==base.origin||!u.pathname.startsWith(base.pathname))return;const path=u.pathname.slice(base.pathname.length);
 if(shell.includes(path)||path==='recipes.json'||(path.startsWith('photos/')&&photoName.test(path.slice(7))))e.respondWith(respond(req,path));
});
