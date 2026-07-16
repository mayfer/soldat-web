import type { PoaAnimation } from "./po";
import type { Vec2 } from "./pms";
import type { SoldatAnimationName } from "./sim";

/** Canonical filenames from LoadAnimObjects in shared/Anims.pas. */
export const SOLDAT_ANIMATION_POA_FILES = {
  stand: "stoi.poa",
  run: "biega.poa",
  runBack: "biegatyl.poa",
  jump: "skok.poa",
  jumpSide: "skokwbok.poa",
  fall: "spada.poa",
  crouch: "kuca.poa",
  crouchRun: "kucaidzie.poa",
  crouchRunBack: "kucaidzietyl.poa",
  roll: "skokdolobrot.poa",
  rollBack: "skokdolobrottyl.poa",
  prone: "lezy.poa",
  proneMove: "lezyidzie.poa",
  getUp: "wstaje.poa",
  punch: "bije.poa",
  throw: "rzuca.poa",
  throwWeapon: "wyrzuca.poa",
} as const satisfies Record<SoldatAnimationName, string>;

export type UnrepresentedBodyAimMode = "tracksAim" | "throwArmLengths" | "locksArms";

/**
 * Native body animations that cannot be represented by the current reduced
 * SoldatAnimationName union. The aim mode records the branches at
 * Sprites.pas:614-702 so expanding the union later does not silently guess.
 */
export const UNREPRESENTED_NATIVE_BODY_ANIMATIONS = {
  reload: { poaFile: "laduje.poa", aimMode: "locksArms" },
  recoil: { poaFile: "odrzut.poa", aimMode: "tracksAim" },
  smallRecoil: { poaFile: "odrzut2.poa", aimMode: "tracksAim" },
  shotgun: { poaFile: "shotgun.poa", aimMode: "tracksAim" },
  clipOut: { poaFile: "clipout.poa", aimMode: "locksArms" },
  clipIn: { poaFile: "clipin.poa", aimMode: "locksArms" },
  slideBack: { poaFile: "slideback.poa", aimMode: "locksArms" },
  change: { poaFile: "change.poa", aimMode: "locksArms" },
  weaponNone: { poaFile: "bezbroni.poa", aimMode: "locksArms" },
  reloadBow: { poaFile: "strzala.poa", aimMode: "locksArms" },
  barret: { poaFile: "barret.poa", aimMode: "tracksAim" },
  cigar: { poaFile: "cigar.poa", aimMode: "locksArms" },
  match: { poaFile: "match.poa", aimMode: "locksArms" },
  smoke: { poaFile: "smoke.poa", aimMode: "locksArms" },
  wipe: { poaFile: "wipe.poa", aimMode: "locksArms" },
  groin: { poaFile: "krocze.poa", aimMode: "locksArms" },
  piss: { poaFile: "szcza.poa", aimMode: "locksArms" },
  mercy: { poaFile: "samo.poa", aimMode: "locksArms" },
  mercy2: { poaFile: "samo2.poa", aimMode: "locksArms" },
  takeOff: { poaFile: "takeoff.poa", aimMode: "locksArms" },
  victory: { poaFile: "cieszy.poa", aimMode: "locksArms" },
  aim: { poaFile: "celuje.poa", aimMode: "tracksAim" },
  handsUpAim: { poaFile: "gora.poa", aimMode: "tracksAim" },
  aimRecoil: { poaFile: "celujeodrzut.poa", aimMode: "tracksAim" },
  handsUpRecoil: { poaFile: "goraodrzut.poa", aimMode: "tracksAim" },
  melee: { poaFile: "kolba.poa", aimMode: "locksArms" },
  own: { poaFile: "rucha.poa", aimMode: "locksArms" },
} as const satisfies Record<
  string,
  { poaFile: string; aimMode: UnrepresentedBodyAimMode }
>;

export type GostekPosition = "stand" | "crouch" | "prone";

export type GostekAnimationState = {
  animation: SoldatAnimationName;
  /** Native CurrFrame: one-based and never interpolated here. */
  frame: number;
};

export type GostekAnimationLibrary = Readonly<
  Partial<Record<SoldatAnimationName, PoaAnimation>>
>;

export type GostekPoseInput = {
  /** SpriteParts.Pos[Num] in world coordinates. */
  origin: Vec2;
  /** Control.MouseAimX/Y in world coordinates. */
  aim: Vec2;
  /** Native Direction. X animation offsets are mirrored by this value. */
  direction: -1 | 1;
  /** Native Position; this cannot be derived reliably from an animation name. */
  position: GostekPosition;
  legs: GostekAnimationState;
  body: GostekAnimationState;
};

