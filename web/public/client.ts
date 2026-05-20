import {
  averageVertexColor,
  rgba,
  type Bounds,
  type PmsMap,
  type PmsPolygon,
  type PmsProp,
  type Rgba,
  type Vec2,
} from "../src/shared/pms";
import type {
  ClientMessage,
  MapListResponse,
  MapResponse,
  ServerGameEvent,
  ServerMessage,
  SnapshotPlayer,
  SnapshotProjectile,
  WeaponListResponse,
} from "../src/shared/protocol";
import { PROTOCOL_VERSION } from "../src/shared/protocol";
import {
  SIM_GRAVITY,
  createEmptyInput,
  fireOriginForPlayer,
  jetFuelLimitForMap,
  reloadProgressForPlayer,
  spawnProjectile,
  startReload,
  stepPlayer,
  type InputState,
  type SimPlayer,
  type SimProjectile,
} from "../src/shared/sim";
import { HELD_WEAPON_ANCHOR, weaponGeometry } from "../src/shared/weaponGeometry";
import {
  fireIntervalSeconds,
  fireSoundForWeapon,
  reloadSoundForWeapon,
  reloadSeconds,
  type WeaponDefinition,
} from "../src/shared/weapons";

const SOLDAT_GAME_HEIGHT = 480;
const SOLDAT_MIN_FOV = 1.25;
const SOLDAT_MAX_FOV = 1.78;
const SOUND_MAXDIST = 750;
const BACKGROUND_POLYGON_TYPES = new Set([24, 25]);
const SOLDAT_PROP_PIVOT_X = 0;
const SOLDAT_PROP_PIVOT_Y = 1;
const GOSTEK_RENDER_ORIGIN_Y = -22;
const GOSTEK_RENDER_SCALE = 0.44;
const GOSTEK_PART_SCALE = 0.5;
const GOSTEK_NAME_Y = -32;
const GOSTEK_AIM_Y = -12;
const MAX_VISUAL_EFFECTS = 192;
const EXPLOSION_FRAME_PATHS = Array.from(
  { length: 16 },
  (_, index) => `/assets/shared/sparks-gfx/explosion/explode${index + 1}.png`,
);
const PRELOADED_DRAWABLE_PATHS = [
  ...EXPLOSION_FRAME_PATHS,
  "/assets/shared/sparks-gfx/explosion/smoke5.png",
  "/assets/shared/sparks-gfx/bigsmoke.png",
  "/assets/shared/weapons-gfx/m79.png",
  "/assets/shared/weapons-gfx/m79-bullet.png",
  "/assets/shared/weapons-gfx/m79-fire.png",
  "/assets/shared/weapons-gfx/frag-grenade.png",
  "/assets/shared/weapons-gfx/missile.png",
  "/assets/shared/sparks-gfx/blood.png",
  "/assets/shared/sparks-gfx/odprysk.png",
  "/assets/shared/sparks-gfx/plomyk.png",
  "/assets/shared/sparks-gfx/spawnspark.png",
];
const PRELOADED_SOUND_FILES = [
  "m79-fire.wav",
  "m79-reload.wav",
  "m79-explosion.wav",
  "dist-m79.wav",
  "grenade-throw.wav",
  "grenade-explosion.wav",
  "dist-grenade.wav",
  "clustergrenade.wav",
  "cluster-explosion.wav",
];

const canvasElement = document.querySelector<HTMLCanvasElement>("#game");
const mapSelectElement = document.querySelector<HTMLSelectElement>("#mapSelect");
const weaponSelectElement = document.querySelector<HTMLSelectElement>("#weaponSelect");
const nameInputElement = document.querySelector<HTMLInputElement>("#nameInput");
const respawnButtonElement = document.querySelector<HTMLButtonElement>("#respawnButton");
const transportLabelElement = document.querySelector<HTMLElement>("#transport");
const playersLabelElement = document.querySelector<HTMLElement>("#players");
const ammoLabelElement = document.querySelector<HTMLElement>("#ammo");
const fpsLabelElement = document.querySelector<HTMLElement>("#fps");
const frameMsLabelElement = document.querySelector<HTMLElement>("#frameMs");
const healthBar = document.querySelector<HTMLElement>("#healthBar");
const jetBar = document.querySelector<HTMLElement>("#jetBar");
const reloadBar = document.querySelector<HTMLElement>("#reloadBar");

if (
  !canvasElement ||
  !mapSelectElement ||
  !weaponSelectElement ||
  !nameInputElement ||
  !respawnButtonElement ||
  !transportLabelElement ||
  !playersLabelElement ||
  !ammoLabelElement ||
  !fpsLabelElement ||
  !frameMsLabelElement
) {
  throw new Error("Missing DOM nodes");
}

const canvas = canvasElement;
const mapSelect = mapSelectElement;
const weaponSelect = weaponSelectElement;
const nameInput = nameInputElement;
const respawnButton = respawnButtonElement;
const transportLabel = transportLabelElement;
const playersLabel = playersLabelElement;
const ammoLabel = ammoLabelElement;
const fpsLabel = fpsLabelElement;
const frameMsLabel = frameMsLabelElement;

const drawingContext = canvas.getContext("2d");
if (!drawingContext) {
  throw new Error("Canvas 2D is not available");
}
let context = drawingContext;

const keys = new Set<string>();
const mouse = { x: 0, y: 0, worldX: 0, worldY: 0, down: false, rightDown: false };
const imageCache = new Map<string, ImageAsset | undefined>();
const sceneryTintCache = new Map<string, HTMLCanvasElement | undefined>();
const input: InputState = createEmptyInput();
const camera = { x: 0, y: 0, zoom: 1 };
const projection = {
  gameWidth: 640,
  gameHeight: SOLDAT_GAME_HEIGHT,
  viewportWidth: 640,
  viewportHeight: SOLDAT_GAME_HEIGHT,
  offsetX: 0,
  offsetY: 0,
  scale: 1,
};
const snapshots = {
  players: [] as SnapshotPlayer[],
  projectiles: [] as SnapshotProjectile[],
};
const snapshotHistory: SnapshotFrame[] = [];
const visualEffects: VisualEffect[] = [];
const shellEffects: ShellEffect[] = [];
const localProjectileEffects: LocalProjectileEffect[] = [];
const jetTrailEffects: JetTrailEffect[] = [];
const predictedLocalEvents: PredictedLocalEvent[] = [];

let map: PmsMap | undefined;
let mapEdges: MapEdge[] = [];
let mapPolygonsByLevel: [PmsPolygon[], PmsPolygon[]] = [[], []];
let staticMapLayers: StaticMapLayers | undefined;
let staticMapLayersDirty = true;
let localId: string | undefined;
let net: NetClient | undefined;
let localPredicted: SimPlayer | undefined;
let audio: AudioManager;
let weapons: WeaponDefinition[] = [];
let selectedWeaponIndex = input.weaponIndex;
let selectedMap = new URLSearchParams(location.search).get("map") ?? "";
let playerName = localStorage.getItem("soldat-web-name") ?? `Player ${Math.floor(Math.random() * 900) + 100}`;
let canvasWidth = 0;
let canvasHeight = 0;
let lastFrameAt = 0;
let lastSimulationFrameAt = 0;
let fpsAccumulatorMs = 0;
let fpsFrames = 0;
let nextLocalProjectileId = -1;
const lastJetTrailByPlayer = new Map<string, number>();

nameInput.value = playerName;

async function boot(): Promise<void> {
  const mapList = await fetchJson<MapListResponse>("/api/maps");
  const weaponList = await fetchJson<WeaponListResponse>("/api/weapons");
  weapons = weaponList.weapons;
  selectedWeaponIndex = weaponList.defaultWeaponIndex;
  input.weaponIndex = selectedWeaponIndex;
  selectedMap = selectedMap || mapList.defaultMap;
  for (const mapName of mapList.maps) {
    const option = document.createElement("option");
    option.value = mapName;
    option.textContent = mapName.replace(/\.pms$/i, "");
    mapSelect.append(option);
  }
  for (const weapon of weapons) {
    const option = document.createElement("option");
    option.value = String(weapon.index);
    option.textContent = `${weapon.index + 1}. ${weapon.name}`;
    weaponSelect.append(option);
  }
  weaponSelect.value = String(selectedWeaponIndex);
  mapSelect.value = selectedMap;
  await loadMap(selectedMap);
  await preloadRenderAssets();
  audio.preload(PRELOADED_SOUND_FILES);
  connect();
  bindEvents();
  resizeCanvas();
  requestAnimationFrame(draw);
  setInterval(sendInput, 1000 / 60);
}

function connect(): void {
  net = new NetClient(handleServerMessage, (status) => {
    transportLabel.textContent = status;
  });
  void net.connect().then(() => {
    net?.send({
      type: "hello",
      protocol: PROTOCOL_VERSION,
      name: playerName,
      map: selectedMap,
    });
  });
}

async function loadMap(mapName: string): Promise<void> {
  const response = await fetchJson<MapResponse>(`/api/map/${encodeURIComponent(mapName)}`);
  map = response.map;
  mapPolygonsByLevel = splitPolygonsByLevel(map);
  mapEdges = computeMapEdges(map);
  invalidateStaticMapLayers();
  selectedMap = mapName;
  camera.x = (map.bounds.minX + map.bounds.maxX) / 2;
  camera.y = (map.bounds.minY + map.bounds.maxY) / 2;
  updateCameraProjection();
}

