/** Native Sound.pas distance and source-position constants. */
export const SOLDAT_SOUND_MAX_DISTANCE = 750;
export const SOLDAT_SOUND_PAN_WIDTH = 1_000;
export const SOLDAT_SOUND_METER_LENGTH = 2_000;
export const SOLDAT_BATTLE_SOUND_START_DISTANCE = SOLDAT_SOUND_MAX_DISTANCE / 2;
export const SOLDAT_BATTLE_SOUND_END_DISTANCE = SOLDAT_SOUND_MAX_DISTANCE * 2;

export type SpatialAudioPosition = Readonly<{ x: number; y: number }>;

/** One source that the browser audio layer should start for a Soldat sound. */
export type SpatialAudioInstruction = Readonly<{
  file: string;
  /** Gain after native distance attenuation and the optional master gain. */
  volume: number;
  /** Equal-power StereoPanner projection of Soldat's OpenAL X/Z position. */
  pan: number;
}>;

export type SoldatSpatialAudioOptions = Readonly<{
  /** Mirrors snd_effects_battle. The native default is disabled. */
  battleEffects?: boolean;
  /** Mirrors VolumeInternal. Distant battle layers can exceed this gain. */
  masterVolume?: number;
  /** Injectable because native distant gun samples are selected randomly. */
  random?: () => number;
}>;

const DISTANT_M79 = "dist-m79.wav";
const DISTANT_GRENADE = "dist-grenade.wav";
const DISTANT_GUNS = [
  "dist-gun1.wav",
  "dist-gun2.wav",
  "dist-gun3.wav",
  "dist-gun4.wav",
] as const;

const DISTANT_SAMPLES = new Set<string>([
  DISTANT_M79,
  DISTANT_GRENADE,
  ...DISTANT_GUNS,
]);

const GRENADE_BATTLE_SOURCES = new Set([
  "grenade-explosion.wav",
  "clustergrenade.wav",
  "cluster-explosion.wav",
]);

// This deliberately omits mp5-fire.wav, matching Sound.pas' case statement.
const GUN_BATTLE_SOURCES = new Set([
  "ak74-fire.wav",
  "m249-fire.wav",
  "ruger77-fire.wav",
  "spas12-fire.wav",
  "deserteagle-fire.wav",
  "steyraug-fire.wav",
  "barretm82-fire.wav",
  "minigun-fire.wav",
  "colt1911-fire.wav",
]);

/**
 * Convert the OpenAL position used by Sound.pas into a StereoPanner value.
 * Native X is `dx / METER_LENGTH` and Z is `-PAN_WIDTH / METER_LENGTH`;
 * projecting that azimuth onto a stereo pan makes METER_LENGTH cancel out.
 */
export function soldatSpatialPan(
  listener: SpatialAudioPosition,
  emitter: SpatialAudioPosition,
): number {
  const sourceX = (emitter.x - listener.x) / SOLDAT_SOUND_METER_LENGTH;
  const sourceZ = -SOLDAT_SOUND_PAN_WIDTH / SOLDAT_SOUND_METER_LENGTH;
  const horizontalLength = Math.hypot(sourceX, sourceZ);
  if (horizontalLength === 0) return 0;
  return clamp(sourceX / horizontalLength, -1, 1);
}

/** Native linear attenuation for a non-battle sound. */
export function soldatBaseDistanceGain(distance: number): number {
  if (!Number.isFinite(distance) || distance < 0) {
    throw new RangeError(`Sound distance must be a non-negative finite number; received ${distance}`);
  }
  return Math.max(0, 1 - distance / SOLDAT_SOUND_MAX_DISTANCE);
}

/**
 * Build the sources started by Sound.pas' FPlaySound.
 *
 * With battle effects enabled, eligible sounds add (rather than replace) a
 * distant sample after 375 units. Sound.pas remaps that layer's normalized
 * distance, which lets it reach 1,500 units and gives it gain above 1 between
 * 375 and 750. Those unusual values are intentional source behavior.
 */
export function soldatSpatialAudioInstructions(
  file: string,
  listener: SpatialAudioPosition,
  emitter: SpatialAudioPosition,
  options: SoldatSpatialAudioOptions = {},
): SpatialAudioInstruction[] {
  assertPosition("listener", listener);
  assertPosition("emitter", emitter);
  const masterVolume = options.masterVolume ?? 1;
  if (!Number.isFinite(masterVolume) || masterVolume < 0) {
    throw new RangeError(
      `Master volume must be a non-negative finite number; received ${masterVolume}`,
    );
  }

  const distance = Math.hypot(emitter.x - listener.x, emitter.y - listener.y);
  const normalizedDistance = distance / SOLDAT_SOUND_MAX_DISTANCE;
  const battleEffects = options.battleEffects ?? false;
  const pan = soldatSpatialPan(listener, emitter);
  const instructions: SpatialAudioInstruction[] = [];

  const baseDistance =
    battleEffects && normalizedDistance > 0.5 && DISTANT_SAMPLES.has(file)
      ? remapDistantBattleDistance(normalizedDistance)
      : normalizedDistance;
  pushInstruction(instructions, file, baseDistance, masterVolume, pan);

  if (battleEffects && normalizedDistance > 0.5) {
    const distantFile = distantBattleSample(file, options.random ?? Math.random);
    if (distantFile !== undefined) {
      pushInstruction(
        instructions,
        distantFile,
        remapDistantBattleDistance(normalizedDistance),
        masterVolume,
        pan,
      );
    }
  }

  return instructions;
}

function distantBattleSample(file: string, random: () => number): string | undefined {
  if (file === "m79-explosion.wav") return DISTANT_M79;
  if (GRENADE_BATTLE_SOURCES.has(file)) return DISTANT_GRENADE;
  if (!GUN_BATTLE_SOURCES.has(file)) return undefined;

  const value = random();
  const normalized = Number.isFinite(value) ? clamp(value, 0, 1 - Number.EPSILON) : 0;
  return DISTANT_GUNS[Math.floor(normalized * DISTANT_GUNS.length)];
}

function remapDistantBattleDistance(normalizedDistance: number): number {
  return normalizedDistance > 1
    ? normalizedDistance - 1
    : 1 - 2 * normalizedDistance;
}

function pushInstruction(
  instructions: SpatialAudioInstruction[],
  file: string,
  normalizedDistance: number,
  masterVolume: number,
  pan: number,
): void {
  if (normalizedDistance > 1) return;
  const volume = masterVolume * (1 - normalizedDistance);
  if (volume <= 0) return;
  instructions.push({ file, volume, pan });
}

function assertPosition(label: string, position: SpatialAudioPosition): void {
  if (!Number.isFinite(position.x) || !Number.isFinite(position.y)) {
    throw new RangeError(`${label} sound position must contain finite coordinates`);
  }
}

function clamp(value: number, minimum: number, maximum: number): number {
  return Math.max(minimum, Math.min(maximum, value));
}
