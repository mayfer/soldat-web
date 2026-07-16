import { beforeAll, describe, expect, test } from "bun:test";
import { resolve } from "node:path";
import {
  GOSTEK_CORE_SPRITES,
  SOLDAT_DEFAULT_IMAGE_SCALE,
  SOLDAT_DEFAULT_TEXTURE_SCALE,
  SOLDAT_ANIMATION_POA_FILES,
  UNREPRESENTED_NATIVE_BODY_ANIMATIONS,
  bodyYOffsetForGostek,
  composeGostekSkeleton,
  createGostekCoreDrawRecords,
  gostekPositionForLegsAnimation,
  type GostekPoseInput,
  type GostekSkeletonPose,
} from "../src/shared/gostek";
import { parsePoaAnimation } from "../src/shared/po";
import type { SoldatAnimationName } from "../src/shared/sim";

const animationsRoot = resolve(import.meta.dir, "../../soldat-base-master/shared/anims");
const animations: Partial<Record<SoldatAnimationName, ReturnType<typeof parsePoaAnimation>>> = {};
const origin = { x: 123.25, y: -87.5 };
const aim = { x: 307.75, y: -143.125 };

beforeAll(async () => {
  await Promise.all(
    typedEntries(SOLDAT_ANIMATION_POA_FILES).map(async ([name, poaFile]) => {
      animations[name] = parsePoaAnimation(
        await Bun.file(resolve(animationsRoot, poaFile)).text(),
      );
    }),
  );
});

describe("source Gostek animation metadata", () => {
  test("maps every reduced animation to its canonical POA file", () => {
    expect(SOLDAT_ANIMATION_POA_FILES).toEqual({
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
    });

    for (const name of typedKeys(SOLDAT_ANIMATION_POA_FILES)) {
      const animation = animations[name];
      expect(animation, name).toBeDefined();
      expect(animation?.frames.length, name).toBeGreaterThan(0);
      expect(
        animation?.frames.every(
          (frame) => frame.length === 20 && frame.every((point) => point !== undefined),
        ),
        name,
      ).toBe(true);
    }

    expect(animations.roll?.frames).toHaveLength(34);
    expect(animations.rollBack?.frames).toHaveLength(32);
    expect(animations.throw?.frames).toHaveLength(40);
  });

  test("documents every native body-animation gap in the reduced enum", async () => {
    expect(Object.keys(UNREPRESENTED_NATIVE_BODY_ANIMATIONS)).toHaveLength(27);
    expect(UNREPRESENTED_NATIVE_BODY_ANIMATIONS.reload).toEqual({
      poaFile: "laduje.poa",
      aimMode: "locksArms",
    });
    expect(UNREPRESENTED_NATIVE_BODY_ANIMATIONS.recoil).toEqual({
      poaFile: "odrzut.poa",
      aimMode: "tracksAim",
    });
    for (const { poaFile } of Object.values(UNREPRESENTED_NATIVE_BODY_ANIMATIONS)) {
      expect(await Bun.file(resolve(animationsRoot, poaFile)).exists(), poaFile).toBe(true);
    }
  });
});

describe("source Gostek BodyY", () => {
  test("matches stand, crouch, prone, prone-move, and get-up branches", () => {
    expect(bodyYOffsetForGostek("stand", state("stand", 1))).toBe(8);
    expect(bodyYOffsetForGostek("crouch", state("stand", 1))).toBe(9);
    expect(bodyYOffsetForGostek("prone", state("stand", 1))).toBe(9);
    expect(bodyYOffsetForGostek("prone", state("prone", 1))).toBe(13);
    expect(bodyYOffsetForGostek("prone", state("prone", 9))).toBe(5);
    expect(bodyYOffsetForGostek("prone", state("prone", 10))).toBe(-2);
    expect(bodyYOffsetForGostek("prone", state("proneMove", 17))).toBe(0);
    expect(bodyYOffsetForGostek("prone", state("getUp", 18))).toBe(4);
    expect(bodyYOffsetForGostek("prone", state("getUp", 19))).toBe(8);
  });
});

