// Makes the pictures in docs/ from test/shots. Run `npm run test:browser` first.
import fs from 'node:fs';
import { launch } from './chrome.mjs';

const root = new URL('../', import.meta.url);
const data = (file, type) => `data:${type};base64,${fs.readFileSync(new URL(file, root)).toString('base64')}`;
const shots = fs.readdirSync(new URL('test/shots/', root));
const shot = (name) => data(`test/shots/${shots.find((f) => f.endsWith(`-${name}.png`))}`, 'image/png');
const mascot = fs.readFileSync(new URL('public/icons/icon.svg', root), 'utf8').replace(/<rect[^>]*\/>/, '');
const style = `@font-face { font-family: B; src: url(${data('public/fonts/bricolage.woff2', 'font/woff2')}); font-weight: 200 800; }
* { box-sizing: border-box; margin: 0; } body { font-family: B; background: transparent; }
.phone { border: 9px solid #0d1240; border-radius: 38px; overflow: hidden; background: #0d1240; } .phone img { display: block; width: 100%; border-radius: 28px; }`;

const banner = `<style>${style}
body { width: 1280px; height: 560px; background: #1c2bb5; color: #fff; overflow: hidden; position: relative; }
.words { position: absolute; left: 72px; top: 62px; width: 600px; } svg { width: 170px; margin: 0 0 6px -22px; display: block; }
h1 { font-size: 112px; font-weight: 800; letter-spacing: -0.05em; line-height: 1; } p { font-size: 35px; font-weight: 600; line-height: 1.25; margin-top: 24px; }
.phone { position: absolute; width: 262px; } .one { left: 700px; top: 118px; transform: rotate(-6deg); } .two { left: 960px; top: 52px; transform: rotate(5deg); }</style>
<div class="words">${mascot}<h1>Undercover</h1><p>You have a secret target.<br>Someone in this room has you.</p></div>
<div class="phone one"><img src="${shot('match-holding')}"></div><div class="phone two"><img src="${shot('confirm')}"></div>`;

const steps = [['match-holding', 'Read your secret'], ['confirm', 'They own up, or not'], ['vote', 'The group decides'], ['recap-top', 'The secrets come out']];
const screens = `<style>${style}
body { width: 1280px; padding: 34px 40px 36px; background: #e6eaf8; color: #0d1240; display: grid; grid-template-columns: repeat(4, 1fr); gap: 32px; }
b { display: block; text-align: center; font-size: 25px; font-weight: 700; margin-top: 18px; }</style>
${steps.map(([s, t]) => `<div><div class="phone"><img src="${shot(s)}"></div><b>${t}</b></div>`).join('')}`;

const { browser, close } = await launch();
const page = await browser.newPage();
await page.setViewport({ width: 1280, height: 560, deviceScaleFactor: 1.5 });
for (const [name, html] of [['banner', banner], ['screens', screens]]) {
  await page.setContent(html);
  await page.evaluate(() => document.fonts.ready);
  fs.writeFileSync(new URL(`docs/${name}.png`, root), await page.screenshot({ fullPage: name === 'screens' }));
}
await close();
