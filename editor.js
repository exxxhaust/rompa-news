import {normalize,normalizeImage,imagePath,checkLink,connect,prepareImage,IMAGE_SIZES,buildPlan,makeExportZip} from "./editor-data.js";

const $=id=>document.getElementById(id);
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const copy=value=>JSON.parse(JSON.stringify(value));
const blankCard=()=>({tag:"",title:"",text:"",image:"",url:"",details:""});
const sampleHero={tag:"Новости проекта",title:"Добро пожаловать!",subtitle:"Выбери персонажа, исследуй мир и раскрывай тайны с другими игроками."};
const sampleCards=[
 {tag:"Обновление",title:"Материалы дела",text:"Новая библиотека улик и доска расследования.",details:"Новая библиотека улик и личная доска расследования помогают собирать материалы дела. Сохраняй находки после осмотра, связывай их с подозреваемыми и предъявляй нужные цепочки на суде.",image:"",url:""},
 {tag:"Персонажи",title:"Образы персонажей",text:"Плавный выбор скинов и обновлённая орбита.",details:"В выборе образа персонажа появилась обновлённая орбита. Можно просматривать доступные скины и плавно перемещать выбранный образ вперёд.",image:"",url:""},
 {tag:"Суд",title:"Судебное разбирательство",text:"Обновлённое оформление суда и голосования.",details:"Обновлено оформление интерфейса суда и голосования. Материалы дела можно открывать во время разбирательства и предъявлять выбранные цепочки улик.",image:"",url:""}
];
const fallbackArt=new Map(sampleCards.map((item,i)=>[item.title,["assets/news_materials.png","assets/news_characters.png","assets/news_court.png"][i]]));
const approvedText=new Map(sampleCards.map((item,i)=>[item.title,["Новая библиотека улик\nи доска расследования.","Плавный выбор скинов\nи обновлённая орбита.","Обновлённое оформление\nсуда и голосования."][i]]));
const state={unlocked:false,baseRaw:null,menu:"home",selection:"card-0",data:null,baseData:null,baseHead:null,session:null,pending:new Map(),urls:new Map(),savedFingerprint:null,storedDraft:null,busy:false,conflict:false,offline:false};
const labels={background:"Фон меню",hero:"Приветствие","card-0":"Карточка 1","card-1":"Карточка 2","card-2":"Карточка 3"};
const menuLabel=()=>state.menu==="home"?"Главное меню":"ESC-меню";
const currentIndex=()=>state.selection.startsWith("card-")?Number(state.selection.slice(5)):-1;
const selectedCard=()=>currentIndex()>=0;
const fingerprint=()=>state.data?JSON.stringify([state.data,[...state.pending.keys()].sort()]):"";
const isDirty=()=>!!state.data&&(!same(state.data,state.baseData)||state.pending.size>0);
const isSaved=()=>state.savedFingerprint===fingerprint();
const hasAccess=()=>state.unlocked&&state.session?.canPublish===true;
function gate(){
 const active=hasAccess(),shell=$("editor-shell");
 shell.hidden=!active;shell.inert=!active;$("access-screen").hidden=active;
 $("topbar").dataset.locked=String(!active);$("connect-open").hidden=!active;$("publish").hidden=!active;
}
function notice(el,message="",kind=""){
 el.hidden=!message;el.textContent=message;el.classList.toggle("error",kind==="error");el.classList.toggle("ok",kind==="ok");
}
function status(message,kind=""){notice($("status-message"),message,kind)}
function publication(){
 gate();
 const access=hasAccess();
 let label="Опубликованная версия",cls="clean";
 if(!state.data){label="Загружаем меню…";cls=""}
 else if(state.conflict){label="Есть новые изменения на GitHub";cls="conflict"}
 else if(isDirty()){label=isSaved()?"Черновик сохранён":"Есть несохранённые изменения";cls=isSaved()?"saved":"dirty"}
 else if(state.offline){label="Локальная копия";cls=""}
 const el=$("publication-state");el.className="publish-state "+cls;el.querySelector("span:last-child").textContent=label;
 $("conflict-actions").hidden=!state.conflict;
 $("connect-open").classList.toggle("connected",access);
 $("connect-label").textContent=access?"GitHub подключён":"Доступ GitHub";
 $("disconnect").hidden=!access;
 $("connect-token").disabled=access||state.busy;
 $("connect-confirm").hidden=access;
 $("publish").disabled=!access||!state.data||state.busy||state.conflict;
 $("save-draft").disabled=!access||!state.data||state.busy;
 $("export-draft").disabled=!access||!state.data||state.busy;
 $("unlock-open").disabled=state.busy;
}
function setBusy(on){state.busy=on;publication();$("connect-confirm").disabled=on;$("connect-open").disabled=on;$("disconnect").disabled=on;$("apply-template").disabled=on;for(const e of document.querySelectorAll("#edit-form input,#edit-form textarea,#edit-form button,.screen-tab,.element"))e.disabled=on;}
function getItem(data=state.data,menu=state.menu,selection=state.selection){
 if(!data)return blankCard();
 const part=data[menu];
 if(selection==="background")return {image:part.background||""};
 if(selection==="hero")return part.hero;
 return part.news[Number(selection.slice(5))]||blankCard();
}
function editItem(menu=state.menu,selection=state.selection){
 const part=state.data[menu];
 if(selection==="hero")return part.hero;
 const index=Number(selection.slice(5));
 while(part.news.length<=index)part.news.push(blankCard());
 return part.news[index];
}
function referencedImages(data){
 const refs=new Set();if(!data)return refs;
 for(const menu of ["home","esc"]){
   if(menu==="home"){const path=imagePath(data.home.background);if(path)refs.add(path)}
   for(const item of [data[menu].hero,...data[menu].news]){const path=imagePath(item?.image);if(path)refs.add(path)}
 }
 return refs;
}
function pruneUnused(){
 const refs=referencedImages(state.data);
 for(const [key,url] of state.urls)if(!refs.has(key)){URL.revokeObjectURL(url);state.urls.delete(key)}
 for(const key of state.pending.keys())if(!refs.has(key))state.pending.delete(key);
}
function clearPending(){
 for(const url of state.urls.values())URL.revokeObjectURL(url);
 state.urls.clear();state.pending.clear();
}
function resolveImage(ref,fallback=""){
 const safe=normalizeImage(ref),path=imagePath(safe);
 if(path&&state.pending.has(path)){
   if(!state.urls.has(path)){
     const entry=state.pending.get(path),blob=entry instanceof Blob?entry:entry?.blob;
     if(blob instanceof Blob)state.urls.set(path,URL.createObjectURL(blob));
   }
   if(state.urls.has(path))return state.urls.get(path);
 }
 return safe||fallback;
}
function showImage(el,ref,fallback=""){
 const src=resolveImage(ref,fallback);
 el.onerror=null;
 if(!src){el.hidden=true;el.removeAttribute("src");return false}
 el.hidden=false;
 el.onerror=()=>{el.onerror=null;if(fallback&&src!==fallback)el.src=fallback;else{el.hidden=true;el.removeAttribute("src")}};
 if(el.getAttribute("src")!==src)el.setAttribute("src",src);
 return true;
}
function defaultArt(item){return fallbackArt.get(item?.title)||""}
function makeElement(tag,cls,text=""){const el=document.createElement(tag);if(cls)el.className=cls;if(text)el.textContent=text;return el}
function makeCard(item,index,esc){
 const b=makeElement("button",(esc?"esc-card":"gm-card")+" gm-select");b.type="button";b.dataset.select="card-"+index;b.setAttribute("aria-label","Редактировать карточку "+(index+1));
 const media=makeElement("div","gm-card-media"),im=makeElement("img","");im.alt="";
 const empty=makeElement("span","empty-media","▧");
 if(showImage(im,item.image,defaultArt(item)))empty.hidden=true;
 im.addEventListener("error",()=>{if(im.hidden)empty.hidden=false});
 media.append(im,empty);b.append(media);
 const tag=item.tag||sampleCards.find(c=>c.title===item.title)?.tag||"Новости";
 b.append(makeElement("span","gm-card-tag",tag));
 b.append(makeElement("b","gm-card-title",item.title||"Карточка "+(index+1)));
 const summary=sampleCards.some(c=>c.title===item.title&&c.text===item.text)?approvedText.get(item.title):item.text;
 b.append(makeElement("div","gm-card-text",summary||"Добавь заголовок и текст."));
 const arrow=makeElement("span","gm-card-arrow"),a=makeElement("img","");a.alt="";a.src="assets/icon_arrow.png";arrow.append(a);b.append(arrow);
 return b;
}
function renderPreview(){
 if(!state.data)return;
 const home=state.data.home,esc=state.data.esc;
 $("gm-home").hidden=state.menu!=="home";$("gm-esc").hidden=state.menu!=="esc";
 showImage($("gm-background"),home.background,"assets/preview-background.png");
 $("gm-tag").textContent=home.hero.tag||"Новости проекта";
 const title=home.hero.title||"Добро пожаловать!";
 $("gm-title").textContent=/^Добро пожаловать!?$/.test(title)?"Добро\nпожаловать!":title;
 $("gm-title").classList.toggle("compact-title",Array.from(title).length>22);
 $("gm-subtitle").textContent=home.hero.subtitle===sampleHero.subtitle?"Выбери персонажа, исследуй мир\nи раскрывай тайны с другими игроками.":home.hero.subtitle||"";
 $("esc-tag").textContent=esc.hero.tag||"Новости";$("esc-title").textContent=esc.hero.title||"Добро пожаловать!";$("esc-subtitle").textContent=esc.hero.subtitle||"";
 showImage($("esc-hero-image"),esc.hero.image);
 for(const [menu,id] of [["home","gm-cards"],["esc","esc-cards"]]){
   const host=$(id),part=state.data[menu];host.replaceChildren();
   for(let i=0;i<3;i++)host.append(makeCard(part.news[i]||blankCard(),i,menu==="esc"));
 }
 for(const el of document.querySelectorAll("[data-select]")){
   const chosen=el.dataset.select===state.selection;el.classList.toggle("selected",chosen);el.setAttribute("aria-pressed",String(chosen));
 }
 for(const el of document.querySelectorAll("[data-menu]"))el.setAttribute("aria-selected",String(el.dataset.menu===state.menu));
 for(let i=0;i<3;i++)$("card-nav-"+i).textContent=state.data[state.menu].news[i]?.title||"Карточка "+(i+1);
 $("element-grid").querySelector('[data-select="background"]').hidden=state.menu!=="home";
 $("apply-template").hidden=state.menu!=="home";
 $("preview-caption-tail").textContent=state.menu==="home"?"Данные игрока показаны для примера.":"ESC — схематичный предпросмотр.";
 $("apply-template").disabled=state.busy;
}
function updateCounters(){
 for(const k of ["tag","title","summary","details"]){const el=$("field-"+k),count=Array.from(el.value).length;$("count-"+k).textContent=count+" / "+el.maxLength;}
 const val=$("field-link").value.trim();let invalid=false;try{checkLink(val)}catch{invalid=true}
 $("field-link").setAttribute("aria-invalid",String(invalid));
}
function updateImageField(){
 const item=getItem(),bg=state.selection==="background",fallback=bg?"assets/preview-background.png":selectedCard()?defaultArt(item):"";
 const shown=showImage($("current-image"),item.image,fallback);
 $("image-placeholder").hidden=shown;$("image-preview").classList.toggle("background-ratio",bg);
 const path=imagePath(item.image),pending=state.pending.get(path),bytes=pending?.size||pending?.bytes||pending?.blob?.size;
 $("image-meta").textContent=bytes?"Готово к публикации · "+Math.round(bytes/1024)+" КБ":item.image?"Изображение из репозитория":bg?"Стандартный фон ROMPA":fallback?"Стандартная картинка для этого обновления":"PNG, JPG или WebP · обработаем под меню";
 $("remove-image").textContent=bg?"Вернуть стандартный":"Убрать";
 $("remove-image").disabled=!item.image||state.busy;
 $("image-heading").textContent=bg?"Фоновое изображение":"Изображение карточки";
 $("image-ratio").textContent=bg?"1920 × 1080":"420 × 161";
 $("choose-image").textContent=bg?"↑ Загрузить фон":"↑ Загрузить изображение";
}
function renderInspector(){
 if(!state.data)return;
 const bg=state.selection==="background",hero=state.selection==="hero",item=getItem();
 $("inspector-path").textContent=menuLabel()+" / "+labels[state.selection];
 $("inspector-title").textContent=bg?"Фон главного меню":hero?"Текст приветствия":"Редактор карточки";
 $("inspector-help").textContent=bg?"Загрузи фон и подгони кадр. Затемнение и размытие можно настроить перед публикацией.":hero?"Этот текст встречает игроков при открытии меню.":state.menu==="home"?"Короткий текст виден в меню. Полное описание открывается при нажатии игрока.":"Настрой карточку ESC-меню: короткий текст, изображение и ссылку.";
 $("field-group").hidden=bg;
 $("field-tag-wrap").hidden=!bg&&!hero&&state.menu==="esc";
 $("field-details-wrap").hidden=bg||hero||state.menu==="esc";
 $("field-link-wrap").hidden=bg;
 $("image-section").hidden=hero&&state.menu==="home";
 $("field-summary").maxLength=hero?300:400;
 $("field-tag").value=item.tag||"";$("field-title").value=item.title||"";$("field-summary").value=(hero?item.subtitle:item.text)||"";$("field-details").value=item.details||"";$("field-link").value=item.url||"";
 $("next-element").textContent=state.selection==="card-2"?"К фону и приветствию ↑":bg?"К приветствию →":hero?"К первой карточке →":"Следующая карточка →";
 updateCounters();updateImageField();
}
function render(){renderPreview();renderInspector();publication()}
function edited(){state.savedFingerprint=null;pruneUnused();renderPreview();publication()}
function select(key,scroll=false){
 if(!hasAccess()||!state.data||state.busy||!(key in labels)||key==="background"&&state.menu!=="home")return;
 state.selection=key;render();
 if(scroll&&$("fullscreen-dialog").open)$("fullscreen-dialog").close();
 if(scroll&&matchMedia("(max-width: 900px)").matches&&!$("fullscreen-dialog").open)document.querySelector(".inspector").scrollIntoView({behavior:matchMedia("(prefers-reduced-motion: reduce)").matches?"auto":"smooth",block:"start"});
}
function changeMenu(menu){
 if(!hasAccess()||state.busy||!state.data||!["home","esc"].includes(menu))return;
 state.menu=menu;if(menu==="esc"&&state.selection==="background")state.selection="hero";render();
}
for(const el of document.querySelectorAll(".screen-tab"))el.addEventListener("click",()=>changeMenu(el.dataset.menu));
document.addEventListener("click",event=>{const el=event.target.closest("[data-select]");if(el&&!el.disabled)select(el.dataset.select,true)});
for(const k of ["tag","title","summary","details","link"])$("field-"+k).addEventListener("input",()=>{
 if(!hasAccess()||!state.data||state.busy||state.selection==="background")return;
 const hero=state.selection==="hero",item=editItem(),key=k==="summary"?(hero?"subtitle":"text"):k==="link"?"url":k;
 item[key]=$("field-"+k).value;
 updateCounters();edited();
});
$("edit-form").addEventListener("submit",event=>event.preventDefault());
$("next-element").addEventListener("click",()=>{const order=state.menu==="home"?["background","hero","card-0","card-1","card-2"]:["hero","card-0","card-1","card-2"];select(order[(order.indexOf(state.selection)+1)%order.length])});
$("reset-element").addEventListener("click",()=>{
 if(!hasAccess()||!state.data||!state.baseData||state.busy||!confirm("Вернуть этот элемент к опубликованной версии?"))return;
 const key=state.selection,part=state.data[state.menu],base=state.baseData[state.menu];
 if(key==="background")part.background=base.background||"";
 else if(key==="hero")part.hero=copy(base.hero);
 else {const i=currentIndex();if(base.news[i]){while(part.news.length<=i)part.news.push(blankCard());part.news[i]=copy(base.news[i]);}else if(i===part.news.length-1)part.news.pop();else part.news[i]=blankCard();}
 edited();renderInspector();
});
$("apply-template").addEventListener("click",()=>{
 if(!hasAccess()||!state.data||state.busy||!confirm("Взять утверждённые тексты, стандартный фон и три карточки ROMPA для черновика главного меню? ESC-меню и существующая публикация останутся без изменений."))return;
 state.data.home.hero={...state.data.home.hero,...sampleHero};state.data.home.background="https://raw.githubusercontent.com/exxxhaust/rompa-news/main/images/7aeded81b9c355156589bbe59b5714cafb715e98245217db14a044418b5d7c7f.png";
 const hashes=["8fc507599ca71ffeee6f4e527ccb353b8bf5828b046d5a13d6855e6001ce4445","d6b3006a89d2dc3aee20727ae4c34e8047699490263dcf66f0600fe609dba985","2c907469164c0b2ca9c31ac0158cb0bb2d5a48c8dbabfa89ed952e72f99071e0"];
 state.data.home.news=sampleCards.map((item,i)=>({...item,image:"https://raw.githubusercontent.com/exxxhaust/rompa-news/main/images/"+hashes[i]+".png",url:"https://exxxhaust.github.io/rompa-news/news.html#"+(i+1)}));state.menu="home";state.selection="card-0";edited();renderInspector();status("Макет ROMPA готов в черновике. Проверь тексты и нажми «Опубликовать», когда всё устраивает.","ok");
});
const resizePreview=()=>{
 const view=$("game-view"),w=view.clientWidth;
 if(w>0)$("game-stage").style.setProperty("--preview-scale",String(w/1920));
};
new ResizeObserver(resizePreview).observe($("game-view"));
// The existing public brand font is different from the engine's exact TT
// Commons. Match its measured text advance to the approved native sample
// instead of using a nominal font size that clips the welcome title.
async function calibrateGameFonts(){
 try{await Promise.all([document.fonts.load("800 78px Rompa"),document.fonts.load("500 26px Rompa")]);await document.fonts.ready}catch{}
 const ctx=document.createElement("canvas").getContext("2d");
 if(!ctx)return;
 const specs={
  "--gm-hero-size":[800,78,"пожаловать!",420],
  "--gm-hero-compact":[800,57,"пожаловать!",307],
  "--gm-subtitle-size":[500,26,"и раскрывай тайны с другими игроками.",432],
  "--gm-tag-size":[800,19,"Новости проекта",139],
  "--gm-nav-size":[800,26,"Персонажи",130],
  "--gm-play-size":[800,33,"Играть",97],
  "--gm-heading-size":[800,31,"Последние обновления",316],
  "--gm-card-title-size":[800,24,"Материалы дела",174],
  "--gm-card-text-size":[500,18,"Новая библиотека улик",172],
  "--gm-card-tag-size":[800,15,"Обновление",81],
  "--gm-tip-title-size":[800,27,"Нашёл улику?",164],
  "--gm-tip-body-size":[500,18,"Удерживай G 2,5 с,",138],
  "--gm-tip-tag-size":[800,20,"Совет",53],
  "--gm-online-size":[500,19,"Сервер в сети",115],
  "--gm-exit-size":[500,23,"Выйти с сервера",159],
  "--gm-stat-size":[500,18,"В сети",48],
  "--gm-stat-value-size":[800,21,"Академия",88]
 };
 for(const [name,[weight,size,sample,target]] of Object.entries(specs)){
  ctx.font=weight+" "+size+"px Rompa, Segoe UI, sans-serif";
  const measured=ctx.measureText(sample).width;
  if(measured>0)$("game-stage").style.setProperty(name,(Math.max(size*.65,Math.min(size*1.15,size*target/measured))).toFixed(2)+"px");
 }
}
void calibrateGameFonts();
$("preview-full").addEventListener("click",()=>{if(!hasAccess()||state.busy)return;$("fullscreen-slot").append($("game-view"));$("fullscreen-dialog").showModal();requestAnimationFrame(resizePreview)});
$("fullscreen-dialog").addEventListener("close",()=>{$("preview-slot").append($("game-view"));requestAnimationFrame(resizePreview)});
for(const el of document.querySelectorAll("[data-close]"))el.addEventListener("click",()=>$(el.dataset.close).close());
for(const dialog of document.querySelectorAll("dialog"))dialog.addEventListener("click",event=>{if(event.target===dialog&&dialog.id!=="fullscreen-dialog"&&!state.busy)dialog.close()});

