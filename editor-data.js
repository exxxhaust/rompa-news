/* ROMPA news editor — static GitHub Pages, no backend, no stored credentials.
 * Public content reads and one atomic Git commit per authorized publish.
 * Only content.json and deterministic images/*.png objects are changed.
 */
export const OWNER = 'exxxhaust';
export const REPO = 'rompa-news';
export const BRANCH = 'main';
export const RAW_BASE = 'https://raw.githubusercontent.com/' + OWNER + '/' + REPO + '/' + BRANCH + '/';
const API_BASE = 'https://api.github.com/repos/' + OWNER + '/' + REPO;
export const MAX_CARDS = 3;
export const IMAGE_LIMITS = Object.freeze({ background: 4 * 1024 * 1024, card: 1024 * 1024, hero: 1024 * 1024 });
export const IMAGE_SIZES = Object.freeze({ background: [1920,1080], card: [840,322], hero: [840,322] });
const PNG_SIG = Uint8Array.of(137,80,78,71,13,10,26,10);
const IMAGE_PATH = /^images\/[A-Za-z0-9_-]+\.png$/;
const HASH_PATH = /^images\/[a-f0-9]{64}\.png$/;
const SHA = /^[a-f0-9]{40,64}$/i;
const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: true });
const has = (obj,key) => Object.prototype.hasOwnProperty.call(obj,key);
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const fail = msg => { throw new Error(msg); };

