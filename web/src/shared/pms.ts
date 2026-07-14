export type Rgba = {
  r: number;
  g: number;
  b: number;
  a: number;
};

export type Vec2 = {
  x: number;
  y: number;
};

export type Vec3 = {
  x: number;
  y: number;
  z: number;
};

export type Bounds = {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
};

export type PmsVertex = Vec3 & {
  rhw: number;
  color: Rgba;
  tu: number;
  tv: number;
};

export type PmsPolygon = {
  vertices: [PmsVertex, PmsVertex, PmsVertex];
  normals: [Vec3, Vec3, Vec3];
  type: number;
  bounds: Bounds;
};

export type PmsScenery = {
  name: string;
  timestamp: number;
};

export type PmsProp = {
  active: boolean;
  style: number;
  width: number;
  height: number;
  x: number;
  y: number;
  rotation: number;
  scaleX: number;
  scaleY: number;
  alpha: number;
  color: Rgba;
  level: number;
};

export type PmsCollider = {
  active: boolean;
  x: number;
  y: number;
  radius: number;
};

export type PmsSpawnpoint = {
  active: boolean;
  x: number;
  y: number;
  team: number;
};

export type PmsWaypoint = {
  active: boolean;
  id: number;
  x: number;
  y: number;
  left: boolean;
  right: boolean;
  up: boolean;
  down: boolean;
  jet: boolean;
  path: number;
  specialAction: number;
  connections: number[];
};

export type PmsSector = {
  x: number;
  y: number;
  /** One-based polygon indices, matching the PMS file and Pascal runtime. */
  polygons: number[];
};

export type PmsMap = {
  version: number;
  name: string;
  texture: string;
  backgroundTop: Rgba;
  backgroundBottom: Rgba;
  jetAmount: number;
  grenades: number;
  medikits: number;
  weather: number;
  steps: number;
  randomId: number;
  polygons: PmsPolygon[];
  sectorsDivision: number;
  sectorsNum: number;
  sectors: PmsSector[];
  scenery: PmsScenery[];
  props: PmsProp[];
  colliders: PmsCollider[];
  spawnpoints: PmsSpawnpoint[];
  waypoints: PmsWaypoint[];
  bounds: Bounds;
  bytesRead: number;
  trailingBytes: number;
  byteLength: number;
};

class BinaryReader {
  private readonly view: DataView;
  private readonly decoder = new TextDecoder("windows-1252");

  offset = 0;

  constructor(buffer: ArrayBuffer) {
    this.view = new DataView(buffer);
  }

  get byteLength(): number {
    return this.view.byteLength;
  }

  remaining(): number {
    return this.byteLength - this.offset;
  }

  u8(): number {
    this.ensure(1);
    const value = this.view.getUint8(this.offset);
    this.offset += 1;
    return value;
  }

  u16(): number {
    this.ensure(2);
    const value = this.view.getUint16(this.offset, true);
    this.offset += 2;
    return value;
  }

  i32(): number {
    this.ensure(4);
    const value = this.view.getInt32(this.offset, true);
    this.offset += 4;
    return value;
  }

  f32(): number {
    this.ensure(4);
    const value = this.view.getFloat32(this.offset, true);
    this.offset += 4;
    return value;
  }

  skip(bytes: number): void {
    this.ensure(bytes);
    this.offset += bytes;
  }

  fixedPascalString(maxBytes: number): string {
    const length = this.u8();
    this.ensure(maxBytes);
    const safeLength = Math.min(length, maxBytes);
    const bytes = new Uint8Array(
      this.view.buffer,
      this.view.byteOffset + this.offset,
      safeLength,
    );
    this.offset += maxBytes;
    return this.decoder.decode(bytes).replace(/\0.*$/, "");
  }

  color(): Rgba {
    const b = this.u8();
    const g = this.u8();
    const r = this.u8();
    const a = this.u8();
    return { r, g, b, a };
  }

  private ensure(bytes: number): void {
    if (this.offset + bytes > this.byteLength) {
      throw new Error(
        `Unexpected end of PMS data at ${this.offset}; needed ${bytes} more bytes`,
      );
    }
  }
}

