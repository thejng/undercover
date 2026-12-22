// The picture people share after a match. Drawn on the phone; nothing is uploaded.
import { faceSvg } from '/face.js';

const picture = (svg) => new Promise((ok, no) => {
  const img = new Image();
  img.onload = () => ok(img);
  img.onerror = no;
  img.src = `data:image/svg+xml,${encodeURIComponent(svg)}`;
});

export async function resultCard(r, modeName, title, why) {
  await Promise.all([document.fonts.load('800 80px Bricolage'), document.fonts.load('700 40px Kalam')]);
  const W = 1080, H = 1350, M = 80;
  const canvas = Object.assign(document.createElement('canvas'), { width: W, height: H });
  const c = canvas.getContext('2d');
  // Shrink a line until it fits, then cut it if it is still too long.
  const put = (text, x, y, size, font, colour, room, align = 'left') => {
    c.textAlign = align;
    c.fillStyle = colour;
    let s = size;
    do c.font = `${font.replace('$', `${s}px`)}`; while (c.measureText(text).width > room && (s -= 2) > size * 0.55);
    let t = text;
    while (c.measureText(t).width > room && t.length > 2) t = `${t.slice(0, -2)}…`;
    c.fillText(t, x, y);
  };
  const BOLD = '800 $ Bricolage, sans-serif', TEXT = '600 $ Bricolage, sans-serif', HAND = '700 $ Kalam, cursive';

  c.fillStyle = '#1c2bb5'; c.fillRect(0, 0, W, H);
  put('Undercover', M, 130, 64, BOLD, '#ffe83d', 600);
  put(`${modeName} mode`, W - M, 126, 38, TEXT, '#fff', 380, 'right');

  const faces = r.winnerIds.slice(0, 4).map((id) => r.scores.find((s) => s.id === id)?.avatar).filter(Boolean);
  const size = faces.length > 2 ? 200 : 260;
  const imgs = await Promise.all((faces.length ? faces : ['743']).map((a) => picture(faceSvg(a, size))));
  const start = W / 2 - (imgs.length * size + (imgs.length - 1) * 20) / 2;
  imgs.forEach((img, i) => c.drawImage(img, start + i * (size + 20), 185 + (260 - size) / 2, size, size));
  put(title, W / 2, 565, 112, BOLD, '#fff', W - 2 * M, 'center');
  put(why, W / 2, 630, 42, TEXT, '#fff', W - 2 * M, 'center');

  // The awards, on a page torn from a notebook.
  const list = r.awards.length ? r.awards.slice(0, 3) : [{ title: 'Perfect alibis', who: 'Everybody', why: 'Not one person was caught.' }];
  c.fillStyle = '#fff'; c.fillRect(M, 690, W - 2 * M, 520);
  c.fillStyle = '#c3cdf0'; for (let y = 754; y < 1200; y += 52) c.fillRect(M, y, W - 2 * M, 3);
  c.fillStyle = '#e88a98'; c.fillRect(M + 70, 690, 4, 520);
  list.forEach((a, i) => {
    const y = 742 + i * 156; // three lines each, sitting on the rules
    put(a.title, M + 105, y, 34, TEXT, '#474e7d', 760);
    put(a.who, M + 105, y + 52, 50, HAND, '#c4152f', 760);
    put(a.why, M + 105, y + 104, 36, HAND, '#1c2bb5', 760);
  });
  put('You have a secret target. Someone has you.', W / 2, 1290, 38, TEXT, '#fff', W - 2 * M, 'center');
  return canvas;
}
