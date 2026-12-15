import test from 'node:test';
import assert from 'node:assert/strict';
import { themes } from '../shared/themes.ts';
function luminance(hex) {
  const rgb = hex.slice(1).match(/../g).map((v) => parseInt(v,16)/255).map((v) => v<=0.04045?v/12.92:((v+0.055)/1.055)**2.4);
  return rgb[0]*0.2126+rgb[1]*0.7152+rgb[2]*0.0722;
}
const ratio=(a,b)=>{const x=luminance(a),y=luminance(b);return (Math.max(x,y)+0.05)/(Math.min(x,y)+0.05);};
test('light and dark themes use native-compatible hex tokens and readable text', () => {
  assert.deepEqual(themes.map((t)=>t.appearance),['light','dark']);
  for(const theme of themes){
    for(const [name,value] of Object.entries(theme.colors))assert.match(value,/^#[0-9a-f]{6}$/i,`${theme.id} ${name}`);
    // The native settings menu styles its labels with mutedForeground on raised.
    assert.ok(ratio(theme.colors.mutedForeground, theme.colors.raised) >= 9, `${theme.id} settings labels`);
    for(const surface of ['background','raised','control','sidebar','sidebarSelected','surface3']){
      for(const text of ['foreground','mutedForeground'])assert.ok(ratio(theme.colors[text],theme.colors[surface])>=4.5,`${theme.id} ${text} on ${surface}`);
      assert.ok(ratio(theme.colors.ring,theme.colors[surface])>=3,`${theme.id} focus on ${surface}`);
    }
  }
});

test('dark retains the softer top fade and its existing theme ID', () => {
  const dark = themes.find((theme) => theme.appearance === 'dark');
  assert.equal(dark.id, 'chatgpt-dark-soft');
  assert.equal(dark.name, 'ChatGPT 深色');
  assert.ok(luminance(dark.colors.background) >= luminance('#161616'));
  assert.ok(luminance(dark.colors.sidebar) > luminance(dark.colors.background));
  assert.ok(ratio(dark.colors.raised, dark.colors.background) < 1.35);
});

test('composer floats above the chat canvas while outlines stay restrained', () => {
  for (const theme of themes) {
    const c = theme.colors;
    assert.ok(luminance(c.raised) > luminance(c.background), `${theme.id}: composer must be brighter than chat`);
    const minimum = theme.appearance === 'light' ? 1.04 : 1.25;
    assert.ok(ratio(c.raised, c.background) >= minimum, `${theme.id}: visible surface separation`);
    assert.ok(ratio(c.border, c.raised) < 1.3, `${theme.id}: resting outline should not form a harsh box`);
    assert.ok(ratio(c.surface4, c.raised) < 1.4, `${theme.id}: focus outline should remain soft`);
  }
});