describe("source Gostek core draw records", () => {
  test("keeps native body-part order, pivots, and DefaultScale", () => {
    expect(GOSTEK_CORE_SPRITES.map(({ order }) => order)).toEqual([
      17, 19, 21, 23, 25, 27, 30, 32, 34, 36, 39, 41, 126, 128, 130,
    ]);
    expect(SOLDAT_DEFAULT_IMAGE_SCALE).toBe(4.5);
    expect(SOLDAT_DEFAULT_TEXTURE_SCALE).toBeCloseTo(1 / 4.5, 12);
    expect(GOSTEK_CORE_SPRITES.find(({ id }) => id === "rightThigh")).toMatchObject({
      point1: 5,
      point2: 4,
      pivotX: 0.2,
      pivotY: 0.65,
      flex: 5,
    });
  });

  test("matches native anchor, rotation, flex cap, flip texture, and axial mirror", () => {
    const points = Array.from({ length: 20 }, () => ({ x: 0, y: 0 }));
    points[5] = { x: 10, y: 20 }; // left thigh P6
    points[2] = { x: 20, y: 20 }; // left thigh P3: 10 / flex 5 caps at 1.5
    points[4] = { x: -4, y: 8 }; // right thigh P5
    points[3] = { x: -1, y: 12 }; // right thigh P4: 3-4-5 triangle
    points[13] = { x: 2, y: 3 }; // left forearm P14
    points[14] = { x: 5, y: 7 }; // left forearm P15
    const pose: GostekSkeletonPose = { points, bodyY: 8 };

    const right = createGostekCoreDrawRecords(pose, 1);
    expect(right.find(({ definition }) => definition.id === "leftThigh")).toMatchObject({
      sprite: "udo.png",
      x: 10,
      y: 21,
      rotation: 0,
      pivotX: 0.2,
      pivotY: 0.5,
      scaleX: 1.5,
      scaleY: 1,
    });
    expect(right.find(({ definition }) => definition.id === "rightThigh")?.scaleX).toBe(1);

    const left = createGostekCoreDrawRecords(pose, -1);
    expect(left.find(({ definition }) => definition.id === "rightThigh")).toMatchObject({
      sprite: "udo2.png",
      pivotY: 0.35,
      scaleY: 1,
    });
    expect(left.find(({ definition }) => definition.id === "leftForearm")).toMatchObject({
      sprite: "reka.png",
      pivotY: 0.5,
      scaleX: 1,
      scaleY: -1,
    });
  });

  test("derives the native reduced Position branches", () => {
    expect(gostekPositionForLegsAnimation("stand")).toBe("stand");
    expect(gostekPositionForLegsAnimation("roll")).toBe("stand");
    expect(gostekPositionForLegsAnimation("getUp")).toBe("stand");
    expect(gostekPositionForLegsAnimation("crouchRunBack")).toBe("crouch");
    expect(gostekPositionForLegsAnimation("proneMove")).toBe("prone");
  });
});

