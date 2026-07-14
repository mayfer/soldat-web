import { describe, expect, test } from "bun:test";
import type { GameRoom } from "../src/server/room";
import {
  maybeStartWebTransport,
  webTransportConnectionLimit,
  withWebTransportTimeout,
} from "../src/server/webtransport";

describe("optional WebTransport startup", () => {
  test("keeps WebSocket available when optional certificate files cannot be read", async () => {
    const result = await maybeStartWebTransport({} as GameRoom, {
      port: 4433,
      certFile: "/definitely/missing/soldat-webtransport-cert.pem",
      keyFile: "/definitely/missing/soldat-webtransport-key.pem",
    });
    expect(result).toEqual({ enabled: false });
  });

  test("bounds an adapter ready promise that never settles", async () => {
    await expect(
      withWebTransportTimeout(new Promise<never>(() => undefined), 5, "test adapter"),
    ).rejects.toThrow("test adapter timed out after 5ms");
  });

  test("defaults and validates the concurrent session cap", () => {
    expect(webTransportConnectionLimit(undefined)).toBe(64);
    expect(webTransportConnectionLimit(12)).toBe(12);
    expect(() => webTransportConnectionLimit(0)).toThrow(/1 to 10000/);
    expect(() => webTransportConnectionLimit(10_001)).toThrow(/1 to 10000/);
  });
});