export function parsePmsMap(buffer: ArrayBuffer): PmsMap {
  const reader = new BinaryReader(buffer);
  const version = reader.i32();
  const name = reader.fixedPascalString(38);
  const texture = reader.fixedPascalString(24);
  const backgroundTop = reader.color();
  const backgroundBottom = reader.color();
  const jetAmount = reader.i32();
  const grenades = reader.u8();
  const medikits = reader.u8();
  const weather = reader.u8();
  const steps = reader.u8();
  const randomId = reader.i32();

  const polygons = readPolygons(reader);
  const { sectorsDivision, sectorsNum, sectors } = readSectors(reader);
  const props = readProps(reader);
  const scenery = readScenery(reader);
  const colliders = readColliders(reader);
  const spawnpoints = readSpawnpoints(reader);
  const waypoints = readWaypoints(reader);
  const bounds = mapBounds(polygons, spawnpoints, colliders);

  return {
    version,
    name,
    texture,
    backgroundTop,
    backgroundBottom,
    jetAmount,
    grenades,
    medikits,
    weather,
    steps,
    randomId,
    polygons,
    sectorsDivision,
    sectorsNum,
    sectors,
    scenery,
    props,
    colliders,
    spawnpoints,
    waypoints,
    bounds,
    bytesRead: reader.offset,
    trailingBytes: reader.byteLength - reader.offset,
    byteLength: reader.byteLength,
  };
}

function readPolygons(reader: BinaryReader): PmsPolygon[] {
  const count = reader.i32();
  const polygons: PmsPolygon[] = [];
  for (let i = 0; i < count; i += 1) {
    const vertices = [readVertex(reader), readVertex(reader), readVertex(reader)] as [
      PmsVertex,
      PmsVertex,
      PmsVertex,
    ];
    const normals = [readVec3(reader), readVec3(reader), readVec3(reader)] as [
      Vec3,
      Vec3,
      Vec3,
    ];
    const type = reader.u8();
    polygons.push({ vertices, normals, type, bounds: polygonBounds(vertices) });
  }
  return polygons;
}

function readVertex(reader: BinaryReader): PmsVertex {
  return {
    x: reader.f32(),
    y: reader.f32(),
    z: reader.f32(),
    rhw: reader.f32(),
    color: reader.color(),
    tu: reader.f32(),
    tv: reader.f32(),
  };
}

function readVec3(reader: BinaryReader): Vec3 {
  return { x: reader.f32(), y: reader.f32(), z: reader.f32() };
}

function readSectors(reader: BinaryReader): {
  sectorsDivision: number;
  sectorsNum: number;
  sectors: PmsSector[];
} {
  const sectorsDivision = reader.i32();
  const sectorsNum = reader.i32();
  if (sectorsNum < 0 || sectorsNum > 25) {
    throw new Error(`Invalid PMS sector radius: ${sectorsNum}`);
  }
  const sectors: PmsSector[] = [];
  for (let x = -sectorsNum; x <= sectorsNum; x += 1) {
    for (let y = -sectorsNum; y <= sectorsNum; y += 1) {
      const polygonCount = reader.u16();
      const polygons = Array.from({ length: polygonCount }, () => reader.u16());
      sectors.push({ x, y, polygons });
    }
  }
  return { sectorsDivision, sectorsNum, sectors };
}

export function sectorAt(map: PmsMap, x: number, y: number): PmsSector | undefined {
  if (x < -map.sectorsNum || x > map.sectorsNum || y < -map.sectorsNum || y > map.sectorsNum) {
    return undefined;
  }
  const side = map.sectorsNum * 2 + 1;
  return map.sectors[(x + map.sectorsNum) * side + (y + map.sectorsNum)];
}

function readProps(reader: BinaryReader): PmsProp[] {
  const count = reader.i32();
  const props: PmsProp[] = [];
  for (let i = 0; i < count; i += 1) {
    const active = reader.u8() !== 0;
    reader.skip(1);
    const style = reader.u16();
    const width = reader.i32();
    const height = reader.i32();
    const x = reader.f32();
    const y = reader.f32();
    const rotation = reader.f32();
    const scaleX = reader.f32();
    const scaleY = reader.f32();
    const alpha = reader.u8();
    reader.skip(3);
    const color = reader.color();
    const level = reader.u8();
    reader.skip(3);
    props.push({
      active,
      style,
      width,
      height,
      x,
      y,
      rotation,
      scaleX,
      scaleY,
      alpha,
      color,
      level,
    });
  }
  return props;
}

function readScenery(reader: BinaryReader): PmsScenery[] {
  const count = reader.i32();
  const scenery: PmsScenery[] = [];
  for (let i = 0; i < count; i += 1) {
    const name = reader.fixedPascalString(50);
    const timestamp = reader.i32();
    scenery.push({ name, timestamp });
  }
  return scenery;
}

function readColliders(reader: BinaryReader): PmsCollider[] {
  const count = reader.i32();
  const colliders: PmsCollider[] = [];
  for (let i = 0; i < count; i += 1) {
    const active = reader.u8() !== 0;
    reader.skip(3);
    const x = reader.f32();
    const y = reader.f32();
    const radius = reader.f32();
    colliders.push({ active, x, y, radius });
  }
  return colliders;
}