describe("source Gostek POA composition goldens", () => {
  const cases: Array<{
    name: string;
    input: Omit<GostekPoseInput, "origin" | "aim" | "direction">;
    bodyY: number;
    points: GoldenPoint[];
  }> = [
    {
      name: "stand",
      input: poseState("stand", "stand", 1, "stand", 1),
      bodyY: 8,
      points: [
        [1, 119.123777, -87.444539],
        [6, 124.744536, -95.890043],
        [7, 124.691227, -98.698052],
        [9, 123.471949, -103.355284],
        [12, 123.452316, -103.453338],
        [15, 128.361504, -100.565472],
        [16, 121.55727, -98.921577],
        [19, 129.33748, -104.783922],
        [20, 122.891915, -99.229232],
      ],
    },
    {
      name: "run frame 16",
      input: poseState("stand", "run", 16, "stand", 7),
      bodyY: 8,
      points: [
        [1, 124.068364, -90.159064],
        [6, 124.480124, -95.948118],
        [7, 124.631587, -98.865026],
        [9, 123.28591, -103.480095],
        [12, 123.266318, -103.578157],
        [15, 128.347906, -100.638911],
        [16, 121.543213, -98.996914],
        [19, 129.324017, -104.856777],
        [20, 122.881465, -99.284991],
      ],
    },
    {
      name: "jump frame 10",
      input: poseState("stand", "jump", 10, "stand", 9),
      bodyY: 8,
      points: [
        [1, 119.857515, -88.825563],
        [6, 125.705203, -98.317408],
        [7, 124.612465, -101.27088],
        [9, 123.227096, -105.871691],
        [12, 123.208727, -105.96999],
        [15, 128.363661, -102.927902],
        [16, 121.538962, -101.371147],
        [19, 129.342612, -107.132696],
        [20, 122.878206, -101.653593],
      ],
    },
    {
      name: "crouch frame 15",
      input: poseState("crouch", "crouch", 15, "stand", 11),
      bodyY: 9,
      points: [
        [1, 119.069121, -87.46554],
        [6, 123.495544, -89.001323],
        [7, 124.602366, -90.964271],
        [9, 123.199661, -95.558709],
        [12, 123.176047, -95.655881],
        [15, 128.267401, -92.980241],
        [16, 121.536552, -91.057825],
        [19, 129.232987, -97.240689],
        [20, 122.876343, -91.337117],
      ],
    },
    {
      name: "roll frame 12 with POA-locked arms",
      input: poseState("stand", "roll", 12, "roll", 12),
      bodyY: 8,
      points: [
        [1, 120.828876, -101.487287],
        [6, 124.02167, -94.637207],
        [7, 125.549765, -92.035287],
        [9, 129.314593, -89.517442],
        [12, 129.285129, -89.613003],
        [15, 128.561466, -87.001927],
        [16, 129.689105, -96.764766],
        [19, 129.911097, -87.216352],
        [20, 128.661995, -97.751429],
      ],
    },
    {
      name: "rollBack frame 12 with POA-locked arms",
      input: poseState("stand", "rollBack", 12, "rollBack", 12),
      bodyY: 8,
      points: [
        [1, 127.160497, -89.961078],
        [6, 124.807363, -94.935598],
        [7, 122.836918, -93.297886],
        [9, 119.51266, -90.116899],
        [12, 119.48505, -90.213011],
        [15, 124.379806, -96.428468],
        [16, 126.45373, -88.425957],
        [19, 124.950599, -97.790736],
        [20, 125.482661, -89.479049],
      ],
    },
    {
      name: "prone frame 10",
      input: poseState("prone", "prone", 10, "prone", 10),
      bodyY: -2,
      points: [
        [1, 118.909837, -87.424644],
        [6, 123.974286, -90.935709],
        [7, 124.881336, -98.574706],
        [9, 125.622718, -103.352251],
        [12, 125.602429, -103.450171],
        [15, 128.657669, -101.196253],
        [16, 121.855789, -99.542643],
        [19, 129.637621, -105.398196],
        [20, 123.217582, -99.464688],
      ],
    },
  ];

  for (const fixture of cases) {
    test(fixture.name, () => {
      const pose = composeGostekSkeleton(
        { ...fixture.input, origin, aim, direction: 1 },
        animations,
      );
      expectGoldenPose(pose, fixture.bodyY, fixture.points);
    });
  }

  test("keeps rollBack arm endpoints locked to the POA instead of mouse aim", () => {
    const input = {
      ...poseState("stand", "rollBack", 12, "rollBack", 12),
      origin,
      direction: 1 as const,
    };
    const forwardAim = composeGostekSkeleton({ ...input, aim }, animations);
    const reverseAim = composeGostekSkeleton(
      { ...input, aim: { x: -500, y: 600 } },
      animations,
    );

    // Native Sprites.pas skips both arm-aim rewrites for RollBack. The head
    // still receives its separate, small aim adjustment.
    expect(reverseAim.points[14]).toEqual(forwardAim.points[14]); // P15
    expect(reverseAim.points[18]).toEqual(forwardAim.points[18]); // P19
    expect(reverseAim.points[11]).not.toEqual(forwardAim.points[11]); // P12
  });

  test("mirrors every composed point around the origin", () => {
    const base = poseState("stand", "run", 16, "stand", 7);
    const right = composeGostekSkeleton({ ...base, origin, aim, direction: 1 }, animations);
    const mirroredAim = { x: 2 * origin.x - aim.x, y: aim.y };
    const left = composeGostekSkeleton(
      { ...base, origin, aim: mirroredAim, direction: -1 },
      animations,
    );

    for (let index = 0; index < 20; index += 1) {
      expect(left.points[index].x).toBeCloseTo(2 * origin.x - right.points[index].x, 10);
      expect(left.points[index].y).toBeCloseTo(right.points[index].y, 10);
    }
  });

  test("rejects missing animations and non-native frame indexes", () => {
    const input: GostekPoseInput = {
      ...poseState("stand", "stand", 1, "stand", 1),
      origin,
      aim,
      direction: 1,
    };
    expect(() => composeGostekSkeleton(input, {})).toThrow("Missing parsed POA animation stand");
    expect(() =>
      composeGostekSkeleton({ ...input, legs: state("stand", 0) }, animations),
    ).toThrow("stand frame must be in 1..17");
  });
});

type GoldenPoint = readonly [index: number, x: number, y: number];

function state(animation: SoldatAnimationName, frame: number) {
  return { animation, frame } as const;
}

function poseState(
  position: GostekPoseInput["position"],
  legsAnimation: SoldatAnimationName,
  legsFrame: number,
  bodyAnimation: SoldatAnimationName,
  bodyFrame: number,
): Omit<GostekPoseInput, "origin" | "aim" | "direction"> {
  return {
    position,
    legs: state(legsAnimation, legsFrame),
    body: state(bodyAnimation, bodyFrame),
  };
}

function expectGoldenPose(
  pose: GostekSkeletonPose,
  bodyY: number,
  points: GoldenPoint[],
): void {
  expect(pose.points).toHaveLength(20);
  expect(pose.bodyY).toBe(bodyY);
  for (const [index, x, y] of points) {
    expect(pose.points[index - 1].x, `point ${index} x`).toBeCloseTo(x, 5);
    expect(pose.points[index - 1].y, `point ${index} y`).toBeCloseTo(y, 5);
  }
}

function typedEntries<T extends Record<string, unknown>>(value: T) {
  return Object.entries(value) as Array<[keyof T & string, T[keyof T]]>;
}

function typedKeys<T extends Record<string, unknown>>(value: T) {
  return Object.keys(value) as Array<keyof T & string>;
}
