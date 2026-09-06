import { readdir } from "node:fs/promises";
import { extname, isAbsolute, relative, resolve } from "node:path";
import { BASE_ROOT, isInsideBaseRoot } from "./maps";

export const WEB_ROOT = resolve(import.meta.dir, "../../public");

const assetPathCache = new Map<string, string | undefined>();

export async function servePublic(pathname: string): Promise<Response | undefined> {
  const publicPath = pathname === "/" ? "index.html" : pathname.slice(1);
  const absolutePath = resolve(WEB_ROOT, publicPath);
  const relativePath = relative(WEB_ROOT, absolutePath);
  if (relativePath.startsWith("..") || isAbsolute(relativePath)) {
    return new Response("Not found", { status: 404 });
  }
  const file = Bun.file(absolutePath);
  if (!(await file.exists())) {
    return undefined;
  }
  return new Response(file, {
    headers: {
      "content-type": contentType(absolutePath),
    },
  });
}

export async function serveAsset(pathname: string): Promise<Response> {
  const rawPath = pathname.replace(/^\/assets\/?/, "");
  const absolutePath = await findAssetPath(rawPath);
  if (!absolutePath) {
    return new Response("Asset not found", { status: 404 });
  }
  return new Response(Bun.file(absolutePath), {
    headers: {
      "content-type": contentType(absolutePath),
      "cache-control": "public, max-age=300",
    },
  });
}

async function findAssetPath(rawPath: string): Promise<string | undefined> {
  const cached = assetPathCache.get(rawPath);
  if (assetPathCache.has(rawPath)) {
    return cached;
  }

  let parts: string[];
  try {
    parts = rawPath
      .split("/")
      .map((part) => decodeURIComponent(part))
      .filter(Boolean);
  } catch {
    return undefined;
  }
  if (parts.some((part) => part === ".." || part.includes("\0"))) {
    return undefined;
  }

  let cursor = BASE_ROOT;
  for (let index = 0; index < parts.length; index += 1) {
    const part = parts[index];
    const isLeaf = index === parts.length - 1;
    const entries = await readdir(cursor, { withFileTypes: true }).catch(() => []);
    const exactMatch = entries.find((entry) => entry.name.toLowerCase() === part.toLowerCase());
    const match =
      pngOverride(entries, part, isLeaf) ??
      exactMatch ??
      extensionFallback(entries, part, isLeaf);
    if (!match) {
      assetPathCache.set(rawPath, undefined);
      return undefined;
    }
    cursor = resolve(cursor, match.name);
  }

  if (!isInsideBaseRoot(cursor)) {
    assetPathCache.set(rawPath, undefined);
    return undefined;
  }
  assetPathCache.set(rawPath, cursor);
  return cursor;
}

function pngOverride(
  entries: Array<{ name: string }>,
  requested: string,
  isLeaf: boolean,
): { name: string } | undefined {
  if (!isLeaf || !requested.includes(".")) {
    return undefined;
  }
  const requestedBase = requested.replace(/\.[^.]+$/, "").toLowerCase();
  const pngName = `${requestedBase}.png`;
  return entries.find((entry) => entry.name.toLowerCase() === pngName);
}

function extensionFallback(
  entries: Array<{ name: string }>,
  requested: string,
  isLeaf: boolean,
): { name: string } | undefined {
  if (!isLeaf || !requested.includes(".")) {
    return undefined;
  }
  const requestedBase = requested.replace(/\.[^.]+$/, "").toLowerCase();
  return entries.find((entry) => entry.name.replace(/\.[^.]+$/, "").toLowerCase() === requestedBase);
}

export async function bundleClient(): Promise<Response> {
  const result = await Bun.build({
    entrypoints: [resolve(WEB_ROOT, "client.ts")],
    target: "browser",
    format: "esm",
    sourcemap: "inline",
    minify: false,
  });

  if (!result.success || result.outputs.length === 0) {
    const logs = result.logs.map((log) => log.message).join("\n");
    return new Response(logs || "Client bundle failed", { status: 500 });
  }

  return new Response(result.outputs[0], {
    headers: {
      "content-type": "application/javascript; charset=utf-8",
      "cache-control": "no-store",
    },
  });
}

function contentType(path: string): string {
  switch (extname(path).toLowerCase()) {
    case ".html":
      return "text/html; charset=utf-8";
    case ".css":
      return "text/css; charset=utf-8";
    case ".js":
    case ".ts":
      return "application/javascript; charset=utf-8";
    case ".json":
      return "application/json; charset=utf-8";
    case ".png":
      return "image/png";
    case ".svg":
      return "image/svg+xml";
    case ".jpg":
    case ".jpeg":
      return "image/jpeg";
    case ".gif":
      return "image/gif";
    case ".bmp":
      return "image/bmp";
    case ".ttf":
      return "font/ttf";
    case ".wav":
      return "audio/wav";
    case ".ogg":
      return "audio/ogg";
    default:
      return "application/octet-stream";
  }
}
