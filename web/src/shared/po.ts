import type { Vec2 } from "./pms";

export type PoObject = {
  points: Vec2[];
  constraints: Array<{
    a: number;
    b: number;
    restLength: number;
  }>;
};

export type PoaAnimation = {
  frames: Array<Array<Vec2 | undefined>>;
};

export function parsePoObject(text: string, scale = 3): PoObject {
  const lines = meaningfulLines(text);
  const points: Vec2[] = [];
  const constraints: PoObject["constraints"] = [];
  let offset = 0;

  while (offset < lines.length && lines[offset] !== "CONSTRAINTS") {
    offset += 1;
    const x = numberLine(lines[offset++]);
    offset += 1;
    const z = numberLine(lines[offset++]);
    points.push({
      x: (-x * scale) / 1.2,
      y: -z * scale,
    });
  }

  if (lines[offset] !== "CONSTRAINTS") {
    throw new Error("PO object is missing CONSTRAINTS");
  }
  offset += 1;

  while (offset < lines.length && lines[offset] !== "ENDFILE") {
    const a = pointIndex(lines[offset++]);
    const b = pointIndex(lines[offset++]);
    const pa = points[a - 1];
    const pb = points[b - 1];
    if (!pa || !pb) {
      throw new Error(`PO constraint references missing point P${!pa ? a : b}`);
    }
    constraints.push({
      a,
      b,
      restLength: Math.hypot(pa.x - pb.x, pa.y - pb.y),
    });
  }

  return { points, constraints };
}

export function parsePoaAnimation(text: string, scale = 3): PoaAnimation {
  const lines = meaningfulLines(text);
  const frames: PoaAnimation["frames"] = [Array.from({ length: 20 })];
  let frameIndex = 0;
  let offset = 0;

  while (offset < lines.length) {
    const line = lines[offset++];
    if (line === "ENDFILE") {
      break;
    }
    if (line === "NEXTFRAME") {
      frames.push(Array.from({ length: 20 }));
      frameIndex += 1;
      continue;
    }

    const index = Number.parseInt(line, 10);
    const x = numberLine(lines[offset++]);
    offset += 1;
    const z = numberLine(lines[offset++]);
    if (index >= 1 && index <= 20) {
      frames[frameIndex][index - 1] = {
        x: (-scale * x) / 1.1,
        y: -scale * z,
      };
    }
  }

  return { frames };
}

function meaningfulLines(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
}

function numberLine(line: string | undefined): number {
  const value = Number(line);
  if (!Number.isFinite(value)) {
    throw new Error(`Invalid numeric PO/POA value: ${line ?? "<eof>"}`);
  }
  return value;
}

function pointIndex(line: string | undefined): number {
  const match = /^P(\d+)$/.exec(line ?? "");
  if (!match) {
    throw new Error(`Invalid PO point reference: ${line ?? "<eof>"}`);
  }
  return Number(match[1]);
}
