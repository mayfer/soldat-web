import { resolve } from "node:path";
import {
  SOLDAT_ANIMATION_POA_FILES,
  type GostekAnimationLibrary,
} from "../shared/gostek";
import { parsePoaAnimation } from "../shared/po";
import type { SoldatAnimationName } from "../shared/sim";
import { BASE_ROOT } from "./maps";

let cachedAnimations: Promise<GostekAnimationLibrary> | undefined;

/** Loads the same canonical POA frames used by browser Gostek rendering. */
export function loadGostekAnimations(): Promise<GostekAnimationLibrary> {
  cachedAnimations ??= Promise.all(
    typedEntries(SOLDAT_ANIMATION_POA_FILES).map(async ([name, file]) => {
      const path = resolve(BASE_ROOT, "shared/anims", file);
      const text = await Bun.file(path).text();
      return [name, parsePoaAnimation(text)] as const;
    }),
  ).then((entries) => Object.fromEntries(entries) as GostekAnimationLibrary);
  return cachedAnimations;
}

function typedEntries<T extends Record<string, string>>(
  value: T,
): Array<[keyof T & SoldatAnimationName, T[keyof T]]> {
  return Object.entries(value) as Array<[keyof T & SoldatAnimationName, T[keyof T]]>;
}
