/** x, y: where the point (ax, ay, az) of the object lands, % of the screen. size: object width, % of the screen width. */
export type Pose = { x: number; y: number; size: number; yaw: number };

/** The anchor is a point of the chest in metres: x right, y up, z towards the viewer, origin under its centre. */
export type ChestPose = Pose & { pitch: number; ax: number; ay: number; az: number };

/** Text block of a section: shift in % of the screen height and width, opacity. */
export type CopyState = { x: number; y: number; o: number };

export type StoryState = {
  chest: ChestPose;
  lid: number;
  /** Light coming out of the chest, 0 to 1. */
  glow: number;
  /** 0: daylight on plaster, 1: dark room where only brass catches light. */
  dusk: number;
  /** Shadow on the floor, 0 to 1. */
  floor: number;
  /** Position of the light that slides over the brass, -1 to 1. */
  sweep: number;
  tokens: number;
  /** free: 0 the pattern sits in its panel, 1 it hangs at its own pose. */
  girih: { pose: Pose; lift: number; free: number; fill: number; toPhone: number };
  /** show: the body appears, on: the screen lights up, step: 0 no entry, 1 it waits, 2 it is sent. */
  phone: Pose & { show: number; on: number; step: number; send: number; home: number };
  /** How deep the chest is in the fog of the background colour, 0 to 1. */
  veil: number;
  /** The room around the chest: 0 only the colour of the page, 1 evening light. */
  niche: number;
  /** 0 the chest stands in front of the niche, 1 inside it. */
  inside: number;
  /** Plaster grain over the background, 0 to 1. */
  plaster: number;
  bg: string;
  copy: CopyState[];
};

export const CHEST_WIDTH = 1.545;
export const CENTRE = { x: 0, y: 0.51, z: 0 };
export const LOCK = { x: 0, y: 0.739, z: 0.444 };
export const LEFT_PANEL = { x: -0.3565, y: 0.4385, z: 0.42 };

export const BG = {
  plaster: 'rgb(225, 219, 207)',
  walnut: 'rgb(28, 18, 11)',
  turquoise: 'rgb(47, 90, 82)',
  clay: 'rgb(125, 60, 35)',
  /** Between turquoise and clay: a straight mix of the two is mud. */
  shade: 'rgb(42, 30, 22)',
} as const;

export function createState(): StoryState {
  return {
    chest: { x: 64, y: 56, size: 52, yaw: -32, pitch: 13, ax: CENTRE.x, ay: CENTRE.y, az: CENTRE.z },
    lid: 0,
    glow: 0,
    dusk: 0,
    floor: 1,
    sweep: -1,
    tokens: 0,
    girih: { pose: { x: 66, y: 47, size: 48, yaw: 0 }, lift: 0, free: 0, fill: 0, toPhone: 0 },
    phone: { x: 66, y: 50, size: 22, yaw: -18, show: 0, on: 0, step: 0, send: 0, home: 0 },
    veil: 0,
    niche: 0,
    inside: 0,
    plaster: 1,
    bg: BG.plaster,
    copy: [0, 1, 2, 3, 4, 5].map((i) => ({ x: 0, y: i === 0 ? 0 : 12, o: i === 0 ? 1 : 0 })),
  };
}
