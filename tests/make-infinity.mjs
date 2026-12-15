// Rebuild with node tests/make-infinity.mjs. Only the generated alpha texture ships to phones.
// One in-memory sheet, two seconds at 60 Hz. Pad both edges for bilinear interpolation.
import { deflateSync, crc32 } from "node:zlib";
import { writeFileSync } from "node:fs";

const scale = 3, width = 16*scale, height = 10*scale, frames = 120, smoothing = 5;
const outline = [], pixels = [];
// Draw the upper left arm of the figure eight, a round lobe and its reflected arms.
for (let i = 0; i <= 80; i++) {
  const u = i/80, v = 1-u;
  outline.push([8*v**3 + 19.5*v*v*u + 16.65*v*u*u + 3.6*u**3, 4 - (4.95*v*v*u + 8.55*v*u*u + 2.85*u**3)]);
}
const arm = outline.slice(0,-1).reverse();
for (let i = 1; i <= 128; i++) {
  const a = Math.PI * i/128;
  outline.push([3.6-2.85*Math.sin(a), 4-2.85*Math.cos(a)]);
}
outline.push(...arm.map(([x,y])=>[x,8-y]));
outline.push(...outline.slice(1).map(([x,y])=>[16-x,y]));
let length = 0;
const path = outline.map(([x,y], i) => {
  if (i) length += Math.hypot(x-outline[i-1][0], y-outline[i-1][1]);
  return {x,y,d:length};
});
// Coverage of the 1.4 dp stroke, including both strands at the crossing.
for (let py=0; py<height; py++) for (let px=0; px<width; px++) {
  const points=[];
  for (let sy=0; sy<smoothing; sy++) for (let sx=0; sx<smoothing; sx++) {
    const x=(px+(sx+.5)/smoothing)/scale, y=(py+(sy+.5)/smoothing)/scale - 1;
    const dist=p=>(p.x-x)**2+(p.y-y)**2;
    const hits=path.filter(p=>dist(p)<=.7**2);
    if (hits.length) points.push(hits.map(p=>p.d/length));
  }
  pixels.push(points);
}
const count = smoothing**2;
const data = [];
for (let i=-1; i<=frames; i++) {
  const phase=(i%frames)/frames;
  for (let j=0;j<pixels.length;j++) {
    if(j%width===0)data.push(0);
    const pts=pixels[j];
    const lit=i<0 ? pts.length : pts.filter(ds=>ds.some(d=>(d-phase+1)%1<=.22)).length;
    const trace = lit/count;
    // Translucent base and opaque moving round-capped segment.
    data.push(Math.round(255*(trace+.48*(1-trace)*pts.length/count)));
  }
}
const be = n => {const b=Buffer.alloc(4); b.writeUInt32BE(n); return b;};
const chunk = (tag,b) => {
  const body=Buffer.concat([Buffer.from(tag),b]);
  return Buffer.concat([be(b.length),body,be(crc32(body))]);
};
const png = Buffer.concat([Buffer.from("89504e470d0a1a0a","hex"),
  chunk("IHDR",Buffer.concat([be(width),be(height*(frames+2)),Buffer.from([8,3,0,0,0])])),
  chunk("PLTE",Buffer.alloc(256*3,255)),chunk("tRNS",Buffer.from(Array.from({length:256},(_,i)=>i))),
  chunk("IDAT",deflateSync(Buffer.from(data),{level:9})),chunk("IEND",Buffer.alloc(0))]);
const header="// Generated alpha mask. Rebuild via node tests/make-infinity.mjs.\n";
writeFileSync(new URL("../client/infinity-mask.ts",import.meta.url),header+
  'export const mask = { uri: "data:image/png;base64,'+png.toString("base64")+'" };\n');
console.log(png.length,"bytes",width,height*(frames+2));
