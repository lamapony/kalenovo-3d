// Woods the coarse OSM wood polygon misses, placed by eye from the Yandex aerial balloon
// panorama of 15.11.2022 (air-steep-dir314, air-dir090, air-dir135; no coordinates, so the
// rings are approximate and drawn in local metres, x east, z south, like toLocal()).
// - westNorth: dense pine right behind the north plots at the west bend (steep shot: forest
//   block NE of the street's last 250 m; dir135: dark pine strip along the north plots).
//   OSM starts this wood ~260 m further north.
// - westSouth: dense pine behind the south plots at the west bend down to the OSM wood
//   (steep shot: block SW of the junction; dir135: dark forest slope next to the south plots).
// - southBirch: leafless (birch/aspen) wood behind the south plots east of it (dir090 right
//   foreground, dir135 centre right), with plots and fields between it and the street.
// Plots, buildings and roads are still cut out by the forest planter.
export const REF_WOODS = [
  {
    name: 'westNorth', kind: 'pine',
    ring: [[-1795, -585], [-1700, -585], [-1555, -510], [-1475, -468], [-1420, -410], [-1330, -360], [-1240, -345],
      [-1180, -410], [-1215, -560], [-1260, -615], [-1650, -680], [-1795, -680]],
  },
  {
    name: 'westSouth', kind: 'pine',
    ring: [[-1795, -395], [-1705, -395], [-1585, -290], [-1515, -232], [-1450, -182], [-1400, -170],
      [-1395, 60], [-1440, 240], [-1520, 250], [-1640, 120], [-1795, 40]],
  },
  {
    name: 'southBirch', kind: 'deciduous',
    ring: [[-1395, -150], [-1300, -125], [-1150, -95], [-1000, -55], [-870, -10], [-820, 90], [-900, 190],
      [-1080, 215], [-1260, 175], [-1395, 90]],
  },
];

// Fraction of birches (the deciduous stand-in) per wood kind.
export const REF_WOOD_BIRCH = { pine: .12, deciduous: .8 };
