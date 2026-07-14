import { describe, expect, test } from "bun:test";
import {
  CLASSIC_GAME_MODES,
  GAME_MODES,
  chooseNext,
  inferredMapModes,
  isTeamMode,
  sanitizeRoomConfig,
} from "../src/shared/gameModes";

describe("classic Soldat room modes", () => {
  test("exposes all seven native game styles", () => {
    expect(CLASSIC_GAME_MODES).toEqual([
      "deathmatch", "pointmatch", "teammatch", "ctf",
      "rambomatch", "infiltration", "htf",
    ]);
    expect(GAME_MODES).toContain("knifeDeathmatch");
    expect(GAME_MODES.filter(isTeamMode)).toEqual(["teammatch", "ctf", "infiltration", "htf"]);
  });

  test("classifies bundled map families for coherent automatic rotation", () => {
    expect(inferredMapModes("ctf_B2b.pms")).toEqual(["ctf"]);
    expect(inferredMapModes("inf_Fortress.pms")).toEqual(["infiltration"]);
    expect(inferredMapModes("htf_Void.pms")).toEqual(["htf"]);
    expect(inferredMapModes("Arena.pms")).toContain("deathmatch");
  });

  test("sanitizes untrusted room creation payloads and bounds limits", () => {
    const config = sanitizeRoomConfig({
      name: "  Private CTF  ", visibility: "private", modePolicy: "fixed",
      modes: ["ctf", "bogus"], mapPolicy: "fixed", maps: ["ctf_B2b.pms", "missing.pms"],
      scoreLimit: 99999, timeLimitMinutes: -4, maxPlayers: 100,
    }, ["Arena.pms", "ctf_B2b.pms"]);
    expect(config).toMatchObject({
      name: "Private CTF", visibility: "private", modes: ["ctf"], maps: ["ctf_B2b.pms"],
      scoreLimit: 500, timeLimitMinutes: 1, maxPlayers: 32,
    });
  });

  test("rotates without repeating until the list wraps", () => {
    expect(chooseNext(["a", "b", "c"], "a")).toBe("b");
    expect(chooseNext(["a", "b", "c"], "c")).toBe("a");
  });
});
