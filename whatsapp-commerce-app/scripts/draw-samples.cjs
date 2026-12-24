/**
 * Draws the pictures of the sample shop's products and the stickers.
 * They are already in core/photos. Run this only to change them: node scripts/draw-samples.cjs
 * Needs Playwright, which is not one of the app's own packages.
 */
const { mkdirSync, writeFileSync } = require('node:fs');
const { join } = require('node:path');
const { chromium } = require('playwright');

let nextId = 0;
const id = () => `i${nextId++}`;

/** One solid thing lit from the left: its colour, a shaded plane on the right and a light edge on the left. */
function solid(d, fill, { shade = '#2A0F05', depth = 0.22, light = 0.28, inside = '', dx = 60 } = {}) {
  const [clip, dark, bright] = [id(), id(), id()];
  const box = 'x="-200" y="-200" width="1400" height="1400"';
  return `<clipPath id="${clip}"><path d="${d}"/></clipPath>
    <mask id="${dark}" maskUnits="userSpaceOnUse" ${box}><rect ${box} fill="#fff"/><path d="${d}" fill="#000" transform="translate(${-dx} 0)"/></mask>
    <mask id="${bright}" maskUnits="userSpaceOnUse" ${box}><rect ${box} fill="#fff"/><path d="${d}" fill="#000" transform="translate(${dx * 0.22} ${dx * 0.1})"/></mask>
    <g clip-path="url(#${clip})">
      <path d="${d}" fill="${fill}"/>${inside}
      <path d="${d}" fill="${shade}" opacity="${depth}" mask="url(#${dark})"/>
      <path d="${d}" fill="#fff" opacity="${light}" mask="url(#${bright})"/>
    </g>`;
}
const shadow = (cx, cy, rx, ry, color = '#000', opacity = 0.2) =>
  `<ellipse cx="${cx}" cy="${cy}" rx="${rx}" ry="${ry}" fill="${color}" opacity="${opacity}" style="filter:blur(10px)"/>`;
const speckle = (count, box, color, seed = 1) => {
  let s = seed;
  const next = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  return Array.from({ length: count }, () => `<circle cx="${box[0] + next() * box[2]}" cy="${box[1] + next() * box[3]}" r="${1.4 + next() * 3.2}" fill="${color}"/>`).join('');
};
const wall = (color, table, y = 700, edge = 'rgba(255,255,255,.25)') =>
  `<rect width="1000" height="1000" fill="${color}"/>
   <path d="M0 0H620L330 ${y}H0Z" fill="#fff" opacity=".10"/>
   <rect y="${y}" width="1000" height="${1000 - y}" fill="${table}"/><rect y="${y}" width="1000" height="7" fill="${edge}"/>`;

const marigold = (x, y, size, colors = ['#F08A1D', '#F7A823', '#FBC545', '#E57413']) => {
  const ring = (n, r, w, l, fill, offset = 0) =>
    Array.from({ length: n }, (_, i) => `<ellipse cx="0" cy="${-r}" rx="${w}" ry="${l}" fill="${fill}" transform="rotate(${(360 / n) * i + offset})"/>`).join('');
  return `<g transform="translate(${x} ${y}) scale(${size / 100})">${ring(16, 70, 17, 30, colors[3])}${ring(14, 56, 16, 28, colors[0], 9)}${ring(12, 40, 15, 25, colors[1], 4)}${ring(9, 24, 13, 20, colors[2], 12)}${ring(6, 9, 9, 13, colors[1])}</g>`;
};
const leaf = (x, y, length, width, angle, fill, vein = 'rgba(255,255,255,.25)') =>
  `<g transform="translate(${x} ${y}) rotate(${angle})"><path d="M0 0C${width} ${-length * 0.3} ${width * 0.8} ${-length * 0.8} 0 ${-length}C${-width * 0.8} ${-length * 0.8} ${-width} ${-length * 0.3} 0 0Z" fill="${fill}"/><path d="M0 0C${width} ${-length * 0.3} ${width * 0.8} ${-length * 0.8} 0 ${-length}Z" fill="#000" opacity=".12"/><path d="M0 -8V${-length * 0.9}" stroke="${vein}" stroke-width="3"/></g>`;