export function imagePath(url) {
    if (typeof url !== 'string' || url.length > 500 || /[\s\x00-\x1f\x7f]/u.test(url) || !url.startsWith(RAW_BASE)) return '';
    const p = url.slice(RAW_BASE.length);
    return IMAGE_PATH.test(p) ? p : '';
}
export function normalizeImage(url) { return imagePath(url) ? url : ''; }
function clipText(value, max) {
    if (typeof value !== 'string') return '';
    const clean = value.replace(/\r\n?/g, '\n').replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, '');
    return Array.from(clean).slice(0,max).join('');
}
export function checkLink(value) {
    if (value === '' || value == null) return '';
    if (typeof value !== 'string' || encoder.encode(value).length > 500 || /[\s\x00-\x1f\x7f\\]/u.test(value))
        fail('Нужна полная HTTPS-ссылка без пробелов.');
    // Same lexical policy as the native GMod confirmation gate. Do not rely on URL's
    // canonicalization to hide raw authority syntax (e.g. backslashes or numeric IPv4).
    const authority=/^https:\/\/([^/?#]+)/.exec(value)?.[1];
    const parts=authority&&/^([A-Za-z0-9.\-]+)(?::([0-9]+))?$/.exec(authority);
    const host=parts?.[1]?.toLowerCase();
    if(!host||!host.includes('.')||host.startsWith('.')||host.endsWith('.')||host.includes('..')||
        host.split('.').some(k=>k.length>63||k.startsWith('-')||k.endsWith('-'))||
        (parts[2]!==undefined&&(+parts[2]<1||+parts[2]>65535)))
        fail('Нужна публичная HTTPS-ссылка без логина и пароля.');
    const tld=host.split('.').at(-1);
    if(/^\d+$/.test(tld)||['localhost','local','internal','lan','corp','home','localdomain','invalid','test'].includes(tld))
        fail('Нужна публичная HTTPS-ссылка, а не локальный адрес.');
    try {const url=new URL(value);if(url.protocol!=='https:'||url.username||url.password)fail('Неверная HTTPS-ссылка.');}
    catch {fail('Нужна полная HTTPS-ссылка.');}
    return value;
}
function safeLink(value) { try { return checkLink(value); } catch { return ''; } }
function safeCopy(value) { return JSON.parse(JSON.stringify(value)); }
function same(a,b) {
    if(a===b)return true;
    if(Array.isArray(a)&&Array.isArray(b))return a.length===b.length&&a.every((v,i)=>same(v,b[i]));
    if(object(a)&&object(b)){const k=Object.keys(a);return k.length===Object.keys(b).length&&k.every(x=>has(b,x)&&same(a[x],b[x]));}
    return false;
}
const blankHero = () => ({tag:'НОВОСТИ',title:'Добро пожаловать!',subtitle:'',image:'',url:''});
const blankNews = () => ({title:'Новая карточка',text:'',image:'',url:''});
const HERO_FIELDS = Object.freeze({tag:24,title:60,subtitle:300});
const NEWS_FIELDS = Object.freeze({title:60,text:400,tag:24,details:4000});
function record(source, isHero) {
    const out = object(source) ? safeCopy(source) : (isHero ? blankHero() : blankNews());
    const fields = isHero ? HERO_FIELDS : NEWS_FIELDS;
    for (const [k,max] of Object.entries(fields)) {
        if (!isHero && (k === 'tag' || k === 'details') && !has(out,k)) continue;
        out[k] = clipText(out[k],max);
    }
    out.image = normalizeImage(out.image); out.url = safeLink(out.url);
    return out;
}
/** Clone a normalizable document, keeping unknown properties and old ESC metadata. */
export function normalize(input) {
    const out = object(input) ? safeCopy(input) : {};
    for (const section of ['home','esc']) {
        const part = object(out[section]) ? out[section] : {};
        part.hero = record(part.hero,true);
        const news = Array.isArray(part.news) ? part.news : [blankNews(),blankNews()];
        part.news = news.slice(0,MAX_CARDS).map(n => record(n,false));
        if (section === 'home') part.background = normalizeImage(part.background);
        out[section] = part;
    }
    return out;
}
function validateText(value, field, max) {
    if (typeof value !== 'string' || Array.from(value).length > max || /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(value))
        fail('Недопустимый текст или превышен лимит поля «'+field+'» ('+max+' символов).');
    return value.replace(/\r\n?/g,'\n');
}
function mergeRecord(base, desired, hero, baseline) {
    const out = object(base) ? safeCopy(base) : {};
    if (!object(desired)) fail('Некорректная карточка.');
    // Preserve unrecognized repo fields. Never serialize ephemeral editor DOM/blob/session data.
    for (const [key,max] of Object.entries(hero ? HERO_FIELDS : NEWS_FIELDS)) {
        if (has(desired,key) && (!baseline || !same(desired[key],baseline[key]))) out[key] = validateText(desired[key],key,max);
    }
    if (has(desired,'url') && (!baseline || !same(desired.url,baseline.url))) out.url = checkLink(desired.url);
    if (has(desired,'image') && (!baseline || !same(desired.image,baseline.image))) {
        const img = desired.image;
        if (img !== '' && !imagePath(img)) fail('Изображение должно храниться в images/*.png репозитория ROMPA.');
        out.image = img;
    }
    return out;
}
/** Overlay just editor-owned fields over the exact snapshot read from GitHub.
 * Unknown keys remain unchanged. Absent sections/fields (including ESC) remain exactly as read.
 */
const CARD_FIELDS=new Set([...Object.keys(NEWS_FIELDS),'image','url']);
function opaqueCard(n) {
    if(!object(n))return {};
    return Object.fromEntries(Object.keys(n).filter(k=>!CARD_FIELDS.has(k)&&!k.startsWith('_')).map(k=>[k,n[k]]));
}
function mergeNews(previous,baseline,desired) {
    // When the editor reorders complete card objects, opaque metadata travels with the
    // original record; matching uses it only as identity, never accepts new unknown values.
    const slots=new Array(desired.length).fill(-1),used=new Set();
    for(let i=0;i<desired.length;i++){
        const opaque=opaqueCard(desired[i]);
        const exact=baseline.findIndex((v,j)=>!used.has(j)&&same(v,desired[i]));
        const candidates=Object.keys(opaque).length?previous.map((v,j)=>({v,j})).filter(({v,j})=>!used.has(j)&&same(opaqueCard(v),opaque)):[];
        const j=exact>=0?exact:candidates.length===1?candidates[0].j:-1;
        if(j>=0){slots[i]=j;used.add(j);}
    }
    for(let i=0;i<desired.length;i++) if(slots[i]<0&&i<previous.length&&!used.has(i)){slots[i]=i;used.add(i);}
    return desired.map((n,i)=>{const j=slots[i];return mergeRecord(previous[j],n,false,j>=0&&object(previous[j])?baseline[j]:null);});
}
export function mergeEdited(base, draft) {
    if (!object(base) || !object(draft)) fail('content.json должен быть JSON-объектом.');
    const out = safeCopy(base), baseline=normalize(base);
    for (const section of ['home','esc']) {
        if (!has(draft,section)) continue;
        if (!object(draft[section])) fail('Некорректный раздел «'+section+'».');
        const src = draft[section];
        const target = object(base[section]) ? safeCopy(base[section]) : {};
        const prior=baseline[section];
        if (same(src,prior)) continue;
        if (has(src,'hero')&&!same(src.hero,prior.hero)) target.hero = mergeRecord(target.hero,src.hero,true,object(target.hero)?prior.hero:null);
        if (has(src,'news')&&!same(src.news,prior.news)) {
            if (!Array.isArray(src.news) || src.news.length > MAX_CARDS) fail('Допустимо не более трёх карточек.');
            const previous = Array.isArray(target.news) ? target.news : [];
            if(previous.length>MAX_CARDS)fail('В прежнем content.json есть скрытые дополнительные карточки. Измените их отдельно перед редактированием этого списка: редактор не удалит их автоматически.');
            target.news = mergeNews(previous,prior.news,src.news);
        }
        if (section === 'home' && has(src,'background')&&!same(src.background,prior.background)) {
            if (src.background !== '' && !imagePath(src.background)) fail('Фон должен храниться в images/*.png репозитория ROMPA.');
            target.background = src.background;
        }
        out[section] = target;
    }
    return out;
}
function bytesBase64(bytes) {
    let binary = '';
    for (let i=0;i<bytes.length;i+=8192) binary += String.fromCharCode(...bytes.subarray(i,i+8192));
    return btoa(binary);
}
function decodeBase64(text) {
    if (typeof text !== 'string') fail('Некорректный ответ GitHub.');
    const binary = atob(text.replace(/\s/g,''));
    const bytes = new Uint8Array(binary.length);
    for (let i=0;i<binary.length;i++) bytes[i] = binary.charCodeAt(i);
    return bytes;
}
export async function hashPNG(blob) {
    if (!(blob instanceof Blob)) fail('Ожидался файл изображения.');
    const sha = await crypto.subtle.digest('SHA-256',await blob.arrayBuffer());
    return Array.from(new Uint8Array(sha),v=>v.toString(16).padStart(2,'0')).join('');
}
async function inspectPNG(blob) {
    if (!(blob instanceof Blob) || blob.size < 33 || blob.size > IMAGE_LIMITS.background) fail('PNG слишком большой или повреждён.');
    const h = new Uint8Array(await blob.slice(0,33).arrayBuffer());
    if (!PNG_SIG.every((v,i)=>h[i] === v) || String.fromCharCode(...h.subarray(12,16)) !== 'IHDR') fail('Ожидался корректный PNG.');
    const v = new DataView(h.buffer,h.byteOffset,h.byteLength);
    const width=v.getUint32(16),height=v.getUint32(20);
    if (!(width>0&&height>0&&width<=2048&&height<=2048)) fail('Изображение должно быть не больше 2048 × 2048.');
    return {width,height};
}
function inputKind(name) { if (!has(IMAGE_SIZES,name)) fail('Неизвестный тип изображения.'); return name; }
/** Normalized rectangular crop. Maintains exact target aspect with a centered cover crop. */
export function cropRect(srcWidth,srcHeight,dstWidth,dstHeight,crop) {
    if (!(srcWidth>0&&srcHeight>0&&dstWidth>0&&dstHeight>0)) fail('Изображение не имеет размеров.');
    let sx=0,sy=0,sw=srcWidth,sh=srcHeight;
    if (crop != null) {
        const {x,y,width,height}=crop;
        if (![x,y,width,height].every(Number.isFinite) || width<=0 || height<=0 || x<0 || y<0 ||
            x+width>1.00001 || y+height>1.00001) fail('Область кадрирования вышла за пределы изображения.');
        sx=x*srcWidth;sy=y*srcHeight;sw=Math.min(srcWidth-sx,width*srcWidth);sh=Math.min(srcHeight-sy,height*srcHeight);
    }
    const ratio=dstWidth/dstHeight;
    if (sw/sh>ratio) { const nw=sh*ratio;sx+=(sw-nw)/2;sw=nw; }
    else { const nh=sw/ratio;sy+=(sh-nh)/2;sh=nh; }
    return {x:sx,y:sy,width:sw,height:sh};
}
function toPNG(canvas) {
    return new Promise((resolve,reject) => canvas.toBlob(b => b ? resolve(b) : reject(new Error('Не удалось создать PNG.')),'image/png'));
}
// Lossy fallback only when a full-color Canvas PNG exceeds the explicit upload cap.
// Keep original pixel dimensions. Indexed PNG uses an adaptive weighted median-cut palette
// and lossless DEFLATE over those indices; no third-party service or JS library.
let crcTable;
function crc32(bytes) {
    if (!crcTable) {
        crcTable=new Uint32Array(256);
        for(let i=0;i<256;i++){let c=i;for(let j=0;j<8;j++)c=c&1 ? 0xedb88320^(c>>>1) : c>>>1;crcTable[i]=c>>>0;}
    }
    let crc=0xffffffff;
    for (const b of bytes) crc=crcTable[(crc^b)&255]^(crc>>>8);
    return (crc^0xffffffff)>>>0;
}
function pngChunk(type,payload) {
    const bytes=new Uint8Array(payload.length+12),view=new DataView(bytes.buffer);
    view.setUint32(0,payload.length);
    bytes.set(encoder.encode(type),4);bytes.set(payload,8);
    view.setUint32(payload.length+8,crc32(bytes.subarray(4,8+payload.length)));
    return bytes;
}
export async function encodeIndexedPNG(rgba,width,height,maxColors=256) {
    if (rgba.length!==width*height*4 || !Number.isInteger(maxColors)||maxColors<2||maxColors>256)
        fail('Некорректный буфер изображения.');
    if (typeof CompressionStream!=='function') fail('Браузер не поддерживает оптимизацию PNG.');
    const count=new Uint32Array(32768),rs=new Uint32Array(32768),gs=new Uint32Array(32768),bs=new Uint32Array(32768);
    const key=(r,g,b)=>((r>>3)<<10)|((g>>3)<<5)|(b>>3);
    for(let i=0;i<rgba.length;i+=4){const r=rgba[i],g=rgba[i+1],b=rgba[i+2],k=key(r,g,b);count[k]++;rs[k]+=r;gs[k]+=g;bs[k]+=b;}
    const points=[];
    for(let k=0;k<count.length;k++) if(count[k]) points.push({k,n:count[k],r:rs[k]/count[k],g:gs[k]/count[k],b:bs[k]/count[k]});
    const box = items => {
        let mins=[255,255,255],maxs=[0,0,0],n=0;
        for(const p of items){const a=[p.r,p.g,p.b];n+=p.n;for(let c=0;c<3;c++){mins[c]=Math.min(mins[c],a[c]);maxs[c]=Math.max(maxs[c],a[c]);}}
        const ranges=maxs.map((v,i)=>v-mins[i]);
        const score=ranges.map((v,i)=>v*[1.0,1.08,.82][i]);
        const a=score.indexOf(Math.max(...score));
        return {items,n,axis:a,score:items.length>1?score[a]*Math.sqrt(n):0};
    };
    const boxes=[box(points)];
    while(boxes.length<maxColors){
        let j=0;for(let i=1;i<boxes.length;i++) if(boxes[i].score>boxes[j].score) j=i;
        const b=boxes[j];if(b.items.length<2||!b.score)break;
        const k=['r','g','b'][b.axis];b.items.sort((a,c)=>a[k]-c[k]||a.k-c.k);
        let half=0,i=0;while(i<b.items.length-1&&half<b.n/2)half+=b.items[i++].n;
        i=Math.max(1,Math.min(i,b.items.length-1));
        boxes.splice(j,1,box(b.items.slice(0,i)),box(b.items.slice(i)));
    }
    const palette = boxes.map(b=>{
        let r=0,g=0,bl=0;
        for(const p of b.items){r+=p.r*p.n;g+=p.g*p.n;bl+=p.b*p.n;}
        return [r,g,bl].map(v=>Math.round(v/b.n));
    });
    const map=new Uint8Array(32768);
    for(const p of points){
        let best=0,d=Infinity;
        for(let i=0;i<palette.length;i++){const c=palette[i],e=(p.r-c[0])**2*.9+(p.g-c[1])**2*1.1+(p.b-c[2])**2*.8;if(e<d){best=i;d=e;}}
        map[p.k]=best;
    }
    const stride=width+1,rows=new Uint8Array(stride*height);
    for(let y=0;y<height;y++) for(let x=0;x<width;x++){const i=(y*width+x)*4;rows[y*stride+x+1]=map[key(rgba[i],rgba[i+1],rgba[i+2])];}
    const compressed=new Uint8Array(await new Response(new Blob([rows]).stream().pipeThrough(new CompressionStream('deflate'))).arrayBuffer());
    const ihdr=new Uint8Array(13),v=new DataView(ihdr.buffer);v.setUint32(0,width);v.setUint32(4,height);ihdr[8]=8;ihdr[9]=3;
    return new Blob([PNG_SIG,pngChunk('IHDR',ihdr),pngChunk('PLTE',Uint8Array.from(palette.flat())),pngChunk('IDAT',compressed),pngChunk('IEND',new Uint8Array())],{type:'image/png'});
}
/** Browser-only crop/resize: accepts PNG/JPEG/WebP, always returns a bounded PNG and content-address URL. */
export async function prepareImage(file,{kind='card',crop=null}={}) {
    kind=inputKind(kind);
    if (!(file instanceof Blob) || file.size<16 || file.size>30*1024*1024) fail('Выберите PNG, JPG или WebP до 30 МБ.');
    const h=new Uint8Array(await file.slice(0,32).arrayBuffer());const png=PNG_SIG.every((v,i)=>h[i]===v);
    const jpeg=h[0]===255&&h[1]===216&&h[2]===255;
    const webp=String.fromCharCode(...h.subarray(0,4))==='RIFF'&&String.fromCharCode(...h.subarray(8,12))==='WEBP';
    if (!png&&!jpeg&&!webp) fail('Разрешены только PNG, JPG и WebP, без GIF/SVG.');
    if(png&&h.length>=24){const v=new DataView(h.buffer,h.byteOffset,h.byteLength),w=v.getUint32(16),hh=v.getUint32(20);if(w>8192||hh>8192||w*hh>40_000_000)fail('Исходник слишком большой. Ограничение 8192 px и 40 Мп.');}
    let bitmap;
    try { bitmap=await createImageBitmap(file); } catch { fail('Не удалось открыть выбранное изображение.'); }
    try {
        if(bitmap.width>8192||bitmap.height>8192||bitmap.width*bitmap.height>40_000_000)fail('Исходник слишком большой. Ограничение 8192 px и 40 Мп.');
        const [width,height]=IMAGE_SIZES[kind];
        const canvas=document.createElement('canvas');canvas.width=width;canvas.height=height;
        const g=canvas.getContext('2d',{alpha:false,willReadFrequently:true});if(!g)fail('Canvas недоступен.');
        g.fillStyle='#181818';g.fillRect(0,0,width,height);
        g.imageSmoothingEnabled=true;g.imageSmoothingQuality='high';
        const c=cropRect(bitmap.width,bitmap.height,width,height,crop);
        g.drawImage(bitmap,c.x,c.y,c.width,c.height,0,0,width,height);
        let blob=await toPNG(canvas);const cap=IMAGE_LIMITS[kind];
        if(blob.size>cap){
            const pix=g.getImageData(0,0,width,height).data;
            for(const colors of [256,192,128,96,64,32,16]){blob=await encodeIndexedPNG(pix,width,height,colors);if(blob.size<=cap)break;}
        }
        if(blob.size>cap)fail('Не удалось уместить PNG в допустимый размер без сильного ухудшения качества. Выберите более простой фон.');
        const sha=await hashPNG(blob),path='images/'+sha+'.png';
        return {blob,path,url:RAW_BASE+path,width,height,bytes:blob.size};
    } finally { bitmap?.close(); }
}
function requestedImages(content) {
    const refs=new Map();
    function add(v,kind) {
        const path=imagePath(v);if(!path)return;
        // A shared image referenced as a card must still satisfy the card's stricter 1 MiB cap.
        const prev=refs.get(path);
        refs.set(path,prev==='card'||prev==='hero'?prev:kind);
    }
    add(content.home?.background,'background');
    for(const name of ['home','esc']) {
        const s=content[name];if(!object(s))continue;
        add(s.hero?.image,'hero');for(const n of Array.isArray(s.news)?s.news:[])add(n?.image,'card');
    }
    return refs;
}
function pendingMap(input) {
    if(input==null)return new Map();
    if(input instanceof Map)return new Map(input);
    if(object(input))return new Map(Object.entries(input));
    fail('Некорректный список загружаемых изображений.');
}
/** Build the local publication plan without network writes or credentials.
 * Only referenced images and valid SHA-256 filenames get staged.
 */
export async function buildPlan(base,draft,pendingImages) {
    const data=mergeEdited(base,draft),refs=requestedImages(data),oldRefs=requestedImages(base);
    const pending=pendingMap(pendingImages),images=[];
    for(const [path,kind] of refs) {
        if(!pending.has(path))continue;
        const maybe=pending.get(path),blob=maybe instanceof Blob ? maybe : maybe?.blob;
        if(!HASH_PATH.test(path)||!(blob instanceof Blob))fail('Изображение не было подготовлено редактором.');
        if(blob.size>IMAGE_LIMITS[kind])fail('Изображение превышает допустимый размер для карточки или фона.');
        const size=await inspectPNG(blob);const sha=await hashPNG(blob);
        if(path!=='images/'+sha+'.png')fail('Контрольная сумма изображения не совпадает с именем.');
        images.push({path,blob,sha256:sha,...size});
    }
    const json=JSON.stringify(data,null,2)+'\n';
    if(encoder.encode(json).length>256*1024)fail('Файл content.json превышает допустимый размер.');
    return {data,json,images,refs,oldRefs,files:[{path:'content.json',blob:new Blob([json],{type:'application/json'})},...images.map(({path,blob})=>({path,blob}))]};
}
function statusError(code, method) {
    if(code===401||code===403) return 'GitHub не разрешил доступ. Проверьте срок действия PAT, выбранный репозиторий и право Contents: Read and write.';
    if(code===404) return 'Репозиторий, ветка или файл не найдены.';
    if(code===409||code===422) return method==='PATCH'?'Ветка изменилась или защищена. Загрузите свежую версию и повторите публикацию.':'GitHub отклонил изменение. Проверьте актуальность ветки и права.';
    if(code===429)return 'Слишком много запросов GitHub. Повторите позже.';
    return 'Ошибка GitHub (HTTP '+code+').';
}
function requireSha(value) { if(typeof value!=='string'||!SHA.test(value))fail('Некорректная версия GitHub.');return value; }
/** Memory-only GitHub session; publishing targets the one existing ROMPA repo/main only.
 * A public read-only session can offer previews/local export before requesting an access token.
 * The PAT is captured in closure, never serialized to DOM storage, files, URLs, or errors.
 */
export async function connect({owner=OWNER,repo=REPO,branch=BRANCH,token='',fetchImpl=globalThis.fetch}={}) {
    if(owner!==OWNER||repo!==REPO||branch!==BRANCH)fail('Редактор предназначен только для '+OWNER+'/'+REPO+' / '+BRANCH+'.');
    if(typeof token!=='string')fail('Некорректный токен GitHub.');
    let secret=token.trim();token='';
    if(secret&&(!/^[A-Za-z0-9_]{15,300}$/.test(secret))) { secret='';fail('Проверьте GitHub PAT.'); }
    let closed=false,busy=false,base=null,head=null,tree=null;
    const authenticated=Boolean(secret);
    let writerVerified=false,accessLocked=false;
    // The repo metadata proves the authenticated account's permission to push.
    // It cannot prove the token's narrower Contents write scope; GitHub enforces
    // both account access and token scope at the actual authorized write.
    function denyAccess(message,status) {
        writerVerified=false;accessLocked=true;secret='';
        const err=new Error(message||'Нет подтверждённого права записи в репозиторий ROMPA.');
        err.code='ACCESS_DENIED';err.accessDenied=true;
        if(status!==undefined)err.status=status;
        throw err;
    }
    function requireWriter(){
        if(!secret||accessLocked||!writerVerified)denyAccess('Подключите собственный GitHub PAT и право записи в репозиторий ROMPA.');
    }
    const ctl=new AbortController();
    async function request(path,{method='GET',body}={}) {
        if(closed)fail('Сессия редактора закрыта.');
        if(accessLocked)denyAccess('Доступ к редактору закрыт. Подключитесь заново.');
        if(method!=='GET')requireWriter();
        if(typeof path!=='string'||(path!==''&&!path.startsWith('/'))||path.startsWith('//')||path.includes('\\'))fail('Некорректный GitHub API path.');
        const headers={'Accept':'application/vnd.github+json','X-GitHub-Api-Version':'2022-11-28'};
        if(secret)headers.Authorization='Bearer '+secret;
        if(body!==undefined)headers['Content-Type']='application/json';
        let res;
        try { res=await fetchImpl(API_BASE+path,{method,headers,body:body===undefined?undefined:JSON.stringify(body),
            credentials:'omit',cache:'no-store',redirect:'error',referrerPolicy:'no-referrer',signal:ctl.signal}); }
        catch { fail(closed?'Сессия редактора закрыта.':'Не удалось связаться с GitHub. Проверьте интернет и повторите.'); }
        if(!res.ok){
            if(secret&&(res.status===401||res.status===403)){
                denyAccess('GitHub не подтвердил доступ. Сессия закрыта; проверьте право записи и срок действия собственного PAT.',res.status);
            }
            const err=new Error(statusError(res.status,method));err.status=res.status;throw err;
        }
        try { return await res.json(); } catch { fail('GitHub вернул некорректный ответ.'); }
    }
    async function readHead() { const r=await request('/git/ref/heads/'+BRANCH);if(r.object?.type!=='commit')fail('Ветка не указывает на коммит.');return requireSha(r.object.sha); }
    async function verifyRepo(requireAccess=authenticated) {
        // A public repo GET is not authentication. Never infer writer permission from
        // a nonempty token, a successful GET, a missing permissions object, or admin alone.
        if(requireAccess&&(!secret||accessLocked))denyAccess('Доступ к редактору закрыт. Подключитесь заново.');
        let repoMeta;
        try { repoMeta=await request(''); }
        catch(err) {
            if(requireAccess&&!err.accessDenied)denyAccess('Не удалось подтвердить право записи в репозиторий ROMPA. Подключитесь заново.',err.status);
            throw err;
        }
        if(!object(repoMeta)||repoMeta.private!==false||typeof repoMeta.full_name!=='string'||
            repoMeta.full_name.toLowerCase()!==(OWNER+'/'+REPO).toLowerCase()){
            if(requireAccess)denyAccess('Требуется исходный публичный репозиторий ROMPA.');
            fail('Требуется исходный публичный репозиторий ROMPA.');
        }
        if(requireAccess){
            if(repoMeta.archived===true||repoMeta.disabled===true||!object(repoMeta.permissions)||!has(repoMeta.permissions,'push')||repoMeta.permissions.push!==true)denyAccess('Нет права записи в репозиторий ROMPA. Владелец репозитория может выдать доступ через GitHub.');
            writerVerified=true;
        }
        return true;
    }
    async function readSnapshot() {
        await verifyRepo();
        const h=await readHead(),c=await request('/git/commits/'+h);
        const t=requireSha(c.tree?.sha);
        const file=await request('/contents/content.json?ref='+h);
        if(file.type!=='file'||file.encoding!=='base64'||file.size>256*1024)fail('Не удалось безопасно прочитать content.json.');
        let manifest;
        try { manifest=JSON.parse(decoder.decode(decodeBase64(file.content))); } catch { fail('content.json повреждён или имеет неверную кодировку.'); }
        if(!object(manifest))fail('content.json должен быть объектом.');
        return {base:manifest,head:h,tree:t};
    }
    const session={
        get data(){ if(closed)fail('Сессия редактора закрыта.');return normalize(base); },
        get head(){return head;},
        get canPublish(){return Boolean(secret)&&writerVerified&&!closed&&!accessLocked;},
        async verifyAccess(){
            if(closed||accessLocked||!authenticated)denyAccess('Доступ к редактору закрыт. Подключитесь заново.');
            // The ongoing operation performs its own verification. Don't overlap fetches.
            if(busy){requireWriter();return true;}
            busy=true;
            try{return await verifyRepo(true);}
            finally{busy=false;}
        },
        async export(data,pendingImages){if(closed)fail('Сессия редактора закрыта.');return buildPlan(base,data,pendingImages);},
        async publish(draft,pendingImages,{dryRun=false}={}) {
            if(closed)fail('Сессия редактора закрыта.');
            if(busy)fail('Публикация уже выполняется.');
            busy=true;
            try {
                const plan=await buildPlan(base,draft,pendingImages);
                if(dryRun)return plan;
                requireWriter();
                await verifyRepo(true);
                if(await readHead()!==head)fail('Ветка уже обновилась. Сохраните локальный черновик, загрузите свежую версию и повторите.');
                // Prevent broken file references; only validate NEW image references not staged by this editor.
                const staging=new Set(plan.images.map(x=>x.path));
                for(const path of plan.refs.keys())if((!plan.oldRefs.has(path)||IMAGE_LIMITS[plan.refs.get(path)]<IMAGE_LIMITS[plan.oldRefs.get(path)])&&!staging.has(path)){
                    // Same-repo existing image = optionally reusable. It must already be a PNG file of the right size.
                    const image=await request('/contents/'+path+'?ref='+head);
                    if(image.type!=='file'||!Number.isFinite(image.size)||image.size>IMAGE_LIMITS[plan.refs.get(path)]||image.size<33)
                        fail('Ссылочное изображение отсутствует или слишком велико. Загрузите файл заново.');
                    const source=image.encoding==='base64'&&image.content ? image : await request('/git/blobs/'+requireSha(image.sha));
                    const p=decodeBase64(source.content);
                    if(p.length!==image.size)fail('Размер существующего изображения не совпадает. Загрузите файл заново.');
                    await inspectPNG(new Blob([p],{type:'image/png'}));
                }
                // Confirm access directly before the first Git mutation, including after any
                // potentially lengthy image verification/download.
                await verifyRepo(true);
                const paths=[];
                const createBlob=async blob=>{
                    const r=await request('/git/blobs',{method:'POST',body:{content:bytesBase64(new Uint8Array(await blob.arrayBuffer())),encoding:'base64'}});
                    return requireSha(r.sha);
                };
                for(const x of plan.images)paths.push({path:x.path,mode:'100644',type:'blob',sha:await createBlob(x.blob)});
                paths.push({path:'content.json',mode:'100644',type:'blob',sha:await createBlob(new Blob([plan.json]))});
                const nextTree=requireSha((await request('/git/trees',{method:'POST',body:{base_tree:tree,tree:paths}})).sha);
                if(nextTree===tree){base=plan.data;return normalize(base);}
                // A fresh branch read BEFORE commit; a non-forced ref update rejects a concurrent normal commit after it.
                if(await readHead()!==head)fail('Ветка обновилась во время загрузки. Ничего не опубликовано; загрузите свежую версию.');
                const nextCommit=requireSha((await request('/git/commits',{method:'POST',body:{message:'Project ROMPA: обновить меню и новости',tree:nextTree,parents:[head]}})).sha);
                if(await readHead()!==head)fail('Ветка обновилась во время публикации. Ничего не опубликовано; загрузите свежую версию.');
                // Collaborator may have been removed while uploading immutable Git objects.
                // Recheck immediately before the single branch update; never publish without it.
                await verifyRepo(true);
                let applied;
                try { applied=await request('/git/refs/heads/'+BRANCH,{method:'PATCH',body:{sha:nextCommit,force:false}}); }
                catch(err) {
                    if(err.accessDenied)throw err;
                    // A network response can be lost after the update actually succeeds. Verify head when possible.
                    try { if(await readHead()===nextCommit)applied={object:{sha:nextCommit}}; } catch {}
                    if(!applied){if(!err.status)fail('GitHub не подтвердил результат. Проверьте текущий коммит и обновите редактор перед повторной публикацией.');throw err;}
                }
                if(applied.object?.sha!==nextCommit)fail('GitHub не подтвердил публикацию. Проверьте текущий коммит перед повтором.');
                base=plan.data;head=nextCommit;tree=nextTree;
                return normalize(base);
            } finally {busy=false;}
        },
        async refresh(){
            if(closed||busy)fail('Сессия занята или закрыта.');
            busy=true;
            try{const x=await readSnapshot();base=x.base;head=x.head;tree=x.tree;return normalize(base);}
            finally{busy=false;}
        },
        close(){closed=true;writerVerified=false;accessLocked=true;secret='';base=null;head=null;tree=null;ctl.abort();}
    };
    try { const x=await readSnapshot();base=x.base;head=x.head;tree=x.tree;return session; }
    catch (err) {session.close();throw err;}
}
/** Downloadable ZIP export: content.json and only referenced local PNGs. Store-only because
 * PNG is already compressed; UTF-8 filenames, CRC32, no network/credential metadata.
 */
export async function makeExportZip(plan) {
    if (!plan || !Array.isArray(plan.files) || plan.files.length<1 || plan.files.length>20)fail('Некорректный архив черновика.');
    const chunks=[],central=[];let offset=0;
    for(const entry of plan.files) {
        const {path,blob}=entry;
        if((path!=='content.json'&&!HASH_PATH.test(path))||!(blob instanceof Blob))fail('Некорректный файл архива.');
        const bytes=new Uint8Array(await blob.arrayBuffer()),name=encoder.encode(path),crc=crc32(bytes);
        const local=new Uint8Array(30+name.length),l=new DataView(local.buffer);
        l.setUint32(0,0x04034b50,true);l.setUint16(4,20,true);l.setUint16(6,0x0800,true);
        l.setUint32(14,crc,true);l.setUint32(18,bytes.length,true);l.setUint32(22,bytes.length,true);l.setUint16(26,name.length,true);local.set(name,30);
        chunks.push(local,bytes);
        const c=new Uint8Array(46+name.length),v=new DataView(c.buffer);
        v.setUint32(0,0x02014b50,true);v.setUint16(4,20,true);v.setUint16(6,20,true);v.setUint16(8,0x0800,true);
        v.setUint32(16,crc,true);v.setUint32(20,bytes.length,true);v.setUint32(24,bytes.length,true);v.setUint16(28,name.length,true);
        v.setUint32(42,offset,true);c.set(name,46);central.push(c);offset+=local.length+bytes.length;
    }
    const size=central.reduce((n,c)=>n+c.length,0),end=new Uint8Array(22),v=new DataView(end.buffer);
    v.setUint32(0,0x06054b50,true);v.setUint16(8,central.length,true);v.setUint16(10,central.length,true);v.setUint32(12,size,true);v.setUint32(16,offset,true);
    return new Blob([...chunks,...central,end],{type:'application/zip'});
}
