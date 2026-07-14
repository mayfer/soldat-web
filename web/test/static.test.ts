import { describe, expect, test } from "bun:test";
import { resolve } from "node:path";
import { serveAsset } from "../src/server/static";
import { parsePmsMap } from "../src/shared/pms";

const baseRoot = resolve(import.meta.dir, "../../soldat-base-master");
const sceneryRoot = resolve(baseRoot, "shared/scenery-gfx");

describe("static Soldat asset resolution", () => {
  test("prefers bundled PNG overrides named by ctf_B2b", async () => {
    const map = parsePmsMap(
      await Bun.file(resolve(baseRoot, "shared/maps/ctf_B2b.pms")).arrayBuffer(),
    );
    const sceneryNames = map.scenery.map((scenery) => scenery.name.toLowerCase());
    expect(sceneryNames).toContain("col6.bmp");
    expect(sceneryNames).toContain("rubble.bmp");

    await expectAssetMatches(
      "/assets/shared/scenery-gfx/col6.bmp",
      resolve(sceneryRoot, "col6.png"),
      "image/png",
    );
    await expectAssetMatches(
      "/assets/shared/scenery-gfx/rubble.bmp",
      resolve(sceneryRoot, "rubble.png"),
      "image/png",
    );
  });

  test("applies PNG preference with case-insensitive paths and extensions", async () => {
    await expectAssetMatches(
      "/assets/ShArEd/ScEnErY-GfX/CoL6.BmP",
      resolve(sceneryRoot, "col6.png"),
      "image/png",
    );
    await expectAssetMatches(
      "/assets/shared/scenery-gfx/rubble.jpg",
      resolve(sceneryRoot, "rubble.png"),
      "image/png",
    );
    await expectAssetMatches(
      "/assets/shared/scenery-gfx/COL6.PNG",
      resolve(sceneryRoot, "col6.png"),
      "image/png",
    );
  });

  test("falls back to the requested asset when no PNG override exists", async () => {
    await expectAssetMatches(
      "/assets/shared/textures/edges/wisnia2.bmp",
      resolve(baseRoot, "shared/textures/edges/wisnia2.bmp"),
      "image/bmp",
    );
  });

  test("continues to reject parent-directory traversal", async () => {
    const plain = await serveAsset("/assets/../LICENSE.md");
    const encoded = await serveAsset("/assets/%2e%2e/LICENSE.md");
    const malformed = await serveAsset("/assets/%E0%A4%A");
    expect(plain.status).toBe(404);
    expect(encoded.status).toBe(404);
    expect(malformed.status).toBe(404);
  });
});

async function expectAssetMatches(
  requestPath: string,
  expectedPath: string,
  contentType: string,
): Promise<void> {
  const response = await serveAsset(requestPath);
  expect(response.status).toBe(200);
  expect(response.headers.get("content-type")).toBe(contentType);
  expect(new Uint8Array(await response.arrayBuffer())).toEqual(
    new Uint8Array(await Bun.file(expectedPath).arrayBuffer()),
  );
}
