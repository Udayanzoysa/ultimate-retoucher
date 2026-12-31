const fs = require('node:fs');
const path = require('node:path');
const dep = require('./launch.cjs');
const {version,productName} = require('./package.json');
if (process.platform!=='win32' || process.arch!=='x64') throw Error('Build on Windows x64.');
const electron = path.dirname(dep('electron'));
const parent = path.resolve(process.argv[2] || path.join(__dirname,'release'));
const dest = path.join(parent,productName+'-'+version+'-win-x64');
fs.mkdirSync(parent,{recursive:true});
fs.mkdirSync(dest);
for(const file of fs.readdirSync(electron)) {
  if (file==='resources') continue;
  fs.cpSync(path.join(electron,file),path.join(dest,file==='electron.exe'?productName+'.exe':file),{recursive:true});
}
const base=path.join(dest,'resources','app');
const app=path.join(base,'apps','album-desktop');
fs.mkdirSync(app,{recursive:true});
fs.writeFileSync(path.join(base,'package.json'),JSON.stringify({
  name:'ur-album',version,productName,main:'apps/album-desktop/main.cjs'
}));
for(const file of ['index.html','main.cjs','preload.cjs','model.mjs','studio.css','studio.mjs']) {
  fs.copyFileSync(path.join(__dirname,file),path.join(app,file));
}
for(const file of ['tokens.css','fonts.css','fonts/InterVariable.woff2','fonts/LICENSE.txt','brand/ur-album.png']){
  const rel = path.join('packages','studio-theme',file);
  fs.mkdirSync(path.dirname(path.join(base,rel)),{recursive:true});
  fs.copyFileSync(path.join(__dirname,'../..',rel),path.join(base,rel));
}
console.log(path.join(dest,productName+'.exe'));
