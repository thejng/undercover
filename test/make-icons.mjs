// Turns public/icons/icon.svg into the PNG sizes phones ask for. Run after changing the SVG.
import fs from 'node:fs';
import { launch } from './chrome.mjs';

const dir = new URL('../public/icons/', import.meta.url);
const svg = fs.readFileSync(new URL('icon.svg', dir), 'utf8');
const { browser, close } = await launch();
const page = await browser.newPage();
for (const [name, size, pad] of [['icon-192', 192, 0], ['icon-512', 512, 0], ['icon-maskable', 512, 0.1]]) {
  await page.setViewport({ width: size, height: size });
  const art = pad ? svg.replace(' rx="104"', '') : svg;
  await page.setContent(`<style>body{margin:0;${pad ? 'background:#1c2bb5' : ''}}svg{display:block;width:${100 * (1 - 2 * pad)}vw;margin:${100 * pad}vw}</style>${art}`);
  await page.screenshot({ path: new URL(`${name}.png`, dir).pathname.replace(/^\/([A-Z]:)/i, '$1'), omitBackground: !pad });
}
await close();
