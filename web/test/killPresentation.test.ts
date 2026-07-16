import { describe, expect, test } from "bun:test";
import {
  BIG_MESSAGE_FONT_SIZE,
  BIG_MESSAGE_FONT_STRETCH,
  BIG_MESSAGE_Y,
  DEATH_MESSAGE_COLORS,
  DIE_MESSAGE_COLOR,
  KILLER_MESSAGE_COLORS,
  KILL_CONSOLE_ASSET_PATHS,
  KILL_CONSOLE_COUNT_MAX,
  KILL_CONSOLE_FONT_STRETCH,
  KILL_CONSOLE_ICON_SCALE,
  KILL_CONSOLE_SCROLL_TICKS,
  KILL_CONSOLE_TEXT_ALPHA,
  KILL_MESSAGE_COLOR,
  KILL_MESSAGE_WAIT_TICKS,
  SPECTATOR_D_MESSAGE_COLOR,
  bigMessageAlpha,
  createKillPresentationState,
  killConsoleIconPath,
  killConsoleRowsForDeath,
  layoutKillConsoleRows,
  multikillMessage,
  recordKillPresentationDeath,
  sourceColorCss,
  tickKillPresentation,
  type KillPresentationDeath,
  type KillPresentationState,
} from "../src/shared/killPresentation";

const baseDeath: KillPresentationDeath = {
  killerId: "killer",
  victimId: "victim",
  killerName: "Major",
  victimName: "Private",
  killerKills: 12,
  killerTeam: 1,
  victimTeam: 2,
  weaponIndex: 2,
  weaponName: "Ak-74",
  bulletStyle: 1,
};

