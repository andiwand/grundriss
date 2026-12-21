// The document model of a floor plan. All lengths are in meters. The plan uses screen axes:
// x points to the right and y points down. The 3D view maps the plan y to the world z.

export type Id = string;

export interface Point {
  x: number;
  y: number;
}

/** A corner: the point where walls meet. */
export interface Vertex extends Point {
  id: Id;
  /** A pinned vertex stays in its place when the user types a new length of a wall. */
  pinned?: boolean;
}

/**
 * A note on an object of the plan: a text and photos, for example a defect, a year, or a
 * material. A photo is an image as a data URL. The app makes a large photo smaller when it
 * reads it (`PHOTO_LIMIT` in src/ui/notes.ts).
 */
export interface Note {
  text: string;
  photos: string[];
}

/** A wall between two vertices. The vertices are on the center line of the wall. */
export interface Wall {
  /** A note with a text and photos, or nothing. */
  note?: Note;
  id: Id;
  a: Id;
  b: Id;
  /**
   * The bulge of a curved wall: the distance from the middle of the line from `a` to `b` to the
   * middle of the center line, + on the side of `perpendicular(b - a)`. The center line is then a
   * circular arc (src/model/wallcurve.ts). 0 or nothing is a straight wall.
   */
  bulge?: number;
  thickness: number;
  height: number;
  /**
   * The layers of the wall from the inside to the outside, for the insulation. Null means the
   * layers of an outer wall of the building (`Envelope.wall`). Only outer walls lose heat.
   */
  layers: Layer[] | null;
  /**
   * An own color for each side of the wall in the 3D view, as "#rrggbb", or null for the color
   * of the room on that side, or of the facade (see `src/model/colors.ts`). `right` is the side
   * of `perpendicular(b - a)`, like the swing 1 of a door.
   */
  colors: { right: string | null; left: string | null };
}

export type OpeningKind = "door" | "window";

/** The end of a door where the hinge is: the end nearer to the vertex `a` or `b` of the wall. */
export type Hinge = "a" | "b";

/**
 * The side of the wall to which a door opens. 1 is the side of `perpendicular(b - a)`, which is
 * the right side when you look from `a` to `b`. -1 is the other side.
 */
export type Swing = 1 | -1;

/**
 * How a door or a window opens. A hinged leaf turns on its hinge, a sliding leaf moves along the
 * wall, and a fixed opening does not open: a fixed window is fixed glass, and a fixed door is an
 * opening without a leaf.
 */
export type OpeningStyle = "hinged" | "sliding" | "fixed";

/**
 * A door or a window in a wall. The opening belongs to the wall, so it moves with the wall.
 * The offset is the distance from the vertex `a` of the wall to the center of the opening.
 */
export interface Opening {
  /** A note with a text and photos, or nothing. */
  note?: Note;
  id: Id;
  wallId: Id;
  kind: OpeningKind;
  offset: number;
  width: number;
  height: number;
  sill: number;
  /** How the opening opens. */
  style: OpeningStyle;
  /** The number of leaves: 2 for a double door or a window with two casements. */
  leaves: 1 | 2;
  /**
   * The end of a single hinged leaf. A single sliding leaf slides to this end. Two leaves have
   * their hinges at the two ends.
   */
  hinge: Hinge;
  /** The side to which a hinged leaf opens, and the side of a sliding leaf. */
  swing: Swing;
}

/**
 * A dimension line that the user puts on the plan. It measures the distance from `a` to `b`. The
 * line is at the distance `offset` from the points, on the side of `perpendicular(b - a)`.
 *
 * An angle dimension has a `center`. It measures the angle at the center from the ray to `a` to
 * the ray to `b`, clockwise on the screen (`angleSweep` in drawing.ts). Its arc has the radius
 * `offset`.
 */
export interface Dimension {
  id: Id;
  a: Point;
  b: Point;
  offset: number;
  /** The vertex of an angle dimension, or nothing for a distance. */
  center?: Point;
}

/** The scanned or photographed plan under the drawing. */
export interface Background {
  /** The image as a data URL, so that the file contains everything. */
  image: string;
  /** The size of the image in pixels. */
  width: number;
  height: number;
  /** The position of the top left corner of the image in meters. */
  x: number;
  y: number;
  /** Meters per pixel. */
  scale: number;
  opacity: number;
}