function bindEvents(): void {
  window.addEventListener("resize", resizeCanvas);
  window.addEventListener("keydown", (event) => {
    audio.unlock();
    keys.add(event.code);
    const numericWeapon = weaponIndexFromKey(event.code);
    if (numericWeapon !== undefined) {
      selectWeapon(numericWeapon);
      event.preventDefault();
    }
    if (["Space", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(event.code)) {
      event.preventDefault();
    }
  });
  window.addEventListener("keyup", (event) => keys.delete(event.code));
  window.addEventListener("pointerdown", () => audio.unlock());
  canvas.addEventListener("mousemove", (event) => {
    const rect = canvas.getBoundingClientRect();
    mouse.x = event.clientX - rect.left;
    mouse.y = event.clientY - rect.top;
    updateMouseWorld();
  });
  canvas.addEventListener("mousedown", (event) => {
    if (event.button === 0) {
      mouse.down = true;
    }
    if (event.button === 2) {
      mouse.rightDown = true;
    }
  });
  canvas.addEventListener("mouseup", (event) => {
    if (event.button === 0) {
      mouse.down = false;
    }
    if (event.button === 2) {
      mouse.rightDown = false;
    }
  });
  canvas.addEventListener("contextmenu", (event) => event.preventDefault());
  canvas.addEventListener("wheel", (event) => {
    if (weapons.length === 0) {
      return;
    }
    const direction = event.deltaY > 0 ? 1 : -1;
    selectWeapon((selectedWeaponIndex + direction + weapons.length) % weapons.length);
    event.preventDefault();
  });
  mapSelect.addEventListener("change", () => {
    selectedMap = mapSelect.value;
    const params = new URLSearchParams(location.search);
    params.set("map", selectedMap);
    history.replaceState(null, "", `${location.pathname}?${params.toString()}`);
    void loadMap(selectedMap);
    net?.send({ type: "hello", protocol: PROTOCOL_VERSION, name: playerName, map: selectedMap });
  });
  nameInput.addEventListener("change", () => {
    playerName = nameInput.value.trim() || playerName;
    nameInput.value = playerName;
    localStorage.setItem("soldat-web-name", playerName);
    net?.send({ type: "hello", protocol: PROTOCOL_VERSION, name: playerName, map: selectedMap });
  });
  weaponSelect.addEventListener("change", () => {
    selectWeapon(Number(weaponSelect.value));
  });
  respawnButton.addEventListener("click", () => net?.send({ type: "respawn" }));
}

function resizeCanvas(): void {
  const ratio = window.devicePixelRatio || 1;
  canvasWidth = Math.floor(window.innerWidth);
  canvasHeight = Math.floor(window.innerHeight);
  canvas.width = Math.floor(canvasWidth * ratio);
  canvas.height = Math.floor(canvasHeight * ratio);
  canvas.style.width = `${canvasWidth}px`;
  canvas.style.height = `${canvasHeight}px`;
  context.setTransform(ratio, 0, 0, ratio, 0, 0);
  updateCameraProjection();
}

function updateCameraProjection(): void {
  if (canvasWidth <= 0 || canvasHeight <= 0) {
    return;
  }
  const fov = clamp(canvasWidth / Math.max(1, canvasHeight), SOLDAT_MIN_FOV, SOLDAT_MAX_FOV);
  projection.gameHeight = SOLDAT_GAME_HEIGHT;
  projection.gameWidth = Math.round(fov * projection.gameHeight);
  projection.scale = Math.min(
    canvasWidth / projection.gameWidth,
    canvasHeight / projection.gameHeight,
  );
  projection.viewportWidth = projection.gameWidth * projection.scale;
  projection.viewportHeight = projection.gameHeight * projection.scale;
  projection.offsetX = (canvasWidth - projection.viewportWidth) / 2;
  projection.offsetY = (canvasHeight - projection.viewportHeight) / 2;
  camera.zoom = projection.scale;
  updateMouseWorld();
}

function sendInput(): void {
  if (!net || !map) {
    return;
  }
  updateMouseWorld();
  input.seq += 1;
  updateInputFromControls();
  net.send({ type: "input", input });
}

function updateInputFromControls(): void {
  input.left = keys.has("KeyA") || keys.has("ArrowLeft");
  input.right = keys.has("KeyD") || keys.has("ArrowRight");
  input.up = keys.has("KeyW") || keys.has("ArrowUp");
  input.down = keys.has("KeyS") || keys.has("ArrowDown");
  input.jump = keys.has("Space") || input.up;
  input.jet = keys.has("ShiftLeft") || keys.has("ShiftRight") || mouse.rightDown;
  input.fire = mouse.down;
  input.weaponIndex = selectedWeaponIndex;
  input.aimX = mouse.worldX;
  input.aimY = mouse.worldY;
}

function handleServerMessage(message: ServerMessage): void {
  switch (message.type) {
    case "welcome":
      localId = message.id;
      transportLabel.textContent = message.transport;
      if (message.map !== selectedMap) {
        selectedMap = message.map;
        mapSelect.value = selectedMap;
        void loadMap(selectedMap);
      }
      break;
    case "mapChanged":
      if (message.map !== selectedMap) {
        selectedMap = message.map;
        mapSelect.value = selectedMap;
        void loadMap(selectedMap);
      }
      break;
    case "snapshot":
      snapshots.players = message.players;
      snapshots.projectiles = message.projectiles;
      snapshotHistory.push({
        receivedAt: Date.now(),
        players: message.players,
        projectiles: message.projectiles,
      });
      while (snapshotHistory.length > 24) {
        snapshotHistory.shift();
      }
      reconcileLocalPlayer(message.players.find((player) => player.id === localId));
      playersLabel.textContent = String(message.players.length);
      updateMeters();
      break;
    case "event":
      handleGameEvent(message.event);
      break;
    case "notice":
      console.info(message.message);
      break;
  }
}

function handleGameEvent(event: ServerGameEvent): void {
  const predicted = consumePredictedLocalEvent(event);
  if (!predicted) {
    audio.play(soundForDistance(event.sound, event.x, event.y), spatialVolume(event.x, event.y));
  }
  switch (event.kind) {
    case "fire":
      if (!predicted) {
        addMuzzleFlash(event);
        addShell(event);
      }
      break;
    case "hit":
      addVisualEffect({
        kind: "blood",
        x: event.x,
        y: event.y,
        bornAt: Date.now(),
        duration: 360,
      });
      break;
    case "death":
      addVisualEffect({
        kind: "blood",
        x: event.x,
        y: event.y,
        bornAt: Date.now(),
        duration: 620,
      });
      break;
    case "explosion":
      addVisualEffect({
        kind: "explosion",
        x: event.x,
        y: event.y,
        bornAt: Date.now(),
        duration: 520,
      });
      break;
    case "spawn":
      addVisualEffect({
        kind: "spawn",
        x: event.x,
        y: event.y,
        bornAt: Date.now(),
        duration: 420,
      });
      break;
  }
}

function addVisualEffect(effect: VisualEffect): void {
  visualEffects.push(effect);
  if (visualEffects.length > MAX_VISUAL_EFFECTS) {
    visualEffects.splice(0, visualEffects.length - MAX_VISUAL_EFFECTS);
  }
}

function updateMeters(): void {
  const snapshot = snapshots.players.find((player) => player.id === localId);
  const local = localPredicted ? snapshotFromLocalPlayer(localPredicted, snapshot) : snapshot;
  if (!local || !healthBar || !jetBar || !reloadBar || !map || !ammoLabel) {
    return;
  }
  healthBar.style.width = `${clamp(local.health, 0, 100)}%`;
  jetBar.style.width = `${clamp((local.jetFuel / Math.max(1, jetFuelLimitForMap(map))) * 100, 0, 100)}%`;
  reloadBar.style.width = `${clamp(local.reloadProgress * 100, 0, 100)}%`;
  ammoLabel.textContent = `${local.weaponName}: ${local.reloading ? "reloading" : local.ammoInClip}`;
}

function draw(now = 0): void {
  requestAnimationFrame(draw);
  updateFps(now);
  if (!map) {
    context.clearRect(0, 0, canvasWidth, canvasHeight);
    return;
  }

  updateMouseWorld();
  updateInputFromControls();
  const simulationDt = simulationFrameSeconds(now);
  predictLocalPlayer(simulationDt);
  predictLocalFire();
  if (localPredicted) {
    localPredicted.wasFiring = input.fire;
  }
  updateMeters();

  const players = renderPlayers();
  const projectiles = [...renderProjectiles(), ...renderLocalProjectileEffects()];
  const local = players.find((player) => player.id === localId);
  if (local) {
    camera.x += (local.x - camera.x) * 0.14;
    camera.y += (local.y - camera.y) * 0.14;
  }
  updateMouseWorld();
  updateInputFromControls();
  const viewBounds = visibleWorldBounds(180);

  drawBackground(map);
  context.save();
  applyWorldTransform();
  drawStaticMapLayer(map, 0, viewBounds);
  drawShells(viewBounds);
  drawProjectiles(projectiles, viewBounds);
  drawJetTrails(viewBounds);
  drawPlayers(players, viewBounds);
  drawVisualEffects(viewBounds);
  drawStaticMapLayer(map, 1, viewBounds);
  context.restore();
  drawCrosshair();
}

function simulationFrameSeconds(now: number): number {
  if (now === 0) {
    return 1 / 60;
  }
  if (lastSimulationFrameAt === 0) {
    lastSimulationFrameAt = now;
    return 0;
  }
  const dt = (now - lastSimulationFrameAt) / 1000;
  lastSimulationFrameAt = now;
  return clamp(dt, 0, 1 / 30);
}

function updateFps(now: number): void {
  if (lastFrameAt === 0 || now === 0) {
    lastFrameAt = now;
    return;
  }
  const frameMs = now - lastFrameAt;
  lastFrameAt = now;
  fpsAccumulatorMs += frameMs;
  fpsFrames += 1;
  if (fpsAccumulatorMs >= 250) {
    const averageMs = fpsAccumulatorMs / Math.max(1, fpsFrames);
    fpsLabel.textContent = String(Math.round(1000 / averageMs));
    frameMsLabel.textContent = `${averageMs.toFixed(1)} ms`;
    fpsAccumulatorMs = 0;
    fpsFrames = 0;
  }
}

function drawBackground(activeMap: PmsMap): void {
  const gradient = context.createLinearGradient(0, 0, 0, canvasHeight);
  gradient.addColorStop(0, rgba(activeMap.backgroundTop));
  gradient.addColorStop(1, rgba(activeMap.backgroundBottom));
  context.fillStyle = gradient;
  context.fillRect(0, 0, canvasWidth, canvasHeight);
}

function applyWorldTransform(): void {
  context.translate(
    projection.offsetX + projection.viewportWidth / 2,
    projection.offsetY + projection.viewportHeight / 2,
  );
  context.scale(camera.zoom, camera.zoom);
  context.translate(-camera.x, -camera.y);
}

function drawStaticMapLayer(activeMap: PmsMap, layer: 0 | 1, viewBounds: Bounds): void {
  const layers = staticMapLayersFor(activeMap);
  if (!layers) {
    drawStaticMapPrimitives(activeMap, layer, viewBounds);
    return;
  }

  const source = layers.canvases[layer];
  const sx = clamp((viewBounds.minX - layers.bounds.minX) * layers.scale, 0, source.width);
  const sy = clamp((viewBounds.minY - layers.bounds.minY) * layers.scale, 0, source.height);
  const sourceMaxX = clamp((viewBounds.maxX - layers.bounds.minX) * layers.scale, 0, source.width);
  const sourceMaxY = clamp((viewBounds.maxY - layers.bounds.minY) * layers.scale, 0, source.height);
  const sw = Math.max(1, sourceMaxX - sx);
  const sh = Math.max(1, sourceMaxY - sy);
  const dx = layers.bounds.minX + sx / layers.scale;
  const dy = layers.bounds.minY + sy / layers.scale;
  const dw = sw / layers.scale;
  const dh = sh / layers.scale;
  context.drawImage(source, sx, sy, sw, sh, dx, dy, dw, dh);
}

function staticMapLayersFor(activeMap: PmsMap): StaticMapLayers | undefined {
  if (!staticMapLayersDirty && staticMapLayers) {
    return staticMapLayers;
  }
  staticMapLayersDirty = false;
  staticMapLayers = buildStaticMapLayers(activeMap);
  return staticMapLayers;
}

function buildStaticMapLayers(activeMap: PmsMap): StaticMapLayers | undefined {
  const bounds = paddedBounds(activeMap.bounds, 256);
  const worldWidth = Math.ceil(bounds.maxX - bounds.minX);
  const worldHeight = Math.ceil(bounds.maxY - bounds.minY);
  if (worldWidth <= 0 || worldHeight <= 0) {
    return undefined;
  }

  const maxCanvasSize = 8192;
  const scale = Math.min(1, maxCanvasSize / worldWidth, maxCanvasSize / worldHeight);
  const width = Math.max(1, Math.ceil(worldWidth * scale));
  const height = Math.max(1, Math.ceil(worldHeight * scale));
  const canvases = [document.createElement("canvas"), document.createElement("canvas")] as [
    HTMLCanvasElement,
    HTMLCanvasElement,
  ];

  const previousContext = context;
  for (const layer of [0, 1] as const) {
    const layerCanvas = canvases[layer];
    layerCanvas.width = width;
    layerCanvas.height = height;
    const layerContext = layerCanvas.getContext("2d");
    if (!layerContext) {
      context = previousContext;
      return undefined;
    }
    context = layerContext;
    context.setTransform(scale, 0, 0, scale, -bounds.minX * scale, -bounds.minY * scale);
    context.imageSmoothingEnabled = true;
    drawStaticMapPrimitives(activeMap, layer, bounds);
  }
  context = previousContext;

  return { bounds, canvases, scale };
}

function drawStaticMapPrimitives(activeMap: PmsMap, layer: 0 | 1, viewBounds: Bounds): void {
  if (layer === 0) {
    drawEdges(activeMap, 0, viewBounds);
    drawPolygons(activeMap, 0, viewBounds);
    drawProps(activeMap, 0, viewBounds);
    return;
  }
  drawProps(activeMap, 1, viewBounds);
  drawEdges(activeMap, 1, viewBounds);
  drawPolygons(activeMap, 1, viewBounds);
  drawProps(activeMap, 2, viewBounds);
}

function invalidateStaticMapLayers(): void {
  staticMapLayersDirty = true;
}

function paddedBounds(bounds: Bounds, padding: number): Bounds {
  return {
    minX: bounds.minX - padding,
    minY: bounds.minY - padding,
    maxX: bounds.maxX + padding,
    maxY: bounds.maxY + padding,
  };
}

function drawPolygons(activeMap: PmsMap, level: 0 | 1, viewBounds: Bounds): void {
  const texture = drawableFor(`/assets/shared/textures/${encodePathSegment(activeMap.texture)}`);
  const textureDrawable =
    texture instanceof HTMLImageElement || texture instanceof HTMLCanvasElement
      ? texture
      : undefined;
  const texturePattern =
    textureDrawable === undefined ? undefined : patternFor(textureDrawable);

  context.lineWidth = 1 / camera.zoom;
  for (const polygon of mapPolygonsByLevel[level]) {
    if (!boundsIntersect(polygon.bounds, viewBounds)) {
      continue;
    }
    const isBackground = isBackgroundPolygon(polygon);
    const color = averageVertexColor(polygon);
    context.save();
    context.beginPath();
    trianglePath(polygon);
    context.clip();
    context.fillStyle = rgba(color, isBackground ? 0.7 : 0.92);
    context.fillRect(
      polygon.bounds.minX - 2,
      polygon.bounds.minY - 2,
      polygon.bounds.maxX - polygon.bounds.minX + 4,
      polygon.bounds.maxY - polygon.bounds.minY + 4,
    );
    if (textureDrawable && texturePattern && color.a > 0) {
      context.globalAlpha = isBackground ? 0.34 : 0.46;
      context.globalCompositeOperation = "multiply";
      const hasUvTransform = setPatternUvTransform(texturePattern, textureDrawable, polygon);
      context.fillStyle = texturePattern;
      if (hasUvTransform) {
        context.fillRect(
          polygon.bounds.minX - 4,
          polygon.bounds.minY - 4,
          polygon.bounds.maxX - polygon.bounds.minX + 8,
          polygon.bounds.maxY - polygon.bounds.minY + 8,
        );
      } else {
        context.scale(128 / drawableWidth(textureDrawable), 128 / drawableHeight(textureDrawable));
        const scaleX = drawableWidth(textureDrawable) / 128;
        const scaleY = drawableHeight(textureDrawable) / 128;
        context.fillRect(
          (polygon.bounds.minX - 4) * scaleX,
          (polygon.bounds.minY - 4) * scaleY,
          (polygon.bounds.maxX - polygon.bounds.minX + 8) * scaleX,
          (polygon.bounds.maxY - polygon.bounds.minY + 8) * scaleY,
        );
      }
    }
    context.restore();
    context.beginPath();
    trianglePath(polygon);
    context.strokeStyle = "rgba(0, 0, 0, 0.22)";
    context.stroke();
  }
}

function isBackgroundPolygon(polygon: PmsPolygon): boolean {
  return BACKGROUND_POLYGON_TYPES.has(polygon.type);
}

function splitPolygonsByLevel(activeMap: PmsMap): [PmsPolygon[], PmsPolygon[]] {
  const split: [PmsPolygon[], PmsPolygon[]] = [[], []];
  for (const polygon of activeMap.polygons) {
    split[isBackgroundPolygon(polygon) ? 0 : 1].push(polygon);
  }
  return split;
}

function drawEdges(activeMap: PmsMap, level: 0 | 1, viewBounds: Bounds): void {
  const edge = edgeTexture(activeMap.texture);
  if (!edge) {
    return;
  }
  const edgeHeight = drawableHeight(edge);
  for (const mapEdge of mapEdges) {
    if (mapEdge.level !== level || !boundsIntersect(mapEdge.bounds, viewBounds)) {
      continue;
    }
    context.save();
    context.translate(mapEdge.x, mapEdge.y);
    context.rotate(mapEdge.angle);
    context.globalAlpha = mapEdge.alpha;
    context.drawImage(edge, 0, -edgeHeight / 2, mapEdge.length, edgeHeight);
    context.restore();
  }
}

function computeMapEdges(activeMap: PmsMap): MapEdge[] {
  const edges: MapEdge[] = [];
  for (let polygonIndex = 0; polygonIndex < activeMap.polygons.length; polygonIndex += 1) {
    const polygon = activeMap.polygons[polygonIndex];
    const polygonLevel = isBackgroundPolygon(polygon) ? 0 : 1;
    for (let edgeIndex = 0; edgeIndex < 3; edgeIndex += 1) {
      const a = polygon.vertices[edgeIndex];
      const b = polygon.vertices[(edgeIndex + 2) % 3];
      const alpha = Math.min(a.color.a, b.color.a);
      if (alpha <= 128) {
        continue;
      }
      const midpoint = { x: a.x + (b.x - a.x) * 0.5, y: a.y + (b.y - a.y) * 0.5 };
      if (isCoveredByOtherPolygon(activeMap, midpoint, polygonIndex)) {
        continue;
      }
      const length = Math.hypot(b.x - a.x, b.y - a.y);
      if (length < 0.1) {
        continue;
      }
      edges.push({
        x: a.x,
        y: a.y,
        length,
        angle: Math.atan2(b.y - a.y, b.x - a.x),
        alpha: (alpha / 255) * 0.75,
        level: polygonLevel,
        bounds: {
          minX: Math.min(a.x, b.x) - 24,
          minY: Math.min(a.y, b.y) - 24,
          maxX: Math.max(a.x, b.x) + 24,
          maxY: Math.max(a.y, b.y) + 24,
        },
      });
    }
  }
  return edges;
}

function edgeTexture(textureName: string): CanvasImageSource | undefined {
  return (
    drawableFor(`/assets/shared/textures/edges/${encodePathSegment(textureName)}`, true) ??
    drawableFor("/assets/shared/textures/edges/default.png", true)
  );
}

function isCoveredByOtherPolygon(
  activeMap: PmsMap,
  point: Vec2,
  ignoredPolygonIndex: number,
): boolean {
  for (let index = 0; index < activeMap.polygons.length; index += 1) {
    if (index === ignoredPolygonIndex) {
      continue;
    }
    const polygon = activeMap.polygons[index];
    if (!pointNearBounds(point.x, point.y, polygon, 0.25)) {
      continue;
    }
    if (pointInTriangle(point, polygon)) {
      return true;
    }
  }
  return false;
}

function drawProps(activeMap: PmsMap, level: number, viewBounds: Bounds): void {
  for (const prop of activeMap.props) {
    if (!prop.active || prop.level !== level || !boundsIntersect(propBounds(prop), viewBounds)) {
      continue;
    }
    drawProp(activeMap, prop);
  }
}

function propBounds(prop: PmsProp): Bounds {
  const width = Math.max(1, prop.width);
  const height = Math.max(1, prop.height);
  const points = [
    soldatSpritePoint(prop, 0, 0),
    soldatSpritePoint(prop, width, 0),
    soldatSpritePoint(prop, width, height),
    soldatSpritePoint(prop, 0, height),
  ];
  const minX = Math.min(...points.map((point) => point.x)) - 16;
  const minY = Math.min(...points.map((point) => point.y)) - 16;
  const maxX = Math.max(...points.map((point) => point.x)) + 16;
  const maxY = Math.max(...points.map((point) => point.y)) + 16;
  return {
    minX,
    minY,
    maxX,
    maxY,
  };
}

function drawProp(activeMap: PmsMap, prop: PmsProp): void {
  const scenery = activeMap.scenery[prop.style - 1];
  if (!scenery?.name) {
    return;
  }

  const path = `/assets/shared/scenery-gfx/${encodePathSegment(scenery.name)}`;
  const image = drawableFor(path, true);
  if (!image) {
    return;
  }

  const width = Math.max(1, prop.width || drawableWidth(image));
  const height = Math.max(1, prop.height || drawableHeight(image));
  const scaleX = finiteOr(prop.scaleX, 1);
  const scaleY = finiteOr(prop.scaleY, 1);
  const tint = sceneryTintFor(path, image, width, height, prop.color);
  context.save();
  context.translate(prop.x, prop.y);
  context.translate(SOLDAT_PROP_PIVOT_X, SOLDAT_PROP_PIVOT_Y);
  context.rotate(-prop.rotation);
  context.translate(-SOLDAT_PROP_PIVOT_X, -SOLDAT_PROP_PIVOT_Y);
  context.scale(scaleX, scaleY);
  context.globalAlpha = prop.alpha / 255;
  context.drawImage(tint ?? image, 0, 0, width, height);
  context.restore();
}

function soldatSpritePoint(prop: PmsProp, localX: number, localY: number): Vec2 {
  const scaleX = finiteOr(prop.scaleX, 1);
  const scaleY = finiteOr(prop.scaleY, 1);
  const scaledX = localX * scaleX;
  const scaledY = localY * scaleY;
  const dx = scaledX - SOLDAT_PROP_PIVOT_X;
  const dy = scaledY - SOLDAT_PROP_PIVOT_Y;
  const angle = -prop.rotation;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  return {
    x: prop.x + SOLDAT_PROP_PIVOT_X + dx * cos - dy * sin,
    y: prop.y + SOLDAT_PROP_PIVOT_Y + dx * sin + dy * cos,
  };
}

function sceneryTintFor(
  path: string,
  image: CanvasImageSource,
  width: number,
  height: number,
  color: Rgba,
): HTMLCanvasElement | undefined {
  if (color.r >= 250 && color.g >= 250 && color.b >= 250) {
    return undefined;
  }

  const canvasWidth = Math.max(1, Math.ceil(width));
  const canvasHeight = Math.max(1, Math.ceil(height));
  const cacheKey = `${path}:${canvasWidth}x${canvasHeight}:${color.r},${color.g},${color.b}`;
  if (sceneryTintCache.has(cacheKey)) {
    return sceneryTintCache.get(cacheKey);
  }

  const tinted = document.createElement("canvas");
  tinted.width = canvasWidth;
  tinted.height = canvasHeight;
  const tintContext = tinted.getContext("2d");
  if (!tintContext) {
    sceneryTintCache.set(cacheKey, undefined);
    return undefined;
  }

  tintContext.drawImage(image, 0, 0, canvasWidth, canvasHeight);
  tintContext.globalCompositeOperation = "multiply";
  tintContext.fillStyle = `rgb(${color.r}, ${color.g}, ${color.b})`;
  tintContext.fillRect(0, 0, canvasWidth, canvasHeight);
  tintContext.globalCompositeOperation = "destination-in";
  tintContext.drawImage(image, 0, 0, canvasWidth, canvasHeight);
  sceneryTintCache.set(cacheKey, tinted);
  return tinted;
}

function drawProjectiles(projectiles: SnapshotProjectile[], viewBounds: Bounds): void {
  context.save();
  context.lineCap = "round";
  for (const projectile of projectiles) {
    if (!pointInBounds(projectile.x, projectile.y, viewBounds, 96)) {
      continue;
    }
    const sprite = projectileSprite(projectile);
    const angle = Math.atan2(
      projectile.y - projectile.previousY,
      projectile.x - projectile.previousX,
    );
    const speedLine = Math.max(5, Math.hypot(projectile.x - projectile.previousX, projectile.y - projectile.previousY));
    drawProjectileTrail(projectile, angle, speedLine);
    if (sprite) {
      context.save();
      context.translate(projectile.x, projectile.y);
      context.rotate(angle);
      const scale = projectile.bulletStyle === 4 || projectile.bulletStyle === 12 ? 0.34 : 0.22;
      const width = drawableWidth(sprite) * scale;
      const height = drawableHeight(sprite) * scale;
      context.drawImage(sprite, -width / 2, -height / 2, width, height);
      context.restore();
    } else {
      context.lineWidth = Math.max(2, projectile.radius * 1.4) / camera.zoom;
      context.strokeStyle = projectile.color;
      context.beginPath();
      context.moveTo(projectile.x - Math.cos(angle) * speedLine, projectile.y - Math.sin(angle) * speedLine);
      context.lineTo(projectile.x, projectile.y);
      context.stroke();
    }
  }
  context.restore();
}

function drawProjectileTrail(
  projectile: SnapshotProjectile,
  angle: number,
  speedLine: number,
): void {
  const color = projectileTrailColor(projectile);
  const length = projectileTrailLength(projectile, speedLine);
  if (length <= 0) {
    return;
  }
  const headX = projectile.x;
  const headY = projectile.y;
  const tailX = headX - Math.cos(angle) * length;
  const tailY = headY - Math.sin(angle) * length;
  const gradient = context.createLinearGradient(tailX, tailY, headX, headY);
  gradient.addColorStop(0, color.replace("ALPHA", "0"));
  gradient.addColorStop(0.35, color.replace("ALPHA", "0.28"));
  gradient.addColorStop(1, color.replace("ALPHA", projectile.bulletStyle === 4 ? "0.88" : "0.62"));

  context.save();
  context.globalCompositeOperation = "lighter";
  context.lineCap = "round";
  context.lineWidth = projectileTrailWidth(projectile) / camera.zoom;
  context.strokeStyle = gradient;
  context.beginPath();
  context.moveTo(tailX, tailY);
  context.lineTo(headX, headY);
  context.stroke();
  context.restore();
}

function projectileTrailLength(projectile: SnapshotProjectile, speedLine: number): number {
  switch (projectile.bulletStyle) {
    case 2:
      return clamp(speedLine * 2.4, 18, 56);
    case 3:
      return clamp(speedLine * 2.2, 12, 32);
    case 4:
      return clamp(speedLine * 2.8, 26, 78);
    case 5:
    case 8:
      return clamp(speedLine * 1.8, 12, 34);
    case 7:
      return clamp(speedLine * 1.8, 18, 54);
    case 12:
      return clamp(speedLine * 3.1, 34, 96);
    default:
      return clamp(speedLine * 2.6, 24, 92);
  }
}

function projectileTrailWidth(projectile: SnapshotProjectile): number {
  switch (projectile.bulletStyle) {
    case 2:
    case 4:
    case 12:
      return 3.4;
    case 5:
    case 8:
      return 5;
    case 3:
      return 1.6;
    default:
      return 2.2;
  }
}

function projectileTrailColor(projectile: SnapshotProjectile): string {
  switch (projectile.bulletStyle) {
    case 2:
      return "rgba(100,255,100,ALPHA)";
    case 4:
      return "rgba(255,245,85,ALPHA)";
    case 5:
    case 8:
      return "rgba(255,111,33,ALPHA)";
    case 12:
      return "rgba(255,255,235,ALPHA)";
    case 3:
      return "rgba(255,255,255,ALPHA)";
    default:
      return "rgba(255,238,170,ALPHA)";
  }
}

function drawPlayers(players: SnapshotPlayer[], viewBounds: Bounds): void {
  for (const player of players) {
    if (!pointInBounds(player.x, player.y, viewBounds, 96)) {
      continue;
    }
    const aim = normalize({
      x: player.aimX - player.x,
      y: player.aimY - (player.y + GOSTEK_AIM_Y),
    });
    const facing = aim.x < 0 ? -1 : 1;
    const aimAngle = Math.atan2(aim.y, Math.abs(aim.x));
    if (player.jetting) {
      emitJetTrail(player, facing);
    }
    context.save();
    context.translate(player.x, player.y);
    context.scale(facing, 1);

    if (player.jetting) {
      drawJetFlames(player);
    }
    drawGostek(player, aimAngle, facing);
    drawHeldWeapon(player, aimAngle);

    if (player.id === localId) {
      context.strokeStyle = "rgba(255,255,255,0.72)";
      context.lineWidth = 2 / camera.zoom;
      context.beginPath();
      context.arc(0, GOSTEK_AIM_Y, 15, 0, Math.PI * 2);
      context.stroke();
    }

    context.restore();

    drawNameplate(player);
  }
}

function drawNameplate(player: SnapshotPlayer): void {
  context.save();
  context.font = `${12 / camera.zoom}px system-ui, sans-serif`;
  context.textAlign = "center";
  context.textBaseline = "bottom";
  context.fillStyle = "rgba(0, 0, 0, 0.6)";
  context.fillText(
    player.name,
    player.x + 1 / camera.zoom,
    player.y + GOSTEK_NAME_Y + 1 / camera.zoom,
  );
  context.fillStyle = "#fffaf0";
  context.fillText(player.name, player.x, player.y + GOSTEK_NAME_Y);
  context.restore();
}

function drawCrosshair(): void {
  context.save();
  context.strokeStyle = "rgba(255, 255, 255, 0.8)";
  context.lineWidth = 1;
  context.beginPath();
  context.moveTo(mouse.x - 7, mouse.y);
  context.lineTo(mouse.x + 7, mouse.y);
  context.moveTo(mouse.x, mouse.y - 7);
  context.lineTo(mouse.x, mouse.y + 7);
  context.stroke();
  context.restore();
}

function trianglePath(polygon: PmsPolygon): void {
  context.moveTo(polygon.vertices[0].x, polygon.vertices[0].y);
  context.lineTo(polygon.vertices[1].x, polygon.vertices[1].y);
  context.lineTo(polygon.vertices[2].x, polygon.vertices[2].y);
  context.closePath();
}

function renderPlayers(): SnapshotPlayer[] {
  const interpolated = interpolatePlayers();
  if (!localId || !localPredicted) {
    return interpolated;
  }
  const localSnapshot = snapshots.players.find((player) => player.id === localId);
  const predicted = snapshotFromLocalPlayer(localPredicted, localSnapshot);
  const withoutLocal = interpolated.filter((player) => player.id !== localId);
  return [...withoutLocal, predicted];
}

function renderProjectiles(): SnapshotProjectile[] {
  if (snapshotHistory.length < 2) {
    return snapshots.projectiles.filter((projectile) => !isSuppressedAuthoritativeProjectile(projectile));
  }
  const targetTime = Date.now() - 95;
  const afterIndex = snapshotHistory.findIndex((frame) => frame.receivedAt >= targetTime);
  if (afterIndex <= 0) {
    return snapshots.projectiles.filter((projectile) => !isSuppressedAuthoritativeProjectile(projectile));
  }
  const before = snapshotHistory[afterIndex - 1];
  const after = snapshotHistory[afterIndex];
  const t = interpolationAmount(before.receivedAt, after.receivedAt, targetTime);
  return after.projectiles
    .filter((projectile) => !isSuppressedAuthoritativeProjectile(projectile))
    .map((next) => {
      const previous = before.projectiles.find((projectile) => projectile.id === next.id);
      if (!previous) {
        return next;
      }
      return {
        ...next,
        x: lerp(previous.x, next.x, t),
        y: lerp(previous.y, next.y, t),
        previousX: lerp(previous.previousX, next.previousX, t),
        previousY: lerp(previous.previousY, next.previousY, t),
      };
    });
}

function isSuppressedAuthoritativeProjectile(projectile: SnapshotProjectile): boolean {
  if (projectile.ownerId !== localId) {
    return false;
  }
  const now = performance.now();
  return localProjectileEffects.some(
    (effect) =>
      effect.ownerId === projectile.ownerId &&
      effect.weaponIndex === projectile.weaponIndex &&
      now - effect.bornAt < Math.min(420, effect.visualTtl * 1000 + 120),
  );
}

function renderLocalProjectileEffects(): SnapshotProjectile[] {
  const now = performance.now();
  const rendered: SnapshotProjectile[] = [];
  for (let index = localProjectileEffects.length - 1; index >= 0; index -= 1) {
    const effect = localProjectileEffects[index];
    const age = (now - effect.bornAt) / 1000;
    if (age > effect.visualTtl) {
      localProjectileEffects.splice(index, 1);
      continue;
    }
    const previousAge = Math.max(0, age - 1 / 120);
    rendered.push({
      id: effect.id,
      ownerId: effect.ownerId,
      x: effect.x + effect.vx * age,
      y: effect.y + effect.vy * age + 0.5 * SIM_GRAVITY * effect.gravityScale * age * age,
      previousX: effect.x + effect.vx * previousAge,
      previousY:
        effect.y +
        effect.vy * previousAge +
        0.5 * SIM_GRAVITY * effect.gravityScale * previousAge * previousAge,
      radius: effect.radius,
      weaponIndex: effect.weaponIndex,
      weaponName: effect.weaponName,
      bulletStyle: effect.bulletStyle,
      color: effect.color,
    });
  }
  return rendered;
}

function interpolatePlayers(): SnapshotPlayer[] {
  if (snapshotHistory.length < 2) {
    return snapshots.players;
  }
  const targetTime = Date.now() - 95;
  const afterIndex = snapshotHistory.findIndex((frame) => frame.receivedAt >= targetTime);
  if (afterIndex <= 0) {
    return snapshots.players;
  }
  const before = snapshotHistory[afterIndex - 1];
  const after = snapshotHistory[afterIndex];
  const t = interpolationAmount(before.receivedAt, after.receivedAt, targetTime);
  return after.players.map((next) => {
    const previous = before.players.find((player) => player.id === next.id);
    if (!previous) {
      return next;
    }
    return {
      ...next,
      x: lerp(previous.x, next.x, t),
      y: lerp(previous.y, next.y, t),
      vx: lerp(previous.vx, next.vx, t),
      vy: lerp(previous.vy, next.vy, t),
      aimX: lerp(previous.aimX, next.aimX, t),
      aimY: lerp(previous.aimY, next.aimY, t),
    };
  });
}

function reconcileLocalPlayer(snapshot: SnapshotPlayer | undefined): void {
  if (!snapshot || !map) {
    return;
  }
  if (!localPredicted) {
    localPredicted = simPlayerFromSnapshot(snapshot);
    return;
  }

  const error = Math.hypot(localPredicted.x - snapshot.x, localPredicted.y - snapshot.y);
  if (error > 95 || snapshot.health <= 0) {
    localPredicted = simPlayerFromSnapshot(snapshot);
    return;
  }

  localPredicted.x += (snapshot.x - localPredicted.x) * 0.18;
  localPredicted.y += (snapshot.y - localPredicted.y) * 0.18;
  localPredicted.vx += (snapshot.vx - localPredicted.vx) * 0.22;
  localPredicted.vy += (snapshot.vy - localPredicted.vy) * 0.22;
  localPredicted.health = snapshot.health;
  localPredicted.jetFuel = snapshot.jetFuel;
  localPredicted.onGround = snapshot.onGround;
  localPredicted.weaponIndex = snapshot.weaponIndex;
  localPredicted.ammoByWeapon[snapshot.weaponIndex] = snapshot.ammoInClip;
  const weapon = weapons[snapshot.weaponIndex];
  if (snapshot.reloading && weapon) {
    localPredicted.reloadDuration = reloadSeconds(weapon);
    localPredicted.reloadTimer = localPredicted.reloadDuration * (1 - snapshot.reloadProgress);
    localPredicted.reloadWeaponIndex = snapshot.weaponIndex;
    localPredicted.reloadAmmo = weapon.ammo;
  } else if (!snapshot.reloading && localPredicted.reloadTimer > 0) {
    localPredicted.reloadTimer = 0;
    localPredicted.reloadDuration = 0;
    localPredicted.reloadWeaponIndex = undefined;
    localPredicted.reloadAmmo = 0;
  }
}

function predictLocalPlayer(dt: number): void {
  if (!localPredicted || !map) {
    return;
  }
  localPredicted.input = { ...input };
  localPredicted.weaponIndex = selectedWeaponIndex;
  stepPlayer(localPredicted, map, dt);
}

function predictLocalFire(): void {
  if (!localPredicted || !input.fire || weapons.length === 0) {
    return;
  }
  const weapon = weapons[selectedWeaponIndex];
  if (!weapon || localPredicted.health <= 0 || localPredicted.reloadTimer > 0) {
    return;
  }
  if (weapon.fireMode === 2 && localPredicted.wasFiring) {
    return;
  }
  if (localPredicted.fireCooldown > 0) {
    return;
  }

  const ammoInClip = localPredicted.ammoByWeapon[weapon.index] ?? weapon.ammo;
  if (ammoInClip <= 0) {
    startReload(localPredicted, weapon);
    audio.play(reloadSoundForWeapon(weapon), 1);
    recordPredictedLocalEvent("reload", weapon.index);
    return;
  }

  localPredicted.fireCooldown = fireIntervalSeconds(weapon);
  localPredicted.ammoByWeapon[weapon.index] = Math.max(0, ammoInClip - 1);
  if (localPredicted.ammoByWeapon[weapon.index] === 0 && weapon.reloadTimeTicks > 3) {
    startReload(localPredicted, weapon);
    audio.play(reloadSoundForWeapon(weapon), 1);
    recordPredictedLocalEvent("reload", weapon.index);
  }

  audio.play(fireSoundForWeapon(weapon), 1);
  const player = localPredictedRenderPlayer();
  addMuzzleFlashForPlayer(player, weapon.bulletStyle, player.x, player.y, weapon.name);
  addShellForPlayer(player, weapon.bulletStyle, player.x, player.y, weapon.name);
  spawnLocalProjectileEffects(weapon);
  recordPredictedLocalEvent("fire", weapon.index);
}

function spawnLocalProjectileEffects(weapon: WeaponDefinition): void {
  if (!localPredicted) {
    return;
  }
  const visualPlayer: SimPlayer = {
    ...localPredicted,
    input: { ...input },
    fireCooldown: 0,
    reloadTimer: 0,
    ammoByWeapon: { ...localPredicted.ammoByWeapon, [weapon.index]: 1 },
  };
  const projectiles = spawnProjectile(nextLocalProjectileId, visualPlayer, weapon);
  nextLocalProjectileId -= Math.max(1, projectiles.length);
  for (const projectile of projectiles) {
    localProjectileEffects.push({
      ...projectile,
      bornAt: performance.now(),
      visualTtl: localProjectileVisualTtl(projectile),
    });
  }
  while (localProjectileEffects.length > 64) {
    localProjectileEffects.shift();
  }
}

function localProjectileVisualTtl(projectile: SimProjectile): number {
  switch (projectile.bulletStyle) {
    case 2:
    case 4:
    case 12:
      return 0.34;
    case 3:
      return 0.12;
    default:
      return 0.18;
  }
}

function localPredictedRenderPlayer(): EffectPlayer {
  const localSnapshot = snapshots.players.find((player) => player.id === localId);
  return {
    id: localId ?? localPredicted?.id ?? "",
    x: localPredicted?.x ?? localSnapshot?.x ?? camera.x,
    y: localPredicted?.y ?? localSnapshot?.y ?? camera.y,
    aimX: input.aimX,
    aimY: input.aimY,
  };
}

function recordPredictedLocalEvent(
  kind: "fire" | "reload" | "weaponSwitch",
  weaponIndex: number | undefined,
): void {
  predictedLocalEvents.push({ kind, weaponIndex, createdAt: Date.now() });
  while (predictedLocalEvents.length > 24) {
    predictedLocalEvents.shift();
  }
}

function consumePredictedLocalEvent(event: ServerGameEvent): boolean {
  if (
    event.playerId !== localId ||
    (event.kind !== "fire" && event.kind !== "reload" && event.kind !== "weaponSwitch")
  ) {
    return false;
  }
  const now = Date.now();
  const index = predictedLocalEvents.findIndex(
    (predicted) =>
      predicted.kind === event.kind &&
      (event.weaponIndex === undefined || predicted.weaponIndex === event.weaponIndex) &&
      now - predicted.createdAt < 320,
  );
  if (index === -1) {
    return false;
  }
  predictedLocalEvents.splice(index, 1);
  return true;
}

function simPlayerFromSnapshot(snapshot: SnapshotPlayer): SimPlayer {
  const weapon = weapons[snapshot.weaponIndex];
  const reloadDuration = snapshot.reloading && weapon ? reloadSeconds(weapon) : 0;
  return {
    id: snapshot.id,
    name: snapshot.name,
    color: snapshot.color,
    x: snapshot.x,
    y: snapshot.y,
    vx: snapshot.vx,
    vy: snapshot.vy,
    radius: 14,
    health: snapshot.health,
    jetFuel: snapshot.jetFuel,
    onGround: snapshot.onGround,
    groundNormalX: 0,
    groundNormalY: -1,
    groundPolyType: 0,
    jumpSustainTimer: 0,
    jumpDirection: 0,
    wasJumping: input.jump,
    wasFiring: input.fire,
    fireCooldown: 0,
    weaponIndex: snapshot.weaponIndex,
    ammoByWeapon: { [snapshot.weaponIndex]: snapshot.ammoInClip },
    reloadTimer: snapshot.reloading ? reloadDuration * (1 - snapshot.reloadProgress) : 0,
    reloadDuration,
    reloadWeaponIndex: snapshot.reloading ? snapshot.weaponIndex : undefined,
    reloadAmmo: snapshot.reloading && weapon ? weapon.ammo : 0,
    kills: snapshot.kills,
    deaths: snapshot.deaths,
    input: { ...input },
  };
}

function snapshotFromLocalPlayer(
  player: SimPlayer,
  fallback: SnapshotPlayer | undefined,
): SnapshotPlayer {
  const weapon = weapons[player.weaponIndex];
  const predictedAmmo =
    weapon === undefined
      ? fallback?.ammoInClip ?? 0
      : player.ammoByWeapon[weapon.index] ?? fallback?.ammoInClip ?? weapon.ammo;
  return {
    id: player.id,
    name: fallback?.name ?? player.name,
    color: player.color,
    x: player.x,
    y: player.y,
    vx: player.vx,
    vy: player.vy,
    aimX: input.aimX,
    aimY: input.aimY,
    health: fallback?.health ?? player.health,
    jetFuel: player.jetFuel,
    onGround: player.onGround,
    jetting: input.jet && player.jetFuel > 0,
    inputSeq: input.seq,
    weaponIndex: player.weaponIndex,
    weaponName: weapon?.name ?? fallback?.weaponName ?? "Weapon",
    ammoInClip: predictedAmmo,
    reloading: player.reloadTimer > 0 || (fallback?.reloading ?? false),
    reloadProgress:
      player.reloadTimer > 0 ? reloadProgressForPlayer(player) : fallback?.reloadProgress ?? 0,
    kills: fallback?.kills ?? player.kills,
    deaths: fallback?.deaths ?? player.deaths,
  };
}

function selectWeapon(index: number): void {
  if (index < 0 || index >= weapons.length) {
    return;
  }
  const previousWeaponIndex = selectedWeaponIndex;
  selectedWeaponIndex = index;
  input.weaponIndex = index;
  weaponSelect.value = String(index);
  if (localPredicted) {
    localPredicted.weaponIndex = index;
    localPredicted.fireCooldown = Math.max(localPredicted.fireCooldown, 0.08);
    localPredicted.reloadTimer = 0;
  }
  if (previousWeaponIndex !== index) {
    audio.play("changeweapon.wav", 1);
    recordPredictedLocalEvent("weaponSwitch", index);
  }
}

function weaponIndexFromKey(code: string): number | undefined {
  if (!/^Digit[0-9]$/.test(code)) {
    return undefined;
  }
  const digit = Number(code.slice("Digit".length));
  return digit === 0 ? 9 : digit - 1;
}

function drawGostek(player: SnapshotPlayer, aimAngle: number, facing: number): void {
  const damaged = player.health < 38;
  const basePath = damaged ? "/assets/shared/gostek-gfx/ranny" : "/assets/shared/gostek-gfx";
  const torso = drawableFor(`${basePath}/klata.png`);
  const head = drawableFor(`${basePath}/morda.png`) ?? drawableFor("/assets/shared/gostek-gfx/morda.png");
  const arm = drawableFor(`${basePath}/ramie.png`) ?? drawableFor("/assets/shared/gostek-gfx/ramie.png");
  const forearm = drawableFor(`${basePath}/reka.png`) ?? drawableFor("/assets/shared/gostek-gfx/reka.png");
  const thigh = drawableFor(`${basePath}/udo.png`) ?? drawableFor("/assets/shared/gostek-gfx/udo.png");
  const leg = drawableFor(`${basePath}/noga.png`) ?? drawableFor("/assets/shared/gostek-gfx/noga.png");
  const foot = drawableFor("/assets/shared/gostek-gfx/stopa.png");
  const pose = gostekPose(player, aimAngle, facing);

  context.save();
  context.scale(GOSTEK_RENDER_SCALE, GOSTEK_RENDER_SCALE);
  context.translate(0, GOSTEK_RENDER_ORIGIN_Y);
  context.globalAlpha = 0.96;
  drawLimb(thigh, -4, 7, pose.leftThigh, GOSTEK_PART_SCALE);
  drawLimb(leg, -5, 15, pose.leftLeg, GOSTEK_PART_SCALE);
  drawLimb(foot, -5, 22, pose.leftFoot, GOSTEK_PART_SCALE);
  drawLimb(thigh, 4, 8, pose.rightThigh, GOSTEK_PART_SCALE);
  drawLimb(leg, 5, 16, pose.rightLeg, GOSTEK_PART_SCALE);
  drawLimb(foot, 5, 23, pose.rightFoot, GOSTEK_PART_SCALE);

  tintUnderlay(player.color, -7, -9, 14, 20);
  drawCentered(torso, 0, -2, GOSTEK_PART_SCALE, pose.torso);
  drawCentered(head, 0, -18, GOSTEK_PART_SCALE, pose.head);

  drawLimb(arm, 4, -6, pose.frontArm, GOSTEK_PART_SCALE);
  drawLimb(forearm, 10, -5, pose.frontForearm, GOSTEK_PART_SCALE);
  drawLimb(arm, -3, -5, pose.backArm, GOSTEK_PART_SCALE);
  context.restore();
}

function gostekPose(player: SnapshotPlayer, aimAngle: number, facing: number): GostekPose {
  const localVx = player.vx * facing;
  const runAmount = player.onGround ? clamp(Math.abs(localVx) / 260, 0, 1) : 0;
  const cycle = Math.sin(Date.now() / 64 + player.x * 0.03) * runAmount;
  const runDirection = localVx >= 0 ? 1 : -1;
  const airborne = !player.onGround;
  const fly = airborne ? clamp(player.vy / 650, -1, 1) : 0;
  const torso = clamp(localVx / 650, -0.18, 0.18) + (airborne ? fly * 0.12 : 0);
  const pose: GostekPose = {
    leftThigh: -0.2 + cycle * 0.7 * runDirection,
    leftLeg: 0.16 - cycle * 0.5 * runDirection,
    leftFoot: 0.04 + cycle * 0.25 * runDirection,
    rightThigh: 0.2 - cycle * 0.7 * runDirection,
    rightLeg: -0.16 + cycle * 0.5 * runDirection,
    rightFoot: 0.04 - cycle * 0.25 * runDirection,
    torso,
    head: torso * -0.35,
    frontArm: aimAngle * 0.45 + torso * 0.2,
    frontForearm: aimAngle + torso * 0.25,
    backArm: -0.45 + aimAngle * 0.25 - torso * 0.25,
  };

  if (airborne) {
    const tuck = player.jetting ? -0.25 : clamp(-fly, -0.2, 0.45);
    pose.leftThigh = -0.42 + tuck;
    pose.leftLeg = 0.55 + fly * 0.22;
    pose.leftFoot = 0.18 + fly * 0.12;
    pose.rightThigh = 0.38 - tuck * 0.25;
    pose.rightLeg = -0.08 + fly * 0.28;
    pose.rightFoot = -0.05 + fly * 0.1;
    if (player.jetting) {
      pose.leftThigh += 0.45;
      pose.rightThigh += 0.38;
      pose.leftLeg -= 0.25;
      pose.rightLeg -= 0.18;
    }
  }

  return pose;
}

function drawHeldWeapon(player: SnapshotPlayer, aimAngle: number): void {
  const sprite = weaponSprite(player.weaponName);
  const geometry = weaponGeometry(player.weaponName);
  context.save();
  context.translate(HELD_WEAPON_ANCHOR.x, HELD_WEAPON_ANCHOR.y);
  context.rotate(aimAngle);
  if (sprite) {
    context.drawImage(
      sprite,
      -geometry.width * geometry.anchorX,
      -geometry.height * geometry.anchorY,
      geometry.width,
      geometry.height,
    );
  } else {
    context.strokeStyle = "#2c2925";
    context.lineWidth = 5 / camera.zoom;
    context.beginPath();
    context.moveTo(0, 0);
    context.lineTo(geometry.width, 0);
    context.stroke();
  }
  context.restore();
}

function drawJetFlames(player: SnapshotPlayer): void {
  const flame = drawableFor("/assets/shared/sparks-gfx/jetfire.png") ??
    drawableFor("/assets/shared/sparks-gfx/plomyk.png");
  if (!flame) {
    return;
  }
  const thrust = clamp(0.72 + Math.abs(player.vy) / 900, 0.72, 1.18);
  const pulse = Math.sin(Date.now() / 42) * 0.12;
  const nozzles = [
    { x: -6, y: 0, phase: 0 },
    { x: 6, y: 1, phase: 1.7 },
  ];

  context.save();
  context.globalCompositeOperation = "lighter";
  for (const nozzle of nozzles) {
    const scale = (0.56 + pulse + Math.sin(Date.now() / 55 + nozzle.phase) * 0.08) * thrust;
    const width = drawableWidth(flame) * scale;
    const height = drawableHeight(flame) * scale * 1.15;
    context.save();
    context.translate(nozzle.x, nozzle.y);
    context.rotate(Math.sin(Date.now() / 68 + nozzle.phase) * 0.22);
    context.globalAlpha = 0.78;
    context.drawImage(flame, -width / 2, -height * 0.12, width, height);
    context.restore();
  }
  context.restore();
}

function emitJetTrail(player: SnapshotPlayer, facing: number): void {
  const now = performance.now();
  const key = player.id;
  const last = lastJetTrailByPlayer.get(key) ?? 0;
  if (now - last < 35) {
    return;
  }
  lastJetTrailByPlayer.set(key, now);
  for (const localX of [-6, 6]) {
    jetTrailEffects.push({
      x: player.x + localX * facing + (Math.random() - 0.5) * 2,
      y: player.y + 3 + Math.random() * 3,
      vx: -player.vx * 0.12 + (Math.random() - 0.5) * 18,
      vy: 34 + Math.random() * 34,
      bornAt: now,
      duration: 360 + Math.random() * 180,
      scale: 0.25 + Math.random() * 0.14,
      flame: Math.random() < 0.45,
    });
  }
  while (jetTrailEffects.length > 180) {
    jetTrailEffects.shift();
  }
}

function drawJetTrails(viewBounds: Bounds): void {
  const now = performance.now();
  for (let index = jetTrailEffects.length - 1; index >= 0; index -= 1) {
    const effect = jetTrailEffects[index];
    const age = (now - effect.bornAt) / 1000;
    const t = (now - effect.bornAt) / effect.duration;
    if (t >= 1) {
      jetTrailEffects.splice(index, 1);
      continue;
    }
    const x = effect.x + effect.vx * age;
    const y = effect.y + effect.vy * age;
    if (!pointInBounds(x, y, viewBounds, 64)) {
      continue;
    }
    const sprite =
      drawableFor(effect.flame ? "/assets/shared/sparks-gfx/jetfire.png" : "/assets/shared/sparks-gfx/smoke.png") ??
      drawableFor("/assets/shared/sparks-gfx/plomyk.png");
    context.save();
    context.translate(x, y);
    context.rotate(age * 2.2);
    context.globalAlpha = (1 - t) * (effect.flame ? 0.52 : 0.28);
    if (effect.flame) {
      context.globalCompositeOperation = "lighter";
    }
    if (sprite) {
      const width = drawableWidth(sprite) * effect.scale * (1 + t * 1.7);
      const height = drawableHeight(sprite) * effect.scale * (1 + t * 1.7);
      context.drawImage(sprite, -width / 2, -height / 2, width, height);
    } else {
      context.fillStyle = effect.flame ? "#ff9b3f" : "#d8d8d8";
      context.beginPath();
      context.arc(0, 0, 5 * effect.scale * (1 + t), 0, Math.PI * 2);
      context.fill();
    }
    context.restore();
  }
}

function drawLimb(
  sprite: CanvasImageSource | undefined,
  x: number,
  y: number,
  rotation: number,
  scaleX: number,
  scaleY = scaleX,
): void {
  if (!sprite) {
    return;
  }
  context.save();
  context.translate(x, y);
  context.rotate(rotation);
  const width = drawableWidth(sprite) * scaleX;
  const height = drawableHeight(sprite) * scaleY;
  context.drawImage(sprite, -width / 2, -height / 2, width, height);
  context.restore();
}

function drawCentered(
  sprite: CanvasImageSource | undefined,
  x: number,
  y: number,
  scaleX: number,
  rotation: number,
  scaleY = scaleX,
): void {
  if (!sprite) {
    return;
  }
  context.save();
  context.translate(x, y);
  context.rotate(rotation);
  const width = drawableWidth(sprite) * scaleX;
  const height = drawableHeight(sprite) * scaleY;
  context.drawImage(sprite, -width / 2, -height / 2, width, height);
  context.restore();
}

function tintUnderlay(color: string, x: number, y: number, width: number, height: number): void {
  context.save();
  context.globalAlpha = 0.34;
  context.fillStyle = color;
  context.beginPath();
  context.roundRect(x, y, width, height, 5);
  context.fill();
  context.restore();
}

function runCycle(player: SnapshotPlayer): number {
  if (!player.onGround || Math.abs(player.vx) < 30) {
    return 0;
  }
  return Math.sin(Date.now() / 70) * 0.28;
}

function weaponSprite(name: string): CanvasImageSource | undefined {
  const file = weaponSpriteFile(name);
  return file ? drawableFor(`/assets/shared/weapons-gfx/${file}`) : undefined;
}

function weaponSpriteFile(name: string): string | undefined {
  switch (name) {
    case "Desert Eagles":
      return "deserteagle.png";
    case "HK MP5":
      return "mp5.png";
    case "Ak-74":
      return "ak74.png";
    case "Steyr AUG":
      return "steyraug.png";
    case "Spas-12":
      return "spas12.png";
    case "Ruger 77":
      return "ruger77.png";
    case "M79":
      return "m79.png";
    case "Barret M82A1":
      return "barretm82.png";
    case "FN Minimi":
      return "m249.png";
    case "XM214 Minigun":
      return "minigun.png";
    case "USSOCOM":
      return "colt1911.png";
    case "Combat Knife":
      return "knife.png";
    case "Chainsaw":
      return "chainsaw.png";
    case "M72 LAW":
      return "law.png";
    case "Grenade":
      return "frag-grenade.png";
    case "Flamer":
      return "flamer.png";
    case "Rambo Bow":
    case "Flamed Arrows":
      return "bow.png";
    default:
      return undefined;
  }
}

function weaponFireSpriteFile(name: string): string | undefined {
  switch (name) {
    case "Desert Eagles":
      return "eagles-fire.png";
    case "HK MP5":
      return "mp5-fire.png";
    case "Ak-74":
      return "ak74-fire.png";
    case "Steyr AUG":
      return "steyraug-fire.png";
    case "Spas-12":
      return "spas12-fire.png";
    case "Ruger 77":
      return "ruger77-fire.png";
    case "M79":
      return "m79-fire.png";
    case "Barret M82A1":
      return "barret-fire.png";
    case "FN Minimi":
      return "m249-fire.png";
    case "XM214 Minigun":
      return "minigun-fire.png";
    case "USSOCOM":
      return "colt1911-fire.png";
    case "Chainsaw":
      return "chainsaw-fire.png";
    case "M72 LAW":
      return "law-fire.png";
    case "Flamer":
      return "flamer-fire.png";
    case "Rambo Bow":
    case "Flamed Arrows":
      return "bow-fire.png";
    default:
      return undefined;
  }
}

function weaponFireScale(name: string): number {
  switch (name) {
    case "Barret M82A1":
    case "M72 LAW":
      return 0.34;
    case "XM214 Minigun":
      return 0.3;
    case "Desert Eagles":
    case "HK MP5":
      return 0.46;
    default:
      return 0.38;
  }
}

function projectileSprite(projectile: SnapshotProjectile): CanvasImageSource | undefined {
  const file = projectileSpriteFile(projectile);
  return drawableFor(`/assets/shared/weapons-gfx/${file}`);
}

function projectileSpriteFile(projectile: SnapshotProjectile): string {
  if (projectile.bulletStyle === 1) {
    return plainBulletSpriteFile(projectile.weaponName);
  }
  switch (projectile.bulletStyle) {
    case 2:
      return "frag-grenade.png";
    case 3:
      return "spas12-bullet.png";
    case 4:
      return "m79-bullet.png";
    case 5:
      return "flamer-fire.png";
    case 7:
    case 8:
      return "arrow.png";
    case 12:
      return "missile.png";
    default:
      return "bullet.png";
  }
}

function plainBulletSpriteFile(weaponName: string): string {
  switch (weaponName) {
    case "Desert Eagles":
      return "eagles-bullet.png";
    case "HK MP5":
      return "mp5-bullet.png";
    case "Ak-74":
      return "ak74-bullet.png";
    case "Steyr AUG":
      return "steyraug-bullet.png";
    case "Ruger 77":
      return "ruger77-bullet.png";
    case "Barret M82A1":
      return "barretm82-bullet.png";
    case "FN Minimi":
      return "m249-bullet.png";
    case "XM214 Minigun":
      return "minigun-bullet.png";
    case "USSOCOM":
      return "colt-bullet.png";
    default:
      return "bullet.png";
  }
}

function addMuzzleFlash(event: ServerGameEvent): void {
  const player = snapshots.players.find((candidate) => candidate.id === event.playerId);
  addMuzzleFlashForPlayer(player, event.bulletStyle ?? 1, event.x, event.y, event.weaponName);
}

function addMuzzleFlashForPlayer(
  player: EffectPlayer | undefined,
  bulletStyle: number,
  fallbackX = player?.x ?? camera.x,
  fallbackY = player?.y ?? camera.y,
  weaponName?: string,
): void {
  const direction = player
    ? normalize({ x: player.aimX - player.x, y: player.aimY - player.y })
    : { x: 1, y: 0 };
  const origin = player
    ? fireOriginForEffectPlayer(player, weaponName)
    : { x: fallbackX, y: fallbackY };
  const fireSprite = weaponName === undefined ? undefined : weaponFireSpriteFile(weaponName);
  if (fireSprite) {
    addVisualEffect({
      kind: "weaponFire",
      x: origin.x,
      y: origin.y,
      bornAt: Date.now(),
      duration: bulletStyle === 5 ? 180 : 80,
      angle: Math.atan2(direction.y, direction.x),
      spritePath: `/assets/shared/weapons-gfx/${fireSprite}`,
      scale: weaponFireScale(weaponName ?? ""),
    });
    return;
  }
  addVisualEffect({
    kind: bulletStyle === 5 ? "flame" : "muzzle",
    x: origin.x,
    y: origin.y,
    bornAt: Date.now(),
    duration: 120,
    angle: Math.atan2(direction.y, direction.x),
  });
}

function addShell(event: ServerGameEvent): void {
  const player = snapshots.players.find((candidate) => candidate.id === event.playerId);
  addShellForPlayer(player, event.bulletStyle ?? 1, event.x, event.y, event.weaponName);
}

function addShellForPlayer(
  player: EffectPlayer | undefined,
  bulletStyle: number,
  fallbackX = player?.x ?? camera.x,
  fallbackY = player?.y ?? camera.y,
  weaponName?: string,
): void {
  if (!player || bulletStyle === 4 || bulletStyle === 12 || bulletStyle === 6) {
    return;
  }
  const shellPath = shellSpritePath(weaponName, bulletStyle);
  const origin = fireOriginForEffectPlayer(player, weaponName);
  pushShell(player, origin.x, origin.y, shellPath, 1);
  if (weaponName === "Desert Eagles") {
    pushShell(
      player,
      origin.x - Math.sign(player.aimX - player.x || 1) * 5,
      origin.y - 1,
      shellPath,
      0.85,
    );
  }
}

function fireOriginForEffectPlayer(player: EffectPlayer, weaponName: string | undefined): Vec2 {
  return fireOriginForPlayer(
    {
      x: player.x,
      y: player.y,
      input: { aimX: player.aimX, aimY: player.aimY },
    },
    weaponName,
  );
}

function pushShell(
  player: EffectPlayer,
  x: number,
  y: number,
  spritePath: string,
  velocityScale: number,
): void {
  shellEffects.push({
    x,
    y: y - 6,
    vx: -Math.sign(player.aimX - player.x || 1) * (45 + Math.random() * 45) * velocityScale,
    vy: (-110 - Math.random() * 45) * velocityScale,
    bornAt: Date.now(),
    duration: 900,
    spritePath,
  });
}

function shellSpritePath(weaponName: string | undefined, bulletStyle: number): string {
  if (bulletStyle === 3) {
    return "/assets/shared/weapons-gfx/spas12-shell.png";
  }
  switch (weaponName) {
    case "Desert Eagles":
      return "/assets/shared/weapons-gfx/eagles-shell.png";
    case "HK MP5":
      return "/assets/shared/weapons-gfx/mp5-shell.png";
    case "Ak-74":
      return "/assets/shared/weapons-gfx/ak74-shell.png";
    case "Steyr AUG":
      return "/assets/shared/weapons-gfx/steyraug-shell.png";
    case "Ruger 77":
      return "/assets/shared/weapons-gfx/ruger77-shell.png";
    case "Barret M82A1":
      return "/assets/shared/weapons-gfx/barretm82-shell.png";
    case "FN Minimi":
      return "/assets/shared/weapons-gfx/m249-shell.png";
    case "XM214 Minigun":
      return "/assets/shared/weapons-gfx/minigun-shell.png";
    case "USSOCOM":
      return "/assets/shared/weapons-gfx/colt-shell.png";
    default:
      return "/assets/shared/weapons-gfx/shell.png";
  }
}

function drawShells(viewBounds: Bounds): void {
  const now = Date.now();
  for (let index = shellEffects.length - 1; index >= 0; index -= 1) {
    const shell = shellEffects[index];
    const age = (now - shell.bornAt) / 1000;
    if (age * 1000 > shell.duration) {
      shellEffects.splice(index, 1);
      continue;
    }
    const sprite = drawableFor(shell.spritePath);
    if (!sprite) {
      continue;
    }
    const x = shell.x + shell.vx * age;
    const y = shell.y + shell.vy * age + 260 * age * age;
    if (!pointInBounds(x, y, viewBounds, 32)) {
      continue;
    }
    context.save();
    context.translate(x, y);
    context.rotate(age * 13);
    context.globalAlpha = 1 - age * 1000 / shell.duration;
    context.drawImage(sprite, -4, -3, 8, 6);
    context.restore();
  }
}

function drawVisualEffects(viewBounds: Bounds): void {
  const now = Date.now();
  for (let index = visualEffects.length - 1; index >= 0; index -= 1) {
    const effect = visualEffects[index];
    const elapsed = now - effect.bornAt;
    const t = elapsed / effect.duration;
    if (t >= 1) {
      visualEffects.splice(index, 1);
      continue;
    }
    if (!pointInBounds(effect.x, effect.y, viewBounds, 160)) {
      continue;
    }
    switch (effect.kind) {
      case "explosion":
        drawExplosionEffect(effect, t);
        break;
      case "blood":
        drawSpriteEffect(effect, "/assets/shared/sparks-gfx/blood.png", 0.85 + t * 0.35, 1 - t);
        break;
      case "spawn":
        drawSpriteEffect(effect, "/assets/shared/sparks-gfx/spawnspark.png", 0.55 + t * 0.4, 1 - t * 0.2);
        break;
      case "flame":
        drawSpriteEffect(effect, "/assets/shared/sparks-gfx/plomyk.png", 0.55 + t * 0.25, 1 - t);
        break;
      case "muzzle":
        drawSpriteEffect(effect, "/assets/shared/sparks-gfx/odprysk.png", 0.38 + t * 0.16, 1 - t);
        break;
      case "weaponFire":
        if (effect.spritePath) {
          drawSpriteEffect(effect, effect.spritePath, effect.scale ?? 0.42, 1 - t);
        }
        break;
    }
  }
}

function drawExplosionEffect(effect: VisualEffect, t: number): void {
  drawSpriteEffect(effect, explosionFrame(t), 0.34 + t * 0.32, 1 - t * 0.25);
  const smoke = drawableFor("/assets/shared/sparks-gfx/explosion/smoke5.png") ??
    drawableFor("/assets/shared/sparks-gfx/bigsmoke.png");
  context.save();
  context.translate(effect.x, effect.y);
  context.globalAlpha = Math.max(0, 0.38 - t * 0.32);
  context.strokeStyle = `rgba(255, 238, 185, ${0.65 - t * 0.5})`;
  context.lineWidth = (2.5 + t * 2.5) / camera.zoom;
  context.beginPath();
  context.arc(0, 0, 14 + t * 54, 0, Math.PI * 2);
  context.stroke();
  if (smoke) {
    const size = drawableWidth(smoke) * (0.25 + t * 0.7);
    context.globalAlpha = Math.max(0, 0.34 - t * 0.22);
    context.drawImage(smoke, -size / 2, -size / 2, size, size);
  }
  context.restore();
}

function drawSpriteEffect(
  effect: VisualEffect,
  path: string,
  scale: number,
  alpha: number,
): void {
  const sprite = drawableFor(path);
  if (!sprite) {
    return;
  }
  context.save();
  context.translate(effect.x, effect.y);
  context.rotate(effect.angle ?? 0);
  context.globalAlpha = alpha;
  const width = drawableWidth(sprite) * scale;
  const height = drawableHeight(sprite) * scale;
  context.drawImage(sprite, -width / 2, -height / 2, width, height);
  context.restore();
}

function explosionFrame(t: number): string {
  const frame = clamp(Math.floor(t * 16) + 1, 1, 16);
  return EXPLOSION_FRAME_PATHS[frame - 1] ?? EXPLOSION_FRAME_PATHS[0];
}

function soundForDistance(file: string, x: number, y: number): string {
  const distanceFactor = Math.hypot(x - camera.x, y - camera.y) / SOUND_MAXDIST;
  if (distanceFactor <= 0.5) {
    return file;
  }
  if (file === "m79-explosion.wav") {
    return "dist-m79.wav";
  }
  if (
    file === "grenade-explosion.wav" ||
    file === "clustergrenade.wav" ||
    file === "cluster-explosion.wav"
  ) {
    return "dist-grenade.wav";
  }
  if (isGunFireSound(file)) {
    return `dist-gun${Math.floor(Math.random() * 4) + 1}.wav`;
  }
  return file;
}

function isGunFireSound(file: string): boolean {
  switch (file) {
    case "ak74-fire.wav":
    case "m249-fire.wav":
    case "ruger77-fire.wav":
    case "spas12-fire.wav":
    case "deserteagle-fire.wav":
    case "steyraug-fire.wav":
    case "barretm82-fire.wav":
    case "minigun-fire.wav":
    case "colt1911-fire.wav":
      return true;
    default:
      return false;
  }
}

function spatialVolume(x: number, y: number): number {
  const distance = Math.hypot(x - camera.x, y - camera.y);
  return clamp(1 - distance / SOUND_MAXDIST, 0, 1);
}

async function preloadRenderAssets(): Promise<void> {
  await Promise.allSettled(PRELOADED_DRAWABLE_PATHS.map((path) => preloadDrawable(path)));
}

function preloadDrawable(path: string, colorKey = false): Promise<void> {
  const asset = imageAssetFor(path);
  if (!asset) {
    return Promise.resolve();
  }

  const finish = (): void => {
    if (colorKey && !asset.keyed && asset.image.naturalWidth > 0) {
      asset.keyed = createColorKeyedCanvas(asset.image);
    }
  };

  if (asset.image.complete) {
    finish();
    return Promise.resolve();
  }

  if (typeof asset.image.decode === "function") {
    return asset.image.decode().then(finish).catch(() => undefined);
  }

  return new Promise((resolve) => {
    const done = (): void => {
      finish();
      resolve();
    };
    asset.image.addEventListener("load", done, { once: true });
    asset.image.addEventListener("error", () => resolve(), { once: true });
    if (asset.image.complete) {
      done();
    }
  });
}

function drawableFor(path: string, colorKey = false): CanvasImageSource | undefined {
  const asset = imageAssetFor(path);
  if (!asset?.image.complete || asset.image.naturalWidth === 0) {
    return undefined;
  }
  if (!colorKey) {
    return asset.image;
  }
  if (!asset.keyed) {
    asset.keyed = createColorKeyedCanvas(asset.image);
  }
  return asset.keyed;
}

function imageAssetFor(path: string): ImageAsset | undefined {
  if (imageCache.has(path)) {
    return imageCache.get(path);
  }
  const image = new Image();
  image.decoding = "async";
  image.src = path;
  const asset: ImageAsset = { image };
  image.onload = () => invalidateStaticMapLayers();
  image.onerror = () => imageCache.set(path, undefined);
  imageCache.set(path, asset);
  return asset;
}

function createColorKeyedCanvas(image: HTMLImageElement): HTMLCanvasElement {
  const keyed = document.createElement("canvas");
  keyed.width = image.naturalWidth;
  keyed.height = image.naturalHeight;
  const keyedContext = keyed.getContext("2d", { willReadFrequently: true });
  if (!keyedContext) {
    return keyed;
  }
  keyedContext.drawImage(image, 0, 0);
  const pixels = keyedContext.getImageData(0, 0, keyed.width, keyed.height);
  for (let i = 0; i < pixels.data.length; i += 4) {
    const r = pixels.data[i];
    const g = pixels.data[i + 1];
    const b = pixels.data[i + 2];
    const isGreenKey = r < 16 && g > 235 && b < 16;
    const isMagentaKey = r > 235 && g < 16 && b > 235;
    if (isGreenKey || isMagentaKey) {
      pixels.data[i + 3] = 0;
    }
  }
  keyedContext.putImageData(pixels, 0, 0);
  return keyed;
}

function patternFor(drawable: HTMLImageElement | HTMLCanvasElement): CanvasPattern | undefined {
  const path = drawable instanceof HTMLImageElement ? drawable.src : "canvas";
  const cacheKey = `pattern:${path}`;
  const cached = imageCache.get(cacheKey);
  if (cached?.pattern) {
    return cached.pattern;
  }
  const pattern = context.createPattern(drawable, "repeat") ?? undefined;
  imageCache.set(cacheKey, { image: new Image(), pattern });
  return pattern;
}

function setPatternUvTransform(
  pattern: CanvasPattern,
  drawable: HTMLImageElement | HTMLCanvasElement,
  polygon: PmsPolygon,
): boolean {
  if (!("setTransform" in pattern)) {
    return false;
  }

  const textureWidth = drawableWidth(drawable);
  const textureHeight = drawableHeight(drawable);
  const [a, b, c] = polygon.vertices;
  const u0 = a.tu * textureWidth;
  const v0 = a.tv * textureHeight;
  const u1 = b.tu * textureWidth;
  const v1 = b.tv * textureHeight;
  const u2 = c.tu * textureWidth;
  const v2 = c.tv * textureHeight;
  const denominator = u0 * (v1 - v2) + u1 * (v2 - v0) + u2 * (v0 - v1);

  if (Math.abs(denominator) < 0.0001) {
    return false;
  }

  const m11 = (a.x * (v1 - v2) + b.x * (v2 - v0) + c.x * (v0 - v1)) / denominator;
  const m21 = (a.x * (u2 - u1) + b.x * (u0 - u2) + c.x * (u1 - u0)) / denominator;
  const dx =
    (a.x * (u1 * v2 - u2 * v1) +
      b.x * (u2 * v0 - u0 * v2) +
      c.x * (u0 * v1 - u1 * v0)) /
    denominator;
  const m12 = (a.y * (v1 - v2) + b.y * (v2 - v0) + c.y * (v0 - v1)) / denominator;
  const m22 = (a.y * (u2 - u1) + b.y * (u0 - u2) + c.y * (u1 - u0)) / denominator;
  const dy =
    (a.y * (u1 * v2 - u2 * v1) +
      b.y * (u2 * v0 - u0 * v2) +
      c.y * (u0 * v1 - u1 * v0)) /
    denominator;

  pattern.setTransform(new DOMMatrix([m11, m12, m21, m22, dx, dy]));
  return true;
}

function drawableWidth(drawable: CanvasImageSource): number {
  return drawable instanceof HTMLImageElement
    ? drawable.naturalWidth
    : (drawable as HTMLCanvasElement).width;
}

function drawableHeight(drawable: CanvasImageSource): number {
  return drawable instanceof HTMLImageElement
    ? drawable.naturalHeight
    : (drawable as HTMLCanvasElement).height;
}

function updateMouseWorld(): void {
  mouse.worldX =
    (mouse.x - projection.offsetX - projection.viewportWidth / 2) / camera.zoom + camera.x;
  mouse.worldY =
    (mouse.y - projection.offsetY - projection.viewportHeight / 2) / camera.zoom + camera.y;
}

function visibleWorldBounds(margin = 0): Bounds {
  const halfWidth = projection.gameWidth / 2 + margin;
  const halfHeight = projection.gameHeight / 2 + margin;
  return {
    minX: camera.x - halfWidth,
    minY: camera.y - halfHeight,
    maxX: camera.x + halfWidth,
    maxY: camera.y + halfHeight,
  };
}

function encodePathSegment(value: string): string {
  return value.split("/").map(encodeURIComponent).join("/");
}

function normalize(vector: Vec2): Vec2 {
  const length = Math.hypot(vector.x, vector.y) || 1;
  return { x: vector.x / length, y: vector.y / length };
}

function pointNearBounds(x: number, y: number, polygon: PmsPolygon, margin: number): boolean {
  return (
    x >= polygon.bounds.minX - margin &&
    x <= polygon.bounds.maxX + margin &&
    y >= polygon.bounds.minY - margin &&
    y <= polygon.bounds.maxY + margin
  );
}

function boundsIntersect(a: Bounds, b: Bounds): boolean {
  return a.minX <= b.maxX && a.maxX >= b.minX && a.minY <= b.maxY && a.maxY >= b.minY;
}

function pointInBounds(x: number, y: number, bounds: Bounds, margin = 0): boolean {
  return (
    x >= bounds.minX - margin &&
    x <= bounds.maxX + margin &&
    y >= bounds.minY - margin &&
    y <= bounds.maxY + margin
  );
}

function pointInTriangle(point: Vec2, polygon: PmsPolygon): boolean {
  const [a, b, c] = polygon.vertices;
  const area = triangleArea(a, b, c);
  const area1 = triangleArea(point, b, c);
  const area2 = triangleArea(a, point, c);
  const area3 = triangleArea(a, b, point);
  return Math.abs(area - (area1 + area2 + area3)) < 0.45;
}

function triangleArea(a: Vec2, b: Vec2, c: Vec2): number {
  return Math.abs((a.x * (b.y - c.y) + b.x * (c.y - a.y) + c.x * (a.y - b.y)) / 2);
}

async function fetchJson<T>(path: string): Promise<T> {
  const response = await fetch(path);
  if (!response.ok) {
    throw new Error(`${path} returned ${response.status}`);
  }
  return (await response.json()) as T;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function finiteOr(value: number, fallback: number): number {
  return Number.isFinite(value) ? value : fallback;
}

function interpolationAmount(before: number, after: number, target: number): number {
  return clamp((target - before) / Math.max(1, after - before), 0, 1);
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

type SnapshotFrame = {
  receivedAt: number;
  players: SnapshotPlayer[];
  projectiles: SnapshotProjectile[];
};

type PredictedLocalEvent = {
  kind: "fire" | "reload" | "weaponSwitch";
  weaponIndex: number | undefined;
  createdAt: number;
};

type EffectPlayer = {
  id?: string;
  x: number;
  y: number;
  aimX: number;
  aimY: number;
};

type GostekPose = {
  leftThigh: number;
  leftLeg: number;
  leftFoot: number;
  rightThigh: number;
  rightLeg: number;
  rightFoot: number;
  torso: number;
  head: number;
  frontArm: number;
  frontForearm: number;
  backArm: number;
};

type MapEdge = {
  x: number;
  y: number;
  length: number;
  angle: number;
  alpha: number;
  level: 0 | 1;
  bounds: Bounds;
};

type StaticMapLayers = {
  bounds: Bounds;
  canvases: [HTMLCanvasElement, HTMLCanvasElement];
  scale: number;
};

type VisualEffect = {
  kind: "muzzle" | "flame" | "blood" | "explosion" | "spawn" | "weaponFire";
  x: number;
  y: number;
  bornAt: number;
  duration: number;
  angle?: number;
  spritePath?: string;
  scale?: number;
};

type ShellEffect = {
  x: number;
  y: number;
  vx: number;
  vy: number;
  bornAt: number;
  duration: number;
  spritePath: string;
};

type LocalProjectileEffect = SimProjectile & {
  bornAt: number;
  visualTtl: number;
};

type JetTrailEffect = {
  x: number;
  y: number;
  vx: number;
  vy: number;
  bornAt: number;
  duration: number;
  scale: number;
  flame: boolean;
};

type ImageAsset = {
  image: HTMLImageElement;
  keyed?: HTMLCanvasElement;
  pattern?: CanvasPattern;
};

class AudioManager {
  private unlocked = false;
  private readonly cache = new Map<string, HTMLAudioElement>();
  private readonly buffers = new Map<string, AudioBuffer>();
  private readonly bufferLoads = new Map<string, Promise<AudioBuffer | undefined>>();
  private lastPlayedAt = new Map<string, number>();
  private context: AudioContext | undefined;

  unlock(): void {
    if (this.unlocked) {
      return;
    }
    this.unlocked = true;
    const context = this.ensureContext();
    void context?.resume().catch(() => undefined);
    this.preload(PRELOADED_SOUND_FILES);
    const silent = new Audio();
    silent.volume = 0;
    void silent.play().catch(() => undefined);
  }

  preload(files: readonly string[]): void {
    for (const file of files) {
      const source = this.sourceFor(file);
      try {
        source.load();
      } catch {
        // Some browsers throw if load is interrupted by a pending source update.
      }
      void this.loadBuffer(file);
    }
  }

  play(file: string, volume = 1): void {
    if (!this.unlocked || volume <= 0) {
      return;
    }

    const now = Date.now();
    const throttleKey = `${file}:${Math.round(volume * 10)}`;
    const last = this.lastPlayedAt.get(throttleKey) ?? 0;
    if (now - last < 28) {
      return;
    }
    this.lastPlayedAt.set(throttleKey, now);

    const playbackRate = 0.96 + Math.random() * 0.08;
    if (this.playBuffered(file, clamp(volume, 0, 1), playbackRate)) {
      return;
    }

    void this.loadBuffer(file);
    const source = this.sourceFor(file);
    const sound = source.cloneNode(true) as HTMLAudioElement;
    sound.volume = clamp(volume, 0, 1);
    sound.playbackRate = playbackRate;
    void sound.play().catch(() => undefined);
  }

  private sourceFor(file: string): HTMLAudioElement {
    const cached = this.cache.get(file);
    if (cached) {
      return cached;
    }
    const source = new Audio(`/assets/shared/sfx/${encodePathSegment(file)}`);
    source.preload = "auto";
    this.cache.set(file, source);
    return source;
  }

  private ensureContext(): AudioContext | undefined {
    if (this.context) {
      return this.context;
    }
    const AudioContextCtor =
      window.AudioContext ??
      (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioContextCtor) {
      return undefined;
    }
    try {
      this.context = new AudioContextCtor();
      return this.context;
    } catch {
      return undefined;
    }
  }

  private loadBuffer(file: string): Promise<AudioBuffer | undefined> {
    const cached = this.buffers.get(file);
    if (cached) {
      return Promise.resolve(cached);
    }
    const pending = this.bufferLoads.get(file);
    if (pending) {
      return pending;
    }
    const context = this.ensureContext();
    if (!context) {
      return Promise.resolve(undefined);
    }

    const load = fetch(`/assets/shared/sfx/${encodePathSegment(file)}`)
      .then((response) => (response.ok ? response.arrayBuffer() : undefined))
      .then((data) => (data ? context.decodeAudioData(data) : undefined))
      .then(
        (buffer) => {
          if (buffer) {
            this.buffers.set(file, buffer);
          }
          this.bufferLoads.delete(file);
          return buffer;
        },
        () => {
          this.bufferLoads.delete(file);
          return undefined;
        },
      );
    this.bufferLoads.set(file, load);
    return load;
  }

  private playBuffered(file: string, volume: number, playbackRate: number): boolean {
    const context = this.ensureContext();
    const buffer = this.buffers.get(file);
    if (!context || !buffer) {
      return false;
    }
    const source = context.createBufferSource();
    const gain = context.createGain();
    source.buffer = buffer;
    source.playbackRate.value = playbackRate;
    gain.gain.value = volume;
    source.connect(gain);
    gain.connect(context.destination);
    source.start();
    return true;
  }
}

class NetClient {
  private socket: WebSocket | undefined;
  private wtWriter: WritableStreamDefaultWriter<Uint8Array> | undefined;
  private readonly encoder = new TextEncoder();
  private readonly decoder = new TextDecoder();

  constructor(
    private readonly onMessage: (message: ServerMessage) => void,
    private readonly onStatus: (status: string) => void,
  ) {}

  async connect(): Promise<void> {
    this.onStatus("connecting");
    if (this.shouldTryWebTransport()) {
      try {
        await this.connectWebTransport();
        this.onStatus("webtransport");
        return;
      } catch (error) {
        console.info("WebTransport unavailable, falling back to WebSocket", error);
      }
    }
    await this.connectWebSocket();
    this.onStatus("websocket");
  }

  send(message: ClientMessage): void {
    const payload = JSON.stringify(message);
    if (this.wtWriter) {
      void this.wtWriter.write(this.encoder.encode(payload));
      return;
    }
    if (this.socket?.readyState === WebSocket.OPEN) {
      this.socket.send(payload);
    }
  }

  private shouldTryWebTransport(): boolean {
    const params = new URLSearchParams(location.search);
    return "WebTransport" in window && (location.protocol === "https:" || params.get("wt") === "1");
  }

  private async connectWebTransport(): Promise<void> {
    const WebTransportCtor = (window as unknown as { WebTransport: typeof WebTransport })
      .WebTransport;
    const protocol = location.protocol === "https:" ? "https:" : "https:";
    const url = `${protocol}//${location.hostname}:4433/wt`;
    const transport = new WebTransportCtor(url);
    await transport.ready;

    this.wtWriter = transport.datagrams.writable.getWriter();
    const reader = transport.datagrams.readable.getReader();
    void (async () => {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) {
          break;
        }
        this.readPacket(this.decoder.decode(value));
      }
    })();
  }

  private async connectWebSocket(): Promise<void> {
    const protocol = location.protocol === "https:" ? "wss:" : "ws:";
    const socket = new WebSocket(`${protocol}//${location.host}/net`);
    await new Promise<void>((resolve, reject) => {
      socket.addEventListener("open", () => resolve(), { once: true });
      socket.addEventListener("error", () => reject(new Error("WebSocket failed")), {
        once: true,
      });
    });
    socket.addEventListener("message", (event) => this.readPacket(String(event.data)));
    socket.addEventListener("close", () => {
      this.onStatus("offline");
      setTimeout(() => {
        if (this.socket === socket) {
          void this.connect();
        }
      }, 900);
    });
    this.socket = socket;
  }

  private readPacket(packet: string): void {
    try {
      this.onMessage(JSON.parse(packet) as ServerMessage);
    } catch (error) {
      console.warn("Bad server packet", error);
    }
  }
}

audio = new AudioManager();
void boot();