export type GostekSkeletonPose = {
  /** points[n - 1] corresponds exactly to native Skeleton.Pos[n], n=1..20. */
  points: Vec2[];
  /** BodyY selected by the native position/body-animation branch. */
  bodyY: number;
};

export type GostekFireGeometry = {
  /** Native Skeleton.Pos[15], retained from the previous sprite update. */
  hand: Vec2;
  /** Native GetCursorAimDirection(): cursor minus Skeleton.Pos[15]. */
  direction: Vec2;
  /** Native TSprite.Fire origin before the map-inside correction. */
  origin: Vec2;
};

/** `[SCALE] DefaultScale` in the canonical `shared/mod.ini`. */
export const SOLDAT_DEFAULT_IMAGE_SCALE = 4.5;

/** Native `Textures[Tex].Scale` after applying `DefaultScale`. */
export const SOLDAT_DEFAULT_TEXTURE_SCALE = 1 / SOLDAT_DEFAULT_IMAGE_SCALE;

export type GostekCoreColor = "none" | "main" | "pants" | "skin";

export type GostekCoreSpriteDefinition = {
  /** Native GostekGraphics.inc index; definitions are kept in draw order. */
  order: number;
  id: string;
  sprite: string;
  flippedSprite: string;
  point1: number;
  point2: number;
  pivotX: number;
  pivotY: number;
  flex: number;
  flip: boolean;
  color: GostekCoreColor;
  /** Primary equipment is drawn before the native right-arm definitions. */
  equipmentLayer: "behindEquipment" | "inFrontOfEquipment";
};

/**
 * Always-visible body definitions from client/GostekGraphics.inc. Equipment,
 * cosmetics, wounds, jet feet, and corpse-only variants intentionally live
 * outside this minimal table.
 */
export const GOSTEK_CORE_SPRITES = [
  coreSprite(17, "leftThigh", "udo", 6, 3, 0.2, 0.5, 5, true, "pants"),
  coreSprite(19, "leftFoot", "stopa", 2, 18, 0.35, 0.35, 0, true, "none"),
  coreSprite(21, "leftLowerLeg", "noga", 3, 2, 0.15, 0.55, 0, true, "pants"),
  coreSprite(23, "leftArm", "ramie", 11, 14, 0, 0.5, 0, true, "main"),
  coreSprite(25, "leftForearm", "reka", 14, 15, 0, 0.5, 5, false, "main"),
  coreSprite(27, "leftHand", "dlon", 15, 19, 0, 0.4, 0, true, "skin"),
  coreSprite(30, "rightThigh", "udo", 5, 4, 0.2, 0.65, 5, true, "pants"),
  coreSprite(32, "rightFoot", "stopa", 1, 17, 0.35, 0.35, 0, true, "none"),
  coreSprite(34, "rightLowerLeg", "noga", 4, 1, 0.15, 0.55, 0, true, "pants"),
  coreSprite(36, "chest", "klata", 10, 11, 0.1, 0.3, 0, true, "main"),
  coreSprite(39, "hip", "biodro", 5, 6, 0.25, 0.6, 0, true, "main"),
  coreSprite(41, "head", "morda", 9, 12, 0, 0.5, 0, true, "skin"),
  coreSprite(126, "rightArm", "ramie", 10, 13, 0, 0.6, 0, true, "main"),
  coreSprite(128, "rightForearm", "reka", 13, 16, 0, 0.6, 5, false, "main"),
  coreSprite(130, "rightHand", "dlon", 16, 20, 0, 0.5, 0, true, "skin"),
] as const satisfies readonly GostekCoreSpriteDefinition[];

export const GOSTEK_CORE_SPRITE_FILES = Array.from(
  new Set(
    GOSTEK_CORE_SPRITES.flatMap(({ sprite, flippedSprite, flip }) =>
      flip ? [sprite, flippedSprite] : [sprite],
    ),
  ),
);

export type GostekCoreDrawRecord = {
  definition: GostekCoreSpriteDefinition;
  sprite: string;
  x: number;
  /** Native renderer adds one world unit to each bitmap anchor. */
  y: number;
  rotation: number;
  pivotX: number;
  pivotY: number;
  scaleX: number;
  scaleY: number;
};

