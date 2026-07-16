import { describe, expect, test } from "bun:test";
import {
  SOLDAT_BATTLE_SOUND_END_DISTANCE,
  SOLDAT_BATTLE_SOUND_START_DISTANCE,
  SOLDAT_SOUND_MAX_DISTANCE,
  soldatBaseDistanceGain,
  soldatSpatialAudioInstructions,
  soldatSpatialPan,
} from "../src/shared/spatialAudio";

const listener = { x: 0, y: 0 };

describe("native Soldat spatial audio", () => {
  test("linearly attenuates ordinary sounds to zero at 750 units", () => {
    expect(SOLDAT_SOUND_MAX_DISTANCE).toBe(750);
    expect(soldatBaseDistanceGain(0)).toBe(1);
    expect(soldatBaseDistanceGain(375)).toBe(0.5);
    expect(soldatBaseDistanceGain(600)).toBeCloseTo(0.2, 12);
    expect(soldatBaseDistanceGain(750)).toBe(0);
    expect(soldatBaseDistanceGain(900)).toBe(0);

    expect(
      soldatSpatialAudioInstructions("ak74-fire.wav", listener, { x: 0, y: 375 }),
    ).toEqual([{ file: "ak74-fire.wav", volume: 0.5, pan: 0 }]);
    expect(
      soldatSpatialAudioInstructions("ak74-fire.wav", listener, { x: 0, y: 750 }),
    ).toEqual([]);
  });

  test("projects native OpenAL source geometry into a symmetric stereo pan", () => {
    const right = soldatSpatialPan(listener, { x: 600, y: 0 });
    const left = soldatSpatialPan(listener, { x: -600, y: 400 });
    expect(right).toBeCloseTo(600 / Math.hypot(600, 1_000), 12);
    expect(left).toBeCloseTo(-right, 12);

    const [instruction] = soldatSpatialAudioInstructions(
      "ak74-fire.wav",
      listener,
      { x: 600, y: 0 },
    );
    expect(instruction.volume).toBeCloseTo(0.2, 12);
    expect(instruction.pan).toBeCloseTo(right, 12);
  });

  test("adds the native distant gun layer after 375 units", () => {
    expect(SOLDAT_BATTLE_SOUND_START_DISTANCE).toBe(375);
    const instructions = soldatSpatialAudioInstructions(
      "ak74-fire.wav",
      listener,
      { x: 0, y: 600 },
      { battleEffects: true, random: () => 0 },
    );

    expect(instructions).toHaveLength(2);
    expect(instructions[0]).toEqual({
      file: "ak74-fire.wav",
      volume: expect.closeTo(0.2, 12),
      pan: 0,
    });
    // d=0.8 is remapped to 1-2d=-0.6, hence native gain 1.6.
    expect(instructions[1]).toEqual({
      file: "dist-gun1.wav",
      volume: expect.closeTo(1.6, 12),
      pan: 0,
    });

    expect(
      soldatSpatialAudioInstructions(
        "ak74-fire.wav",
        listener,
        { x: 0, y: 375 },
        { battleEffects: true },
      ),
    ).toEqual([{ file: "ak74-fire.wav", volume: 0.5, pan: 0 }]);
  });

  test("maps native explosion layers and preserves the MP5 omission", () => {
    const options = { battleEffects: true, random: () => 0.999 } as const;
    expect(
      soldatSpatialAudioInstructions(
        "m79-explosion.wav",
        listener,
        { x: 0, y: 500 },
        options,
      ).map(({ file }) => file),
    ).toEqual(["m79-explosion.wav", "dist-m79.wav"]);
    expect(
      soldatSpatialAudioInstructions(
        "cluster-explosion.wav",
        listener,
        { x: 0, y: 500 },
        options,
      ).map(({ file }) => file),
    ).toEqual(["cluster-explosion.wav", "dist-grenade.wav"]);
    expect(
      soldatSpatialAudioInstructions(
        "colt1911-fire.wav",
        listener,
        { x: 0, y: 500 },
        options,
      ).map(({ file }) => file),
    ).toEqual(["colt1911-fire.wav", "dist-gun4.wav"]);
    expect(
      soldatSpatialAudioInstructions(
        "mp5-fire.wav",
        listener,
        { x: 0, y: 500 },
        options,
      ).map(({ file }) => file),
    ).toEqual(["mp5-fire.wav"]);
  });

  test("keeps the remapped battle layer audible out to 1,500 units", () => {
    expect(SOLDAT_BATTLE_SOUND_END_DISTANCE).toBe(1_500);
    const atNineHundred = soldatSpatialAudioInstructions(
      "ak74-fire.wav",
      listener,
      { x: 0, y: 900 },
      { battleEffects: true, random: () => 0.5 },
    );
    expect(atNineHundred).toEqual([
      { file: "dist-gun3.wav", volume: expect.closeTo(0.8, 12), pan: 0 },
    ]);

    // Sound.pas' two remap branches produce this intentional breakpoint.
    expect(
      soldatSpatialAudioInstructions(
        "ak74-fire.wav",
        listener,
        { x: 0, y: 750 },
        { battleEffects: true, random: () => 0 },
      ),
    ).toEqual([{ file: "dist-gun1.wav", volume: 2, pan: 0 }]);
    expect(
      soldatSpatialAudioInstructions(
        "ak74-fire.wav",
        listener,
        { x: 0, y: 1_500 },
        { battleEffects: true },
      ),
    ).toEqual([]);
  });

  test("scales both layers by the supplied native master gain", () => {
    const instructions = soldatSpatialAudioInstructions(
      "grenade-explosion.wav",
      listener,
      { x: 0, y: 600 },
      { battleEffects: true, masterVolume: 0.25 },
    );
    expect(instructions[0].volume).toBeCloseTo(0.05, 12);
    expect(instructions[1].volume).toBeCloseTo(0.4, 12);
  });
});
