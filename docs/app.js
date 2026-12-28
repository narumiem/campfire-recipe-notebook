'use strict';
const app=document.querySelector('#app');
const offlineTools=document.querySelector('#offline-tools');
const syncButton=document.querySelector('#nav-sync');
const syncStatus=document.querySelector('#sync-status');
const baseURL=new URL('./',document.baseURI);
const localURL=name=>new URL(name,baseURL).href;
const photoName=/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,99}\.(?:png|jpe?g|webp|gif|avif|svg)$/i;
let recentPage=false;
const homeView=elView(),detailView=elView();
function elView(){const view=document.createElement('div');view.hidden=true;return view}
let homeData,detailData,detailId,homeScroll=0;

document.querySelector('#nav-top').addEventListener('click', () => {
 document.querySelector('.brand')?.focus({preventScroll:true});
 const reduce=window.matchMedia('(prefers-reduced-motion: reduce)').matches;
 window.scrollTo({top:0,behavior:reduce?'auto':'smooth'});
});
const el=(tag,cls,value)=>{const node=document.createElement(tag);if(cls)node.className=cls;if(value)node.textContent=value;return node};
const add=(parent,tag,cls,value)=>parent.appendChild(el(tag,cls,value));
const link=(href,cls,label)=>{const a=el('a',cls,label);a.href=href;return a};
function image(id,alt,cls,{loading='lazy',onFailure}={}){
 const im=el('img',cls);
 if(!photoName.test(id)){onFailure?.();return im;}
 const src=localURL('photos/'+id);
 let retried=false;
 im.alt=alt;im.loading=loading;
 im.addEventListener('error',()=>{
  if(!retried){
   retried=true;
   setTimeout(()=>{if(im.isConnected)im.src=src+'?retry=1'},350+Math.round(Math.random()*250));
   return;
  }
  im.remove();
  onFailure?.();
 });
 im.src=src;
 return im;
}
function panel(name){const p=el('section','panel');add(p,'h2','',name);return p}
const normalize=s=>String(s).normalize('NFKC').toLocaleLowerCase('ja').replace(/[ァ-ヶ]/g,c=>String.fromCharCode(c.charCodeAt(0)-0x60));
function recipeDate(value) {
 if (typeof value !== 'string') return '';
 const m = value.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:$|T)/);
 return m ? m[1] + '年' + Number(m[2]) + '月' + Number(m[3]) + '日' : value;
}
function memoDates(value) {
 const valid = (y,m,d) => {
  const date = new Date(Date.UTC(y,m-1,d));
  return date.getUTCFullYear()===y && date.getUTCMonth()===m-1 && date.getUTCDate()===d;
 };
 const full = (original,prefix,y,m,d) => valid(+y,+m,+d) ? prefix+y+'年'+Number(m)+'月'+Number(d)+'日' : original;
 const short = (original,prefix,m,d) => valid(2000,+m,+d) ? prefix+Number(m)+'月'+Number(d)+'日' : original;
 if (typeof value !== 'string') return value;
 return value
  .replace(/(^|[^\d/／.-])(\d{4})([-/.／])(\d{1,2})\3(\d{1,2})(?!\d|[-/.／]\d)/g,(s,p,y,sep,m,d)=>full(s,p,y,m,d))
  .replace(/(^|[^\d])(\d{4})年(\d{1,2})月(\d{1,2})日/g,full)
  .replace(/(前日|翌日|当日)(\d{1,2})[\/／](\d{1,2})(?=に|の)/g,short)
  .replace(/(^|[^\d/／])(\d{1,2})[\/／]([12]\d|3[01])(?=の(?:仕込み|調理|撮影|記録)|に(?:仕込|調理|作))/g,short);
}
let data;
function thumbnail(container, id) {
 const placeholder = () => {
  const im = el('img'); im.src = localURL('no-image.svg?v=1'); im.alt = '写真なし'; im.loading = 'lazy';
  im.addEventListener('error', () => container.replaceChildren('NO IMAGE'), {once:true});
  container.replaceChildren(im);
 };
 if (!id) { placeholder(); return; }
 container.append(image(id, '', '', {onFailure:placeholder}));
}
// On touch browsers, tapping non-focusable page content may leave the search focused.
function dismissSearchOnOutsideTap(doc) {
 let tap = null;
 const opts = {capture:true, passive:true};
 const outside = (input, target) => !input.parentElement.contains(target)
  && !target.closest?.('label[for="recipe-search"]');
 doc.addEventListener('pointerdown', e => {
  tap = null;
  const input = doc.activeElement;
  if (e.pointerType !== 'touch' || !e.isPrimary || input?.id !== 'recipe-search' || !outside(input, e.target)) return;
  tap = {id:e.pointerId, x:e.clientX, y:e.clientY, input};
 }, opts);
 const moved = e => tap && tap.id === e.pointerId && Math.hypot(e.clientX-tap.x, e.clientY-tap.y) > 10;
 doc.addEventListener('pointermove', e => { if (moved(e)) tap = null; }, opts);
 doc.addEventListener('pointercancel', e => { if (tap?.id === e.pointerId) tap = null; }, opts);
 doc.addEventListener('pointerup', e => {
  if (!tap || tap.id !== e.pointerId) return;
  const {input} = tap;
  const isTap = !moved(e);
  tap = null;
  if (isTap && doc.activeElement === input && outside(input, e.target)) input.blur();
 }, opts);
}
dismissSearchOnOutsideTap(document);
const searchHistoryKey = 'recipe-notebook-searches-v1:'+baseURL.pathname;
function readSearchHistory() {
 try {
  const saved = JSON.parse(localStorage.getItem(searchHistoryKey) || '[]');
  return Array.isArray(saved) ? saved.filter(x => typeof x === 'string' && x.trim()).slice(0,8) : [];
 } catch { return []; }
}
function writeSearchHistory(list) {
 try { localStorage.setItem(searchHistoryKey, JSON.stringify(list)); } catch {}
}
function addSearchHistory(list, raw) {
 const term = raw.trim().replace(/\s+/g,' ').slice(0,100);
 if (!term) return list;
 return [term, ...list.filter(item => normalize(item) !== normalize(term))].slice(0,8);
}
const recentRecipeKey = 'recipe-notebook-recent-v1:'+baseURL.pathname;
const recentRecipeLimit = 8;
function readRecentRecipes() {
 try {
  const saved=JSON.parse(localStorage.getItem(recentRecipeKey) || '[]');
  if (!Array.isArray(saved)) return [];
  const known=new Set(data.recipes.map(r=>r.id));
  return [...new Set(saved.filter(id=>typeof id==='string' && known.has(id)))].slice(0,recentRecipeLimit);
 } catch { return []; }
}
function rememberRecipe(id) {
 try {
  const next=[id,...readRecentRecipes().filter(saved=>saved!==id)].slice(0,recentRecipeLimit);
  localStorage.setItem(recentRecipeKey,JSON.stringify(next));
 } catch {}
}
function recentRecipes(){
 const lead=add(app,'section','intro');add(lead,'p','eyebrow','RECIPE BOOK');add(lead,'h1','','最近見たレシピ');
 const ids=readRecentRecipes();
 if(!ids.length){
  add(lead,'p','muted','開いたレシピがここに表示されます。');
  lead.append(link('#','back','レシピ一覧へ'));
  return;
 }
 const list=add(app,'ul','recent-recipe-list');
 const recipes=new Map(data.recipes.map(r=>[r.id,r]));
 for(const id of ids){
  const recipe=recipes.get(id);
  const row=add(list,'li').appendChild(link('#'+id,'recent-recipe-link',''));
  const pic=add(row,'div','thumb recent-recipe-thumb');thumbnail(pic,recipe.photos?.[0]);
  add(row,'span','recent-recipe-title',recipe.title);
 }
 const erase=add(app,'button','search-history-erase recent-erase','閲覧履歴を消す');
 erase.type='button';
 erase.addEventListener('click',()=>{
  try { localStorage.removeItem(recentRecipeKey); } catch { return; }
  draw();app.querySelector('a')?.focus({preventScroll:true});
 });
}
function index(query=''){
 const lead=add(homeView,'section','intro');add(lead,'p','eyebrow','RECIPE BOOK');add(lead,'h1','','レシピ帖');add(lead,'p','muted','いつものごはんも、外で作る一皿も。');
 const label=add(lead,'label','','レシピを探す');label.htmlFor='recipe-search';
 const form=add(lead,'form','search-form');form.setAttribute('role','search');
 const field=add(form,'div','search-field');const input=add(field,'input','search');
 input.id='recipe-search';input.type='search';input.placeholder='料理名や食材';input.enterKeyHint='search';input.autocomplete='off';input.value=query;
 const clear=add(field,'button','search-clear','×');clear.type='button';
 clear.setAttribute('aria-label','検索をクリア');clear.hidden=true;
 const history=add(lead,'details','search-history');
 add(history,'summary','','最近の検索');
 const terms=add(history,'div','search-history-terms');
 const erase=add(history,'button','search-history-erase','履歴を消す');
 erase.type='button';
 let entries=readSearchHistory();
 const showHistory=()=>{
  terms.replaceChildren();
  history.hidden=!entries.length;
  if (!entries.length) history.open=false;
  for(const term of entries) {
   const pick=add(terms,'button','search-history-term',term);pick.type='button';
   pick.addEventListener('click',()=>{
    input.value=term;render();remember();history.open=false;
   });
  }
 };
 const remember=()=>{
  const updated=addSearchHistory(entries,input.value);
  if (updated===entries) return;
  entries=updated;writeSearchHistory(entries);showHistory();
 };
 erase.addEventListener('click',()=>{entries=[];writeSearchHistory(entries);showHistory();input.focus({preventScroll:true})});

 const count=add(homeView,'p','count muted');count.setAttribute('aria-live','polite');const grid=add(homeView,'div','grid');
 const render=()=>{clear.hidden=input.value.length===0;const q=normalize(input.value).trim().split(/\s+/).filter(Boolean);const visible=data.recipes.filter(r=>q.every(term=>normalize(r.title+' '+r.materials).includes(term)));count.textContent=visible.length+' 件';grid.replaceChildren();if(!visible.length){add(grid,'p','','該当するレシピはありません。');return}
 for(const r of visible){const card=grid.appendChild(link('#'+r.id,'tile',''));card.addEventListener('click',remember);const pic=add(card,'div','thumb');thumbnail(pic,r.photos?.[0]);const body=add(card,'div','tile-body');add(body,'h2','',r.title);add(body,'span','muted',recipeDate(r.date))}};
 form.addEventListener('submit',e=>{e.preventDefault();remember();input.blur();render()});
 input.addEventListener('input',render);
 clear.addEventListener('click',()=>{input.value='';input.focus({preventScroll:true});render()});
 if(offlineTools){lead.append(offlineTools);offlineTools.hidden=false}
 render();showHistory();
}
function openPhoto(id, alt) {
 const dialog = add(document.body, 'dialog', 'photo-viewer');
 dialog.setAttribute('aria-label', alt);
 const close = add(dialog, 'button', 'photo-close', '×');
 close.type = 'button';
 close.setAttribute('aria-label', '写真を閉じる');
 close.autofocus = true;
 close.addEventListener('click', () => dialog.close());
 const full = image(id, alt, 'photo-full', {loading:'eager', onFailure:()=>add(dialog, 'p', '', '写真を読み込めませんでした。')});
 dialog.append(full);
 dialog.addEventListener('click', e => { if (e.target === dialog) dialog.close(); });
 dialog.addEventListener('close', () => dialog.remove(), {once:true});
 dialog.showModal();
}
function zoomablePhoto(parent, id, alt, onError) {
 const button = add(parent, 'button', 'photo-open');
 button.type = 'button';
 button.setAttribute('aria-label', alt + 'を全体表示');
 const im = image(id, '', '', {onFailure:()=>{button.remove();onError()}});
 im.draggable = false;
 button.append(im);
 let start, moved = false;
 button.addEventListener('pointerdown', e => { start = [e.clientX, e.clientY]; moved = false; });
 const track = e => {
  if (start && Math.hypot(e.clientX - start[0], e.clientY - start[1]) > 9) moved = true;
 };
 button.addEventListener('pointermove', track);
 button.addEventListener('pointerup', e => { track(e); start = null; });
 button.addEventListener('pointercancel', () => { moved = true; start = null; });
 button.addEventListener('click', e => { if (!moved || e.detail === 0) openPhoto(id, alt); });
}
function recipePhotos(parent, recipe) {
 const photos = recipe.photos || [];
 if (!photos.length) return;
 const alt = recipe.title + 'の写真';
 if (photos.length === 1) {
  const cover = add(parent, 'div', 'cover');
  zoomablePhoto(cover, photos[0], alt, () => cover.remove());
  return;
 }
 const gallery = add(parent, 'section', 'cover gallery');
 gallery.setAttribute('aria-label', 'レシピ写真');
 const rail = add(gallery, 'div', 'photo-rail');
 rail.tabIndex = 0;
 rail.setAttribute('role', 'group');
 rail.setAttribute('aria-label', '左右にスクロールして写真を切り替え');
 photos.forEach((id, i) => {
  const slide = add(rail, 'div', 'photo-slide');
  zoomablePhoto(slide, id, alt + ' ' + (i + 1), () => add(slide, 'span', 'muted', '写真を読み込めませんでした。'));
 });
 const controls = add(gallery, 'div', 'photo-dots');
 controls.setAttribute('role', 'group');
 controls.setAttribute('aria-label', '表示する写真');
 const dots = photos.map((_, i) => {
  const dot = add(controls, 'button', 'photo-dot');
  dot.type = 'button';
  dot.setAttribute('aria-label', (i + 1) + '枚目の写真を表示');
  dot.addEventListener('click', () => go(i));
  return dot;
 });
 let current = 0;
 const update = () => dots.forEach((dot, i) => dot.setAttribute('aria-current', i === current ? 'true' : 'false'));
 const active = () => Math.max(0, Math.min(photos.length - 1, Math.round(rail.scrollLeft / (rail.clientWidth || 1))));
 const go = (index) => {
  current = Math.max(0, Math.min(photos.length - 1, index));
  rail.scrollTo({left: current * rail.clientWidth, behavior: 'auto'});
  update();
 };
 rail.addEventListener('scroll', () => {
  const index = active();
  if (index !== current) { current = index; update(); }
 }, {passive:true});
 rail.addEventListener('keydown', e => {
  if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
  e.preventDefault();
  go(active() + (e.key === 'ArrowRight' ? 1 : -1));
 });
 update();
}
// Ingredients are stored as lines of text. Split only at plausible
// quantities, leaving group labels, cooking notes, and name qualifiers intact.
const amountStart=/^(?:[0-9０-９½⅓⅔¼¾⅛⅜⅝⅞]|(?:大|小)さじ|適量|少々|たっぷり|お好み|好み|(?:ごく)?少量|約[0-9０-９]|合計[0-9０-９]|[ひ一ふ二][とた]?つまみ|[ひ一]とかけ|[身葉][0-9０-９]|半カット|仕上げに|味見して|まず(?:大|小)さじ|必要な場合|鍋に深さ|(?:調味料|みりん).+と?合わせて)/u;
function splitIngredient(line){
 const opens='（(【［[「『〈《';
 const closes='）)】］]」』〉》';
 let depth=0;
 for(let i=0;i<line.length;i++){
  const ch=line[i];
  if(opens.includes(ch)){depth++;continue}
  if(closes.includes(ch)){depth=Math.max(0,depth-1);continue}
  if(depth||!i)continue;
  if(/\s/u.test(ch)){
   let end=i+1;while(end<line.length&&/\s/u.test(line[end]))end++;
   const amount=line.slice(end);
   if(line.slice(0,i).trim()&&amountStart.test(amount))return [line.slice(0,i).trimEnd(),amount];
   i=end-1;continue;
  }
  // Tight formatting after a parenthesized ingredient name, e.g. パスタ（乾麺）70g.
  if(closes.includes(line[i-1])&&(/^[0-9０-９]/u.test(ch)||/^(?:大|小)さじ/u.test(line.slice(i)))){
   return [line.slice(0,i),line.slice(i)];
  }
 }
 return [line,''];
}
function renderIngredients(panel, text){
 const lines=String(text||'').split(/\r?\n/u).map(line=>line.trim()).filter(Boolean);
 if(!lines.length){add(panel,'p','lines','材料の記載なし');return}
 const list=add(panel,'ul','ingredient-list');
 list.setAttribute('role','list');
 for(const line of lines){
  if(/^(?:※|注[:：])/u.test(line)){add(list,'li','ingredient-note',line);continue}
  if(/^【.*】$|[:：]$|^約?[0-9０-９]+[個人食]分$/u.test(line)){
   add(list,'li','ingredient-heading',line);continue;
  }
  const [name,amount]=splitIngredient(line);
  const row=add(list,'li','ingredient-row');
  add(row,'span','ingredient-name',name);
  if(amount)add(row,'span','ingredient-amount',amount);
 }
}
function detail(r){
 detailView.append(link('#','back','← レシピ一覧'));const lead=add(detailView,'section','lead');add(lead,'p','eyebrow','CAMPFIRE RECIPE NOTEBOOK');add(lead,'h1','',r.title);add(lead,'p','muted',recipeDate(r.date));
 recipePhotos(detailView, r);
 const cols=add(detailView,'div','details');const materials=cols.appendChild(panel('材料'));renderIngredients(materials,r.materials);
 const method=cols.appendChild(panel('作り方'));if(r.steps?.length){const list=add(method,'ol','steps');r.steps.forEach((s,i)=>{const li=add(list,'li');add(li,'span','badge','STEP '+(s.n<99999?s.n:i+1));add(li,'p','lines',s.text);for(const id of s.photos||[])li.append(image(id,'手順写真','step-img'))});if(r.method){const extra=add(method,'details');add(extra,'summary','','作り方メモ');add(extra,'p','lines',memoDates(r.method))}}else add(method,'p','lines',memoDates(r.method)||'作り方の記載なし');
 if(r.note){const note=detailView.appendChild(panel('調理メモ'));note.classList.add('note');add(note,'p','lines',memoDates(r.note))}
}
function draw(query=null,scroll=true){
 recentPage=location.hash==='#recent';
 for(const id of ['nav-home','nav-recent'])document.querySelector('#'+id).removeAttribute('aria-current');
 document.querySelector(recentPage?'#nav-recent':'#nav-home').setAttribute('aria-current',recentPage?'page':'location');
 const recipe=recentPage?null:data.recipes.find(r=>'#'+r.id===location.hash);
 document.title=recentPage?'最近見たレシピ | 焚き火レシピ帖':recipe?recipe.title+' | 焚き火レシピ帖':'焚き火レシピ帖';
 if(recentPage){
  app.replaceChildren();
  recentRecipes();
  if(scroll)window.scrollTo(0,0);
  return;
 }
 if(!homeView.isConnected)app.replaceChildren(homeView,detailView);
 if(recipe){
  if(!homeView.hidden){
   homeScroll=window.scrollY;
   if(homeView.contains(document.activeElement))document.activeElement.blur();
  }
  if(detailData!==data||detailId!==recipe.id){
   detailView.replaceChildren();
   detail(recipe);
   detailData=data;detailId=recipe.id;
  }
  homeView.hidden=true;detailView.hidden=false;
  rememberRecipe(recipe.id);
  if(scroll)window.scrollTo(0,0);
  return;
 }
 if(homeData!==data){
  const search=query??homeView.querySelector('#recipe-search')?.value??'';
  homeView.replaceChildren();
  index(search);
  homeData=data;
 }
 detailView.hidden=true;homeView.hidden=false;
 if(scroll)window.scrollTo(0,homeScroll);
}
function setData(result){
 const dateKey=r=>typeof r.date==='string'&&/^\d{4}-\d{2}-\d{2}/.test(r.date)?r.date.slice(0,10):'';
 data={...result,recipes:[...result.recipes].sort((a,b)=>dateKey(b).localeCompare(dateKey(a)))};
 window.nkLiveRecipes=!result.offline;
 if(window.nkLiveRecipes)window.dispatchEvent(new Event('nk-live-recipes'));
 const stamp=document.querySelector('#stamp');
 if(stamp){
  const date=new Date(result.synced).toLocaleString('ja-JP',{year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit'});
  stamp.textContent=(result.offline?'保存分の取得：':'データ取得：')+date;
 }
}
async function loadRecipes(){
 const res=await fetch(localURL('recipes.json'),{cache:'no-cache'});
 if(!res.ok)throw Error('load');
 const result=await res.json();
 if(!result || !Array.isArray(result.recipes) || !result.recipes.every(r=>r && typeof r.title==='string' && /^[a-zA-Z0-9_-]{1,100}$/.test(r.id) && r.id!=='recent' && Array.isArray(r.photos) && r.photos.every(id=>photoName.test(id)) && Array.isArray(r.steps) && r.steps.every(s=>s && typeof s.text==='string' && Array.isArray(s.photos) && s.photos.every(id=>photoName.test(id)))))throw Error('invalid recipe data');
 result.offline=res.headers.get('X-NK-Offline')==='1'||!navigator.onLine;
 return result;
}
let statusTimer;
function showSync(message,temporary=false){
 clearTimeout(statusTimer);
 syncStatus.textContent=message;
 if(temporary)statusTimer=setTimeout(()=>{syncStatus.textContent=''},5500);
}
syncButton.addEventListener('click',async()=>{
 if(syncButton.disabled)return;
 if(!navigator.onLine){showSync('インターネットに接続してから更新してください。');return;}
 syncButton.disabled=true;syncButton.setAttribute('aria-busy','true');showSync('レシピデータを更新中…');
 try{
  const fresh=await loadRecipes();if(fresh.offline)throw Error('offline');
  const query=homeView.querySelector('#recipe-search')?.value||'';
  setData(fresh);draw(query,false);
  if(await window.nkOffline?.hasSnapshot()){
   showSync('レシピを更新しました。オフライン用にも保存中…');
   const saved=await window.nkOffline.saveAfterSync();
   showSync(saved?'レシピとオフライン保存を更新しました。':'レシピを更新しました。オフライン保存は以前のままです。',true);
  }else showSync('レシピを更新しました。',true);
 }catch{showSync('更新できませんでした。前回のデータを表示しています。',true)}
 finally{syncButton.disabled=false;syncButton.removeAttribute('aria-busy')}
});
loadRecipes().then(result=>{setData(result);addEventListener('hashchange',()=>draw());draw()}).catch(()=>{app.replaceChildren();add(app,'p','','レシピを読み込めませんでした。接続やデータを確認してください。')});