/** Exact non-dreadlock draw-record math from GostekGraphics.pas:406-453. */
export function createGostekCoreDrawRecords(
  pose: GostekSkeletonPose,
  direction: -1 | 1,
): GostekCoreDrawRecord[] {
  if (direction !== -1 && direction !== 1) {
    throw new RangeError(`Gostek direction must be -1 or 1; received ${direction}`);
  }

  return GOSTEK_CORE_SPRITES.map((definition) => {
    const point1 = requiredPosePoint(pose, definition.point1, definition.id);
    const point2 = requiredPosePoint(pose, definition.point2, definition.id);
    const useFlippedSprite = direction !== 1 && definition.flip;
    const distance = Math.hypot(point2.x - point1.x, point2.y - point1.y);
    return {
      definition,
      sprite: useFlippedSprite ? definition.flippedSprite : definition.sprite,
      x: point1.x,
      y: point1.y + 1,
      rotation: Math.atan2(point2.y - point1.y, point2.x - point1.x),
      pivotX: definition.pivotX,
      pivotY: useFlippedSprite ? 1 - definition.pivotY : definition.pivotY,
      scaleX: definition.flex > 0 ? Math.min(1.5, distance / definition.flex) : 1,
      scaleY: direction !== 1 && !definition.flip ? -1 : 1,
    };
  });
}

/** Final Position assignment in Control.pas:2141-2150 for the reduced enum. */
export function gostekPositionForLegsAnimation(
  animation: SoldatAnimationName,
): GostekPosition {
  switch (animation) {
    case "crouch":
    case "crouchRun":
    case "crouchRunBack":
      return "crouch";
    case "prone":
    case "proneMove":
      return "prone";
    default:
      return "stand";
  }
}

const LEG_POINT_INDICES = [1, 2, 3, 4, 5, 6, 17, 18] as const;
const BODY_POINT_INDICES = [7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 19, 20] as const;
const AIM_LOCKED_REDUCED_BODY_ANIMATIONS = new Set<SoldatAnimationName>([
  "roll",
  "rollBack",
  "punch",
  "throwWeapon",
]);

/**
 * Composes the non-dead, non-half-dead 20-point skeleton from POA frames using
 * the source order and formulas in shared/mechanics/Sprites.pas:520-702.
 * Corpse and half-dead skeletons retain particle-system history, so they need a
 * separate stateful physics path and are intentionally not approximated here.
 */
export function composeGostekSkeleton(
  input: GostekPoseInput,
  animations: GostekAnimationLibrary,
): GostekSkeletonPose {
  if (input.direction !== -1 && input.direction !== 1) {
    throw new RangeError(`Gostek direction must be -1 or 1; received ${input.direction}`);
  }

  const legsFrame = animationFrame(animations, input.legs);
  const bodyFrame = animationFrame(animations, input.body);
  const points = Array.from({ length: 20 }, () => ({ x: 0, y: 0 }));

  for (const index of LEG_POINT_INDICES) {
    const framePoint = requiredFramePoint(legsFrame, index, input.legs);
    points[index - 1] = {
      x: input.origin.x + input.direction * framePoint.x,
      y: input.origin.y + framePoint.y,
    };
  }

  const bodyY = bodyYOffsetForGostek(input.position, input.body);
  const legAnchorY = points[5].y;
  for (const index of BODY_POINT_INDICES) {
    const framePoint = requiredFramePoint(bodyFrame, index, input.body);
    points[index - 1] = {
      x: input.origin.x + input.direction * framePoint.x,
      y: (legAnchorY - (input.origin.y - bodyY)) + input.origin.y + framePoint.y,
    };
  }

  applyHeadAim(points, input.aim, input.direction);
  if (!AIM_LOCKED_REDUCED_BODY_ANIMATIONS.has(input.body.animation)) {
    applyArmAim(
      points,
      input.aim,
      input.body.animation === "throw" ? 5 : 7,
      input.body.animation === "throw" ? 6 : 8,
    );
  }

  return { points, bodyY };
}

/**
 * Source firing geometry from Sprites.pas:3998-4007 and 4852-4864.
 *
 * Soldat does not start firearm bullets at the end of the weapon bitmap. It
 * starts them four velocity-direction units behind Skeleton.Pos[15], with an
 * additional two-unit Y offset. The particle advances by weapon speed later
 * in the same game tick, which is what makes it visually leave the barrel.
 */
