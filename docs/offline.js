'use strict';
(()=>{
 if(!window.isSecureContext||!('serviceWorker' in navigator))return;
 const button=document.querySelector('#offline-save'),status=document.querySelector('#offline-status'),savedStamp=document.querySelector('#offline-saved');
 const whenReady=navigator.serviceWorker.register('./offline-worker.js').then(()=>navigator.serviceWorker.ready);
 let saving=null,saved=null;
 const describe=data=>'端末に保存：'+new Date(data.at).toLocaleString('ja-JP',{year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit'});
 function showSaved(info){saved=info;savedStamp.hidden=false;savedStamp.textContent=info?describe(info):'端末に保存：未保存';savedStamp.title=info?info.recipes+'件・画像'+info.photos+'枚':'';}
 const statusReady=whenReady.then(reg=>new Promise(resolve=>{const channel=new MessageChannel();const timer=setTimeout(()=>{channel.port1.close();resolve(null);},4000);channel.port1.onmessage=e=>{clearTimeout(timer);channel.port1.close();resolve(e.data.info||null);};reg.active.postMessage({type:'STATUS'},[channel.port2]);})).then(info=>{showSaved(info);button.hidden=false;return info;}).catch(()=>null);
 function runSave(){if(!navigator.onLine){status.textContent='インターネットに接続してから保存してください。';return Promise.resolve(false);}
  button.disabled=true;status.textContent='オフライン用に保存中…';
  return new Promise(resolve=>{let channel,timer,finished=false;
   const finish=(ok,message)=>{if(finished)return;finished=true;clearTimeout(timer);channel?.port1.close();button.disabled=false;status.textContent=message;resolve(ok);};
   const timeout=()=>{clearTimeout(timer);timer=setTimeout(()=>finish(false,'保存が完了しませんでした。もう一度お試しください。'),30000);};timeout();
   whenReady.then(reg=>{if(finished)return;channel=new MessageChannel();channel.port1.onmessage=e=>{const msg=e.data;
     if(msg.state==='progress'){timeout();status.textContent='保存中… '+msg.done+' / '+msg.total;}
     else if(msg.state==='saved'){showSaved(msg);finish(true,'オフラインに保存しました。');}
     else if(msg.state==='busy')finish(false,'別の画面で保存しています。');
     else if(msg.state==='error')finish(false,'保存できませんでした。以前の保存はそのままです。');
    };reg.active.postMessage({type:'SAVE'},[channel.port2]);}).catch(()=>finish(false,'オフライン用に保存できませんでした。'));
  });
 }
 function startSave(){if(!saving)saving=runSave().finally(()=>{saving=null;});return saving;}
 button.addEventListener('click',startSave);
 window.nkOffline={async hasSnapshot(){await statusReady;return Boolean(saved);},async saveAfterSync(){if(saving)await saving;return startSave();}};
})();