/** A reference to one object of the plan, for example in a selection. */
export type ItemKind =
  | "vertex"
  | "wall"
  | "opening"
  | "dimension"
  | "stair"
  | "chimney"
  | "room"
  | "furniture"
  | "fixture"
  | "run"
  /** A roof of the building, and a corner of its outline: the id is "<roof id>:<index>". */
  | "roof"
  | "roof-corner"
  /** An outdoor area, and a corner of its outline: the id is "<area id>:<index>". */
  | "area"
  | "area-corner"
  | "fence"
  | "tree";
export interface Item {
  kind: ItemKind;
  id: Id;
}

/** A copy of some objects of a plan, for copy and paste. */
export interface Clip {
  vertices: Vertex[];
  walls: Wall[];
  openings: Opening[];
  dimensions: Dimension[];
  stairs: Stair[];
  chimneys: Chimney[];
  furniture: Furniture[];
  fixtures: Fixture[];
  runs: Run[];
  /** Missing in a clip of an older version of the app. */
  areas?: Area[];
  fences?: Fence[];
  trees?: Tree[];
}

export type StairKind = "straight" | "l" | "u";

/**
 * A stair from its story up to the next story. The first flight goes from `a` to `b` on the
 * center line, and `width` goes across. A straight stair has only this flight.
 *
 * An L stair and a U stair have a landing after `b` and a second flight of the length `run2`.
 * The stair turns to the side `turn`: 1 is the side of `perpendicular(b - a)`, -1 is the other
 * side. The second flight of an L stair goes to that side. The second flight of a U stair goes
 * back, next to the first flight.
 */
export interface Stair {
  /** A note with a text and photos, or nothing. */
  note?: Note;
  id: Id;
  a: Point;
  b: Point;
  width: number;
  kind: StairKind;
  turn: 1 | -1;
  run2: number;
}

/**
 * The data that the user gives to a room. Rooms come from the walls, so the data must find its
 * room again after each change. The room with the vertices `key` gets the data. If no room has
 * these vertices, for example after a wall splits the room, the room that contains `at` gets it.
 */
export interface RoomInfo {
  /** A note with a text and photos, or nothing. */
  note?: Note;
  id: Id;
  key: string;
  at: Point;
  name: string;
  /** The clear height of the room. Null means the height of the story. */
  height: number | null;
  /** True if the room has floor heating. */
  floorHeating: boolean;
  /** The inside temperature in °C. Null means the inside temperature of the building. */
  temperature: number | null;
  /** The color of the walls of the room in the 3D view, as "#rrggbb", or null for the default. */
  wallColor: string | null;
}

// ----- Building services -----

/**
 * The systems of the building services: the water pipes, the heating, the electricity, and the
 * communication cables (network, phone, TV, and satellite).
 */
export type ServiceSystem = "water" | "heating" | "electric" | "comms";

/**
 * A device of a building service on a story: for example a socket, a light, a radiator, a heat
 * source, a water outlet, or a network socket. The types are in `src/model/services.ts`. The point (x, y) is its center on the plan.
 * A device on a wall has its back to the wall, like furniture: the local -y side.
 */
export interface Fixture {
  /** A note with a text and photos, or nothing. */
  note?: Note;
  /** The circuit of the distribution board, for example "F3", or nothing. */
  circuit?: string;
  id: Id;
  system: ServiceSystem;
  type: string;
  x: number;
  y: number;
  /** Clockwise on the plan, in degrees. */
  rotation: number;
  /** The height of its center above the floor. */
  elevation: number;
  /** The width along the wall, for example of a radiator. */
  width: number;
  /** The power in watts: the heat output of a radiator or a heat source, or null. */
  power: number | null;
  label: string;
}

/**
 * A line of a building service on a story: a cable, or a pipe of the water or the heating. The
 * points are on the plan. `kind` is a kind of `src/model/services.ts`, for example "cable" or "flow".
 */