export function gostekFireGeometry(
  input: GostekPoseInput,
  animations: GostekAnimationLibrary,
): GostekFireGeometry {
  const pose = composeGostekSkeleton(input, animations);
  const point15 = requiredPosePoint(pose, 15, "fireOrigin");
  const direction = normalize(subtract(input.aim, point15));
  return {
    hand: { ...point15 },
    direction,
    origin: {
      x: point15.x - direction.x * 4,
      y: point15.y - direction.y * 4 - 2,
    },
  };
}

/** Exact BodyY branch from Sprites.pas:520-545. */
export function bodyYOffsetForGostek(
  position: GostekPosition,
  body: GostekAnimationState,
): number {
  let bodyY: number;
  switch (position) {
    case "stand":
      bodyY = 8;
      break;
    case "crouch":
      bodyY = 9;
      break;
    case "prone":
      if (body.animation === "prone") {
        bodyY = body.frame > 9 ? -2 : 14 - body.frame;
      } else {
        bodyY = 9;
      }
      if (body.animation === "proneMove") {
        bodyY = 0;
      }
      break;
  }

  if (body.animation === "getUp") {
    bodyY = body.frame > 18 ? 8 : 4;
  }
  return bodyY;
}

function animationFrame(
  animations: GostekAnimationLibrary,
  state: GostekAnimationState,
): PoaAnimation["frames"][number] {
  const animation = animations[state.animation];
  if (!animation) {
    throw new Error(
      `Missing parsed POA animation ${state.animation} (${SOLDAT_ANIMATION_POA_FILES[state.animation]})`,
    );
  }
  if (
    !Number.isInteger(state.frame) ||
    state.frame < 1 ||
    state.frame > animation.frames.length
  ) {
    throw new RangeError(
      `${state.animation} frame must be in 1..${animation.frames.length}; received ${state.frame}`,
    );
  }
  return animation.frames[state.frame - 1];
}

function requiredFramePoint(
  frame: PoaAnimation["frames"][number],
  index: number,
  state: GostekAnimationState,
): Vec2 {
  const point = frame[index - 1];
  if (!point) {
    throw new Error(`Missing point ${index} in ${state.animation} frame ${state.frame}`);
  }
  return point;
}

function applyHeadAim(points: Vec2[], aim: Vec2, direction: -1 | 1): void {
  const rnorm = scale(normalize(subtract(points[11], aim)), 0.1);
  points[11] = {
    x: points[8].x - direction * rnorm.y,
    y: points[8].y + direction * rnorm.x,
  };
}

function applyArmAim(
  points: Vec2[],
  aim: Vec2,
  frontLength: number,
  backLength: number,
): void {
  const frontArm = scale(normalize(subtract(points[14], aim)), -frontLength);
  points[14] = add(points[15], frontArm);

  const backArm = scale(normalize(subtract(points[18], aim)), -backLength);
  points[18] = add({ x: points[15].x, y: points[15].y - 4 }, backArm);
}

function add(a: Vec2, b: Vec2): Vec2 {
  return { x: a.x + b.x, y: a.y + b.y };
}

function subtract(a: Vec2, b: Vec2): Vec2 {
  return { x: a.x - b.x, y: a.y - b.y };
}

function scale(value: Vec2, amount: number): Vec2 {
  return { x: value.x * amount, y: value.y * amount };
}

function normalize(value: Vec2): Vec2 {
  const length = Math.hypot(value.x, value.y);
  if (length < 0.001 && length > -0.001) {
    return { x: 0, y: 0 };
  }
  return { x: value.x / length, y: value.y / length };
}

function coreSprite(
  order: number,
  id: string,
  sprite: string,
  point1: number,
  point2: number,
  pivotX: number,
  pivotY: number,
  flex: number,
  flip: boolean,
  color: GostekCoreColor,
): GostekCoreSpriteDefinition {
  return {
    order,
    id,
    sprite: `${sprite}.png`,
    flippedSprite: `${sprite}2.png`,
    point1,
    point2,
    pivotX,
    pivotY,
    flex,
    flip,
    color,
    equipmentLayer: order < 126 ? "behindEquipment" : "inFrontOfEquipment",
  };
}

function requiredPosePoint(
  pose: GostekSkeletonPose,
  index: number,
  definitionId: string,
): Vec2 {
  const point = pose.points[index - 1];
  if (!point) {
    throw new Error(`Missing point ${index} for Gostek sprite ${definitionId}`);
  }
  return point;
}