const PICTURES = {
  vase() {
    const body = 'M452 330C452 392 330 440 318 590C308 712 372 800 500 800C628 800 692 712 682 590C670 440 548 392 548 330Z';
    const stem = (d) => `<path d="${d}" fill="none" stroke="#B98A3C" stroke-width="6" stroke-linecap="round"/>`;
    const plume = (x, y, angle, size = 1) =>
      `<g transform="translate(${x} ${y}) rotate(${angle}) scale(${size})">${Array.from({ length: 11 }, (_, i) => `<ellipse cx="${(i % 2 ? 1 : -1) * (13 + (i % 3) * 4)}" cy="${-i * 17}" rx="9" ry="25" fill="${i % 2 ? '#F6E3B5' : '#EBCF92'}" transform="rotate(${(i % 2 ? 1 : -1) * 26} 0 ${-i * 17})"/>`).join('')}<ellipse cy="-196" rx="9" ry="26" fill="#F6E3B5"/></g>`;
    return `${wall('#E9A94F', '#C97F2C', 720)}
      <path d="M560 792C700 760 900 740 1000 742V812C860 820 700 822 560 812Z" fill="#8A4F12" opacity=".38" style="filter:blur(6px)"/>
      ${stem('M492 350C484 250 440 190 398 150')}${stem('M500 350C502 240 508 170 520 110')}${stem('M508 350C530 250 590 200 640 176')}
      ${plume(400, 156, -28, 0.95)}${plume(520, 120, 5, 0.5)}${plume(520, 200, 4, 0.9)}${plume(636, 178, 36, 0.9)}
      ${solid(body, '#1F4F92', {
        depth: 0.3,
        dx: 78,
        inside: `<path d="M300 330H700V520C640 566 600 512 540 548C470 590 420 520 300 566Z" fill="#3C78BF"/>${speckle(70, [320, 430, 360, 360], 'rgba(255,255,255,.35)', 7)}`,
      })}
      <ellipse cx="500" cy="330" rx="48" ry="13" fill="#12335F"/><path d="M452 330A48 13 0 0 1 548 330" fill="none" stroke="#8FB9E8" stroke-width="5"/>
      <path d="M372 560C378 500 408 462 434 436" fill="none" stroke="#fff" stroke-opacity=".55" stroke-width="13" stroke-linecap="round"/>`;
  },

  planter() {
    const pot = 'M330 560H670L632 800C628 820 616 830 596 830H404C384 830 372 820 368 800Z';
    const rim = 'M308 500C308 488 316 482 328 482H672C684 482 692 488 692 500V562C692 574 684 580 672 580H328C316 580 308 574 308 562Z';
    const leaves = [[500, 500, 330, 62, 0, '#3F7D4E'], [470, 500, 300, 58, -30, '#2F6B43'], [530, 500, 310, 58, 28, '#4F9460'], [450, 505, 230, 52, -58, '#5DA56C'], [552, 505, 235, 52, 56, '#357549'], [488, 505, 220, 50, -14, '#6DB47B'], [520, 505, 225, 50, 14, '#2F6B43']];
    return `${wall('#A9CFC4', '#E9D7B8', 730)}
      <path d="M560 850C700 826 880 812 1000 812V872C860 880 700 884 560 880Z" fill="#8D7349" opacity=".34" style="filter:blur(6px)"/>
      ${leaves.map((l) => leaf(...l)).join('')}
      <ellipse cx="500" cy="862" rx="196" ry="30" fill="#A9502C"/><ellipse cx="500" cy="850" rx="196" ry="30" fill="#D9764B"/>
      ${solid(pot, '#CC6A3F', { depth: 0.24, dx: 70, inside: speckle(40, [340, 580, 320, 240], 'rgba(120,45,15,.35)', 3) })}
      ${solid(rim, '#DB7C50', { depth: 0.22, dx: 60 })}
      <path d="M312 582H688" stroke="#8A3B1B" stroke-opacity=".45" stroke-width="9"/>
      <path d="M352 640H648M358 676H642" stroke="#A9502C" stroke-width="5" stroke-opacity=".55"/>`;
  },

  lamp() {
    const shade = 'M372 250H628L716 520H284Z';
    const base = 'M470 520H530V640C530 676 604 700 612 770C616 806 590 830 500 830C410 830 384 806 388 770C396 700 470 676 470 640Z';
    return `<defs><radialGradient id="glow"><stop offset="0" stop-color="#FFD98A" stop-opacity=".95"/><stop offset=".45" stop-color="#F2A64B" stop-opacity=".4"/><stop offset="1" stop-color="#F2A64B" stop-opacity="0"/></radialGradient>
      <linearGradient id="linen" x2="0" y2="1"><stop stop-color="#FFE9BC"/><stop offset="1" stop-color="#FFC871"/></linearGradient>
      <linearGradient id="brass"><stop stop-color="#F3CF7E"/><stop offset=".45" stop-color="#C98F2F"/><stop offset="1" stop-color="#7E5313"/></linearGradient></defs>
      ${wall('#174A4C', '#0E3436', 740, 'rgba(255,214,140,.5)')}
      <ellipse cx="500" cy="420" rx="520" ry="440" fill="url(#glow)"/>
      <ellipse cx="500" cy="842" rx="400" ry="70" fill="#FFCE7A" opacity=".32" style="filter:blur(24px)"/>
      ${shadow(560, 836, 190, 24, '#04191A', 0.75)}
      ${solid(base, 'url(#brass)', { depth: 0.18, dx: 40 })}
      <path d="M426 756C430 720 468 704 486 672" fill="none" stroke="#FFF3CF" stroke-width="11" stroke-linecap="round" opacity=".85"/>
      <rect x="462" y="506" width="76" height="24" rx="8" fill="#B47C22"/>
      ${solid(shade, 'url(#linen)', { depth: 0.1, dx: 60, inside: Array.from({ length: 17 }, (_, i) => `<path d="M${384 + i * 14.5} 250L${302 + i * 24.8} 520" stroke="#D98E33" stroke-opacity=".28" stroke-width="3"/>`).join('') })}
      <path d="M372 250H628" stroke="#FFF6DE" stroke-width="10"/><path d="M284 520H716" stroke="#C98A3A" stroke-width="10"/>
      <path d="M628 520V600" stroke="#F3CF7E" stroke-width="5"/><circle cx="628" cy="608" r="10" fill="#F3CF7E"/>
      ${marigold(258, 812, 62)}${leaf(296, 838, 96, 24, 72, '#3F7D4E')}`;
  },

  pendant() {
    const dome = 'M500 300C660 300 770 420 782 590C784 612 772 622 750 622H250C228 622 216 612 218 590C230 420 340 300 500 300Z';
    const weave = Array.from({ length: 15 }, (_, i) => `<path d="M500 292C${500 + (i - 7) * 34} 330 ${500 + (i - 7) * 46} 460 ${500 + (i - 7) * 42} 640" fill="none" stroke="#8E5A1E" stroke-opacity=".55" stroke-width="6"/>`).join('') +
      Array.from({ length: 8 }, (_, i) => `<path d="M200 ${350 + i * 38}C360 ${318 + i * 38} 640 ${318 + i * 38} 800 ${350 + i * 38}" fill="none" stroke="#FFE7B3" stroke-opacity=".75" stroke-width="7"/>`).join('');
    return `<defs><radialGradient id="glow2"><stop offset="0" stop-color="#FFE2A0" stop-opacity=".95"/><stop offset="1" stop-color="#FFC265" stop-opacity="0"/></radialGradient></defs>
      <rect width="1000" height="1000" fill="#B4492F"/>
      <path d="M232 622L40 1000H960L768 622Z" fill="#FFD08A" opacity=".26"/><path d="M330 622L230 1000H770L670 622Z" fill="#FFE3AE" opacity=".26"/>
      ${Array.from({ length: 9 }, (_, i) => `<path d="M${276 + i * 56} 640L${60 + i * 110} 1000" stroke="#8C3320" stroke-opacity=".28" stroke-width="13"/>`).join('')}
      <ellipse cx="500" cy="610" rx="430" ry="270" fill="url(#glow2)" opacity=".7"/>
      <path d="M500 0V270" stroke="#3A1A10" stroke-width="11"/><path d="M462 262H538L552 306H448Z" fill="#3A1A10"/>
      <ellipse cx="500" cy="622" rx="282" ry="36" fill="#FFF0C9"/><circle cx="500" cy="606" r="62" fill="#FFFBEA"/>
      ${solid(dome, '#DDA24C', { depth: 0.24, dx: 84, inside: weave })}
      <path d="M220 610C300 652 700 652 780 610" fill="none" stroke="#8E5A1E" stroke-width="17" stroke-linecap="round"/>`;
  },

  cushion() {
    const pad = 'M212 268C300 300 420 292 500 290C580 292 700 300 788 268C764 372 762 470 764 540C764 620 768 712 790 812C700 784 590 790 500 790C410 790 300 784 210 812C232 712 236 620 236 540C238 470 236 372 212 268Z';
    const threads = Array.from({ length: 46 }, (_, i) => `<path d="M190 ${270 + i * 12}H810" stroke="#7C2F14" stroke-opacity=".12" stroke-width="3"/><path d="M${200 + i * 13.4} 250V830" stroke="#FFC9A6" stroke-opacity=".10" stroke-width="3"/>`).join('');
    return `${wall('#E8DCC6', '#7D8A5C', 740)}
      <path d="M0 640C260 612 740 612 1000 640V900H0Z" fill="#8F9D6B"/><path d="M0 640C260 612 740 612 1000 640V664C740 636 260 636 0 664Z" fill="#A9B684"/>
      <path d="M260 800C420 846 760 850 880 806C900 850 760 880 560 880C380 880 240 850 260 800Z" fill="#3E4A25" opacity=".45" style="filter:blur(9px)"/>
      ${solid(pad, '#C4562B', { depth: 0.2, dx: 92, light: 0.32, inside: threads })}
      <path d="M262 318C340 336 660 336 738 318M262 762C340 744 660 744 738 762M286 340C292 470 292 620 284 740M714 340C708 470 708 620 716 740" fill="none" stroke="#8E3514" stroke-opacity=".5" stroke-width="6" stroke-linecap="round"/>
      <path d="M420 420C470 470 540 470 590 420M400 640C470 600 540 600 610 650" fill="none" stroke="#8E3514" stroke-opacity=".3" stroke-width="16" stroke-linecap="round" style="filter:blur(4px)"/>`;
  },

  runner() {
    const motif = (x, y, s = 1) => `<g transform="translate(${x} ${y}) scale(${s})" fill="#23407A">${Array.from({ length: 8 }, (_, i) => `<path d="M0 -12C15 -26 13 -52 0 -64C-13 -52 -15 -26 0 -12Z" transform="rotate(${i * 45})"/>`).join('')}<circle r="10" fill="#C4562B"/></g>`;
    const cloth = 'M318 -20H682V1020H318Z';
    const rows = Array.from({ length: 5 }, (_, i) => motif(500, 60 + i * 220, 1.25) + motif(396, 170 + i * 220, 0.7) + motif(604, 170 + i * 220, 0.7)).join('');
    const border = (x) => Array.from({ length: 26 }, (_, i) => `<path d="M${x} ${i * 40}l14 20l-14 20l-14 -20Z" fill="#C4562B"/>`).join('');
    return `<rect width="1000" height="1000" fill="#A9693A"/>
      ${Array.from({ length: 6 }, (_, i) => `<rect x="${i * 170}" width="164" height="1000" fill="${i % 2 ? '#B3723F' : '#A5653A'}"/><path d="M${i * 170 + 40} 0C${i * 170 + 70} 300 ${i * 170 + 20} 600 ${i * 170 + 60} 1000M${i * 170 + 110} 0C${i * 170 + 80} 260 ${i * 170 + 130} 700 ${i * 170 + 100} 1000" fill="none" stroke="#7C4720" stroke-opacity=".35" stroke-width="4"/>`).join('')}
      <rect x="336" y="-20" width="372" height="1040" fill="#3E2008" opacity=".45" style="filter:blur(12px)"/>
      ${solid(cloth, '#F5E9D0', { depth: 0.08, dx: 40, light: 0.4, inside: `${rows}<path d="M352 0V1000M648 0V1000" stroke="#23407A" stroke-width="5"/>${border(334)}${border(666)}` })}
      <ellipse cx="780" cy="260" rx="190" ry="190" fill="#3E2008" opacity=".4" style="filter:blur(14px)" transform="translate(18 20)"/>
      <circle cx="780" cy="260" r="186" fill="#EDE3D2"/><circle cx="780" cy="260" r="142" fill="#DCCFB8"/><path d="M640 236A142 142 0 0 1 920 236A146 128 0 0 0 640 236Z" fill="#BCAA8A" opacity=".65"/>
      ${marigold(742, 262, 60)}${marigold(824, 300, 52)}${marigold(812, 212, 44)}`;
  },

  throw() {
    const fold = (y, h, fill, depth) => solid(`M196 ${y + 26}C196 ${y + 8} 210 ${y} 232 ${y}H756C806 ${y} 822 ${y + h * 0.3} 822 ${y + h / 2}C822 ${y + h * 0.75} 806 ${y + h} 756 ${y + h}H232C210 ${y + h} 196 ${y + h - 8} 196 ${y + h - 26}Z`, fill, {
      depth,
      dx: 46,
      light: 0.35,
      inside: Array.from({ length: 34 }, (_, i) => `<path d="M${190 + i * 19} ${y}V${y + h}" stroke="#A9741B" stroke-opacity=".2" stroke-width="7"/>`).join('') + Array.from({ length: Math.ceil(h / 19) }, (_, i) => `<path d="M190 ${y + i * 19}H830" stroke="#fff" stroke-opacity=".2" stroke-width="6"/>`).join(''),
    });
    const fringe = (y, h) => Array.from({ length: 11 }, (_, i) => `<path d="M206 ${y + 12 + (i * (h - 24)) / 10}C170 ${y + 14 + (i * (h - 24)) / 10} 140 ${y + 26 + (i * (h - 20)) / 10} 112 ${y + 34 + (i * (h - 20)) / 10}" fill="none" stroke="#F6E6C2" stroke-width="9" stroke-linecap="round"/>`).join('');
    return `${wall('#5E7A78', '#C9B08A', 760)}
      <path d="M210 838C400 870 900 868 1000 838V890C800 906 400 900 210 880Z" fill="#6B5128" opacity=".5" style="filter:blur(8px)"/>
      ${fringe(666, 170)}${fold(666, 176, '#D9A13B', 0.2)}${fringe(506, 164)}${fold(506, 170, '#E5B252', 0.18)}${fringe(352, 158)}${fold(352, 164, '#EFC46E', 0.16)}
      <path d="M210 512H800M210 672H800" stroke="#7E5313" stroke-opacity=".4" stroke-width="9" style="filter:blur(3px)"/>
      ${marigold(640, 318, 74)}${leaf(690, 336, 130, 30, 66, '#3F6B46')}${leaf(586, 336, 120, 28, -70, '#4F8156')}`;
  },

  mugs() {
    const mug = (x, y, color, dark, seed) => {
      const cup = `M${x} ${y}H${x + 270}V${y + 210}C${x + 270} ${y + 268} ${x + 232} ${y + 300} ${x + 178} ${y + 300}H${x + 92}C${x + 38} ${y + 300} ${x} ${y + 268} ${x} ${y + 210}Z`;
      return `<path d="M${x + 262} ${y + 62}C${x + 372} ${y + 40} ${x + 380} ${y + 214} ${x + 256} ${y + 206}" fill="none" stroke="${dark}" stroke-width="36"/><path d="M${x + 262} ${y + 54}C${x + 364} ${y + 34} ${x + 372} ${y + 200} ${x + 256} ${y + 198}" fill="none" stroke="${color}" stroke-width="24"/>
        ${solid(cup, color, { depth: 0.2, dx: 62, light: 0.5, inside: `<rect x="${x}" y="${y + 208}" width="280" height="100" fill="${dark}"/><path d="M${x} ${y + 208}C${x + 80} ${y + 224} ${x + 190} ${y + 196} ${x + 270} ${y + 212}V${y + 200}H${x}Z" fill="${color}"/>${speckle(60, [x, y + 20, 270, 190], 'rgba(90,50,30,.5)', seed)}` })}
        <ellipse cx="${x + 135}" cy="${y}" rx="135" ry="30" fill="${dark}"/><ellipse cx="${x + 135}" cy="${y + 6}" rx="118" ry="22" fill="#5B2E16"/><path d="M${x + 34} ${y + 6}A118 22 0 0 1 ${x + 200} ${y - 10}" fill="none" stroke="#A4683B" stroke-width="6" opacity=".7"/>`;
    };
    return `${wall('#F2B8A2', '#D9775B', 690)}
      <path d="M560 700C700 684 900 676 1000 678V742C860 752 700 752 560 742Z" fill="#7E2E18" opacity=".32" style="filter:blur(6px)"/>
      ${mug(500, 400, '#EFE7DA', '#C9A98C', 11)}
      <path d="M330 850C520 830 760 822 900 826V886C740 898 520 896 330 886Z" fill="#7E2E18" opacity=".4" style="filter:blur(7px)"/>
      ${mug(150, 560, '#FBF6EC', '#4D7C8A', 23)}
      ${[0, 1].map((i) => `<path d="M${250 + i * 70} 500C${220 + i * 70} 450 ${290 + i * 70} 420 ${256 + i * 70} 360" fill="none" stroke="#fff" stroke-opacity=".55" stroke-width="13" stroke-linecap="round" style="filter:blur(4px)"/>`).join('')}`;
  },

  board() {
    const wood = 'M300 250C304 196 372 170 500 170C628 170 700 196 704 250V640C704 712 640 742 576 742C560 742 556 756 556 776V858C556 892 534 912 500 912C466 912 444 892 444 858V776C444 756 440 742 424 742C360 742 296 712 300 640Z';
    const grain = Array.from({ length: 13 }, (_, i) => `<path d="M${296 + i * 34} 150C${330 + i * 30} 330 ${270 + i * 36} 470 ${322 + i * 29} 640S${400 + i * 16} 800 ${440 + i * 10} 930" fill="none" stroke="${i % 3 ? '#7D4C1E' : '#5E3511'}" stroke-opacity="${i % 3 ? 0.42 : 0.6}" stroke-width="${i % 3 ? 6 : 12}"/>`).join('');
    const lemon = (x, y, r, a) => `<g transform="translate(${x} ${y}) rotate(${a})"><circle r="${r + 4}" cx="8" cy="10" fill="#3B1E06" opacity=".35" style="filter:blur(6px)"/><circle r="${r}" fill="#F4C21F"/><circle r="${r * 0.87}" fill="#FFF6D2"/>${Array.from({ length: 8 }, (_, i) => `<path d="M0 -6L${r * 0.26} ${-r * 0.72}A${r * 0.77} ${r * 0.77} 0 0 0 ${-r * 0.26} ${-r * 0.72}Z" fill="#FBD84A" transform="rotate(${i * 45})"/>`).join('')}</g>`;
    return `<rect width="1000" height="1000" fill="#DCE5D3"/><path d="M0 0H640L200 1000H0Z" fill="#fff" opacity=".28"/>
      <path d="${wood}" fill="#4F5F40" opacity=".5" transform="translate(34 34)" style="filter:blur(14px)"/>
      ${solid(wood, '#C08A4E', { depth: 0.14, dx: 34, light: 0.45, inside: `${grain}<path d="M420 360C470 330 560 340 570 400C576 450 470 470 430 440C400 416 396 376 420 360Z" fill="#8A5524" opacity=".55"/><path d="M446 376C480 360 540 364 546 400C548 432 476 442 452 424C434 410 432 386 446 376Z" fill="#5E3511" opacity=".6"/>` })}
      <circle cx="500" cy="862" r="19" fill="#8FA07E"/><path d="M481 862A19 19 0 0 1 519 862" fill="none" stroke="#4F2E10" stroke-width="7"/>
      ${lemon(400, 590, 66, 10)}${lemon(520, 630, 58, 40)}
      ${leaf(630, 560, 130, 30, -28, '#4F8156')}${leaf(640, 560, 120, 28, 20, '#3F6B46')}${leaf(630, 566, 110, 26, 62, '#6B9A6A')}`;
  },

  jar() {
    const glass = 'M330 380C330 350 344 336 370 336H630C656 336 670 350 670 380V780C670 818 650 838 612 838H388C350 838 330 818 330 780Z';
    const pasta = Array.from({ length: 64 }, (_, i) => {
      const x = 356 + ((i * 73) % 290);
      const y = 516 + ((i * 47) % 300);
      const a = (i * 53) % 180;
      return `<g transform="translate(${x} ${y}) rotate(${a})"><rect x="-34" y="-12" width="68" height="24" rx="12" fill="${['#F3B63C', '#E59B24', '#F8CC63'][i % 3]}"/><path d="M-20 -12V12M-7 -12V12M7 -12V12M20 -12V12" stroke="#B87413" stroke-opacity=".5" stroke-width="4"/></g>`;
    }).join('');
    return `${wall('#F1CF63', '#4F8C86', 720)}
      <path d="M560 838C700 806 900 792 1000 794V866C860 876 700 880 560 868Z" fill="#123F3B" opacity=".4" style="filter:blur(6px)"/>
      ${solid(glass, 'rgba(255,255,255,.55)', { depth: 0.1, dx: 34, light: 0.9, inside: `<rect x="330" y="500" width="340" height="340" fill="#D98E1C"/>${pasta}` })}
      <path d="${glass}" fill="none" stroke="#fff" stroke-opacity=".85" stroke-width="9"/>
      <path d="M368 400V780" stroke="#fff" stroke-opacity=".8" stroke-width="17" stroke-linecap="round"/><path d="M632 420V700" stroke="#fff" stroke-opacity=".35" stroke-width="9" stroke-linecap="round"/>
      ${solid('M318 250C318 236 328 228 342 228H658C672 228 682 236 682 250V324C682 338 672 346 658 346H342C328 346 318 338 318 324Z', '#A5652F', { depth: 0.22, dx: 50, inside: Array.from({ length: 6 }, (_, i) => `<path d="M300 ${240 + i * 19}C420 ${230 + i * 20} 560 ${252 + i * 18} 700 ${238 + i * 19}" fill="none" stroke="#6E3D14" stroke-opacity=".45" stroke-width="5"/>`).join('') })}
      <rect x="342" y="346" width="316" height="13" fill="#fff" opacity=".75"/>`;
  },

  mirror() {
    const clip = id();
    return `<rect width="1000" height="1000" fill="#C7B3CF"/><path d="M0 0H700L380 1000H0Z" fill="#fff" opacity=".16"/>
      <rect y="850" width="1000" height="150" fill="#7C4F7E"/><rect y="850" width="1000" height="9" fill="#B48AB5"/>
      <circle cx="530" cy="452" r="306" fill="#4B2A50" opacity=".36" style="filter:blur(16px)"/>
      <circle cx="500" cy="420" r="306" fill="#C99257"/><circle cx="500" cy="420" r="306" fill="none" stroke="#8A5A28" stroke-width="7"/><circle cx="500" cy="420" r="288" fill="#8A5A28"/>
      <path d="M212 350A300 300 0 0 1 430 126" fill="none" stroke="#F4D2A2" stroke-width="10" stroke-linecap="round"/>
      <clipPath id="${clip}"><circle cx="500" cy="420" r="276"/></clipPath>
      <g clip-path="url(#${clip})"><rect x="200" y="100" width="600" height="700" fill="#F5D9A8"/><rect x="200" y="560" width="600" height="200" fill="#D79B62"/>
        <rect x="300" y="190" width="230" height="300" rx="6" fill="#fff"/><rect x="316" y="206" width="92" height="268" fill="#9CCFE3"/><rect x="422" y="206" width="92" height="268" fill="#9CCFE3"/><path d="M316 400C370 360 400 410 408 390V474H316ZM422 380C460 350 500 390 514 370V474H422Z" fill="#6FA872"/>
        ${leaf(668, 640, 250, 46, -10, '#3F7D4E')}${leaf(672, 640, 230, 44, 18, '#2F6B43')}${leaf(664, 640, 200, 42, -38, '#5DA56C')}${leaf(676, 640, 190, 40, 44, '#4F9460')}<path d="M620 630H724L706 730H638Z" fill="#CC6A3F"/>
        <path d="M250 120L420 100L230 700L120 640ZM470 100L520 96L330 740L290 720Z" fill="#fff" opacity=".28"/></g>
      ${shadow(300, 866, 90, 12, '#2B102F', 0.5)}${solid('M250 760H330V840C330 856 318 864 300 864H280C262 864 250 856 250 840Z', '#F5E9D0', { depth: 0.2, dx: 22 })}${marigold(276, 736, 44)}${marigold(318, 722, 36)}`;
  },

  candle() {
    const glass = 'M352 440H648V770C648 812 622 834 580 834H420C378 834 352 812 352 770Z';
    return `<defs><radialGradient id="flame"><stop offset="0" stop-color="#FFE9A8" stop-opacity=".95"/><stop offset=".35" stop-color="#FFB13D" stop-opacity=".5"/><stop offset="1" stop-color="#FF8A1F" stop-opacity="0"/></radialGradient>
      <linearGradient id="wax" x2="0" y2="1"><stop stop-color="#FFD27A"/><stop offset=".3" stop-color="#F59A2E"/><stop offset="1" stop-color="#C75E12"/></linearGradient></defs>
      ${wall('#5A1F3A', '#3C1027', 740, 'rgba(255,190,120,.45)')}
      <circle cx="500" cy="360" r="430" fill="url(#flame)" opacity=".85"/>
      <ellipse cx="500" cy="850" rx="380" ry="66" fill="#FF9F3D" opacity=".34" style="filter:blur(24px)"/>${shadow(560, 842, 180, 20, '#1A0410', 0.8)}
      ${solid(glass, 'rgba(255,240,220,.28)', { depth: 0.16, dx: 44, light: 0.6, inside: '<rect x="352" y="508" width="296" height="340" fill="url(#wax)"/><ellipse cx="500" cy="508" rx="148" ry="22" fill="#FFE3A0"/>' })}
      <path d="M500 512V452" stroke="#3A1408" stroke-width="9" stroke-linecap="round"/>
      <path d="M500 316C536 372 548 404 536 436C528 460 514 468 500 468C486 468 472 460 464 436C452 404 470 372 500 316Z" fill="#FFB52E"/><path d="M500 372C520 404 522 424 516 442C512 456 506 460 500 460C494 460 488 456 484 442C478 424 484 404 500 372Z" fill="#FFF6D6"/>
      <ellipse cx="500" cy="440" rx="148" ry="24" fill="none" stroke="#FFEBD0" stroke-opacity=".8" stroke-width="7"/><path d="M384 480V760" stroke="#fff" stroke-opacity=".6" stroke-width="14" stroke-linecap="round"/>
      <rect x="410" y="610" width="180" height="124" rx="10" fill="#FFF3DC"/>${marigold(500, 656, 32)}<path d="M444 710H556" stroke="#7A2A1D" stroke-width="6" stroke-linecap="round"/>
      ${leaf(220, 846, 130, 32, -62, '#3F7D4E')}${leaf(270, 850, 120, 30, 60, '#2F6B43')}${marigold(236, 802, 86)}${marigold(330, 846, 54)}${marigold(760, 830, 72)}${leaf(800, 850, 110, 28, 70, '#3F7D4E')}`;
  },
};