export interface Run {
  /** A note with a text and photos, or nothing. */
  note?: Note;
  /** The circuit of the distribution board, for example "F3", or nothing. */
  circuit?: string;
  id: Id;
  system: ServiceSystem;
  kind: string;
  points: Point[];
  /** The height of the line above the floor, for the 3D view and the length. */
  elevation: number;
  /** The ids of the fixtures at the start and the end, if the line connects to them. */
  from: Id | null;
  to: Id | null;
}

/** A layer of a construction: a material of `src/model/insulation.ts` and its thickness. */
export interface Layer {
  material: string;
  thickness: number;
}

/** The kinds of heating of `src/model/heating.ts`. */
export type HeatingKind = "heat-pump" | "gas" | "oil" | "wood" | "district" | "electric";

/**
 * The heating of the building. `efficiency` is the seasonal performance factor of a heat pump
 * (heat per electricity), or the efficiency of the other kinds (heat per fuel, for example 0.95).
 * `price` is the price of the final energy (the electricity or the fuel) in currency per kWh.
 */
export interface HeatingSystem {
  kind: HeatingKind;
  efficiency: number;
  price: number;
  /** For a heat pump: the source of the heat, the outside air or the ground. */
  source: "air" | "ground";
  /**
   * For a heat pump: the flow temperature at the design temperature in °C, or null for the
   * temperature that the radiators of the rooms need (`radiators.ts`).
   */
  flow: number | null;
  /**
   * For a heat pump: true if `efficiency` is a fixed seasonal performance factor. If false, the
   * app calculates the performance of each hour from the flow and the source temperatures.
   */
  fixedEfficiency: boolean;
}

/**
 * The ventilation of the building. `airChange` is the air change per hour of the ventilation.
 * `heatRecovery` is the part of the heat that a ventilation system takes back (0 without a
 * system). `n50` is the air change at 50 Pa of the airtightness test.
 */
export interface Ventilation {
  airChange: number;
  heatRecovery: number;
  n50: number;
}

/**
 * The settings of the economy of a renovation: the prices of the region, the interest per year,
 * and the change of the energy prices per year, both as parts (0.03 is 3 %).
 */
export interface Finance {
  region: "AT" | "DE";
  interest: number;
  priceIncrease: number;
}

/**
 * The hot water of the building. The heater is the heating of the building, or a direct electric
 * heater. `people` 0 means no hot water in the energy per year.
 */
export interface HotWater {
  people: number;
  /** The hot water per person and day in liters, from 10 °C to 55 °C. */
  liters: number;
  heater: "heating" | "electric";
}

/**
 * The thermal envelope of the building: the default layers of the outer walls, the roof, the
 * lowest floor, and the slab to an unheated story, the U-values of windows and doors, and the
 * design temperatures.
 */
export interface Envelope {
  wall: Layer[];
  roof: Layer[];
  /** The floor on the ground. */
  floor: Layer[];
  /** The slab between a heated and an unheated story: a cold cellar below, or a cold attic above. */
  ceiling: Layer[];
  /** U-values in W/(m²K). */
  windowU: number;
  doorU: number;
  /** The extra U-value of the thermal bridges on all areas of the envelope, in W/(m²K). */
  thermalBridge: number;
  ventilation: Ventilation;
  /** The design temperature outside and the usual temperature inside, in °C. */
  outside: number;
  inside: number;
  /** The heating, for the energy per year. */
  heating: HeatingSystem;
  hotWater: HotWater;
}

/**
 * The electricity of the household, for the hourly balance with the PV. `price` is the price of
 * electricity from the grid, also for an electric heating, and `feedIn` the payment for
 * electricity to the grid, both in currency per kWh.
 */
export interface Household {
  /** The electricity per year without the heating and the hot water, in kWh. */
  electricity: number;
  /** The usable capacity of the battery in kWh. 0 means no battery. */
  battery: number;
  price: number;
  feedIn: number;
}

/**
 * The floor plan of a variant: copies of the stories and the roofs. Backgrounds follow the story
 * id across layouts, including stories absent from the plan. `heated` of the copies is true;
 * the variant has the unheated stories in `unheated`.
 */
export interface Layout {
  stories: Story[];
  roofs: Roof[];
}

/**
 * The state of a variant: the envelope, the heating, the heated stories, the household with its
 * battery, the PV fields, and the floor plan. `unheated` has the ids of the unheated stories.
 * `layout` is null if the variant has the floor plan of the plan.
 */
