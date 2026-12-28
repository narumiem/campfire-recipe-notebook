'use strict';
const $=id=>document.getElementById(id);
const csrf=document.querySelector('meta[name=csrf]').content;
let recipes=[],id='',photos=[],steps=[],dirty=false,loading=false;
const node=(tag,value)=>{const n=document.createElement(tag);if(value)n.textContent=value;return n};
function status(text,error=false){$('status').textContent=text;$('status').classList.toggle('error',error)}
function button(label,fn){const b=node('button',label);b.type='button';b.addEventListener('click',fn);return b}
function readImage(file){
 return new Promise((resolve,reject)=>{if(file.size>16*1024*1024){reject(Error('写真は1枚16MB以内です'));return}const r=new FileReader();r.onload=()=>resolve({data:String(r.result).split(',')[1],preview:r.result});r.onerror=()=>reject(Error('写真の読み込みに失敗しました'));r.readAsDataURL(file)});
}
function photoPicker(parent,items){
 parent.replaceChildren();const list=node('div');list.className='photos';parent.append(list);
 for(const [i,p] of items.entries()){
  const tile=node('div');tile.className='pic';const img=node('img');img.alt='写真 '+(i+1);img.src=typeof p==='string'?'/photos/'+p:p.preview;tile.append(img,button('写真を外す',()=>{items.splice(i,1);dirty=true;photoPicker(parent,items)}));list.append(tile)
 }
 const pick=node('input');pick.type='file';pick.multiple=true;pick.accept='image/jpeg,image/png,image/webp,image/gif,image/avif';pick.setAttribute('aria-label','写真を追加');
 pick.addEventListener('change',async()=>{try{const images=await Promise.all([...pick.files].map(readImage));if(items.length+images.length>24)throw Error('写真は1項目24枚以内です');items.push(...images);dirty=true;photoPicker(parent,items)}catch(e){status(e.message,true)}});
 parent.append(pick);
}
function renderSteps(){
 $('steps').replaceChildren();
 steps.forEach((step,i)=>{
  const row=node('div');row.className='step';
  const h=node('strong','手順 '+(i+1));const txt=node('textarea');txt.value=step.text;txt.setAttribute('aria-label','手順 '+(i+1));txt.addEventListener('input',()=>{step.text=txt.value;dirty=true});
  const box=node('div');row.append(h,txt,box);photoPicker(box,step.photos);
  if(i>0)row.append(button('↑',()=>{[steps[i-1],steps[i]]=[steps[i],steps[i-1]];dirty=true;renderSteps()}));
  if(i<steps.length-1)row.append(button('↓',()=>{[steps[i+1],steps[i]]=[steps[i],steps[i+1]];dirty=true;renderSteps()}));
  row.append(button('手順を削除',()=>{if(step.text||step.photos.length){if(!confirm('この手順を削除しますか？'))return}steps.splice(i,1);dirty=true;renderSteps()}));$('steps').append(row);
 });
}
function edit(next){
 const r=recipes.find(x=>x.id===next)||{};
 id=r.id||'';$('pick').value=id;for(const field of ['title','date','materials','note'])$(field).value=r[field]||'';
 photos=[...(r.photos||[])];steps=(r.steps||[]).map(s=>({text:s.text,photos:[...s.photos]}));
 if(!steps.length&&r.method){steps=r.method.split('\n').filter(Boolean).map(text=>({text:text.replace(/^\d+\.\s*/,''),photos:[]}))}
 photoPicker($('photos'),photos);renderSteps();$('delete').hidden=!id;dirty=false;status('');
}
async function load(next=''){
 const r=await fetch('/recipes.json',{cache:'no-store'});if(!r.ok)throw Error('読み込みに失敗しました');
 recipes=(await r.json()).recipes;
 $('pick').replaceChildren(new Option('新しいレシピ',''),...recipes.map(r=>new Option(r.title,r.id)));edit(next);
}
function choose(next){if(dirty&&!confirm('未保存の変更を破棄しますか？')){$('pick').value=id;return}edit(next)}
$('pick').addEventListener('change',()=>choose($('pick').value));$('new').addEventListener('click',()=>choose(''));
for(const field of ['title','date','materials','note'])$(field).addEventListener('input',()=>{dirty=true});
$('add-step').addEventListener('click',()=>{steps.push({text:'',photos:[]});dirty=true;renderSteps()});
window.addEventListener('beforeunload',e=>{if(dirty){e.preventDefault();e.returnValue=''}});
async function post(path,body){const r=await fetch(path,{method:'POST',headers:{'Content-Type':'application/json','X-Recipe-CSRF':csrf},body:JSON.stringify(body)});const result=await r.json();if(!r.ok||!result.ok)throw Error(result.error||'保存できませんでした');return result}
function payloadPhotos(items){return items.map(p=>typeof p==='string'?p:{data:p.data})}
$('form').addEventListener('submit',async e=>{e.preventDefault();if(loading)return;loading=true;status('保存中…');try{
 const clean=steps.filter(s=>s.text.trim()||s.photos.length);
 const result=await post('/api/save',{id,title:$('title').value,date:$('date').value,materials:$('materials').value,note:$('note').value,
 method:clean.map((s,i)=>(i+1)+'. '+s.text).join('\n'),photos:payloadPhotos(photos),steps:clean.map((s,i)=>({n:i+1,text:s.text,photos:payloadPhotos(s.photos)}))});
 await load(result.id);status('保存しました！');
 }catch(e){status(e.message,true)}finally{loading=false}});
$('delete').addEventListener('click',async()=>{if(loading||!id||!confirm('このレシピを削除しますか？'))return;loading=true;try{await post('/api/delete',{id});await load();status('削除しました')}catch(e){status(e.message,true)}finally{loading=false}});
load().catch(e=>status(e.message,true));
