import { describe, expect, test } from "bun:test";
import {
  beginPendingWeaponSwitch,
  emptyWeaponWheelGesture,
  reconcilePendingWeaponSwitch,
  updateWeaponWheelGesture,
  weaponSlotFromKey,
} from "../src/shared/weaponInput";

describe("weapon input", () => {
  test("retains one Q switch across stale snapshots until its input is acknowledged", () => {
    const pending = beginPendingWeaponSwitch(40, 11);
    expect(reconcilePendingWeaponSwitch(pending, 40, 2)).toEqual({
      pending,
      weaponIndex: 11,
    });
    expect(reconcilePendingWeaponSwitch(pending, 41, 11)).toEqual({
      pending: undefined,
      weaponIndex: 11,
    });
    expect(reconcilePendingWeaponSwitch(pending, 41, 2)).toEqual({
      pending: undefined,
      weaponIndex: 2,
    });
  });
  test("maps number keys to the player's primary and secondary slots", () => {
    expect(weaponSlotFromKey("Digit1")).toBe(0);
    expect(weaponSlotFromKey("Numpad1")).toBe(0);
    expect(weaponSlotFromKey("Digit2")).toBe(1);
    expect(weaponSlotFromKey("Numpad2")).toBe(1);
    expect(weaponSlotFromKey("Digit3")).toBeUndefined();
  });

  test("turns a trackpad gesture into only one weapon switch", () => {
    let gesture = emptyWeaponWheelGesture();
    for (let index = 0; index < 5; index += 1) {
      const result = updateWeaponWheelGesture(gesture, 7, 0);
      gesture = result.gesture;
      expect(result.shouldSwitch).toBe(false);
    }
    const threshold = updateWeaponWheelGesture(gesture, 7, 0);
    expect(threshold.shouldSwitch).toBe(true);
    const momentumTail = updateWeaponWheelGesture(threshold.gesture, 100, 0);
    expect(momentumTail.shouldSwitch).toBe(false);
  });

  test("accepts one conventional mouse-wheel notch after an idle reset", () => {
    const result = updateWeaponWheelGesture(emptyWeaponWheelGesture(), -3, 1);
    expect(result.shouldSwitch).toBe(true);
    const nextGesture = updateWeaponWheelGesture(emptyWeaponWheelGesture(), 3, 1);
    expect(nextGesture.shouldSwitch).toBe(true);
  });
});