export interface VariantState {
  envelope: Envelope;
  unheated: Id[];
  household: Household;
  pv: PvArray[];
  layout: Layout | null;
}

/**
 * A variant of the building, for example a renovation or another floor plan. `cost` is the
 * investment in currency, or null for the sum of the items of the estimate of `renovation.ts`.
 * `itemCosts` has the own prices of items of the estimate, for example from an offer, by the
 * English name of the item. `subsidy` is the part that a subsidy pays.
 */
export interface Variant extends VariantState {
  id: Id;
  name: string;
  cost: number | null;
  itemCosts: Record<string, number>;
  subsidy: number;
}

/**
 * A field of photovoltaic panels on a face of a roof. The field fills the face with as many
 * panels as fit inside the margin, in rows and columns. `face` is the index of the face in
 * `roofGeometry(...).faces` of the roof `roofId`.
 */
export interface PvArray {
  id: Id;
  roofId: Id;
  face: number;
  /** The size of one panel in meters, and its peak power in watts. */
  panelWidth: number;
  panelHeight: number;
  panelPower: number;
  /** True if the long side of the panels goes up the slope. */
  portrait: boolean;
  /** The free distance to the edges of the face, and between the panels. */
  margin: number;
  gap: number;
  /** The most panels to use, or null for as many as fit. */
  limit: number | null;
  /** The rack of the panels on a flat face, or null for panels flat on the face. */
  rack: PvRack | null;
}

/**
 * A rack on a flat roof. The panels have the tilt `tilt` and face `azimuth` (degrees from north,
 * clockwise). The rows keep a distance, so that a row does not shade the next row. An east-west
 * rack puts two panels back to back: one faces `azimuth`, and one faces the opposite direction.
 */
export interface PvRack {
  tilt: number;
  azimuth: number;
  eastWest: boolean;
}

/**
 * A chimney with a rectangular section. It starts on the floor of its story and goes up through
 * the stories above. `top` is the height of its top above the ground (elevation 0). Null means
 * 0.8 m above the highest point of the roof, or above the top story if there is no roof.
 */
export interface Chimney {
  /** A note with a text and photos, or nothing. */
  note?: Note;
  id: Id;
  x: number;
  y: number;
  width: number;
  depth: number;
  top: number | null;
}

/**
 * The source of a piece of furniture: a generic shape that the app makes, or a 3D model of the
 * building (see `Model`).
 */
export type FurnitureSource = { kind: "generic"; type: string } | { kind: "model"; modelId: Id };

/**
 * A piece of furniture on a story. The point (x, y) is the center of its box on the plan. The
 * box has the width along the local x axis and the depth along the local y axis. The back of the
 * piece is at the local -y side, so a piece at a wall has its back to the wall. `rotation` turns
 * the piece clockwise on the plan, in degrees. `elevation` lifts it above the floor, for example
 * for a wall cabinet.
 */
export interface Furniture {
  /** A note with a text and photos, or nothing. */
  note?: Note;
  id: Id;
  source: FurnitureSource;
  name: string;
  x: number;
  y: number;
  rotation: number;
  width: number;
  depth: number;
  height: number;
  elevation: number;
}

/**
 * A 3D model that furniture can use. A model from the bundled Kenney kit has a `ref` (its file)
 * and no data, because the app has the file. An imported model and a model from Poly Haven have
 * their GLB file as a data URL, so the plan file contains everything.
 */
export interface Model {
  id: Id;
  name: string;
  origin: "import" | "kenney" | "polyhaven";
  /** The file name in the Kenney kit, or the asset id at Poly Haven. */
  ref: string;
  /** The GLB file as a data URL, or null for a bundled model. */
  data: string | null;
  /** The size of the model in meters: x across, y deep, z up. */
  size: { x: number; y: number; z: number };
  license: string;
  /** The author or the source, for the credits. */
  credit: string;
  /**
   * The symbol of the model on the plan as an SVG or PNG data URL, from a furniture package. The
   * image fills the box of a piece, with the back at the top. Without it, the 2D editor draws the
   * model from above.
   */
  symbol?: string;
  /** The id of the piece of the library that the model comes from. */
  library?: string;
}