function readSpawnpoints(reader: BinaryReader): PmsSpawnpoint[] {
  const count = reader.i32();
  const spawnpoints: PmsSpawnpoint[] = [];
  for (let i = 0; i < count; i += 1) {
    const active = reader.u8() !== 0;
    reader.skip(3);
    const x = reader.i32();
    const y = reader.i32();
    const team = reader.i32();
    spawnpoints.push({ active, x, y, team });
  }
  return spawnpoints;
}

function readWaypoints(reader: BinaryReader): PmsWaypoint[] {
  const count = reader.i32();
  const waypoints: PmsWaypoint[] = [];
  for (let i = 0; i < count; i += 1) {
    const active = reader.u8() !== 0;
    reader.skip(3);
    const id = reader.i32();
    const x = reader.i32();
    const y = reader.i32();
    const left = reader.u8() !== 0;
    const right = reader.u8() !== 0;
    const up = reader.u8() !== 0;
    const down = reader.u8() !== 0;
    const jet = reader.u8() !== 0;
    const path = reader.u8();
    const specialAction = reader.u8();
    reader.skip(2);
    reader.skip(3);
    const connectionCount = reader.i32();
    const connections: number[] = [];
    for (let c = 0; c < 20; c += 1) {
      const waypointId = reader.i32();
      if (c < connectionCount) {
        connections.push(waypointId);
      }
    }
    waypoints.push({
      active,
      id,
      x,
      y,
      left,
      right,
      up,
      down,
      jet,
      path,
      specialAction,
      connections,
    });
  }
  return waypoints;
}

function polygonBounds(vertices: [PmsVertex, PmsVertex, PmsVertex]): Bounds {
  return {
    minX: Math.min(vertices[0].x, vertices[1].x, vertices[2].x),
    minY: Math.min(vertices[0].y, vertices[1].y, vertices[2].y),
    maxX: Math.max(vertices[0].x, vertices[1].x, vertices[2].x),
    maxY: Math.max(vertices[0].y, vertices[1].y, vertices[2].y),
  };
}

function mapBounds(
  polygons: PmsPolygon[],
  spawnpoints: PmsSpawnpoint[],
  colliders: PmsCollider[],
): Bounds {
  const bounds = {
    minX: Number.POSITIVE_INFINITY,
    minY: Number.POSITIVE_INFINITY,
    maxX: Number.NEGATIVE_INFINITY,
    maxY: Number.NEGATIVE_INFINITY,
  };

  for (const polygon of polygons) {
    includeBounds(bounds, polygon.bounds);
  }
  for (const spawnpoint of spawnpoints) {
    includePoint(bounds, spawnpoint.x, spawnpoint.y);
  }
  for (const collider of colliders) {
    includePoint(bounds, collider.x - collider.radius, collider.y - collider.radius);
    includePoint(bounds, collider.x + collider.radius, collider.y + collider.radius);
  }

  if (!Number.isFinite(bounds.minX)) {
    return { minX: -512, minY: -512, maxX: 512, maxY: 512 };
  }

  const padding = 250;
  return {
    minX: bounds.minX - padding,
    minY: bounds.minY - padding,
    maxX: bounds.maxX + padding,
    maxY: bounds.maxY + padding,
  };
}

function includeBounds(target: Bounds, source: Bounds): void {
  includePoint(target, source.minX, source.minY);
  includePoint(target, source.maxX, source.maxY);
}

function includePoint(bounds: Bounds, x: number, y: number): void {
  bounds.minX = Math.min(bounds.minX, x);
  bounds.minY = Math.min(bounds.minY, y);
  bounds.maxX = Math.max(bounds.maxX, x);
  bounds.maxY = Math.max(bounds.maxY, y);
}

export function rgba(color: Rgba, alphaScale = 1): string {
  const alpha = Math.max(0, Math.min(1, (color.a / 255) * alphaScale));
  return `rgba(${color.r}, ${color.g}, ${color.b}, ${alpha})`;
}

export function averageVertexColor(polygon: PmsPolygon): Rgba {
  const [a, b, c] = polygon.vertices;
  return {
    r: Math.round((a.color.r + b.color.r + c.color.r) / 3),
    g: Math.round((a.color.g + b.color.g + c.color.g) / 3),
    b: Math.round((a.color.b + b.color.b + c.color.b) / 3),
    a: Math.round((a.color.a + b.color.a + c.color.a) / 3),
  };
}
