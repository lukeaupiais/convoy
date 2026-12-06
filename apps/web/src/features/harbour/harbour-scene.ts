/**
 * The harbour picture: a small 1700s port drawn as pixel rectangles on a 150x75 grid.
 * Its colours are the picture's own paint, like a logo, not interface colours.
 */
export type Pixel = [x: number, y: number, w: number, h: number, colour: string];
export type Ship = { x: number; y: number; kind: 'moored' | 'sailing' | 'leaving'; title: string };
export type Scene = { rough: boolean; beacon: boolean; ships: Ship[] };

export const SCENE_WIDTH = 150;
export const SCENE_HEIGHT = 75;
const WATERLINE = 40;

const paint = {
  sky: '#f1ebda',
  cloud: '#e7e0cb',
  hill: '#d9dcc4',
  wall: '#ece4cf',
  roof: '#c27a56',
  roofShade: '#b06a48',
  door: '#8a7a62',
  church: '#e4dbc2',
  dome: '#c9b98f',
  shore: '#c8c2a8',
  calm: '#cfe0de',
  rough: '#bcd3d3',
  ripple: '#b2cccb',
  crest: '#93b3b4',
  foam: '#f6f0de',
  wake: '#9dbab9',
  stone: '#b8ae98',
  stoneLight: '#cfc6ae',
  stoneLine: '#a39a84',
  stoneJoint: '#9f957f',
  stoneDark: '#8f8670',
  embrasure: '#4a4234',
  hull: '#5a3a20',
  wood: '#7a5230',
  stripe: '#c9a24a',
  port: '#2a1a0e',
  sail: '#f6f0de',
  sailShade: '#ddd3b6',
  mast: '#3a2614',
  furled: '#e9dfc4',
  cargo: '#b08a52',
  flag: '#1d2a44',
  pennant: '#a8402e',
  agentPennant: '#2f5f8a',
  fire: '#e8873a',
  flame: '#f2c14e',
  flameCore: '#f8dc7a',
};

/** Turns rows of characters into runs of pixels; '.' is empty. */
function bitmap(x: number, y: number, rows: string[], colours: Record<string, string>): Pixel[] {
  const out: Pixel[] = [];
  rows.forEach((row, j) => {
    let i = 0;
    while (i < row.length) {
      const c = row[i];
      if (c === '.' || !colours[c]) {
        i++;
        continue;
      }
      let k = i;
      while (k < row.length && row[k] === c) k++;
      out.push([x + i, y + j, k - i, 1, colours[c]]);
      i = k;
    }
  });
  return out;
}

const HULL = [
  'hhhh..m.......m.......m...m....',
  'hbbhh.m.......m.......m..m.....',
  'hdbdhhhhhhhhhhhhhhhhhhhhhhhhm..',
  'hbbbbgbbgbbgbbgbbgbbgbbgbbbh...',
  'hyyyyyyyyyyyyyyyyyyyyyyyyyyh...',
  '.hhhhhhhhhhhhhhhhhhhhhhhhhhh...',
  '..hhhhhhhhhhhhhhhhhhhhhhhhh....',
  '....hhhhhhhhhhhhhhhhhhhhhh.....',
];
// A three-masted ship under sail, facing right; the top row holds the pennants.
const SAILING = [
  '......f.......f.......f........',
  '......m.......m.......m........',
  '......m....wwwmwww....m........',
  '......m....wwwmwws....m........',
  '......m....wwwmwws..wwmww......',
  '.....wm....wwwmwws..wwmws......',
  '....wwm...wwwwmwwws.wwmws......',
  '...wwwm...wwwwmwwws.wwmws......',
  '..wwwwm...wwwwmwwws.wwmws......',
  '..wwwwm...wwwwmwwws.wwmws.....m',
  '..wwwwm...wwwwmwwws.wwmwws...m.',
  '..wwwwm...wwwwmwwws.wwmwws..wm.',
  '..sssmm...ssssmssss.wwmwws.wwm.',
  'hhhh..m.......m.....ssmsss.wwm.',
  'hbbhh.m.......m.......m...sssm.',
  ...HULL.slice(2),
];
// The same ship at anchor, sails furled on their yards.
const MOORED = [
  '......f.......f.......f........',
  '......m.......m.......m........',
  '......m....mmmmmmm....m........',
  '......m....ddddddd....m........',
  '......m.......m.....mmmmm......',
  '......m.......m.....ddddd......',
  '....m.m.......m.......m........',
  '.....mm.......m.......m........',
  '......m...mmmmmmmmm...m........',
  '......m...ddddddddd...m.......m',
  '......m.......m.....mmmmmmm..m.',
  '......m.......m.....ddddddd.m..',
  '......mm......m.......m....m...',
  ...HULL,
];
const DISTANT = [
  '...m....m...',
  '..wmw..wmw..',
  '..wmw.wwmww.',
  '..wmw.wwmww.',
  '..smw.wsmws.',
  'hhhhhhhhhhhm',
  '.hyyyyyyyyh.',
  '..hhhhhhhh..',
];