/** The floor plan of one story. The functions in plan.ts change it. */
export interface Plan {
  vertices: Vertex[];
  walls: Wall[];
  openings: Opening[];
  dimensions: Dimension[];
  stairs: Stair[];
  chimneys: Chimney[];
  rooms: RoomInfo[];
  furniture: Furniture[];
  fixtures: Fixture[];
  runs: Run[];
  /** The outdoor areas, the fences and hedges, and the trees (src/model/outdoor.ts). */
  areas: Area[];
  fences: Fence[];
  trees: Tree[];
  background: Background | null;
}

/**
 * The kinds of an outdoor area. A terrace, a balcony, and a roof terrace count for the living
 * area (WoFlV). The plot is the boundary of the land, and a neighbor is a building next door as
 * a simple box.
 */
export type AreaKind =
  | "terrace"
  | "balcony"
  | "roof-terrace"
  | "path"
  | "driveway"
  | "lawn"
  | "pool"
  | "plot"
  | "neighbor";

/**
 * An area outside the rooms: a slab or a surface with an outline on the plan of a story.
 * `level` is the height of its top above the floor of the story. `thickness` is the slab below
 * the top; for a pool it is the depth of the water, and for a neighbor the height of the house.
 */
export interface Area {
  note?: Note;
  id: Id;
  kind: AreaKind;
  name: string;
  points: Point[];
  level: number;
  thickness: number;
  /** The sides with a railing: side i goes from point i to point i + 1. */
  railings: number[];
}

export type FenceKind = "fence" | "hedge" | "wall";

/** A fence, a hedge, or a garden wall: a line of points with a height. */
export interface Fence {
  note?: Note;
  id: Id;
  kind: FenceKind;
  points: Point[];
  height: number;
}

/** A tree: its trunk at the point, a crown of the diameter, and the height of its top. */
export interface Tree {
  note?: Note;
  id: Id;
  x: number;
  y: number;
  crown: number;
  height: number;
  /** A tree that loses its leaves in winter: then it shades less. */
  deciduous: boolean;
}

/**
 * A story: a floor plan at an elevation. A cellar has a negative elevation. An attic is a story
 * under the roof, with low knee walls.
 */
export interface Story extends Plan {
  id: Id;
  name: string;
  /** The height of the floor above the ground, in meters. */
  elevation: number;
  /** The height from this floor to the floor of the next story, in meters. */
  height: number;
  /**
   * False for an unheated story, for example a cold cellar or attic. Its rooms lose no heat. The
   * heated rooms next to it lose heat through the slab between them (`Envelope.ceiling`).
   */
  heated: boolean;
}

/** The presets of a new roof. `presetSides` in roofshape.ts makes the sides from them. */
export type RoofKind = "gable" | "half-hip" | "hip" | "flat" | "shed";

/**
 * One side of a roof outline: from point i to point i + 1. An eave side has a roof face that
 * rises inward with the pitch. A gable side has a vertical wall up to the roof faces of the
 * other sides, like the end of a gable roof or the high side of a shed roof. A half-hip side has
 * a gable wall up to `gableHeight`, and above it a small hip face with the pitch.
 */
export interface RoofSide {
  kind: "eave" | "gable" | "half-hip";
  /** The slope in degrees. A gable side ignores it. */
  pitch: number;
  /** The height of the gable wall of a half-hip side above the eaves, in meters. */
  gableHeight?: number;
  /** The horizontal distance from the outline to the edge of the roof, outward. */
  overhang: number;
}

/**
 * A dormer on the face of the eave side `side`. `offset` is the distance of its center from the
 * start of the side, along the side. `distance` is the horizontal distance from the outline to
 * the front wall of the dormer. The front wall is `width` wide and `height` high. The dormer has
 * its own small roof of the kind `kind` with the pitch `pitch`, and it reaches back into the main
 * roof until its roof meets the main roof.
 */
export interface Dormer {
  id: Id;
  side: number;
  offset: number;
  distance: number;
  width: number;
  height: number;
  kind: "gable" | "shed" | "flat";
  pitch: number;
}

/** A window in the face of the eave side `side`, flat in the face. `length` goes up the slope. */
export interface RoofWindow {
  id: Id;
  side: number;
  offset: number;
  distance: number;
  width: number;
  length: number;
}

