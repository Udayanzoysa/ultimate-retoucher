import {sizes,styles,papers,capacity,project,empty,frame,ratio,arrange,autoBuild} from './model.mjs';
const $ = id => document.getElementById(id);
const api = window.studio;
let doc = project(), at = 0, selected = -1, busy = false, dirty = false;
const assets = new Map(), undo = [], redo = [];
const spread = () => doc.spreads[at];
const current = () => spread().photos[selected];
const tell = message => $('status').textContent = message;
function changed(value) {
  dirty = value;
  $('state').textContent = dirty ? 'Unsaved' : 'Local project';
  api.dirty(value);
}
function remember() {
  undo.push(structuredClone({doc,at}));
  if (undo.length>40) undo.shift();
  redo.length = 0;
  changed(true);
}
function edit(fn) {
  remember();
  fn();
  render();
}
function history(from,to) {
  if (!from.length) return;
  to.push({doc,at});
  ({doc,at} = from.pop());
  selected = -1;
  changed(true);
  render();
}
function go(i) {
  at = Math.max(0,Math.min(i,doc.spreads.length-1));
  selected = -1;
  render();
}
const H = 1000;
const width = () => H * ratio(doc.size);
function rects(s) {
  return arrange(s.photos.length,s.layout,width(),H,s.gap,s.margin,s.caption);
}
function crop(p,r) {
  const img = assets.get(p.id);
  const scale = Math.max(r.w/img.naturalWidth,r.h/img.naturalHeight)*p.zoom;
  return {img,w:scale*img.naturalWidth,h:scale*img.naturalHeight};
}
function draw(canvas,s,editing=false,pixels=2400) {
  canvas.width = pixels;
  canvas.height = Math.round(pixels/ratio(doc.size));
  const c = canvas.getContext('2d');
  c.scale(canvas.width/width(),canvas.height/H);
  c.fillStyle = s.paper;
  c.fillRect(0,0,width(),H);
  rects(s).forEach((r,i) => {
    const p = s.photos[i], {img,w,h} = crop(p,r);
    c.save();
    c.beginPath(); c.rect(r.x,r.y,r.w,r.h); c.clip();
    c.drawImage(img,r.x-(w-r.w)*p.x,r.y-(h-r.h)*p.y,w,h);
    c.restore();
    if (editing && selected===i) {
      c.lineWidth = 7;
      c.strokeStyle = '#768ef7';
      c.strokeRect(r.x+3,r.y+3,r.w-6,r.h-6);
    }
  });
  if (s.caption) {
    c.font = '44px Georgia';
    c.textAlign = 'center';
    c.fillStyle = s.paper===papers[3] ? papers[0] : papers[3];
    c.fillText(s.caption,width()/2,H-s.margin-20,width()-s.margin*2);
  }
  if (editing && $('guides').checked && assets.size) {
    c.setLineDash([12,10]);
    c.strokeStyle = '#77798d';
    c.lineWidth = 2.5;
    c.beginPath(); c.moveTo(width()/2,0); c.lineTo(width()/2,H); c.stroke();
  }
}
function button(parent,label,click,on=false) {
  const b = document.createElement('button');
  b.textContent = label;
  b.onclick = click;
  b.classList.toggle('on',on);
  parent.append(b);
  return b;
}
function library() {
  const used = new Set(doc.spreads.flatMap(s=>s.photos.map(p=>p.id)));
  const bin = $('bin');
  bin.replaceChildren();
  $('count').textContent = assets.size + ' imported';
  $('used').textContent = used.size + ' placed';
  $('auto').disabled = used.size === assets.size;
  for (const [id,img] of assets) {
    if ($('unused').checked && used.has(id)) continue;
    const b = button(bin,'',()=>place(id));
    b.title = img.alt;
    b.append(img);
    b.draggable = true;
    img.draggable = false;
    b.ondragstart = e => e.dataTransfer.setData('text/plain',id);
    if (used.has(id)) {
      const mark = document.createElement('span');
      mark.textContent = '✓'; b.append(mark);
    }
  }
  if (!bin.children.length) {
    const p = document.createElement('p');
    p.textContent = assets.size ? 'All photos placed' : 'JPEG or PNG · up to 120 photos';
    bin.append(p);
  }
}
function render() {
  const s = spread();
  $('name').value = doc.name;
  $('size').selectedIndex = doc.size;
  $('number').textContent = 'Spread '+(at+1);
  $('measure').textContent = sizes[doc.size]+' in';
  $('total').textContent = doc.spreads.length;
  $('intro').hidden = !!(assets.size || s.caption || s.paper!==papers[0]);
  $('board').style.width = 'min(100cqw, '+(100*ratio(doc.size))+'cqh)';
  $('undo').disabled = !undo.length;
  $('redo').disabled = !redo.length;
  $('left').disabled = $('prev').disabled = $('back').disabled = !at;
  $('right').disabled = $('next').disabled = $('forward').disabled = at===doc.spreads.length-1;
  $('delete').disabled = doc.spreads.length===1;
  $('proof').disabled = !(s.photos.length || s.caption);
  for (const field of ['margin','gap','caption']) $(field).value = s[field];
  for (const field of ['remove','reset','zoom']) $(field).disabled = !current();
  $('earlier').disabled = selected <= 0;
  $('later').disabled = selected < 0 || selected >= s.photos.length-1;
  $('zoom').value = current()?.zoom ?? 1;
  [...$('layouts').children].forEach((b,i)=>b.classList.toggle('on',s.layout===i));
  [...$('paper').children].forEach((b,i)=>b.classList.toggle('on',s.paper===papers[i]));
  library();
  draw($('page'),s,true);
  $('strip').replaceChildren();
  doc.spreads.forEach((item,i)=>{
    const b = button($('strip'),String(i+1).padStart(2,'0'),()=>go(i),i===at);
    const mini = document.createElement('canvas');
    draw(mini,item,false,180);
    b.prepend(mini);
    if (i===at) b.setAttribute('aria-current','page');
  });
  $('strip').children[at].scrollIntoView({block:'nearest',inline:'nearest'});
  if ($('viewer').open) {
    $('title').textContent = doc.name+'  /  '+(at+1)+' of '+doc.spreads.length;
    draw($('large'),s);
  }
  tell(current() ? 'Drag to reposition the crop. Drop a photo to replace it.' : 'Click a photo to add it or drag it onto the spread.');
}
function place(id,index=-1) {
  if (!assets.has(id)) return;
  if (index<0 && spread().photos.length>=capacity) return tell('Six photos per spread. Add another spread.');
  edit(()=>{
    selected = index<0 ? spread().photos.length : index;
    spread().photos[selected] = frame(id);
  });
}
function point(e) {
  const r = $('page').getBoundingClientRect();
  return {x:(e.clientX-r.x)*width()/r.width,y:(e.clientY-r.y)*H/r.height};
}
const hit = p => rects(spread()).findIndex(r => p.x>=r.x && p.x<r.x+r.w && p.y>=r.y && p.y<r.y+r.h);
const page = $('page');
page.ondragover = e => e.preventDefault();
page.ondrop = e => { e.preventDefault(); place(e.dataTransfer.getData('text/plain'), hit(point(e))); };
let drag;
page.onpointerdown = e => {
  const origin = point(e);
  selected = hit(origin);
  render();
  if (!current()) return;
  page.setPointerCapture(e.pointerId);
  const r = rects(spread())[selected], p = current(), {w,h} = crop(p,r);
  drag = {origin,p,x:p.x,y:p.y,dx:w-r.w,dy:h-r.h};
};
const clamp = x => Math.min(1,Math.max(0,x));
page.onpointermove = e => {
  if (!drag) return;
  const d = drag, pt = point(e);
  if (!d.moved) { remember(); d.moved = true; }
  if (d.dx>0.1) d.p.x = clamp(d.x-(pt.x-d.origin.x)/d.dx);
  if (d.dy>0.1) d.p.y = clamp(d.y-(pt.y-d.origin.y)/d.dy);
  draw(page,spread(),true);
};
page.onlostpointercapture = () => { drag = null; render(); };
sizes.forEach(size => $('size').add(new Option(size)));
styles.forEach((name,i)=>{
  const b = button($('layouts'),name,()=>edit(()=>spread().layout=i));
  const icon = document.createElement('canvas');
  icon.width = 200; icon.height = 100;
  const c = icon.getContext('2d');
  c.fillStyle = '#b0b6d2';
  arrange(4,i,200,100,7,4,false).forEach(r=>c.fillRect(r.x,r.y,r.w,r.h));
  b.prepend(icon);
});
papers.forEach((paper,i)=>{
  const b = button($('paper'),'',()=>edit(()=>spread().paper=paper));
  b.style.background = paper;
  b.setAttribute('aria-label',['Ivory','Sand','Sage','Charcoal'][i]);
});
$('name').onchange = e => edit(()=>doc.name=e.target.value);
$('size').onchange = e => edit(()=>doc.size=e.target.selectedIndex);
$('caption').onchange = e => edit(()=>spread().caption=e.target.value);
for (const field of ['margin','gap','zoom']) {
  const el = $(field);
  el.oninput = () => {
    if (!el.dataset.sliding) { remember(); el.dataset.sliding = '1'; }
    (field==='zoom'?current():spread())[field] = Number(el.value);
    draw(page,spread(),true);
  };
  el.onchange = () => { delete el.dataset.sliding; render(); };
}
$('guides').onchange = render;
$('unused').onchange = library;
for (const [key,d] of [['earlier',-1],['later',1]]) $(key).onclick = () => edit(()=>{
  const frames = spread().photos;
  [frames[selected],frames[selected+d]] = [frames[selected+d],frames[selected]];
  selected += d;
});
$('reset').onclick = () => edit(()=>Object.assign(current(),frame(current().id)));
$('remove').onclick = () => edit(()=>{ spread().photos.splice(selected,1); selected=-1; });
$('undo').onclick = () => history(undo,redo);
$('redo').onclick = () => history(redo,undo);
$('prev').onclick = $('back').onclick = () => go(at-1);
$('next').onclick = $('forward').onclick = () => go(at+1);
$('preview').onclick = () => { $('viewer').showModal(); render(); };
$('close').onclick = () => $('viewer').close();
function insert(items,replace=false) {
  if (doc.spreads.length+items.length-Number(replace)>500) return tell('This build supports 500 spreads.');
  edit(()=>{
    if (!replace) at++;
    doc.spreads.splice(at,Number(replace),...items);
    selected=-1;
  });
}
$('add').onclick = () => insert([empty()]);
$('copy').onclick = () => insert([structuredClone(spread())]);
$('delete').onclick = () => edit(()=>{
  doc.spreads.splice(at,1); at=Math.min(at,doc.spreads.length-1); selected=-1;
});
for (const [key,d] of [['left',-1],['right',1]]) $(key).onclick = () => edit(()=>{
  const [s] = doc.spreads.splice(at,1);
  at+=d; doc.spreads.splice(at,0,s);
});
$('auto').onclick = () => {
  const used = new Set(doc.spreads.flatMap(s=>s.photos.map(p=>p.id)));
  const groups = autoBuild([...assets.keys()].filter(id=>!used.has(id)),Number($('batch').value),doc.size,id=>{
    const img = assets.get(id);
    return img.naturalWidth / img.naturalHeight;
  });
  insert(groups,JSON.stringify(spread())===JSON.stringify(empty()));
  tell('Auto-build used photo proportions and import order. Review crops before sharing.');
};
async function load(items) {
  for (const item of items) {
    const img = new Image();
    img.alt = item.name;
    img.src = 'data:image/jpeg;base64,'+item.preview;
    await img.decode();
    assets.set(item.id,img);
  }
}
function action(key,fn) {
  $(key).onclick = async () => {
    if (busy) return;
    busy = true; document.body.classList.add('busy');
    try { await fn(); }
    catch(error) { tell(error.message.includes('EEXIST') ? 'Choose a new filename. Photos cannot be overwritten.' : 'Could not '+key+'. '+error.message.split('Error: ').at(-1).slice(0,90)); }
    finally { busy = false; document.body.classList.remove('busy'); }
  };
}
action('import',async ()=>{
  tell('Preparing photo previews…');
  const {added,skipped} = await api.import();
  await load(added);
  if (added.length) changed(true);
  render();
  tell(added.length+' added'+(skipped?' · '+skipped+' skipped (duplicates, size or unsupported files)':''));
});
$('start').onclick = () => $('import').click();
action('save',async ()=>{
  if (await api.save(doc)) { changed(false); tell('Saved local project with embedded previews.'); }
});
action('new',async ()=>{
  if (dirty && !confirm('Discard unsaved changes and start a new project?')) return;
  await api.newAlbum();
  assets.clear();
  doc = project(); undo.length = redo.length = 0;
  changed(false); go(0);
});
action('open',async ()=>{
  if (dirty && !confirm('Discard unsaved changes if another album opens?')) return;
  const book = await api.open();
  if (!book) return;
  assets.clear();
  await load(book.assets);
  doc = book.doc; undo.length = redo.length = 0;
  changed(false); go(0);
});
action('proof',async ()=>{
  const canvas = document.createElement('canvas');
  draw(canvas,spread());
  const blob = await new Promise(resolve=>canvas.toBlob(resolve,'image/jpeg',.92));
  if (await api.proof(new Uint8Array(await blob.arrayBuffer()),at+1)) tell('JPEG proof saved · 2400 px wide · for review only');
});
window.onkeydown = e => {
  if (busy || drag || e.target.matches('input, select')) return;
  const key = e.key.toLowerCase();
  if (key==='arrowleft' || key==='arrowright') go(at+(key==='arrowleft'?-1:1));
  if ($('viewer').open || !(e.ctrlKey||e.metaKey)) return;
  const id = {z:e.shiftKey?'redo':'undo',y:'redo',s:'save',o:'open',i:'import'}[key];
  if (id) { e.preventDefault(); $(id).click(); }
};
changed(false);
render();