export function shipPixels(ship: Pick<Ship, 'x' | 'y' | 'kind'>): Pixel[] {
  const { x, y, kind } = ship;
  if (kind === 'leaving')
    return [
      [x - 16, y + 5, 6, 1, paint.wake],
      [x - 8, y + 6, 6, 1, paint.wake],
      [x - 22, y + 6, 4, 1, paint.ripple],
      ...bitmap(x, y, DISTANT, {
        m: paint.mast,
        w: paint.sail,
        s: paint.sailShade,
        h: paint.hull,
        y: paint.stripe,
      }),
    ];
  const colours = {
    h: paint.hull,
    b: paint.wood,
    y: paint.stripe,
    g: paint.port,
    w: paint.sail,
    s: paint.sailShade,
    m: paint.mast,
    d: paint.furled,
    f: kind === 'sailing' ? paint.agentPennant : paint.pennant,
  };
  return [
    [x + 2, y + 21, 26, 1, paint.wake],
    ...bitmap(x, y, kind === 'sailing' ? SAILING : MOORED, colours),
  ];
}

/** Everything but the ships: sky, town, water, quay and fort. */
export function harbourPixels({ rough, beacon }: Pick<Scene, 'rough' | 'beacon'>): Pixel[] {
  const w = SCENE_WIDTH;
  const h = SCENE_HEIGHT;
  const wy = WATERLINE;
  const p: Pixel[] = [[0, 0, w, h, paint.sky]];
  p.push(
    [18, 8, 14, 1, paint.cloud],
    [22, 7, 8, 1, paint.cloud],
    [70, 5, 18, 1, paint.cloud],
    [75, 4, 9, 1, paint.cloud],
  );
  p.push(
    [50, 26, 8, 1, paint.hill],
    [45, 27, 18, 1, paint.hill],
    [70, 27, 8, 1, paint.hill],
    [40, 28, 80, wy - 28, paint.hill],
  );
  // The town: whitewashed houses with tiled roofs, and a church.
  for (const [x, y, hw, hh] of [
    [46, 33, 6, 5],
    [53, 31, 7, 7],
    [61, 34, 5, 4],
    [67, 32, 6, 6],
    [83, 33, 7, 5],
    [91, 31, 5, 7],
    [97, 34, 6, 4],
  ])
    p.push(
      [x, y, hw, hh, paint.wall],
      [x - 1, y - 2, hw + 2, 2, paint.roof],
      [x, y - 3, hw, 1, paint.roofShade],
      [x + 2, y + hh - 2, 1, 2, paint.door],
    );
  p.push(
    [74, 24, 6, 14, paint.church],
    [75, 21, 4, 3, paint.church],
    [76, 19, 2, 2, paint.dome],
    [76, 17, 2, 2, paint.door],
    [76, 28, 2, 3, paint.door],
    [72, 32, 10, 6, paint.wall],
    [71, 30, 12, 2, paint.roof],
  );
  p.push([0, wy - 1, w, 1, paint.shore], [0, wy, w, h - wy, rough ? paint.rough : paint.calm]);
  if (!rough)
    for (const [x, y, l] of [
      [50, 44, 8],
      [90, 47, 10],
      [60, 53, 7],
      [105, 56, 9],
      [46, 62, 8],
      [120, 66, 7],
      [80, 70, 10],
      [130, 48, 6],
    ])
      p.push([x, y, l, 1, paint.ripple]);
  else
    for (let y = wy + 4, row = 0; y < h; y += 5, row++)
      for (let x = row % 2 ? 0 : 8; x < w; x += 15)
        p.push(
          [x, y, 7, 1, paint.crest],
          [x + 2, y - 1, 3, 1, paint.crest],
          [x + 3, y - 2, 1, 1, paint.foam],
        );
  // The stone quay, with a wooden crane, barrels and crates.
  p.push(
    [0, wy - 4, 38, 8, paint.stone],
    [0, wy - 4, 38, 1, paint.stoneLight],
    [0, wy + 4, 38, 1, paint.stoneDark],
  );
  for (let i = 0; i < 38; i += 6)
    p.push([i, wy - 1, 1, 4, paint.stoneJoint], [i + 3, wy + 2, 1, 2, paint.stoneJoint]);
  p.push(
    [36, wy - 18, 2, 14, paint.hull],
    [32, wy - 18, 10, 1, paint.hull],
    [41, wy - 17, 1, 6, paint.mast],
    [40, wy - 11, 3, 2, paint.wood],
  );
  p.push(
    ...bitmap(4, wy - 8, ['bbb.bbb..cccc', 'bhb.bhb..cccc', 'bbb.bbb..chcc'], {
      b: paint.wood,
      h: paint.hull,
      c: paint.cargo,
    }),
  );
  p.push(...bitmap(16, wy - 7, ['bbb', 'bhb', 'bbb'], { b: paint.wood, h: paint.hull }));
  // The fort: a bastion with embrasures, a flag, and a watchtower carrying the beacon.
  const wall = [
    '....ss.ss.ss.ss.ss.ss.ss.ss..',
    '...ssssssssssssssssssssssssss',
    '...sssssssssssssssssssssssss',
    '..sssssddsssssddsssssddsssss',
    '..ssssssssssssssssssssssssss',
    '.sssssssssssssssssssssssssss',
    '.lllllllllllllllllllllllllll',
    'sssssssssssssssssssssssssssss',
    'lllllllllllllllllllllllllllll',
    'sssssssssssssssssssssssssssss',
    'sssssssssssssssssssssssssssss',
    'lllllllllllllllllllllllllllll',
    'ssssssssssssssssssssssssssssss',
    'ssssssssssssssssssssssssssssss',
  ].map((row) => row.padEnd(34, 's').slice(0, 34));
  p.push(...bitmap(116, wy - 12, wall, { s: paint.stone, l: paint.stoneLine, d: paint.embrasure }));
  p.push(
    [133, wy - 25, 9, 13, paint.stone],
    [132, wy - 26, 11, 2, paint.stoneLine],
    [132, wy - 28, 2, 2, paint.stoneLine],
    [136, wy - 28, 3, 2, paint.stoneLine],
    [141, wy - 28, 2, 2, paint.stoneLine],
    [136, wy - 21, 3, 3, paint.embrasure],
    [135, wy - 31, 5, 3, paint.mast],
    [136, wy - 32, 1, 1, paint.mast],
    [138, wy - 32, 1, 1, paint.mast],
    [121, wy - 24, 1, 12, paint.mast],
    [122, wy - 24, 6, 2, paint.flag],
    [122, wy - 22, 4, 1, paint.flag],
  );
  if (beacon)
    p.push(
      [135, wy - 35, 5, 4, paint.fire],
      [136, wy - 37, 3, 2, paint.flame],
      [137, wy - 39, 1, 2, paint.flameCore],
      [136, wy - 34, 3, 2, paint.flameCore],
    );
  return p;
}

/** Where ships sit: one at the quay, two out in the bay, one on its way out past the fort. */
export const BERTHS = {
  moored: [{ x: 1, y: 34 }],
  sailing: [
    { x: 44, y: 42 },
    { x: 84, y: 50 },
  ],
  leaving: [{ x: 104, y: 32 }],
};
