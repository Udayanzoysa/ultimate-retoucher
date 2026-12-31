import {test} from 'node:test';
import assert from 'node:assert/strict';
import {arrange,autoBuild,bestLayout,frame,project,ratio,sizes,styles,validate} from '../model.mjs';
test('All spread sizes, frame counts and layouts stay inside the paper at maximum spacing',()=>{
  for (const i of sizes.keys()) for (const j of styles.keys()) for (let n=1;n<=6;n++) {
    const width = ratio(i)*1000;
    const rects = arrange(n,j,width,1000,50,120,true);
    assert.equal(rects.length,n);
    for (const [index,a] of rects.entries()) {
      assert.ok(a.w>0 && a.h>0 && a.x>=119.99 && a.y>=119.99 && a.x+a.w<=width-119.99 && a.y+a.h<=804.01);
      for (const b of rects.slice(index+1)) assert.ok(a.x+a.w<=b.x || b.x+b.w<=a.x || a.y+a.h<=b.y || b.y+b.h<=a.y);
    }
  }
});
test('Batch order survives the partial final spread and each item appears once',()=>{
  const ids = Array.from({length:119},(_,i)=>String(i));
  for (let n=1;n<=6;n++) {
    const pages = autoBuild(ids,n);
    assert.deepEqual(pages.flatMap(s=>s.photos.map(p=>p.id)),ids);
    assert.equal(pages.length,Math.ceil(ids.length/n));
  }
  assert.throws(()=>autoBuild(ids,0));
});
test('Auto-build matches one portrait and two horizontal images to a split layout',()=>{
  assert.equal(bestLayout([1,2,2],0),1);
  assert.equal(bestLayout([.67,.67,.67],0),0);
});
test('Project round trip rejects newer schemas, unknown photos and invalid crops',()=>{
  const a = project(), ids = new Set(['a']);
  a.spreads[0].photos = [frame('a')];
  assert.ok(validate(JSON.parse(JSON.stringify(a)),ids));
  assert.ok(!validate({...a,version:2},ids));
  assert.ok(!validate(a,new Set()));
  a.spreads[0].photos[0].x = 1.4;
  assert.ok(!validate(a,ids));
});