/**
 * A roof on a story. Its outline is a polygon on the plan at the wall line, without the overhang.
 * Each side of the outline has its own settings (see `RoofSide`), so one type covers gable, hip,
 * shed, and mixed roofs on any outline. `src/model/roofshape.ts` makes the faces.
 */
export interface Roof {
  id: Id;
  name: string;
  storyId: Id;
  outline: Point[];
  /** One for each side of the outline: from outline[i] to outline[i + 1]. */
  sides: RoofSide[];
  /**
   * The height of the eaves above the ground. Null means the top of the walls of the story, or
   * the floor of the story above if that is higher (`roofBase` in roof.ts).
   */
  base: number | null;
  /** A flat roof: a slab. It ignores the kind and the pitch of the sides. */
  flat: boolean;
  dormers: Dormer[];
  windows: RoofWindow[];
  /** The colors of the top and of the underside of the roof, as "#rrggbb". */
  color: string;
  underside: string;
}

/**
 * The place of the building. The latitude and the longitude are in degrees, with north and east
 * positive. The point (x, y) of the plan is at this place, so that a map can lie under the plan.
 * The map turns with `Building.north`.
 */
export interface Location {
  name: string;
  latitude: number;
  longitude: number;
  x: number;
  y: number;
}

/**
 * The climate of the location: a typical year of hourly values that the app downloads once.
 * `src/model/climate.ts` encodes and decodes the series and calculates from them.
 */
export interface Climate {
  /** The name of the data source, for example "Open-Meteo historical weather API". */
  source: string;
  /** The point of the data. The sun positions use it too. */
  latitude: number;
  longitude: number;
  /** The first and the last year of the data. The typical year is the mean of these years. */
  firstYear: number;
  lastYear: number;
  /** The date of the download, "YYYY-MM-DD". */
  downloaded: string;
  /** The heating degree days G20/15 per year (K·d), the mean of the years. */
  degreeDays: number;
  /** The lowest mean of 48 hours in a row in the years, in °C. */
  designTemperature: number;
  /**
   * The hourly series of 8760 hours from 1 January 00:00 UTC, encoded (see `encodeSeries`).
   * Global horizontal, direct normal, and diffuse horizontal irradiance in W/m², and the air
   * temperature in °C. Each value is the mean of the hour that ends at its time.
   */
  ghi: string;
  dni: string;
  dhi: string;
  temperature: string;
}

/**
 * The revision of a plan file: the save that wrote it, and the save that it starts from. Before
 * the app writes a file again, it compares the revision on the disk with the revision that it
 * knows, so that it does not replace the save of another person or device.
 */
export interface RevisionHeader {
  id: string;
  /** The revision before this one, or null. */
  parent: string | null;
  /** The time of the save in ms since 1970. */
  saved: number;
  /** A short name of the device that saved, for example "macOS". */
  device: string;
}

/** The whole document: the stories from the bottom to the top, the roofs, and the orientation. */
export interface Building {
  /** The revision of the last save to a file, or nothing before the first save. */
  revision?: RevisionHeader;
  stories: Story[];
  roofs: Roof[];
  /** The direction of north in degrees, clockwise from the top of the plan (the -y axis). */
  north: number;
  /** The color of the outside of the outer walls in the 3D view, as "#rrggbb". */
  facade: string;
  /** The 3D models that the furniture of all stories uses. */
  models: Model[];
  envelope: Envelope;
  /** The electricity of the household, the battery, and the prices of electricity. */
  household: Household;
  /** The prices and the interest of the renovation. */
  finance: Finance;
  /** The variants of the energy, the renovation, and the floor plan, to compare with the plan. */
  variants: Variant[];
  /**
   * The variant that the building shows now, so that the user edits it, or null for the plan.
   * While a variant is open, `base` keeps the state of the plan (see `switchVariant`). A file
   * stores the plan in the building and the open variant in its variant, without `base`.
   */
  variant: Id | null;
  base: VariantState | null;
  pv: PvArray[];
  /** The place of the building, or null. */
  location: Location | null;
  /** The stored climate of the location, or null. Without it, pv.ts uses a general estimate. */
  climate: Climate | null;
}
