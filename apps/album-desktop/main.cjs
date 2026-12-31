const { app, BrowserWindow, dialog, ipcMain, nativeImage } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const { createHash, randomUUID } = require('node:crypto');
const { pathToFileURL } = require('node:url');
const entry = path.join(__dirname, 'index.html');
const MB = 1024 * 1024;
const limit = 96 * MB;
const album = { name:'UR-Album project', extensions:['uralbum'] };
const jpeg = { name:'JPEG proof', extensions:['jpg'] };
const image = { name:'Photos', extensions:['jpg','jpeg','png'] };
async function read(file, max) {
  const info = await fs.stat(file);
  if (!info.isFile() || info.size > max) throw Error('File size exceeds the local limit.');
  return fs.readFile(file);
}
async function photo(file) {
  const data = await read(file, 50*MB);
  const src = nativeImage.createFromBuffer(data);
  if (src.isEmpty()) throw Error('Unreadable photo');
  const {width,height} = src.getSize();
  const thumb = Math.max(width,height) <= 1600 ? src :
    src.resize(width > height ? {width:1600} : {height:1600});
  return { id:createHash('sha256').update(data).digest('hex'), name:path.basename(file),
    preview:thumb.toJPEG(90).toString('base64') };
}
async function write(win, filter, suggested, bytes) {
  const {filePath} = await dialog.showSaveDialog(win, {filters:[filter], defaultPath:suggested});
  if (!filePath) return false;
  if (path.extname(filePath).toLowerCase() !== '.' + filter.extensions[0]) throw Error('Check the file extension.');
  if (filter === jpeg) {
    // Proofs must never overwrite an original photo.
    await fs.writeFile(filePath,bytes,{flag:'wx'});
  } else {
    try {
      const existing = JSON.parse((await read(filePath,limit)).toString('utf8'));
      if (existing?.doc?.version !== 1 || !Array.isArray(existing.assets)) throw Error('Choose a new project filename.');
    } catch(error) {
      if (error.code !== 'ENOENT') throw Error('Choose a new project filename.');
    }
    const temp = filePath+'.'+randomUUID()+'.tmp';
    await fs.writeFile(temp,bytes,{flag:'wx'});
    try { await fs.rename(temp,filePath); }
    catch(error) { await fs.unlink(temp); throw error; }
  }
  return true;
}
app.setName('UR-Album');
app.whenReady().then(async () => {
  const { validate } = await import('./model.mjs');
  let assets = new Map(), dirty = false;
  const win = new BrowserWindow({width:1440,height:920,minWidth:1060,minHeight:720,
    title:'UR-Album',autoHideMenuBar:true,backgroundColor:'#161618',
    icon:path.join(__dirname,'../../packages/studio-theme/brand/ur-album.png'),
    webPreferences:{preload:path.join(__dirname,'preload.cjs'),sandbox:true,contextIsolation:true,nodeIntegration:false}});
  win.removeMenu();
  win.webContents.setWindowOpenHandler(() => ({action:'deny'}));
  win.webContents.on('will-navigate', event => event.preventDefault());
  win.webContents.session.setPermissionRequestHandler((_wc,_perm,answer) => answer(false));
  const trusted = e => e.sender === win.webContents && e.senderFrame?.url === pathToFileURL(entry).href;
  const handle = (name, fn) => ipcMain.handle('album:'+name, (e,...args) => {
    if (!trusted(e)) throw Error('Unexpected window');
    return fn(...args);
  });
  ipcMain.on('album:dirty',(e,state) => { if (trusted(e)) dirty = Boolean(state); });
  win.on('close', e => {
    if (dirty && dialog.showMessageBoxSync(win,{type:'question',message:'Discard unsaved album changes?',
      buttons:['Keep editing','Discard'],cancelId:0,defaultId:0}) !== 1) e.preventDefault();
  });
  handle('new', () => { assets.clear(); });
  handle('import',async () => {
    const {filePaths} = await dialog.showOpenDialog(win,{filters:[image],properties:['openFile','multiSelections']});
    const added = [];
    let skipped = 0, used = [...assets.values()].reduce((n,p)=>n+p.preview.length,0);
    for (const file of filePaths) {
      if (assets.size >= 120) { skipped++; continue; }
      try {
        const item = await photo(file);
        if (assets.has(item.id) || used+item.preview.length > limit-2*MB) { skipped++; continue; }
        assets.set(item.id,item);
        used += item.preview.length;
        added.push(item);
      } catch { skipped++; }
    }
    return {added,skipped};
  });
  handle('save',async doc => {
    if (!validate(doc, assets)) throw Error('Check the album before saving.');
    const bytes = Buffer.from(JSON.stringify({doc, assets:[...assets.values()]}));
    if (bytes.length > limit) throw Error('Project exceeds 96 MiB.');
    return write(win,album,'Wedding.uralbum',bytes);
  });
  handle('open',async () => {
    const {filePaths} = await dialog.showOpenDialog(win,{filters:[album],properties:['openFile']});
    if (!filePaths.length) return;
    const book = JSON.parse((await read(filePaths[0],limit)).toString('utf8'));
    if (!Array.isArray(book?.assets) || book.assets.length>120) throw Error('Invalid library.');
    const next = new Map();
    for (const p of book.assets) {
      if (typeof p.id!=='string' || !/^[0-9a-f]{64}$/.test(p.id) || next.has(p.id) ||
          typeof p.name!=='string' || p.name.length>512 || typeof p.preview!=='string' ||
          !p.preview.startsWith('/9j/') || p.preview.length > 10*MB) throw Error('Invalid preview.');
      const preview = nativeImage.createFromBuffer(Buffer.from(p.preview,'base64'));
      const { width,height } = preview.getSize();
      if (preview.isEmpty() || Math.max(width,height)>1600) throw Error('Invalid preview dimensions.');
      next.set(p.id,p);
    }
    if (!validate(book.doc,next)) throw Error('Invalid project or newer file version.');
    assets = next;
    return book;
  });
  handle('proof',async (bytes,num) => {
    if (!(bytes instanceof Uint8Array) || bytes.length>12*MB || bytes[0]!==255 || bytes[1]!==216 ||
       !Number.isInteger(num)) throw Error('Invalid proof.');
    return write(win,jpeg,'Spread-'+num+'-proof.jpg',bytes);
  });
  await win.loadFile(entry);
});
app.on('window-all-closed',()=>app.quit());
