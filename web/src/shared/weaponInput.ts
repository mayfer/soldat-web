export type WeaponWheelGesture = {
  accumulatedPixels: number;
  switched: boolean;
};

export type PendingWeaponSwitch = {
  inputSequence: number;
  weaponIndex: number;
};

export const WEAPON_WHEEL_THRESHOLD_PIXELS = 40;

export function emptyWeaponWheelGesture(): WeaponWheelGesture {
  return { accumulatedPixels: 0, switched: false };
}

/** Number keys address the two weapons the player actually owns. */
export function weaponSlotFromKey(code: string): 0 | 1 | undefined {
  if (code === "Digit1" || code === "Numpad1") return 0;
  if (code === "Digit2" || code === "Numpad2") return 1;
  return undefined;
}

/** Keeps an optimistic weapon switch until the server acknowledges its input. */
export function beginPendingWeaponSwitch(
  currentInputSequence: number,
  weaponIndex: number,
): PendingWeaponSwitch {
  return {
    inputSequence: currentInputSequence + 1,
    weaponIndex,
  };
}

/**
 * A 20 Hz snapshot may predate a 60 Hz input sample. Until acknowledgement,
 * retain the locally selected slot instead of flashing back to stale state.
 */
export function reconcilePendingWeaponSwitch(
  pending: PendingWeaponSwitch | undefined,
  snapshotInputSequence: number,
  snapshotWeaponIndex: number,
): { pending: PendingWeaponSwitch | undefined; weaponIndex: number } {
  if (!pending) {
    return { pending: undefined, weaponIndex: snapshotWeaponIndex };
  }
  if (snapshotInputSequence < pending.inputSequence) {
    return { pending, weaponIndex: pending.weaponIndex };
  }
  return { pending: undefined, weaponIndex: snapshotWeaponIndex };
}

/**
 * Browser wheel events are a stream on trackpads, rather than one event per
 * notch. Accumulate one gesture to a useful threshold, then latch it so the
 * momentum tail cannot switch the two Soldat weapon slots repeatedly.
 */
export function updateWeaponWheelGesture(
  gesture: WeaponWheelGesture,
  deltaY: number,
  deltaMode: number,
  pagePixels = 480,
): { gesture: WeaponWheelGesture; shouldSwitch: boolean } {
  if (!Number.isFinite(deltaY) || deltaY === 0 || gesture.switched) {
    return { gesture, shouldSwitch: false };
  }

  const pixels = deltaY * (deltaMode === 1 ? 16 : deltaMode === 2 ? pagePixels : 1);
  const accumulatedPixels =
    gesture.accumulatedPixels !== 0 &&
    Math.sign(gesture.accumulatedPixels) !== Math.sign(pixels)
      ? pixels
      : gesture.accumulatedPixels + pixels;
  const shouldSwitch = Math.abs(accumulatedPixels) >= WEAPON_WHEEL_THRESHOLD_PIXELS;
  return {
    gesture: {
      accumulatedPixels: shouldSwitch ? 0 : accumulatedPixels,
      switched: shouldSwitch,
    },
    shouldSwitch,
  };
}