$("details-preview").addEventListener("click",()=>{
 if(!hasAccess()||!state.data||!selectedCard())return;
 const item=getItem();
 $("detail-title").textContent=item.title||"Карточка "+(currentIndex()+1);
 $("detail-summary").textContent=item.text||"";
 $("detail-body").textContent=item.details||"Полное описание пока не заполнено.";
 showImage($("detail-image"),item.image,defaultArt(item));
 let url="";try{url=checkLink(item.url||"")}catch{}
 $("detail-link").hidden=!url;if(url)$("detail-link").href=url;else $("detail-link").removeAttribute("href");
 $("details-dialog").showModal();
});

// Crop the original pixels in a canvas; the published bytes are the previewed
// image, not CSS-only filters. File processing remains entirely client-side.
let cropJob=null,cropBusy=false,cropGeneration=0;
function releaseCrop(){
 cropGeneration++;
 if(cropJob?.objectURL)URL.revokeObjectURL(cropJob.objectURL);
 cropJob=null;$("image-file").value="";cropBusy=false;
 $("crop-apply").disabled=false;
}
$("crop-dialog").addEventListener("close",releaseCrop);
$("choose-image").addEventListener("click",()=>{if(hasAccess()&&!state.busy)$("image-file").click()});
$("image-file").addEventListener("change",async()=>{
 const file=$("image-file").files[0];if(!hasAccess()||!file||!state.data||state.busy)return;
 const generation=++cropGeneration,targetMenu=state.menu,targetSelection=state.selection;
 try{
   if(file.size>30*1024*1024||file.size<16)throw new Error("Выбери PNG, JPG или WebP до 30 МБ.");
   // Validate supported signatures before decoding (no SVG or executable HTML).
   const h=new Uint8Array(await file.slice(0,16).arrayBuffer());
   const png=h.length>=8&&[137,80,78,71,13,10,26,10].every((v,i)=>h[i]===v);
   const jpg=h[0]===255&&h[1]===216&&h[2]===255;
   const webp=h.length>=12&&String.fromCharCode(...h.slice(0,4))==="RIFF"&&String.fromCharCode(...h.slice(8,12))==="WEBP";
   if(!png&&!jpg&&!webp)throw new Error("Нужен файл PNG, JPG или WebP.");
   if(!hasAccess()||generation!==cropGeneration)return;
   const objectURL=URL.createObjectURL(file),img=new Image();
   try{img.src=objectURL;await img.decode()}catch{URL.revokeObjectURL(objectURL);throw new Error("Не удалось открыть выбранное изображение.")}
   if(!hasAccess()||generation!==cropGeneration||targetMenu!==state.menu||targetSelection!==state.selection){URL.revokeObjectURL(objectURL);$("image-file").value="";return}
   if(img.naturalWidth<1||img.naturalHeight<1||img.naturalWidth>8192||img.naturalHeight>8192){URL.revokeObjectURL(objectURL);throw new Error("Размер исходника не должен превышать 8192 × 8192.")}
   const kind=targetSelection==="background"?"background":targetSelection==="hero"?"hero":"card";
   cropJob={image:img,objectURL,kind,menu:targetMenu,selection:targetSelection,filename:file.name,generation};
   $("crop-title").textContent=kind==="background"?"Настрой фон":"Подгони изображение";
   $("crop-help").textContent=kind==="background"?"Выбери видимую часть. Оставь фон достаточно тёмным, чтобы надписи читались.":"Выбери, какая часть изображения попадёт на карточку.";
   for(const e of document.querySelectorAll(".bg-adjust"))e.hidden=kind!=="background";
   const [w,h2]=IMAGE_SIZES[kind];
   $("crop-canvas").width=Math.min(w,960);$("crop-canvas").height=Math.round($("crop-canvas").width*h2/w);
   resetCrop();notice($("crop-status"));$("crop-dialog").showModal();
 }catch(err){$("image-file").value="";status(err.message||"Не удалось открыть картинку.","error")}
});
function resetCrop(){
 $("crop-zoom").value=100;$("crop-x").value=0;$("crop-y").value=0;
 $("crop-dark").value=cropJob?.kind==="background"?45:0;$("crop-blur").value=cropJob?.kind==="background"?8:0;
 drawCrop();
}
function cropRectFor(img,w,h){
 const sw=img.naturalWidth,sh=img.naturalHeight,ratio=w/h;
 const baseW=Math.min(sw,sh*ratio),baseH=baseW/ratio,z=Number($("crop-zoom").value)/100;
 const cw=baseW/z,ch=baseH/z;
 return {x:(sw-cw)*(Number($("crop-x").value)+100)/200,y:(sh-ch)*(Number($("crop-y").value)+100)/200,w:cw,h:ch};
}
function paintCrop(canvas){
 if(!cropJob)return;
 const img=cropJob.image,w=canvas.width,h=canvas.height,ctx=canvas.getContext("2d",{alpha:false});
 const r=cropRectFor(img,w,h),darken=cropJob.kind==="background"?Number($("crop-dark").value)/100:0,blur=cropJob.kind==="background"?Number($("crop-blur").value)*w/1920:0;
 ctx.fillStyle="#151a15";ctx.fillRect(0,0,w,h);
 // Use a scaled inset only for blur to avoid dark border artifacts at the
 // output edges. Preview and actual export use the same normalized mapping.
 const pad=blur*2.7;
 ctx.save();ctx.imageSmoothingEnabled=true;ctx.imageSmoothingQuality="high";
 if(blur>0)ctx.filter="blur("+blur+"px)";
 ctx.drawImage(img,r.x,r.y,r.w,r.h,-pad,-pad,w+pad*2,h+pad*2);
 ctx.restore();
 if(darken>0){ctx.fillStyle="rgba(0,0,0,"+darken+")";ctx.fillRect(0,0,w,h)}
}
function drawCrop(){
 $("crop-zoom-output").textContent=$("crop-zoom").value+"%";
 $("crop-x-output").textContent=$("crop-x").value;$("crop-y-output").textContent=$("crop-y").value;
 $("crop-dark-output").textContent=$("crop-dark").value+"%";$("crop-blur-output").textContent=$("crop-blur").value+" px";
 paintCrop($("crop-canvas"));
}
for(const id of ["crop-zoom","crop-x","crop-y","crop-dark","crop-blur"])$(id).addEventListener("input",drawCrop);
$("crop-reset").addEventListener("click",resetCrop);
$("crop-dialog").addEventListener("cancel",e=>{if(cropBusy)e.preventDefault()});
$("crop-apply").addEventListener("click",async()=>{
 if(!hasAccess()||!cropJob||cropBusy)return;
 const job=cropJob;cropBusy=true;$("crop-apply").disabled=true;
 notice($("crop-status"),"Готовим изображение…");
 try{
   const [w,h]=IMAGE_SIZES[job.kind],canvas=document.createElement("canvas");canvas.width=w;canvas.height=h;
   paintCrop(canvas);
   const blob=await new Promise((resolve,reject)=>canvas.toBlob(b=>b?resolve(b):reject(new Error("Не удалось сохранить изображение.")),"image/png"));
   const result=await prepareImage(blob,{kind:job.kind});
   if(!hasAccess()||cropJob!==job)return;
   if(job.kind==="background")state.data[job.menu].background=result.url;
   else editItem(job.menu,job.selection).image=result.url;
   state.pending.set(result.path,result.blob);
   $("crop-dialog").close();edited();renderInspector();
   status("Изображение готово. Изменения пока находятся в черновике.","ok");
 }catch(err){if(cropJob===job)notice($("crop-status"),err.message||"Не удалось обработать изображение.","error");}
 finally{if(cropJob===job){cropBusy=false;$("crop-apply").disabled=false}}
});
$("remove-image").addEventListener("click",()=>{
 if(!hasAccess()||!state.data||state.busy)return;
 if(state.selection==="background")state.data.home.background="";
 else editItem().image="";
 edited();renderInspector();status(state.selection==="background"?"В черновике восстановлен стандартный фон.":"Изображение убрано из черновика.");
});

