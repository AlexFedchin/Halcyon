// The island's layout: every place, path and objective position lives here so terrain,
// architecture and gameplay agree. X is east, Z is south (three.js convention), metres.
export const WORLD = {
  size: 1400,          // terrain covers [-700, 700] on both axes
  res: 1024,           // heightmap cells per side
  sea: 0,              // sea level
};

export const PLACES = {
  plaza:     { x: 0, z: 0, h: 14, name: 'Arrival Plaza' },
  lodge:     { x: -62, z: 46, h: 14, name: 'Guest Lodge' },
  skywalk:   { x: 30, z: -255, h: 26, name: 'Skywalk Gardens' },
  dome:      { x: 270, z: -170, h: 18, name: 'Biodome' },
  meadow:    { x: 340, z: 60, h: 10, name: 'Turbine Meadow' },
  lagoon:    { x: 235, z: 305, h: -6, name: 'Azure Lagoon' },
  highlands: { x: -20, z: 290, h: 36, name: 'Cascade Highlands' },
  forest:    { x: -300, z: -10, h: 12, name: 'Whispering Grove' },
  summit:    { x: -300, z: -300, h: 70, name: 'The Spire' },
  amphi:     { x: -285, z: 295, h: 9, name: 'Seaside Amphitheatre' },
};

// Paved walkways (polyline points [x, z]), width in metres.
export const PATHS = [
  { w: 6, pts: [[0, -30], [6, -90], [14, -150], [24, -190]] },                         // plaza -> skywalk
  { w: 6, pts: [[36, -22], [110, -70], [180, -115], [228, -148]] },                     // plaza -> dome
  { w: 6, pts: [[46, 8], [130, 22], [220, 40], [300, 58]] },                            // plaza -> meadow
  { w: 6, pts: [[30, 38], [90, 110], [150, 190], [185, 238]] },                         // plaza -> lagoon
  { w: 5, pts: [[-8, 48], [-18, 120], [-22, 180], [-20, 215]] },                        // plaza -> highlands
  { w: 5, pts: [[-48, 4], [-120, -4], [-200, -12], [-262, -14]] },                      // plaza -> grove
  { w: 4, pts: [[-280, -50], [-300, -120], [-305, -175], [-300, -200]] },               // grove -> spire foot
  { w: 4, pts: [[-290, 40], [-305, 120], [-300, 200], [-290, 250]] },                   // grove -> amphitheatre
  { w: 4, pts: [[312, 22], [318, -40], [300, -100], [283, -128]] },                     // meadow -> dome
  { w: 4, pts: [[-6, -262], [-80, -276], [-160, -286], [-220, -292]] },                 // skywalk -> spire
  { w: 4, pts: [[-60, 300], [-140, 305], [-215, 300], [-250, 296]] },                   // highlands -> amphitheatre
];

// The highland falls drop into a plunge pool; a stream carries the water on to the lagoon.
export const FALLS = { x: 103, z: 290, r: 7.5, surface: 2.3 };
export const FALLS_STREAM = [[109, 291], [116, 294], [124, 292], [131, 295], [139, 294], [148, 296]];
// A creek runs down the grove's ravine to the western sea.
export const CREEK = [[-250, -210], [-275, -140], [-318, -80], [-330, 0], [-318, 70], [-340, 140], [-380, 190], [-440, 230], [-520, 260]];

// Elevated monorail loop (closed curve, [x, z]); its deck sits at max(terrain + 9, 24).
export const MONORAIL = [[70, -40], [150, -160], [250, -250], [380, -150], [420, 40], [330, 190], [200, 200], [90, 120], [20, 70]];

// Day objectives: four orbs per day and the day's beacon. Orbs marked "high" sit on upper levels.
export const DAYS = [
  { // 1 - heaven
    beacon: { x: 352, z: 74, label: 'Meadow Beacon' },
    orbs: [[-14, -112], [120, 25], [255, 92], [380, 0]],
  },
  { // 2
    beacon: { x: 318, z: 384, label: 'Lagoon Beacon' },
    orbs: [[150, 182], [211, 276], [275, 345], [106, 300]],
  },
  { // 3
    beacon: { x: 270, z: -170, label: 'Biodome Beacon', y: 'dome' },
    orbs: [[30, -255, 'high'], [65, -270, 'high'], [250, -150], [292, -192]],
  },
  { // 4
    beacon: { x: -318, z: 30, label: 'Grove Beacon' },
    orbs: [[-150, -6], [-280, -100], [-345, 90], [-292, 255]],
  },
  { // 5
    beacon: { x: -300, z: -300, label: 'The Spire', y: 'spire' },
    orbs: [[-20, 290], [-120, 304], [-200, -288], [-305, -190]],
  },
];
