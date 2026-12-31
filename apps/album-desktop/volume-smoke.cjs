// Exercise the internal preview limit with generated test fixtures based on our UR logo.
// This is a workflow check only. It is not a large-camera-image performance benchmark.
const dep = require('./launch.cjs');
const { _electron } = dep('playwright-core');
const path = require('node:path');
const fs = require('node:fs/promises');
const os = require('node:os');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const hash = async file => createHash('sha256').update(await fs.readFile(file)).digest('hex');
(async()=>{
  const dir = await fs.mkdtemp(path.join(os.tmpdir(),'ur-album-volume-'));
  const album = path.join(dir,'volume.uralbum');
  const proof = path.join(dir,'test.jpg');
  const source = path.join(__dirname,'../../packages/studio-theme/brand/ur-album.png');
  const env = {...process.env};
  delete env.ELECTRON_RUN_AS_NODE;
  const app = await _electron.launch({
    executablePath:process.argv[2] || dep('electron'),
    args:['--user-data-dir='+dir,...(process.argv[2]?[]:[__dirname])],env,timeout:40000
  });
  try {
    const page = await app.firstWindow();
    page.setDefaultTimeout(45000);
    await page.waitForSelector('#strip button');
    const files = Array.from({length:121},(_,i)=>path.join(dir,'fixture-'+i+'.jpg'));
    for (const [i,file] of files.entries()) {
      const data = await page.evaluate(async ({i,src})=>{
        const img = new Image();
        img.src = src;
        await img.decode();
        const c = document.createElement('canvas');
        c.width = i%2===0 ? 420 : 600;
        c.height = i%2===0 ? 600 : 420;
        const ctx = c.getContext('2d');
        ctx.drawImage(img,0,0,400,400);
        ctx.font = '40px sans-serif';
        ctx.fillStyle = 'white';
        ctx.fillText('Test '+i,25,55);
        return c.toDataURL('image/jpeg',.88).split(',')[1];
      },{i,src:await page.locator('header img').evaluate(img=>img.src)});
      await fs.writeFile(file,Buffer.from(data,'base64'));
    }
    const orig = await Promise.all([...files,source].map(hash));
    await app.evaluate(({dialog},{files,album,proof})=>{
      const queue = [[files[0],...files], [album], [proof]];
      dialog.showOpenDialog = async ()=>({filePaths:queue.shift()});
      dialog.showSaveDialog = async (_win,opts)=>({filePath:opts.defaultPath.endsWith('.jpg')?proof:album});
      dialog.showMessageBoxSync = ()=>1;
    },{files,album,proof});
    const idle = ()=>page.waitForFunction(()=>!document.body.classList.contains('busy'));
    await page.click('#start');
    await idle();
    assert.equal(await page.locator('#bin button').count(),120);
    assert.match(await page.locator('#status').innerText(),/2 skipped/);
    await page.selectOption('#batch','4');
    await page.click('#auto');
    assert.equal(await page.locator('#strip button').count(),30);
    await page.click('#save');
    await idle();
    const saved = JSON.parse(await fs.readFile(album,'utf8'));
    assert.deepEqual(saved.doc.spreads.flatMap(s=>s.photos.map(p=>p.id)),orig.slice(0,120));
    await page.click('#new');
    await idle();
    await page.click('#open');
    await idle();
    assert.equal(await page.locator('#strip button').count(),30);
    await page.click('#strip button:last-child');
    await page.click('#proof');
    await idle();
    await page.click('#new');
    await idle();
    await page.click('#import');
    await idle();
    assert.equal(await page.locator('#bin button').count(),1);
    assert.deepEqual(await Promise.all([...files,source].map(hash)),orig);
    console.log('PASS • 120 small JPEGs, duplicate and cap handling, 30 spreads, saved order, reopen, proof reimport, unchanged originals');
  } finally {
    await app.close();
  }
})().catch(e=>{ console.error(e); process.exitCode=1; });