describe("source-traced kill presentation", () => {
  test("retains the original timing, rendering, and color constants", () => {
    expect(KILL_MESSAGE_WAIT_TICKS).toBe(240);
    expect(KILL_CONSOLE_SCROLL_TICKS).toBe(240);
    expect(KILL_CONSOLE_COUNT_MAX).toBe(15);
    expect(KILL_CONSOLE_TEXT_ALPHA).toBe(245);
    expect(KILL_CONSOLE_ICON_SCALE).toBeCloseTo(0.8 / 4.5, 12);
    expect(KILL_CONSOLE_FONT_STRETCH).toBe(1.25);
    expect(BIG_MESSAGE_Y).toBe(420);
    expect(BIG_MESSAGE_FONT_SIZE).toBe(28);
    expect(BIG_MESSAGE_FONT_STRETCH).toBe(1.5);
    expect(KILL_MESSAGE_COLOR).toBe(0xffea3530);
    expect(DIE_MESSAGE_COLOR).toBe(0xffc53025);
    expect(KILLER_MESSAGE_COLORS).toEqual({
      0: 0xee52d119,
      1: 0xebffe3e3,
      2: 0xebd3e3ff,
      3: 0xebffffe3,
      4: 0xebd3ffe3,
    });
    expect(DEATH_MESSAGE_COLORS).toEqual({
      0: 0xee801304,
      1: 0xebdab0b0,
      2: 0xeba0b0da,
      3: 0xebd0d0b0,
      4: 0xeba0d0ba,
    });
    expect(sourceColorCss(KILL_MESSAGE_COLOR)).toBe("#ea3530");
  });

  test("maps every stock weapon index and special bullet override to its source icon", () => {
    const expected = [
      "guns/1.png", "guns/2.png", "guns/3.png", "guns/4.png", "guns/5.png",
      "guns/6.png", "guns/7.png", "guns/8.png", "guns/9.png", "guns/0.png",
      "guns/10.png", "guns/knife.png", "guns/chainsaw.png", "guns/law.png",
      "guns/fist.png", "nade.png", "guns/m2.png", "guns/flamer.png",
      "guns/bow.png", "guns/bow.png",
    ];
    for (const [weaponIndex, suffix] of expected.entries()) {
      expect(killConsoleIconPath({ weaponIndex })).toBe(
        `/assets/shared/interface-gfx/${suffix}`,
      );
    }
    expect(killConsoleIconPath({ weaponIndex: 2, bulletStyle: 2 })).toEndWith("/nade.png");
    expect(killConsoleIconPath({ weaponIndex: 2, bulletStyle: 10 })).toEndWith("/cluster-nade.png");
    expect(killConsoleIconPath({ weaponName: "Barrett M82A1" })).toEndWith("/guns/8.png");
    expect(killConsoleIconPath({})).toBeUndefined();
    expect(KILL_CONSOLE_ASSET_PATHS).toHaveLength(20);
  });

  test("creates the source two-row kill and one-row self-kill forms", () => {
    expect(killConsoleRowsForDeath(baseDeath)).toEqual([
      {
        text: "Major (12)",
        color: KILLER_MESSAGE_COLORS[1],
        iconPath: "/assets/shared/interface-gfx/guns/3.png",
      },
      {
        text: "Private",
        color: DEATH_MESSAGE_COLORS[2],
      },
    ]);

    expect(killConsoleRowsForDeath({
      ...baseDeath,
      killerId: "victim",
      killerName: "Private",
      killerKills: 3,
      weaponIndex: undefined,
      weaponName: undefined,
      bulletStyle: undefined,
    })).toEqual([
      {
        text: "Private (3)",
        color: SPECTATOR_D_MESSAGE_COLOR,
      },
    ]);
  });

  test("computes native row spacing, widescreen anchors, and long-name font size", () => {
    const rows = killConsoleRowsForDeath({
      ...baseDeath,
      killerName: "An Extremely Long Name",
    });
    expect(layoutKillConsoleRows(rows, 800)).toEqual([
      {
        ...rows[0],
        fontSize: 7,
        textRightX: 743.75,
        textY: 68,
        iconX: 756.25,
        iconY: 67,
      },
      {
        ...rows[1],
        fontSize: 8,
        textRightX: 743.75,
        textY: 78,
        iconX: 756.25,
        iconY: 77,
      },
    ]);
    expect(() => layoutKillConsoleRows(rows, 0)).toThrow(RangeError);
  });

  test("uses the source global 70-tick pause and removes a normal pair on tick 310", () => {
    let state = recordKillPresentationDeath(
      createKillPresentationState(),
      baseDeath,
      undefined,
    );
    expect(state.consoleScrollTick).toBe(-70);
    state = tickMany(state, 309);
    expect(state.consoleScrollTick).toBe(239);
    expect(state.rows).toHaveLength(2);
    state = tickKillPresentation(state);
    expect(state.consoleScrollTick).toBe(0);
    expect(state.rows).toHaveLength(0);
  });

  test("keeps the source CountMax threshold of fourteen stable rows", () => {
    let state = createKillPresentationState();
    for (let index = 0; index < 8; index += 1) {
      state = recordKillPresentationDeath(state, {
        ...baseDeath,
        killerId: `killer-${index}`,
        victimId: `victim-${index}`,
        killerName: `K${index}`,
        victimName: `V${index}`,
      }, undefined);
    }
    expect(state.rows).toHaveLength(14);
    expect(state.rows.map((row) => row.text)).not.toContain("K0 (12)");
    expect(state.rows.map((row) => row.text)).not.toContain("V0");

    state = tickMany(state, 310);
    expect(state.rows).toHaveLength(12);
    state = tickMany(state, 240);
    expect(state.rows).toHaveLength(10);
  });

  test("shows and fades the four-second local killed-by message", () => {
    let state = recordKillPresentationDeath(
      createKillPresentationState(),
      baseDeath,
      "victim",
    );
    expect(state.bigMessage).toEqual({
      text: "Killed by Major",
      color: DIE_MESSAGE_COLOR,
      remainingTicks: 240,
    });
    expect(bigMessageAlpha(state.bigMessage)).toBe(255);
    state = tickMany(state, 163);
    expect(state.bigMessage?.remainingTicks).toBe(77);
    expect(bigMessageAlpha(state.bigMessage)).toBe(255);
    state = tickKillPresentation(state);
    expect(state.bigMessage?.remainingTicks).toBe(76);
    expect(bigMessageAlpha(state.bigMessage)).toBe(253);
    state = tickMany(state, 75);
    expect(state.bigMessage?.remainingTicks).toBe(1);
    expect(bigMessageAlpha(state.bigMessage)).toBe(28);
    state = tickKillPresentation(state);
    expect(state.bigMessage).toBeUndefined();
    expect(bigMessageAlpha(state.bigMessage)).toBe(0);
  });

  test("overwrites You killed with multikill text and resets the chain source-exactly", () => {
    let state = recordKillPresentationDeath(
      createKillPresentationState(),
      baseDeath,
      "killer",
    );
    expect(state.bigMessage?.text).toBe("You killed Private");
    expect(state.multikills.killer).toEqual({ count: 1, remainingTicks: 180 });

    state = recordKillPresentationDeath(state, {
      ...baseDeath,
      victimId: "victim-2",
      victimName: "Second",
    }, "killer");
    expect(state.bigMessage?.text).toBe("DOUBLE KILL");
    expect(state.multikills.killer.count).toBe(2);

    state = recordKillPresentationDeath(state, {
      ...baseDeath,
      victimId: "victim-3",
      victimName: "Third",
    }, "killer");
    expect(state.bigMessage?.text).toBe("TRIPLE KILL");

    // Source decrements 180 through zero and -1, then clears on the next tick.
    state = tickMany(state, 182);
    expect(state.multikills.killer).toBeUndefined();
    state = recordKillPresentationDeath(state, {
      ...baseDeath,
      victimId: "victim-4",
      victimName: "Fourth",
    }, "killer");
    expect(state.bigMessage?.text).toBe("You killed Fourth");
  });

  test("gives the self-kill overwrite final priority and preserves source messages", () => {
    const state = recordKillPresentationDeath(createKillPresentationState(), {
      ...baseDeath,
      killerId: "local",
      victimId: "local",
      killerName: "Local",
      victimName: "Local",
    }, "local");
    expect(state.bigMessage).toEqual({
      text: "You killed yourself",
      color: DIE_MESSAGE_COLOR,
      remainingTicks: KILL_MESSAGE_WAIT_TICKS,
    });
    expect(state.multikills.local).toBeUndefined();
    expect(multikillMessage(2)).toBe("DOUBLE KILL");
    expect(multikillMessage(15)).toBe("Phased-plasma rifle in the forty watt range");
    expect(multikillMessage(18)).toBe("MASTA KILLA!");
  });
});

function tickMany(state: KillPresentationState, count: number): KillPresentationState {
  for (let tick = 0; tick < count; tick += 1) {
    state = tickKillPresentation(state);
  }
  return state;
}