const DB_NAME="rompa-news-editor-drafts-v1",STORE="drafts",KEY="exxxhaust/rompa-news/main";
function dbOpen(){return new Promise((resolve,reject)=>{
 const r=indexedDB.open(DB_NAME,1);r.onupgradeneeded=()=>{if(!r.result.objectStoreNames.contains(STORE))r.result.createObjectStore(STORE)};
 r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error||new Error("Хранилище недоступно."));
})}
async function draftIO(mode,value){
 const db=await dbOpen();
 try{return await new Promise((resolve,reject)=>{
   const tx=db.transaction(STORE,mode==="read"?"readonly":"readwrite"),store=tx.objectStore(STORE);
   let req=mode==="read"?store.get(KEY):mode==="delete"?store.delete(KEY):store.put(value,KEY);
   tx.oncomplete=()=>resolve(req.result);tx.onerror=()=>reject(tx.error||new Error("Не удалось сохранить черновик."));tx.onabort=()=>reject(tx.error||new Error("Хранилище недоступно."));
 })}finally{db.close()}
}
function draftData(value){
 const normalized=normalize(value);
 // Keep incomplete URL text in a private draft, for editing only. It is never
 // assigned to href unless checkLink approves it, and publish validates it.
 for(const menu of ["home","esc"]){
   const old=value?.[menu];if(!old)continue;
   if(typeof old.hero?.url==="string"&&old.hero.url.length<=500)normalized[menu].hero.url=old.hero.url;
   for(let i=0;i<normalized[menu].news.length;i++)if(typeof old.news?.[i]?.url==="string"&&old.news[i].url.length<=500)normalized[menu].news[i].url=old.news[i].url;
 }
 return normalized;
}
let retainedDraft=null;
function captureDraft(){return {data:copy(state.data),baseData:copy(state.baseData),baseRaw:state.baseRaw?copy(state.baseRaw):null,baseHead:state.baseHead,pending:[...state.pending],timestamp:Date.now(),menu:state.menu,selection:state.selection}}
$("save-draft").addEventListener("click",async()=>{
 if(!hasAccess()||!state.data||state.busy)return;
 const active=state.session;
 try{
   const captured=fingerprint();
   await draftIO("write",captureDraft());
   if(state.session!==active)return;retainedDraft=null;
   state.savedFingerprint=captured;state.storedDraft=null;$("draft-notice").hidden=true;publication();status(isSaved()?"Черновик сохранён на этом устройстве. GitHub и игра ещё не изменились.":"Сохранена предыдущая версия черновика. Есть более новые несохранённые правки.","ok");
 }catch{status("Не удалось сохранить черновик в браузере. Скачай ZIP внизу страницы как резервную копию.","error")}
});
async function checkDraft(){
 try{
   const d=retainedDraft||await draftIO("read");if(!hasAccess()||!d?.data||!d?.baseData)return;
   state.storedDraft=d;
   const stamp=Number.isFinite(d.timestamp)?new Date(d.timestamp).toLocaleString("ru-RU"):"ранее";
   $("draft-info").textContent="Последнее сохранение: "+stamp;$("draft-notice").hidden=false;
 }catch{}
}
$("restore-draft").addEventListener("click",()=>{
 if(!hasAccess()||!state.storedDraft||!state.data||state.busy)return;
 const d=state.storedDraft;
 if(isDirty()&&!confirm("Заменить текущие правки сохранённым черновиком?"))return;
 clearPending();state.data=draftData(d.data);state.baseData=normalize(d.baseData);state.baseRaw=d.baseRaw&&typeof d.baseRaw==="object"?copy(d.baseRaw):null;
 // A saved old HEAD can never be treated as the newly connected HEAD.
 state.baseHead=typeof d.baseHead==="string"?d.baseHead:null;
 for(const entry of Array.isArray(d.pending)?d.pending.slice(0,12):[]){
   if(!Array.isArray(entry)||!/^images\/[a-f0-9]{64}\.png$/.test(entry[0])||!(entry[1] instanceof Blob)||entry[1].size>4*1024*1024)continue;
   state.pending.set(entry[0],entry[1]);
 }
 pruneUnused();state.menu=d.menu==="esc"?"esc":"home";state.selection=Object.hasOwn(labels,d.selection)?d.selection:"card-0";
 if(state.menu==="esc"&&state.selection==="background")state.selection="hero";
 state.conflict=Boolean(state.session&&(state.baseHead?state.baseHead!==state.session.head:!same(state.baseData,state.session.data)));
 if(state.session&&!state.conflict){state.baseHead=state.session.head;if(!state.baseRaw)void exactBase(state.session).then(raw=>{if(state.session&&state.baseHead===state.session.head&&!state.conflict)state.baseRaw=raw})}
 state.savedFingerprint=retainedDraft?null:fingerprint();retainedDraft=null;state.storedDraft=null;$("draft-notice").hidden=true;render();
 status(state.conflict?"На GitHub появились новые изменения. Черновик сохранён, но публикация заблокирована. Скачай ZIP и загрузи свежую версию.":"Черновик восстановлен.",""+(state.conflict?"error":"ok"));
});
$("discard-draft").addEventListener("click",async()=>{
 if(!hasAccess()||state.busy||!confirm("Удалить сохранённый черновик с этого устройства? Опубликованные новости останутся нетронутыми."))return;
 try{await draftIO("delete");retainedDraft=null;state.storedDraft=null;$("draft-notice").hidden=true;status("Локальный черновик удалён.")}
 catch{status("Не удалось удалить локальный черновик.","error")}
});
async function exportDraft(){
 if(!hasAccess()||state.busy||!state.data)return;
 setBusy(true);
 try{
   const current=state.session&&state.session.head===state.baseHead&&!state.conflict;
   const plan=current?await state.session.export(state.data,state.pending):await buildPlan(state.baseRaw||state.baseData,state.data,state.pending);
   const blob=await makeExportZip(plan),url=URL.createObjectURL(blob);
   const a=document.createElement("a");a.href=url;a.download="ROMPA_Черновик_меню.zip";document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),2000);
   status("ZIP содержит тексты и новые изображения. Он не был опубликован.","ok");
 }catch(err){status(err.message||"Не удалось подготовить ZIP.","error")}
 finally{setBusy(false)}
}
$("export-draft").addEventListener("click",exportDraft);$("export-conflict").addEventListener("click",exportDraft);
window.addEventListener("beforeunload",event=>{if(retainedDraft||isDirty()&&!isSaved()){event.preventDefault();event.returnValue=""}});
async function exactBase(session){try{return (await session.export({},new Map())).data}catch{return null}}
function adopt(data,head,raw=null){
 clearPending();state.data=normalize(data);state.baseData=copy(state.data);state.baseRaw=raw||null;
 state.baseHead=head;state.savedFingerprint=null;state.conflict=false;render();
}
let authGeneration=0,checkingAccess=false;
const accessError=err=>err?.accessDenied===true||err?.code==="ACCESS_DENIED"||err?.status===401||err?.status===403;
function openConnect(){
 if(state.busy)return;
 $("connect-token").value="";
 notice($("connect-status"),hasAccess()?"Право записи в репозиторий подтверждено GitHub.":"",hasAccess()?"ok":"");
 publication();
 if(!$("connect-dialog").open)$("connect-dialog").showModal();
}
$("unlock-open").addEventListener("click",openConnect);
$("connect-open").addEventListener("click",openConnect);
$("connect-dialog").addEventListener("close",()=>{$("connect-token").value="";authGeneration++});
// Revocation must hide all UI immediately, even if persisting a draft fails.
async function lockEditor(message,kind="",preserve=true){
 const unsaved=preserve&&isDirty()&&!isSaved()?captureDraft():null;
 authGeneration++;state.unlocked=false;state.session?.close();state.session=null;
 gate();setBusy(true);
 for(const id of ["connect-dialog","crop-dialog","details-dialog","fullscreen-dialog"])if($(id).open)$(id).close();
 releaseCrop();clearPending();
 state.data=null;state.baseData=null;state.baseRaw=null;state.baseHead=null;state.savedFingerprint=null;state.storedDraft=null;state.conflict=false;state.offline=false;state.menu="home";state.selection="card-0";
 $("draft-notice").hidden=true;$("draft-info").textContent="";status();$("connect-token").value="";
 for(const k of ["tag","title","summary","details","link"])$("field-"+k).value="";
 for(const id of ["gm-cards","esc-cards"])$(id).replaceChildren();
 for(const id of ["gm-tag","gm-title","gm-subtitle","esc-tag","esc-title","esc-subtitle","detail-title","detail-summary","detail-body","card-nav-0","card-nav-1","card-nav-2"])$(id).textContent="";
 for(const id of ["gm-background","esc-hero-image","current-image","detail-image"])$(id).removeAttribute("src");
 $("detail-link").removeAttribute("href");
 const ctx=$("crop-canvas").getContext("2d");ctx?.clearRect(0,0,$("crop-canvas").width,$("crop-canvas").height);
 notice($("access-status"),message,kind);
 if(unsaved){
   retainedDraft=unsaved;
   try{await draftIO("write",unsaved);retainedDraft=null;notice($("access-status"),message+" Черновик сохранён на этом устройстве.",kind)}
   catch{notice($("access-status"),message+" Правки сохранены в памяти этой вкладки. Не закрывай её до повторного входа.","error")}
 }
 setBusy(false);$("unlock-open").focus();
}
$("connect-form").addEventListener("submit",async event=>{
 event.preventDefault();if(state.busy||hasAccess())return;
 let token=$("connect-token").value.trim();$("connect-token").value="";
 if(!token){notice($("connect-status"),"Вставь личный ключ GitHub.","error");return}
 const generation=++authGeneration;
 let fresh=null,accepted=false;
 setBusy(true);notice($("connect-status"),"Проверяем право записи в GitHub…");
 try{
   const connecting=connect({token});token="";fresh=await connecting;
   if(generation!==authGeneration||!$("connect-dialog").open)return;
   if(fresh.canPublish!==true)throw new Error("У этого ключа нет подтверждённого права записи в репозиторий.");
   const incoming=fresh.data,raw=await exactBase(fresh);
   if(generation!==authGeneration||!$("connect-dialog").open)return;
   if(fresh.canPublish!==true)throw new Error("Не удалось подтвердить право записи в репозиторий.");
   state.session=fresh;state.unlocked=true;
   adopt(incoming,fresh.head,raw);accepted=true;status();notice($("access-status"));
   $("connect-dialog").close();await checkDraft();
   requestAnimationFrame(resizePreview);
 }catch(err){
   if(!accepted&&state.session===fresh&&fresh)await lockEditor("Не удалось открыть редактор. Попробуй войти снова.","error",false);
   else if(!accepted&&generation===authGeneration)notice($("connect-status"),err.message||"Не удалось подтвердить доступ GitHub.","error");
 }finally{
   if(fresh&&!accepted)fresh.close();token="";$("connect-token").value="";setBusy(false);if(hasAccess())renderInspector();
 }
});
$("disconnect").addEventListener("click",async()=>{
 if(state.busy||!hasAccess())return;
 if(isDirty()&&!isSaved()&&!confirm(state.storedDraft?"Сохранить текущие правки вместо предыдущего локального черновика и выйти?":"Сохранить текущие правки как локальный черновик и выйти?"))return;
 await lockEditor("Ты вышел из редактора.","ok");
});
async function verifyCurrentAccess(){
 if(checkingAccess||state.busy||!state.unlocked||!state.session||document.hidden)return;
 const active=state.session;checkingAccess=true;
 try{
   await active.verifyAccess();if(active.canPublish!==true)throw new Error("Право записи не подтверждено.");
 }catch(err){
   if(state.session===active)await lockEditor("Не удалось подтвердить доступ GitHub. Войди снова.","error");
 }finally{checkingAccess=false}
}
window.addEventListener("focus",verifyCurrentAccess);
document.addEventListener("visibilitychange",verifyCurrentAccess);
setInterval(verifyCurrentAccess,120000);
// A cached Back navigation must not silently restore a token-bearing session.
window.addEventListener("pagehide",event=>{
 if(event.persisted&&state.session){state.unlocked=false;state.session.close();gate()}
});
window.addEventListener("pageshow",event=>{
 if(event.persisted&&state.session)void lockEditor("Войди снова, чтобы продолжить редактирование.");
});
async function loadLatest(){
 if(state.busy||!hasAccess())return;
 if(isDirty()&&!confirm("Заменить текущий черновик свежей опубликованной версией? Если нужно сохранить правки, сначала скачай ZIP."))return;
 const active=state.session;setBusy(true);
 try{
   const latest=await active.refresh(),raw=await exactBase(active);
   if(state.session!==active)return;
   if(active.canPublish!==true){await lockEditor("Доступ к репозиторию больше не подтверждён. Войди снова.","error");return}
   adopt(latest,active.head,raw);status("Свежая версия загружена из GitHub.","ok");
 }catch(err){
   if(state.session!==active)return;
   if(accessError(err)||active.canPublish!==true)await lockEditor(err.message||"Доступ к репозиторию больше не подтверждён.","error");
   else status(err.message||"Не удалось загрузить опубликованные материалы.","error");
 }finally{if(state.session===active){setBusy(false);renderInspector();}}
}
$("reload-content").addEventListener("click",loadLatest);$("reload-current").addEventListener("click",loadLatest);
$("publish").addEventListener("click",async()=>{
 if(!hasAccess()||!state.data||state.busy)return;
 const active=state.session;
 if(state.conflict){status("Черновик основан на старой версии. Скачай ZIP и загрузи актуальные данные.","error");return}
 if(!isDirty()){status("Нет изменений для публикации.");return}
 if(state.baseHead!==state.session.head){state.conflict=true;publication();status("Версия изменилась. Публикация заблокирована, черновик сохранён.","error");return}
 try{
   for(const menu of ["home","esc"]){
     const part=state.data[menu];
     for(const item of [part.hero,...part.news])checkLink(item.url||"");
     for(let i=0;i<part.news.length;i++)if(!part.news[i].title.trim()&&!same(part.news[i],state.baseData[menu].news[i]))throw new Error("Заполни заголовок карточки "+(i+1)+" в "+(menu==="home"?"главном меню.":"ESC-меню."));
   }
 }catch(err){status(err.message||"Проверь поля редактора.","error");return}
 setBusy(true);status("Публикуем тексты и изображения одним обновлением…");
 try{
   const result=await active.publish(state.data,state.pending),raw=await exactBase(active);
   if(state.session!==active)return;
   if(active.canPublish!==true){await lockEditor("Доступ к репозиторию больше не подтверждён. Проверь опубликованную версию после входа.","error");return}
   adopt(result,active.head,raw);
   let localCleared=true;try{await draftIO("delete");retainedDraft=null;state.storedDraft=null;$("draft-notice").hidden=true}catch{localCleared=false}
   status("Опубликовано! Сервер получит данные при следующей проверке контента."+(!localCleared?" Старый локальный черновик не удалось удалить.":""),"ok");
 }catch(err){
   if(state.session!==active)return;
   if(accessError(err)||active.canPublish!==true){await lockEditor(err.message||"Доступ к репозиторию больше не подтверждён.","error");return}
   const msg=err.message||"Не удалось опубликовать. Черновик остался в редакторе.";
   if(/ветка.*обнов|ветка.*измен|текущий коммит|не подтвердил|конфликт/i.test(msg)||err.status===409){state.conflict=true}
   status(msg+" Правки остались в редакторе.","error");
 }finally{if(state.session===active){setBusy(false);render();}}
});
publication();
