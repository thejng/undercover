// Faces are three digits (colour, face, disguise), drawn here so no pictures are sent.
const COLOURS = ['#ffd23d', '#ff9fb2', '#7fe0b5', '#8fc4ff', '#ffab66', '#c5a8ff', '#c4e85a', '#d3daf2'];
const I = '#0d1240';
const line = (d, w = 3) => `<path d="${d}" fill="none" stroke="${I}" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round"/>`;
const dots = (r = 3.4, y = 31) => `<circle cx="23" cy="${y}" r="${r}" fill="${I}"/><circle cx="41" cy="${y}" r="${r}" fill="${I}"/>`;
const whites = (dx, dy = 0) => `<circle cx="23" cy="31" r="7" fill="#fff"/><circle cx="41" cy="31" r="7" fill="#fff"/><circle cx="${23 + dx}" cy="${31 + dy}" r="3.4" fill="${I}"/><circle cx="${41 + dx}" cy="${31 + dy}" r="3.4" fill="${I}"/>`;
const FACES = [
  dots() + line('M23 42q9 8 18 0'),
  whites(3.4) + line('M27 45h11'),
  `<circle cx="23" cy="31" r="3.4" fill="${I}"/>${line('M36 31h10')}${line('M24 42q10 8 17-1')}`,
  line('M18 31q5 4 10 0M36 31q5 4 10 0') + line('M28 45h8'),
  whites(0) + `<ellipse cx="32" cy="46" rx="4" ry="5" fill="${I}"/>`,
  `${line('M18 32q5-6 10 0M36 32q5-6 10 0')}<path d="M22 40h20q-2 11-10 11t-10-11z" fill="${I}"/>`,
  dots(3.4, 32) + line('M17 27l11 2M47 27l-11 2') + line('M27 45q6 0 11-4'),
  dots() + line('M23 42q9 7 18 0') + '<path d="M31 45h8v5a4 4 0 0 1-8 0z" fill="#e2405b"/>',
];
const DISGUISES = [
  '',
  `<path d="M17 17q1-14 15-14t15 14z" fill="#8a5a33"/><path d="M17 13h30v5H17z" fill="${I}"/><path d="M6 17h52q-4 6-26 6T6 17z" fill="#8a5a33"/>`,
  `<path d="M13 26h38v3q-1 10-9 10-7 0-9-9h-2q-2 9-9 9-8 0-9-10z" fill="${I}"/><path d="M18 29l5 5M37 29l5 5" stroke="#fff" stroke-width="2" stroke-linecap="round"/>`,
  `<path d="M32 38q-5-4-10 0-4 3-8 1 3 7 10 6 6-1 8-4 2 3 8 4 7 1 10-6-4 2-8-1-5-4-10 0z" fill="${I}"/>`,
  '<path d="M12 20q2-16 20-16t20 16z" fill="#c4152f"/><path d="M10 19h30q14 0 20 6-24-2-50 0z" fill="#8f0c20"/>',
  `<path d="M9 34q0-26 23-26t23 26" fill="none" stroke="${I}" stroke-width="4"/><rect x="4" y="28" width="10" height="17" rx="5" fill="#1c2bb5"/><rect x="50" y="28" width="10" height="17" rx="5" fill="#1c2bb5"/>`,
  `<path d="M15 21V6l9 7 8-10 8 10 9-7v15z" fill="#ffe83d" stroke="${I}" stroke-width="2.5" stroke-linejoin="round"/>`,
  `<path d="M32 4l27 10-27 10L5 14z" fill="${I}"/><path d="M52 16v12" stroke="#ffe83d" stroke-width="3" stroke-linecap="round"/><circle cx="52" cy="30" r="3" fill="#ffe83d"/>`,
];
export const faceSvg = (a, size = 40) => `<svg xmlns="http://www.w3.org/2000/svg" class="face" width="${size}" height="${size}" viewBox="0 0 64 64" aria-hidden="true"><circle cx="32" cy="33" r="28" fill="${COLOURS[a[0]] ?? COLOURS[7]}"/>${FACES[a[1]] ?? FACES[0]}${DISGUISES[a[2]] ?? ''}</svg>`;
export const randomFace = () => Array.from({ length: 3 }, () => Math.floor(Math.random() * 8)).join('');
