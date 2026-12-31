export const sizes = ['24 × 12', '30 × 12', '36 × 12', '20 × 10', '18 × 12'];
export const styles = ['Balanced', 'Lead left', 'Lead right', 'Columns'];
export const papers = ['#fffefa', '#f3e8db', '#d9ded7', '#212025'];
export const capacity = 6;
export const empty = () => ({ photos: [], layout: 0, gap: 14, margin: 44, paper: papers[0], caption: '' });
export const project = () => ({ version: 1, name: 'Untitled wedding', size: 0, spreads: [empty()] });
export const frame = id => ({ id, x: .5, y: .5, zoom: 1 });
export const ratio = size => {
  const [w,h] = sizes[size].split(' × ').map(Number);
  return w/h;
};
export function arrange(count, style, width, height, gap, margin, caption) {
  if (!count) return [];
  const w = width - margin * 2, h = height - margin * 2 - (caption ? 76 : 0);
  const out = [];
  function grid(n, x, span, rows) {
    const rh = (h - gap * (rows - 1)) / rows;
    for (let r = 0; r < rows; r++) {
      const cols = Math.ceil(n / (rows - r));
      const cw = (span - gap * (cols - 1)) / cols;
      for (let c = 0; c < cols; c++) out.push({ x:x+c*(cw+gap), y:margin+r*(rh+gap), w:cw, h:rh });
      n -= cols;
    }
  }
  if (count > 1 && (style === 1 || style === 2)) {
    const lead = (w-gap) * (count === 2 ? .62 : .5);
    grid(1, style === 1 ? margin : width-margin-lead, lead, 1);
    grid(count-1, style === 1 ? margin+lead+gap : margin, w-gap-lead, count > 2 ? 2 : 1);
  } else grid(count, margin, w, style === 3 || count <= 3 ? 1 : 2);
  return out;
}
// Score the fraction of each source visible after cover cropping. Keep file order.
export function bestLayout(aspects, size) {
  let best = 0, score = -Infinity;
  const {gap,margin} = empty();
  for (const style of styles.keys()) {
    const boxes = arrange(aspects.length,style,1000*ratio(size),1000,gap,margin,false);
    const visible = boxes.map((r,i)=>{
      const fit = (r.w/r.h)/aspects[i];
      return Math.min(fit,1/fit);
    });
    const quality = visible.reduce((sum,v)=>sum+v,0) + Math.min(...visible)*.5;
    if (quality > score) { score=quality; best=style; }
  }
  return best;
}
export function autoBuild(ids, perSpread, size=0, aspect=()=>1) {
  if (!Number.isInteger(perSpread) || perSpread < 1 || perSpread > capacity) throw Error('Invalid group size');
  const pages = [];
  for (let i=0; i<ids.length; i+=perSpread) {
    const photos = ids.slice(i,i+perSpread).map(frame);
    pages.push({ ...empty(), photos, layout: bestLayout(photos.map(p=>aspect(p.id)),size) });
  }
  return pages;
}
export function validate(doc, ids) {
  const num = (v, lo, hi) => Number.isFinite(v) && v >= lo && v <= hi;
  const index = (v, list) => Number.isInteger(v) && num(v,0,list.length-1);
  const label = v => typeof v === 'string' && v.length <= 80;
  if (doc?.version !== 1 || !index(doc.size,sizes) || !label(doc.name) ||
      !Array.isArray(doc.spreads) || !num(doc.spreads.length,1,500)) return false;
  return doc.spreads.every(s => s && index(s.layout,styles) && label(s.caption) &&
    num(s.margin,0,120) && num(s.gap,0,50) && papers.includes(s.paper) &&
    Array.isArray(s.photos) && s.photos.length <= capacity &&
    s.photos.every(p => p && ids.has(p.id) && num(p.x,0,1) && num(p.y,0,1) && num(p.zoom,1,3)));
}