const face = (color, extra) => `<circle cx="256" cy="256" r="216" fill="#fff"/><circle cx="256" cy="256" r="200" fill="${color}"/>${extra}`;
const outlined = (inner) => `<g style="filter:drop-shadow(0 0 0 #fff)" stroke-linejoin="round">${inner}</g>`;
const bubbleText = (text, size, y, fill = '#fff') => `<text x="256" y="${y}" font-family="Figtree, 'DejaVu Sans', sans-serif" font-weight="800" font-size="${size}" text-anchor="middle" fill="${fill}">${text}</text>`;
const STICKERS = {
  thanks: outlined(`<path d="M60 150C60 110 88 84 128 84H384C424 84 452 110 452 150V290C452 330 424 356 384 356H250L166 432V356H128C88 356 60 330 60 290Z" fill="#0B6B4F" stroke="#fff" stroke-width="16"/>${bubbleText('Thank', 88, 212)}${bubbleText('you', 88, 300)}${marigold(410, 96, 62)}`),
  shipped: outlined(`<path d="M40 170H300V360H40Z" fill="#F5A524" stroke="#fff" stroke-width="16"/><path d="M300 220H396L456 292V360H300Z" fill="#B3122E" stroke="#fff" stroke-width="16"/><path d="M330 246H384L418 292H330Z" fill="#CFE8F5"/><circle cx="130" cy="372" r="46" fill="#23272F" stroke="#fff" stroke-width="14"/><circle cx="130" cy="372" r="16" fill="#C9CED6"/><circle cx="376" cy="372" r="46" fill="#23272F" stroke="#fff" stroke-width="14"/><circle cx="376" cy="372" r="16" fill="#C9CED6"/><path d="M170 208C142 176 92 206 116 246C130 270 160 284 170 296C180 284 210 270 224 246C248 206 198 176 170 208Z" fill="#fff"/>`),
  hello: outlined(`${face('#F5A524', '<circle cx="192" cy="226" r="20" fill="#3A1A10"/><circle cx="320" cy="226" r="20" fill="#3A1A10"/><path d="M164 290C196 366 316 366 348 290Z" fill="#7A1226"/><path d="M204 330C232 312 280 312 308 330C284 354 228 354 204 330Z" fill="#F2788F"/><circle cx="146" cy="280" r="22" fill="#F0803C" opacity=".7"/><circle cx="366" cy="280" r="22" fill="#F0803C" opacity=".7"/>')}`),
  yes: outlined(`<circle cx="256" cy="256" r="196" fill="#1D5FB8" stroke="#fff" stroke-width="18"/><path d="M160 262L228 330L360 188" fill="none" stroke="#fff" stroke-width="46" stroke-linecap="round" stroke-linejoin="round"/>`),
  sale: outlined(`<path d="M256 40L306 92L376 76L394 146L464 166L446 236L488 294L432 340L430 412L358 414L308 466L256 418L204 466L154 414L82 412L80 340L24 294L66 236L48 166L118 146L136 76L206 92Z" fill="#B3122E" stroke="#fff" stroke-width="16"/>${bubbleText('SALE', 118, 296)}`),
  gift: outlined(`<path d="M84 220H428V424C428 440 418 450 402 450H110C94 450 84 440 84 424Z" fill="#C4562B" stroke="#fff" stroke-width="16"/><path d="M60 156H452V232H60Z" fill="#DB7C50" stroke="#fff" stroke-width="16"/><path d="M220 156H292V450H220Z" fill="#FBD84A"/><path d="M256 152C200 160 128 140 140 92C152 50 232 80 256 152C280 80 360 50 372 92C384 140 312 160 256 152Z" fill="#FBD84A" stroke="#fff" stroke-width="12"/>`),
};

(async () => {
  const out = join(__dirname, '..', 'core', 'photos');
  mkdirSync(out, { recursive: true });
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1000, height: 1000 }, deviceScaleFactor: 1 });
  for (const [name, draw] of Object.entries(PICTURES)) {
    await page.setContent(`<style>body{margin:0}</style><svg xmlns="http://www.w3.org/2000/svg" width="1000" height="1000" viewBox="0 0 1000 1000">${draw()}</svg>`);
    await page.screenshot({ path: join(out, `${name}.jpg`), type: 'jpeg', quality: 80 });
  }
  for (const [name, drawing] of Object.entries(STICKERS)) {
    // Chromium can only take PNG or JPG pictures of a page, so the WebP is made inside it.
    const data = await page.evaluate(async (svg) => {
      const picture = new Image();
      picture.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
      await picture.decode();
      const canvas = Object.assign(document.createElement('canvas'), { width: 512, height: 512 });
      canvas.getContext('2d').drawImage(picture, 0, 0);
      return canvas.toDataURL('image/webp', 0.85);
    }, `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 512 512">${drawing}</svg>`);
    writeFileSync(join(out, `sticker-${name}.webp`), Buffer.from(data.split(',')[1], 'base64'));
  }
  await browser.close();
})();
