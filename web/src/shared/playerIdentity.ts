/** Private-room names are unverified and must never resemble an @X handle. */
export function privatePlayerName(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const name = value.trim();
  return name.length >= 1 && name.length <= 22 && !/[@\p{Cc}\p{Cf}]/u.test(name) ? name : undefined;
}
