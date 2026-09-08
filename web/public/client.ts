import { effectiveWeaponIds, modeWeaponIds, selectableWeapon, ROOM_WEAPON_IDS, weaponShortcut, weaponShortcutSlot } from "../src/shared/weaponRules";
import { createLeaderboard } from "./leaderboard";
import { readWeaponPreference, saveWeaponPreference } from "../src/shared/weaponPreference";
import { privatePlayerName } from "../src/shared/playerIdentity";
import { InputClock, inputMessageWithHistory } from "../src/shared/inputStream";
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
import {
  SOLDAT_DEFAULT_AIM_DISTANCE,
  soldatCameraAimOffset,
  stepSoldatCameraElapsed,
} from "../src/shared/camera";
import { soldatBackgroundColorAt } from "../src/shared/mapRendering";
import {
  GOSTEK_CORE_SPRITE_FILES,
  SOLDAT_ANIMATION_POA_FILES,
  SOLDAT_DEFAULT_TEXTURE_SCALE,
  composeGostekSkeleton,
  createGostekCoreDrawRecords,
  gostekPositionForLegsAnimation,
  type GostekAnimationLibrary,
  type GostekCoreDrawRecord,
  type GostekSkeletonPose,
} from "../src/shared/gostek";
import {
  DEFAULT_INTERFACE_ASSETS,
  DEFAULT_INTERFACE_ASSET_PATHS,
  createDefaultInterfaceLayout,
  createDefaultTeamBoxLayout,
  defaultInterfaceBarCrop,
  defaultInterfaceTextureScale,
  type InterfacePoint,
} from "../src/shared/interfaceLayout";
import { snapshotMapKitKind } from "../src/shared/kitPickups";
import {
  BIG_MESSAGE_FONT_SIZE,
  BIG_MESSAGE_FONT_STRETCH,
  BIG_MESSAGE_Y,
  KILL_CONSOLE_ASSET_PATHS,
  KILL_CONSOLE_FONT_STRETCH,
  KILL_CONSOLE_ICON_ALPHA,
  KILL_CONSOLE_ICON_SCALE,
  KILL_CONSOLE_TEXT_ALPHA,
  bigMessageAlpha,
  createKillPresentationState,
  layoutKillConsoleRows,
  recordKillPresentationDeath,
  sourceColorCss,
  tickKillPresentation,
  type KillPresentationDeath,
  type KillPresentationState,
} from "../src/shared/killPresentation";
import { parsePoaAnimation } from "../src/shared/po";
import {
  canInterruptSpasReloadForShot,
  decayVisualCorrection,
  interpolateCollisionResolvedPlayerPosition,
  interruptSpasReloadForShot,
  preserveReconciledVisualPosition,
  recordPendingInput,
  reconstructReloadState,
  replayUnacknowledgedInputs,
  type VisualCorrection,
} from "../src/shared/prediction";
import type {
  ClientMessage,
  MapListResponse,
  MapResponse,
  ServerGameEvent,
  ServerMessage,
  SnapshotPlayer,
  SnapshotProjectile,
  SnapshotWeaponPickup,
  WebTransportConfigResponse,
  WeaponListResponse,
  RoomCreateResponse,
  RoomListResponse,
  RememberedRoomCredential,
} from "../src/shared/protocol";
import { MAX_INPUT_HISTORY, PROTOCOL_VERSION } from "../src/shared/protocol";
import { GAME_MODES, MODE_LABELS, defaultScoreLimit, inferredMapModes, objectivePresentationPosition, type GameMode, type RoomSummary, type RoundState } from "../src/shared/gameModes";
import { soldatSpatialAudioInstructions } from "../src/shared/spatialAudio";
import {
  decodeSnapshotDatagram,
  isSnapshotDatagram,
} from "../src/shared/snapshotCodec";
import {
  THROWN_KNIFE_PIVOT_X,
  THROWN_KNIFE_PIVOT_Y,
  THROWN_KNIFE_TEXTURE_SCALE,
  projectileBitmapVisible,
  projectileRenderGeometry,
  projectileVelocityLed,
  thrownKnifeAuthoritativeRenderState,
  thrownKnifeCanvasRotation,
  thrownKnifeCreationRenderState,
} from "../src/shared/projectileRender";
import {
  DROPPED_KNIFE_TEXTURE_SCALE,
  droppedKnifeRenderGeometry,
  extrapolateDroppedKnifePickup,
  weaponPickupBitmapVisible,
} from "../src/shared/weaponPickupRender";
import {
  applyProjectileVisualCorrection,
  decayProjectileVisualCorrection,
  matchesProjectileTermination,
  projectilePredictionKey,
  projectileVisualCorrection,
  schedulePredictedFire,
  type ProjectileVisualCorrection,
} from "../src/shared/projectileReconciliation";
import {
  ReliableMessageDecoder,
  SnapshotFragmentReassembler,
  deliveryForClientMessage,
  encodeDatagramMessage,
  encodeReliableMessage,
  isSnapshotFragmentDatagram,
} from "../src/shared/wire";
import {
  SIM_GRAVITY,
  SOLDAT_BULLET_GRAVITY_TICK,
  SOLDAT_DEFAULT_HEALTH,
  beginManualReload,
  canBeginWeaponThrow,
  createEmptyInput,
  fireOriginForPlayer,
  jetFuelLimitForMap,
  projectileMapCollisionAgeTicks,
  reloadProgressForPlayer,
  resolveConflictingActionInput,
  interpolateSoldatAnimationPhase,
  spawnProjectile,
  spawnThrownKnife,
  startReload,
  stepPlayer,
  stepProjectile,
  type InputState,
  type SimPlayer,
  type SimProjectile,
} from "../src/shared/sim";
import {
  heldWeaponDrawRecord,
  weaponFireDrawRecord,
  weaponGeometry,
} from "../src/shared/weaponGeometry";
import {
  beginPendingWeaponSwitch,
  emptyWeaponWheelGesture,
  reconcilePendingWeaponSwitch,
  updateWeaponWheelGesture,
  type PendingWeaponSwitch,
} from "../src/shared/weaponInput";
import {
  fireIntervalSeconds,
  fireSoundForWeapon,
  isLoadoutPrimaryWeapon,
  reloadSoundForWeapon,
  usesPunchAttack,
  type WeaponDefinition,
} from "../src/shared/weapons";

const SOLDAT_GAME_HEIGHT = 480;
const SOLDAT_MIN_FOV = 1.25;
const SOLDAT_MAX_FOV = 1.78;
const SOLDAT_TICK_SECONDS = 1 / 60;
const BACKGROUND_POLYGON_TYPES = new Set([24, 25]);
const SOLDAT_PROP_PIVOT_X = 0;
const SOLDAT_PROP_PIVOT_Y = 1;
const GOSTEK_ASSET_ROOT = "/assets/shared/gostek-gfx";
const GOSTEK_ANIMATION_ROOT = "/assets/shared/anims";
const GOSTEK_NAME_Y = -32;
const MAX_VISUAL_EFFECTS = 192;
const MAX_WORLD_PARTICLES = 420;
const INTERPOLATION_DELAY_MS = 95;
const GOSTEK_CORE_DRAWABLE_PATHS = GOSTEK_CORE_SPRITE_FILES.map(
  (file) => `${GOSTEK_ASSET_ROOT}/${file}`,
);
const EXPLOSION_FRAME_PATHS = Array.from(
  { length: 16 },
  (_, index) => `/assets/shared/sparks-gfx/explosion/explode${index + 1}.png`,
);
const PRELOADED_DRAWABLE_PATHS = [
  ...EXPLOSION_FRAME_PATHS,
  ...GOSTEK_CORE_DRAWABLE_PATHS,
  ...DEFAULT_INTERFACE_ASSET_PATHS,
  ...KILL_CONSOLE_ASSET_PATHS,
  "/assets/shared/sparks-gfx/explosion/smoke5.png",
  "/assets/shared/sparks-gfx/bigsmoke.png",
  "/assets/shared/sparks-gfx/smoke.png",
  "/assets/shared/sparks-gfx/sand.png",
  "/assets/shared/sparks-gfx/odlamek1.png",
  "/assets/shared/sparks-gfx/odlamek2.png",
  "/assets/shared/weapons-gfx/m79.png",
  "/assets/shared/weapons-gfx/m79-bullet.png",
  "/assets/shared/weapons-gfx/m79-fire.png",
  "/assets/shared/weapons-gfx/frag-grenade.png",
  "/assets/shared/weapons-gfx/missile.png",
  "/assets/shared/weapons-gfx/knife.png",
  "/assets/shared/weapons-gfx/knife2.png",
  "/assets/shared/textures/objects/medikit.png",
  "/assets/shared/textures/objects/grenadekit.png",
  "/assets/shared/sparks-gfx/blood.png",
  "/assets/shared/sparks-gfx/lilblood.png",
  "/assets/shared/sparks-gfx/splat.png",
  "/assets/shared/sparks-gfx/odprysk.png",
  "/assets/shared/sparks-gfx/plomyk.png",
  "/assets/shared/sparks-gfx/spawnspark.png",
];
const PRELOADED_SOUND_FILES = [
  "m79-fire.wav",
  "m79-reload.wav",
  "m79-explosion.wav",
  "dist-m79.wav",
  "grenade-pullout.wav",
  "grenade-throw.wav",
  "grenade-explosion.wav",
  "dist-grenade.wav",
  "dist-gun1.wav",
  "dist-gun2.wav",
  "dist-gun3.wav",
  "dist-gun4.wav",
  "clustergrenade.wav",
  "cluster-explosion.wav",
  "capture.wav",
  "ctf.wav",
  "infiltmus.wav",
  "takemedikit.wav",
  "pickupgun.wav",
  "regenerate.wav",
  "playerdeath.wav",
  "death.wav",
  "death2.wav",
  "death3.wav",
  "throwgun.wav",
  "takegun.wav",
  "jump.wav",
  "roll.wav",
];

const canvasElement = document.querySelector<HTMLCanvasElement>("#game");
const configPanelElement = document.querySelector<HTMLElement>("#configPanel");
const configCloseElement = document.querySelector<HTMLButtonElement>("#configClose");
const mapSelectElement = document.querySelector<HTMLSelectElement>("#mapSelect");
const weaponSelectElement = document.querySelector<HTMLSelectElement>("#weaponSelect");
const teamSelectElement = document.querySelector<HTMLSelectElement>("#teamSelect");
const nameInputElement = document.querySelector<HTMLInputElement>("#nameInput");
const transportLabelElement = document.querySelector<HTMLElement>("#transport");
const playersLabelElement = document.querySelector<HTMLElement>("#players");
const fpsLabelElement = document.querySelector<HTMLElement>("#fps");
const frameMsLabelElement = document.querySelector<HTMLElement>("#frameMs");
const lobbyElement = document.querySelector<HTMLElement>("#lobby");
const activeRoomsElement = document.querySelector<HTMLElement>("#activeRooms");
const refreshRoomsElement = document.querySelector<HTMLButtonElement>("#refreshRooms");
const createRoomFormElement = document.querySelector<HTMLFormElement>("#createRoomForm");
const roomNameElement = document.querySelector<HTMLInputElement>("#roomName");
const roomVisibilityElement = document.querySelector<HTMLSelectElement>("#roomVisibility");
const roomModeElement = document.querySelector<HTMLSelectElement>("#roomMode");
const shuffleModesElement = document.querySelector<HTMLInputElement>("#shuffleModes");
const roomMapElement = document.querySelector<HTMLSelectElement>("#roomMap");
const rotateMapsElement = document.querySelector<HTMLInputElement>("#rotateMaps");
const roomKitsEnabledElement = document.querySelector<HTMLInputElement>("#roomKitsEnabled");
const roomScoreLimitElement = document.querySelector<HTMLInputElement>("#roomScoreLimit");
const roomTimeLimitElement = document.querySelector<HTMLInputElement>("#roomTimeLimit");
const roomMaxPlayersElement = document.querySelector<HTMLInputElement>("#roomMaxPlayers");
const roomBotCountElement = document.querySelector<HTMLInputElement>("#roomBotCount");
const lobbyErrorElement = document.querySelector<HTMLElement>("#lobbyError");
const gameModeElement = document.querySelector<HTMLElement>("#gameMode");
const roundStatusElement = document.querySelector<HTMLElement>("#roundStatus");
const leaveRoomElement = document.querySelector<HTMLButtonElement>("#leaveRoom");

if (
  !canvasElement ||
  !configPanelElement ||
  !configCloseElement ||
  !mapSelectElement ||
  !weaponSelectElement ||
  !teamSelectElement ||
  !nameInputElement ||
  !transportLabelElement ||
  !playersLabelElement ||
  !fpsLabelElement ||
  !frameMsLabelElement
  || !lobbyElement || !activeRoomsElement
  || !refreshRoomsElement || !createRoomFormElement || !roomNameElement
  || !roomVisibilityElement || !roomModeElement || !shuffleModesElement
  || !roomMapElement || !rotateMapsElement || !roomKitsEnabledElement || !roomScoreLimitElement
  || !roomTimeLimitElement || !roomMaxPlayersElement || !roomBotCountElement || !lobbyErrorElement
  || !gameModeElement || !roundStatusElement || !leaveRoomElement
) {
  throw new Error("Missing DOM nodes");
}

const canvas = canvasElement;
const configPanel = configPanelElement;
const configClose = configCloseElement;
const mapSelect = mapSelectElement;
const weaponSelect = weaponSelectElement;
const teamSelect = teamSelectElement;
const nameInput = nameInputElement;
const transportLabel = transportLabelElement;
const playersLabel = playersLabelElement;
const fpsLabel = fpsLabelElement;
const frameMsLabel = frameMsLabelElement;
const lobby = lobbyElement;
const activeRooms = activeRoomsElement;
const refreshRooms = refreshRoomsElement;
const createRoomForm = createRoomFormElement;
const roomName = roomNameElement;
const roomVisibility = roomVisibilityElement;
const roomMode = roomModeElement;
const shuffleModes = shuffleModesElement;
const roomMap = roomMapElement;
const rotateMaps = rotateMapsElement;
const roomKitsEnabled = roomKitsEnabledElement;
const roomScoreLimit = roomScoreLimitElement;
const roomTimeLimit = roomTimeLimitElement;
const roomMaxPlayers = roomMaxPlayersElement;
const roomBotCount = roomBotCountElement;
const lobbyError = lobbyErrorElement;
const gameModeLabel = gameModeElement;
const roundStatusLabel = roundStatusElement;
const leaveRoom = leaveRoomElement;

const drawingContext = canvas.getContext("2d");
if (!drawingContext) {
  throw new Error("Canvas 2D is not available");
}
let context = drawingContext;

const keys = new Set<string>();
const mouse = { x: 0, y: 0, worldX: 0, worldY: 0, down: false, rightDown: false };
const imageCache = new Map<string, ImageAsset | undefined>();
const sceneryTintCache = new Map<string, HTMLCanvasElement | undefined>();
const gostekTintCache = new Map<string, HTMLCanvasElement | undefined>();
let gostekAnimations: GostekAnimationLibrary = {};
const input: InputState = createEmptyInput();
const localActionHistory: Pick<
  SimPlayer,
  "wasThrowingGrenade" | "wasThrowingWeapon" | "wasReloadingWeapon"
> = {
  wasThrowingGrenade: false,
  wasThrowingWeapon: false,
  wasReloadingWeapon: false,
};
const camera = { x: 0, y: 0 };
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
  pickups: [] as SnapshotWeaponPickup[],
};
const snapshotHistory: SnapshotFrame[] = [];
const visualEffects: VisualEffect[] = [];
const worldParticles: WorldParticle[] = [];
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
let restorePreferredWeapon = false;
let selectedMap = ""; // Set only from server room/map responses.
let playerName = "";
let canvasWidth = 0;
let canvasHeight = 0;
let lastFrameAt = 0;
let lastSimulationFrameAt = 0;
let fpsAccumulatorMs = 0;
let fpsFrames = 0;
let nextLocalProjectileId = -1;
const lastJetTrailByPlayer = new Map<string, number>();
const lastFootDustByPlayer = new Map<string, number>();
const projectileFirstSeenAt = new Map<number, number>();
let serverClockOffsetMs = 0;
let latestSnapshotTick = -1;
let configPanelOpen = false;
let selectedRoomId = "general";
let selectedRoomVisibility: "public" | "private" = "public";
let signedInUser: { username: string; provider: "x" | "bypass" } | null = null;
let transportConfig: WebTransportConfigResponse = { enabled: false };
let availableMaps: string[] = [];
let roundState: RoundState | undefined;
let roomAllowedWeapons: readonly string[] = ROOM_WEAPON_IDS;
let weaponHudSignature = "";
let weaponPreviewAnimation: Animation | undefined;
let pendingInputs: InputState[] = [];
let localVisualCorrection: VisualCorrection = { x: 0, y: 0 };
let lastLocalPredictionAt = 0;
const inputClock = new InputClock();
let recentInputSamples: InputState[] = [];
let localRenderedPosition: Vec2 | undefined;
let throwHeldLastTick = false;
let throwConsumedForHold = false;
let knifeChargeTicks = 0;
let pendingThrowCommandSeq = -1;
let pendingWeaponSwitch: PendingWeaponSwitch | undefined;
let lastPredictedThrowId = 0;
let nextPredictedFireAt = 0;
let lastPredictedMeleeStrikeTick = -1;
let weaponWheelGesture = emptyWeaponWheelGesture();
let weaponWheelResetTimer: ReturnType<typeof setTimeout> | undefined;
let killPresentation: KillPresentationState = createKillPresentationState();
let killPresentationAccumulator = 0;
let lastKillPresentationFrameAt = 0;

nameInput.value = playerName;

let xSignInConfigured = false;

async function boot(): Promise<void> {
  const login = document.querySelector<HTMLElement>("#login")!;
  const loginStatus = document.querySelector<HTMLElement>("#loginStatus")!;
  const xLogin = document.querySelector<HTMLAnchorElement>("#xLogin")!;
  const auth = await fetchJson<{ user: { username: string; provider: "x" | "bypass" } | null; xConfigured: boolean }>("/api/auth/session");
  signedInUser = auth.user;
  xSignInConfigured = auth.xConfigured;
  const roomId = /^\/room\/([a-z0-9-]+)\/?$/.exec(location.pathname)?.[1] ?? new URLSearchParams(location.search).get("room");
  const creatingRoom = /^\/room\/?$/.test(location.pathname);
  let invitedRoom: RoomSummary | undefined;
  let entryError = "";
  let signInRoomId: string | undefined;
  const authError = new URLSearchParams(location.search).get("authError");
  if (roomId) {
    try { invitedRoom = (await fetchJson<{ room: RoomSummary }>(`/api/rooms/${encodeURIComponent(roomId)}`)).room; }
    catch {
      entryError = "That room no longer exists. Choose another room or create your own.";
    }
  }
  if (invitedRoom?.visibility === "public" && invitedRoom.humanPlayerCount >= invitedRoom.maxPlayers) {
    entryError = "That room is full. Choose another room or try again later.";
    invitedRoom = undefined;
  }
  if (invitedRoom?.visibility === "private") {
    login.hidden = true;
    playerName = await choosePrivateName(invitedRoom);
  } else if (auth.user?.provider !== "x") {

    xLogin.hidden = !auth.xConfigured;
    xLogin.href = `/auth/x?returnTo=${encodeURIComponent(roomId ? `/room/${roomId}` : location.pathname)}`;
    const errors: Record<string, string> = {
      denied: "X sign-in was cancelled. You can try again.",
      invalid: "Your sign-in expired or could not be verified. Please try again.",
      failed: "Could not sign in with X. Please try again.",
      unavailable: "X sign-in is not configured on this server yet.",
    };
    document.querySelector<HTMLElement>("#signInStatus")!.textContent = !auth.xConfigured ? errors.unavailable : authError ? (errors[authError] ?? errors.failed) : "";
    signInRoomId = invitedRoom?.id;
    // An anonymous visitor can browse the lobby while sign-in preserves the room URL.
    invitedRoom = undefined;
  }
  if (invitedRoom?.visibility !== "private") playerName = auth.user?.provider === "x" ? `@${auth.user.username}` : "";
  nameInput.value = playerName;
  document.querySelector<HTMLElement>("#signedInAs")!.textContent = auth.user?.provider === "x" ? `@${auth.user.username}` : "";
  document.querySelector<HTMLElement>("#signOutForm")!.hidden = auth.user?.provider !== "x";
  if (entryError) loginStatus.textContent = entryError;
  login.hidden = !entryError;
  lobby.hidden = Boolean(invitedRoom);
  if (creatingRoom || auth.user?.provider !== "x") roomVisibility.value = "private";
  updateVisibilityHelp();
  const [mapList, weaponList, loadedTransportConfig] = await Promise.all([
    fetchJson<MapListResponse>("/api/maps"),
    fetchJson<WeaponListResponse>("/api/weapons"),
    fetchJson<WebTransportConfigResponse>("/api/transport").catch(() => ({ enabled: false })),
  ]);
  transportConfig = loadedTransportConfig;
  availableMaps = mapList.maps;
  weapons = weaponList.weapons;
  selectedWeaponIndex = weaponList.defaultWeaponIndex;
  input.weaponIndex = selectedWeaponIndex;
  selectedMap = selectedMap || mapList.defaultMap;
  for (const mapName of mapList.maps) {
    const option = document.createElement("option");
    option.value = mapName;
    option.textContent = mapName.replace(/\.pms$/i, "");
    mapSelect.append(option);
    roomMap.append(option.cloneNode(true));
  }
  for (const mode of GAME_MODES) {
    const option = document.createElement("option");
    option.value = mode;
    option.textContent = MODE_LABELS[mode];
    roomMode.append(option);
  }
  for (const weapon of weapons) {
    const option = document.createElement("option");
    option.value = String(weapon.index);
    option.textContent = `${weapon.index + 1}. ${weapon.name}`;
    weaponSelect.append(option);
  }
  const choices = document.querySelector<HTMLElement>("#allowedWeaponChoices")!;
  for (const weapon of weapons.filter(weapon => (ROOM_WEAPON_IDS as readonly string[]).includes(weapon.id))) {
    const label = document.createElement("label");
    const checkbox = document.createElement("input");
    checkbox.type = "checkbox";
    checkbox.id = `room-weapon-${weapon.id}`;
    checkbox.value = weapon.id;
    checkbox.checked = true;
    const name = document.createElement("span"); name.textContent = weapon.name;
    label.append(checkbox, name); choices.append(label);
  }
  updateAllowedWeaponChoices(false);
  weaponSelect.value = String(selectedWeaponIndex);
  mapSelect.value = selectedMap;
  if (creatingRoom) {
    try {
      const draft = JSON.parse(sessionStorage.getItem("soldat-room-draft") ?? "null");
      if (draft) for (const field of createRoomForm.querySelectorAll<HTMLInputElement | HTMLSelectElement>("input,select")) {
        const value = draft[field.id];
        if (field instanceof HTMLInputElement && field.type === "checkbox") { if (typeof value === "boolean") field.checked = value; }
        else if (typeof value === "string") field.value = value;
      }
    } catch { /* An unavailable or old draft does not prevent room creation. */ }
    updateVisibilityHelp();
    updateAllowedWeaponChoices(false);
  }
  bindEvents();
  if (!invitedRoom) {
    await refreshLobby();
    if (creatingRoom) document.querySelector<HTMLDialogElement>("#createRoomDialog")!.showModal();
    else if (signInRoomId || (authError && auth.user?.provider !== "x")) showSignIn(signInRoomId);
    setInterval(() => { if (!document.hidden && !lobby.hidden) void refreshLobby(); }, 15_000);
    return;
  }
  document.querySelector<HTMLElement>("#gameLoading")!.hidden = false;
  const [, animations] = await Promise.all([preloadRenderAssets(), loadGostekAnimations()]);
  gostekAnimations = animations;
  audio.preload(PRELOADED_SOUND_FILES);
  resizeCanvas();
  requestAnimationFrame(draw);
  inputClock.reset(performance.now());
  setInterval(() => pumpInputClock(performance.now()), 4);
  await joinRoom(invitedRoom);
}

function showSignIn(roomId?: string): void {
  const link = document.querySelector<HTMLAnchorElement>("#xLogin")!;
  link.href = `/auth/x?returnTo=${encodeURIComponent(roomId ? `/room/${roomId}` : "/")}`;
  link.hidden = !xSignInConfigured;
  const dialog = document.querySelector<HTMLDialogElement>("#signInDialog")!;
  if (!dialog.open) dialog.showModal();
}

function choosePrivateName(room: RoomSummary): Promise<string> {
  const panel = document.querySelector<HTMLElement>("#privateEntry")!;
  const form = document.querySelector<HTMLFormElement>("#privateNameForm")!;
  const field = document.querySelector<HTMLInputElement>("#privateName")!;
  const error = document.querySelector<HTMLElement>("#privateNameError")!;
  document.querySelector<HTMLElement>("#privateRoomTitle")!.textContent = room.name;
  document.querySelector<HTMLElement>("#privateRoomDetails")!.textContent = `${room.modeLabel} · ${room.map.replace(/\.pms$/i, "")} · ${room.humanPlayerCount}/${room.maxPlayers} players`;
  const link = document.querySelector<HTMLInputElement>("#privateShareLink")!;
  link.value = `${location.origin}/room/${room.id}`;
  document.querySelector<HTMLButtonElement>("#copyPrivateLink")!.onclick = () => void copyRoomLink(link);
  field.value = sessionStorage.getItem(`soldat-room-name:${room.id}`) ?? signedInUser?.username ?? "";
  lobby.hidden = true;
  panel.hidden = false;
  field.focus();
  return new Promise((resolve) => {
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      const name = privatePlayerName(field.value);
      if (!name) { error.textContent = "Choose 1–22 characters, without @."; return; }
      const submit = form.querySelector<HTMLButtonElement>('button[type="submit"]')!;
      submit.disabled = true;
      try {
        // Validate room availability before hiding the entry form. The game
        // obtains a fresh single-use ticket when each transport connects.
        await fetchJson("/api/auth/ticket", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ roomId: room.id, name }) });
        sessionStorage.setItem(`soldat-room-name:${room.id}`, name);
        submit.textContent = "Joining…";
        resolve(name);
      } catch (reason) {
        error.textContent = reason instanceof Error ? reason.message : "Could not join room.";
        submit.disabled = false;
      }
    });
  });
}

function updateVisibilityHelp(): void {
  document.querySelector<HTMLElement>("#visibilityHelp")!.textContent = roomVisibility.value === "private"
    ? "Unlisted. Anyone with the link can choose a name and join."
    : "Listed publicly. Players must sign in with X and use their @username.";
  document.querySelector<HTMLAnchorElement>("#publicRoomLogin")!.hidden = roomVisibility.value !== "public" || signedInUser?.provider === "x";
  document.querySelector<HTMLElement>("#publicRoomPrivacy")!.hidden = roomVisibility.value !== "public" || signedInUser?.provider === "x";
}

async function copyRoomLink(field: HTMLInputElement): Promise<void> {
  try { await navigator.clipboard.writeText(field.value); }
  catch { field.focus(); field.select(); }
}

const ROOM_PAGE_SIZE = 8;
let lobbyRooms: RoomSummary[] = [];
let roomPage = 1;
let roomFilter = "all";
let roomsPending = false;

function renderLobbyRooms(): void {
  const filtered = lobbyRooms.filter(room => roomFilter === "private" ? room.visibility === "private" : roomFilter === "active" ? room.humanPlayerCount > 0 : true);
  const pages = Math.max(1, Math.ceil(filtered.length / ROOM_PAGE_SIZE));
  roomPage = Math.min(Math.max(1, roomPage), pages);
  renderRoomList(activeRooms, filtered.slice((roomPage - 1) * ROOM_PAGE_SIZE, roomPage * ROOM_PAGE_SIZE));
  document.querySelector<HTMLElement>("#roomPage")!.textContent = `${filtered.length} ${filtered.length === 1 ? "room" : "rooms"} · Page ${roomPage} / ${pages}`;
  document.querySelector<HTMLButtonElement>("#roomsPrevious")!.disabled = roomPage <= 1;
  document.querySelector<HTMLButtonElement>("#roomsNext")!.disabled = roomPage >= pages;
}

function bindRoomPagination(): void {
  document.querySelector<HTMLButtonElement>("#roomsPrevious")!.addEventListener("click", () => { roomPage--; renderLobbyRooms(); });
  document.querySelector<HTMLButtonElement>("#roomsNext")!.addEventListener("click", () => { roomPage++; renderLobbyRooms(); });
  for (const button of document.querySelectorAll<HTMLButtonElement>("[data-room-filter]")) button.addEventListener("click", () => {
    roomFilter = button.dataset.roomFilter!;
    roomPage = 1;
    for (const other of document.querySelectorAll<HTMLButtonElement>("[data-room-filter]")) other.setAttribute("aria-pressed", String(other === button));
    renderLobbyRooms();
  });
}

async function refreshLobby(): Promise<void> {
  if (roomsPending) return;
  roomsPending = true;
  refreshRooms.disabled = true;
  const status = document.querySelector<HTMLElement>("#roomBrowserStatus")!;
  try {
    const remembered = rememberedRoomCredentials();
    const [publicResponse, privateResponse] = await Promise.all([
      fetchJson<RoomListResponse>("/api/rooms"),
      remembered.length
        ? fetchJson<RoomListResponse>(`/api/rooms/remembered?${new URLSearchParams(remembered.map(({ id }) => ["id", id]))}`)
          .catch(() => ({ rooms: [] as RoomSummary[] }))
        : Promise.resolve({ rooms: [] as RoomSummary[] }),
    ]);
    lobbyRooms = [...publicResponse.rooms, ...privateResponse.rooms].sort((a, b) => b.humanPlayerCount - a.humanPlayerCount || Number(b.permanent) - Number(a.permanent) || a.name.localeCompare(b.name));
    renderLobbyRooms();
    const online = publicResponse.rooms.reduce((count, room) => count + room.humanPlayerCount, 0);
    document.querySelector<HTMLElement>("#serverPopulation")!.textContent = `${online} ${online === 1 ? "player" : "players"} online · ${publicResponse.rooms.length} public ${publicResponse.rooms.length === 1 ? "room" : "rooms"}`;
    status.textContent = "";
  } catch (error) {
    status.textContent = "Could not refresh rooms. Hit ↻ to retry.";
    document.querySelector<HTMLElement>("#serverPopulation")!.textContent = "Server unavailable";
    if (!lobbyRooms.length) renderLobbyRooms();
  } finally { roomsPending = false; refreshRooms.disabled = false; }
}

function renderRoomList(container: HTMLElement, rooms: RoomSummary[]): void {
  container.replaceChildren();
  if (rooms.length === 0) {
    const empty = document.createElement("div");
    empty.className = "room-empty";
    const heading = document.createElement("strong");
    heading.textContent = roomFilter === "active" ? "No rooms with players." : roomFilter === "private" ? "No private rooms yet." : "No rooms available.";
    const hint = document.createElement("span");
    hint.textContent = roomFilter === "active" ? "Choose All rooms to start a match." : "Create your own room.";
    empty.append(heading, hint);
    container.append(empty);
    return;
  }
  for (const room of rooms) {
    const card = document.createElement("button");
    card.type = "button";
    card.className = "room-card";
    card.disabled = room.humanPlayerCount >= room.maxPlayers;
    const title = document.createElement("strong");
    title.textContent = room.name;
    const subtitle = document.createElement("small");
    subtitle.className = "room-map";
    subtitle.textContent = `${room.modeLabel} · ${room.map.replace(/\.pms$/i, "")}${room.visibility === "private" ? " · Private" : ""}`;
    const count = document.createElement("span");
    count.className = "room-count";
    count.textContent = `${room.humanPlayerCount} / ${room.maxPlayers} players`;
    if (room.botPlayerCount) {
      const bots = document.createElement("small");
      bots.textContent = `+ ${room.botPlayerCount} ${room.botPlayerCount === 1 ? "bot" : "bots"}`;
      count.append(bots);
    }
    const action = document.createElement("span");
    action.className = "room-join";
    action.setAttribute("aria-hidden", "true");
    action.textContent = card.disabled ? "Full" : "Join →";
    card.addEventListener("click", () => {
      if (room.visibility === "public" && signedInUser?.provider !== "x") {
        showSignIn(room.id);
        return;
      }
      location.assign(`/room/${room.id}`);
    });
    card.setAttribute("aria-label", `${card.disabled ? "Full" : "Join"} ${room.name}`);
    card.append(title, subtitle, count, action);
    container.append(card);
  }
}

async function createAndJoinRoom(): Promise<void> {
  lobbyError.textContent = "Creating room…";
  try {
    const response = await fetchJson<RoomCreateResponse>("/api/rooms", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        name: roomName.value,
        visibility: roomVisibility.value,
        modePolicy: shuffleModes.checked ? "shuffle" : "fixed",
        modes: shuffleModes.checked ? GAME_MODES : [roomMode.value],
        mapPolicy: rotateMaps.checked ? "rotate" : "fixed",
        maps: rotateMaps.checked ? availableMaps : [roomMap.value],
        scoreLimit: Number(roomScoreLimit.value),
        timeLimitMinutes: Number(roomTimeLimit.value),
        maxPlayers: Number(roomMaxPlayers.value),
        maxBots: Number(roomBotCount.value),
        allowedWeapons: [...document.querySelectorAll<HTMLInputElement>("#allowedWeaponChoices input:checked:not(:disabled)")].map(checkbox => checkbox.value),
        kitsEnabled: roomKitsEnabled.checked,
      }),
    });
    if (response.room.visibility === "private") rememberPrivateRoom(response.room.id);
    sessionStorage.removeItem("soldat-room-draft");
    location.assign(response.url);
  } catch (error) {
    lobbyError.textContent = error instanceof Error ? error.message : "Could not create room";
  }
}

async function joinRoom(room: RoomSummary): Promise<void> {
  lobbyError.textContent = "Joining…";
  selectedRoomId = room.id;
  selectedRoomVisibility = room.visibility;
  if (room.visibility === "private") rememberPrivateRoom(room.id);
  history.replaceState(null, "", `/room/${room.id}`);
  const shareLink = document.querySelector<HTMLInputElement>("#roomShareLink")!;
  shareLink.value = `${location.origin}/room/${room.id}`;
  selectedMap = room.map;
  mapSelect.value = selectedMap;
  await loadMap(selectedMap);
  document.querySelector<HTMLElement>("#privateEntry")!.hidden = true;
  lobby.hidden = true;
  connect(transportConfig);
}

function rememberedRoomCredentials(): RememberedRoomCredential[] {
  try {
    const value = JSON.parse(localStorage.getItem("soldat-private-rooms-v2") ?? "[]");
    return Array.isArray(value)
      ? value.filter((item): item is RememberedRoomCredential => typeof item?.id === "string").slice(0, 50)
      : [];
  } catch {
    return [];
  }
}

function rememberPrivateRoom(id: string): void {
  const rooms = rememberedRoomCredentials().filter((room) => room.id !== id);
  rooms.unshift({ id });
  localStorage.setItem("soldat-private-rooms-v2", JSON.stringify(rooms.slice(0, 50)));
}

function connect(transportConfig: WebTransportConfigResponse): void {
  net = new NetClient(
    transportConfig,
    handleServerMessage,
    (status) => {
      transportLabel.textContent = status;
      document.querySelector<HTMLElement>("#gameLoadingStatus")!.textContent = `Connection: ${status}`;
    },
    (authTicket) => {
      net?.send({
        type: "hello",
        authTicket,
        protocol: PROTOCOL_VERSION,
        name: playerName,
        roomId: selectedRoomId,
      });
    },
  );
  void net.connect();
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
    pumpInputClock(performance.now());
    audio.unlock();
    if (!lobby.hidden || leaderboard.open) return;
    if (event.code === "Tab" && localId && !configPanelOpen && (!isFormControl(event.target) || leaderboard.matchOpen)) {
      event.preventDefault();
      leaderboard.showMatch(true);
      return;
    }
    if (event.code === "Escape") {
      if (!event.repeat) {
        setConfigPanelOpen(!configPanelOpen);
      }
      event.preventDefault();
      return;
    }
    if (configPanelOpen || leaderboard.matchOpen || isFormControl(event.target)) {
      return;
    }
    keys.add(event.code);
    const weaponSlot = !event.ctrlKey && !event.metaKey ? weaponShortcutSlot(event.code, event.altKey) : undefined;
    if (weaponSlot !== undefined && !event.repeat) {
      const weapon = currentWeaponChoices()[weaponSlot];
      if (weapon) selectWeaponFromMenu(weapon.index);
      event.preventDefault();
    }
    if (event.code === "KeyQ" && !event.repeat) {
      switchOwnedWeapon();
      event.preventDefault();
    }
    if (["Space", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(event.code)) {
      event.preventDefault();
    }
  });
  window.addEventListener("keyup", (event) => {
    pumpInputClock(performance.now());
    keys.delete(event.code);
    if (event.code === "Tab" && leaderboard.matchOpen) { leaderboard.showMatch(false); event.preventDefault(); }
  });
  window.addEventListener("blur", () => { clearGameControls(); leaderboard.showMatch(false); });
  window.addEventListener("mouseup", () => {
    pumpInputClock(performance.now());
    mouse.down = false; mouse.rightDown = false;
  });
  window.addEventListener("pointerdown", () => audio.unlock());
  configClose.addEventListener("click", () => setConfigPanelOpen(false));
  document.querySelector<HTMLButtonElement>("#resumeGame")!.addEventListener("click", () => setConfigPanelOpen(false));
  canvas.addEventListener("mousemove", (event) => {
    const rect = canvas.getBoundingClientRect();
    mouse.x = event.clientX - rect.left;
    mouse.y = event.clientY - rect.top;
    updateMouseWorld();
  });
  canvas.addEventListener("mousedown", (event) => {
    pumpInputClock(performance.now());
    if (configPanelOpen || leaderboard.open || leaderboard.matchOpen) return;
    canvas.focus();
    if (event.button === 0) {
      mouse.down = true;
    }
    if (event.button === 2) {
      mouse.rightDown = true;
    }
  });
  canvas.addEventListener("mouseup", (event) => {
    pumpInputClock(performance.now());
    if (event.button === 0) {
      mouse.down = false;
    }
    if (event.button === 2) {
      mouse.rightDown = false;
    }
  });
  canvas.addEventListener("contextmenu", (event) => event.preventDefault());
  canvas.addEventListener("wheel", (event) => {
    if (weapons.length === 0 || configPanelOpen || leaderboard.open || leaderboard.matchOpen) {
      return;
    }
    const result = updateWeaponWheelGesture(
      weaponWheelGesture,
      event.deltaY,
      event.deltaMode,
      Math.max(1, canvasHeight),
    );
    weaponWheelGesture = result.gesture;
    if (weaponWheelResetTimer !== undefined) {
      clearTimeout(weaponWheelResetTimer);
    }
    weaponWheelResetTimer = setTimeout(() => {
      weaponWheelGesture = emptyWeaponWheelGesture();
      weaponWheelResetTimer = undefined;
    }, 180);
    if (result.shouldSwitch) {
      switchOwnedWeapon();
    }
    event.preventDefault();
  });
  mapSelect.disabled = true;
  weaponSelect.addEventListener("change", () => {
    selectWeaponFromMenu(Number(weaponSelect.value));
  });
  teamSelect.addEventListener("change", () => {
    net?.send({ type: "team", team: Number(teamSelect.value) as 0 | 1 | 2 | 3 | 4 });
  });
  refreshRooms.addEventListener("click", () => void refreshLobby());
  bindRoomPagination();
  const signInDialog = document.querySelector<HTMLDialogElement>("#signInDialog")!;
  document.querySelector<HTMLButtonElement>("#closeSignIn")!.addEventListener("click", () => signInDialog.close());
  signInDialog.addEventListener("keydown", event => { if (event.key === "Escape") event.stopPropagation(); });
  signInDialog.addEventListener("close", () => {
    document.querySelector<HTMLElement>("#signInStatus")!.textContent = xSignInConfigured ? "" : "X sign-in is not configured on this server yet.";
    if (/^\/room\/[a-z0-9-]+\/?$/.test(location.pathname) || location.search) history.replaceState(null, "", "/");
  });
  document.querySelector<HTMLButtonElement>("#signInPrivateRoom")!.addEventListener("click", () => {
    signInDialog.close();
    roomVisibility.value = "private";
    updateVisibilityHelp();
    document.querySelector<HTMLDialogElement>("#createRoomDialog")!.showModal();
  });
  const createDialog = document.querySelector<HTMLDialogElement>("#createRoomDialog")!;
  document.querySelector<HTMLButtonElement>("#openCreateRoom")!.addEventListener("click", () => createDialog.showModal());
  document.querySelector<HTMLButtonElement>("#closeCreateRoom")!.addEventListener("click", () => createDialog.close());
  createDialog.addEventListener("keydown", (event) => { if (event.key === "Escape") event.stopPropagation(); });
  createDialog.addEventListener("close", () => {
    if (/^\/room\/?$/.test(location.pathname)) history.replaceState(null, "", "/");
    document.querySelector<HTMLButtonElement>("#openCreateRoom")!.focus();
  });
  createRoomForm.addEventListener("submit", (event) => {
    event.preventDefault();
    void createAndJoinRoom();
  });
  leaveRoom.addEventListener("click", () => location.assign("/"));
  roomVisibility.addEventListener("change", updateVisibilityHelp);
  document.querySelector<HTMLAnchorElement>("#publicRoomLogin")!.addEventListener("click", () => {
    const draft: Record<string, string | boolean> = {};
    for (const field of createRoomForm.querySelectorAll<HTMLInputElement | HTMLSelectElement>("input,select")) {
      draft[field.id] = field instanceof HTMLInputElement && field.type === "checkbox" ? field.checked : field.value;
    }
    sessionStorage.setItem("soldat-room-draft", JSON.stringify(draft));
  });
  document.querySelector<HTMLButtonElement>("#copyRoomLink")!.addEventListener("click", () => void copyRoomLink(document.querySelector<HTMLInputElement>("#roomShareLink")!));
  shuffleModes.addEventListener("change", () => updateAllowedWeaponChoices(true));
  roomMode.addEventListener("change", () => {
    const mode = roomMode.value as GameMode;
    const compatible = availableMaps.find((candidate) => inferredMapModes(candidate).includes(mode));
    if (compatible) roomMap.value = compatible;
    roomScoreLimit.value = String(defaultScoreLimit(mode));
    updateAllowedWeaponChoices(true);
  });
}

function setConfigPanelOpen(open: boolean): void {
  configPanelOpen = open;
  configPanel.hidden = !open;
  if (!open && document.activeElement instanceof HTMLElement && configPanel.contains(document.activeElement)) {
    document.activeElement.blur();
  }
  if (open) {
    keys.clear();
    mouse.down = false;
    mouse.rightDown = false;
    nameInput.focus();
  } else {
    canvas.focus();
  }
}

function isFormControl(target: EventTarget | null): boolean {
  return target instanceof HTMLInputElement ||
    target instanceof HTMLSelectElement ||
    target instanceof HTMLButtonElement;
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
  updateMouseWorld();
}

function pumpInputClock(now: number): void {
  if (!net || !map || !localId) {
    inputClock.reset(now);
    return;
  }
  inputClock.advance(now, sendInput);
}

function sendInput(tickAt: number): void {
  if (!net || !map) {
    return;
  }
  updateMouseWorld();
  input.seq += 1;
  updateInputFromControls();
  const rawThrowWeapon = input.throwWeapon;
  const resolvedActions = resolveConflictingActionInput(localActionHistory, input);
  input.grenade = resolvedActions.grenade;
  input.throwWeapon = resolvedActions.throwWeapon;
  input.reload = resolvedActions.reload;
  processThrowControlTick(rawThrowWeapon);
  const sample = { ...input };
  predictLocalPlayer(sample, tickAt);
  predictLocalReload();
  predictLocalFire();
  predictLocalThrow(sample);
  // fireId is cumulative, so a newer datagram superseding the firing packet
  // still tells the server which predicted shot it must acknowledge.
  sample.fireId = input.fireId;
  if (localPredicted) {
    localPredicted.input.fireId = input.fireId;
  }
  pendingInputs = recordPendingInput(pendingInputs, sample);
  net.send(inputMessageWithHistory(sample, recentInputSamples));
  recentInputSamples = [...recentInputSamples, { ...sample }].slice(-MAX_INPUT_HISTORY);
  if (localPredicted) {
    localPredicted.wasFiring = sample.fire;
  }
}

function clearGameControls(): void {
  keys.clear();
  mouse.down = false;
  mouse.rightDown = false;
}

function updateInputFromControls(): void {
  if (configPanelOpen || leaderboard.open || leaderboard.matchOpen) clearGameControls();
  input.left = keys.has("KeyA") || keys.has("ArrowLeft");
  input.right = keys.has("KeyD") || keys.has("ArrowRight");
  input.up = keys.has("KeyW") || keys.has("ArrowUp");
  input.down = keys.has("KeyS") || keys.has("ArrowDown");
  input.jump = keys.has("Space") || input.up;
  input.prone = keys.has("KeyX");
  input.jet = keys.has("ShiftLeft") || keys.has("ShiftRight") || mouse.rightDown;
  input.fire = mouse.down;
  input.grenade = keys.has("KeyE") && effectiveWeaponIds(roundState?.mode ?? "deathmatch", roomAllowedWeapons).includes("grenade");
  input.reload = keys.has("KeyR");
  input.throwWeapon = keys.has("KeyF");
  input.weaponIndex = selectedWeaponIndex;
  input.aimX = mouse.worldX;
  input.aimY = mouse.worldY;
}

function processThrowControlTick(rawThrowWeapon: boolean): void {
  const held = input.throwWeapon;
  const weapon = weapons[selectedWeaponIndex];
  if (held && !throwHeldLastTick) {
    throwConsumedForHold = false;
    knifeChargeTicks = 0;
  }
  const canStart = held &&
    !throwConsumedForHold &&
    weapon !== undefined &&
    localPredicted !== undefined &&
    localPredicted.bodyAnimation !== "throwWeapon" &&
    canBeginWeaponThrow(localPredicted, weapon.name);
  if (canStart && localPredicted && weapon) {
    localPredicted.bodyAnimation = "throwWeapon";
    localPredicted.bodyFrame = 1;
    localPredicted.bodyFrameTick = 0;
    localPredicted.bodyAnimationSpeed = weapon.name === "Combat Knife" ? 2 : 1;
    if (weapon.name !== "Combat Knife") completeThrowCommand(0);
  }
  const activeKnifeThrow = weapon?.name === "Combat Knife" &&
    localPredicted?.bodyAnimation === "throwWeapon";
  if (held && activeKnifeThrow && !throwConsumedForHold) {
    // Native Control observes frame 16 one tick after DoAnimation advances
    // into it. Hold the completed 30-tick charge until that following tick.
    if (knifeChargeTicks >= 30) completeThrowCommand(knifeChargeTicks);
    else knifeChargeTicks += 1;
  }
  if (
    !rawThrowWeapon &&
    throwHeldLastTick &&
    !throwConsumedForHold &&
    activeKnifeThrow
  ) {
    completeThrowCommand(knifeChargeTicks);
  }
  if (!held) {
    throwConsumedForHold = false;
    knifeChargeTicks = 0;
  }
  throwHeldLastTick = held;
}

function completeThrowCommand(chargeTicks: number): void {
  if (throwConsumedForHold) return;
  input.throwId += 1;
  input.throwChargeTicks = clamp(Math.round(chargeTicks), 0, 30);
  pendingThrowCommandSeq = input.seq;
  throwConsumedForHold = true;
}

function clearPendingThrowReleaseState(): void {
  delete input.throwLaunchX;
  delete input.throwLaunchY;
  delete input.throwVelocityX;
  delete input.throwVelocityY;
}

function handleServerMessage(message: ServerMessage): void {
  switch (message.type) {
    case "welcome":
      localId = message.id;
      restorePreferredWeapon = true;
      roomAllowedWeapons = message.allowedWeapons ?? ROOM_WEAPON_IDS;
      weaponHudSignature = "";
      resetKillPresentation();
      input.fireId = 0;
      input.throwId = 0;
      input.throwChargeTicks = 0;
      localActionHistory.wasThrowingGrenade = false;
      localActionHistory.wasThrowingWeapon = false;
      localActionHistory.wasReloadingWeapon = false;
      clearPendingThrowReleaseState();
      throwHeldLastTick = false;
      throwConsumedForHold = false;
      knifeChargeTicks = 0;
      pendingThrowCommandSeq = -1;
      pendingWeaponSwitch = undefined;
      lastPredictedThrowId = 0;
      nextPredictedFireAt = 0;
      lastPredictedMeleeStrikeTick = -1;
      localProjectileEffects.length = 0;
      projectileFirstSeenAt.clear();
      localPredicted = undefined;
      pendingInputs = [];
      recentInputSamples = [];
      inputClock.reset(performance.now());
      resetLocalPredictionRendering();
      latestSnapshotTick = message.tick - 1;
      snapshotHistory.length = 0;
      transportLabel.textContent = message.transport;
      if (message.map !== selectedMap) {
        selectedMap = message.map;
        mapSelect.value = selectedMap;
        void loadMap(selectedMap);
      }
      break;
    case "mapChanged":
      if (message.map !== selectedMap) {
        resetKillPresentation();
        localPredicted = undefined;
        nextPredictedFireAt = 0;
        pendingInputs = [];
        recentInputSamples = [];
        inputClock.reset(performance.now());
        resetLocalPredictionRendering();
        selectedMap = message.map;
        mapSelect.value = selectedMap;
        void loadMap(selectedMap);
      }
      break;
    case "snapshot":
      if (message.tick <= latestSnapshotTick) {
        return;
      }
      latestSnapshotTick = message.tick;
      snapshots.players = message.players;
      snapshots.projectiles = message.projectiles;
      snapshots.pickups = message.pickups;
      roundState = message.round;
      document.querySelector<HTMLElement>("#gameLoading")!.hidden = true;
      leaderboard.setPlaying(true);
      document.querySelector<HTMLElement>("#weaponHud")!.hidden = false;
      leaderboard.updateMatch(message.players, message.round, localId ?? "", selectedMap);
      const localTeam = message.players.find((player) => player.id === localId)?.team ?? 0;
      teamSelect.value = String(localTeam);
      const fourTeams = message.round.mode === "teammatch";
      const objectiveTeams = ["ctf", "infiltration", "htf"].includes(message.round.mode);
      for (const option of [...teamSelect.options]) {
        const team = Number(option.value);
        option.hidden = fourTeams
          ? team === 0
          : objectiveTeams
            ? team === 0 || team > 2
            : false;
      }
      teamSelect.disabled = false;
      gameModeLabel.textContent = message.round.modeLabel;
      const seconds = Math.max(0, Math.ceil(message.round.ticksRemaining / 60));
      roundStatusLabel.textContent = message.round.phase === "intermission"
        ? `Next round in ${seconds}s`
        : `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}${message.round.teamScores[1] || message.round.teamScores[2] ? ` · ${message.round.teamScores[1]}–${message.round.teamScores[2]}` : ""}`;
      serverClockOffsetMs += (message.serverTime - Date.now() - serverClockOffsetMs) * 0.08;
      snapshotHistory.push({
        tick: message.tick,
        receivedAt: Date.now(),
        serverTime: message.serverTime,
        players: message.players,
        projectiles: message.projectiles,
        pickups: message.pickups,
      });
      while (snapshotHistory.length > 24) {
        snapshotHistory.shift();
      }
      reconcileLocalPlayer(message.players.find((player) => player.id === localId));
      updateOwnedWeaponUi(message.players.find((player) => player.id === localId));
      if (restorePreferredWeapon && localPredicted) {
        restorePreferredWeapon = false;
        try {
          const preferred = readWeaponPreference(localStorage, currentWeaponChoices());
          if (preferred) selectWeaponFromMenu(preferred.index, false);
        } catch { /* Browser storage can be disabled. */ }
      }
      playersLabel.textContent = String(message.players.length);
      break;
    case "event":
      handleGameEvent(message.event);
      break;
    case "notice":
      mapSelect.value = selectedMap;
      console.info(message.message);
      break;
  }
}

function handleGameEvent(event: ServerGameEvent): void {
  if (event.kind === "projectileTerminate") {
    for (let index = localProjectileEffects.length - 1; index >= 0; index -= 1) {
      if (matchesProjectileTermination(localProjectileEffects[index], event)) {
        localProjectileEffects.splice(index, 1);
      }
    }
    return;
  }
  const predicted = consumePredictedLocalEvent(event);
  if (!predicted && event.sound) {
    playGameEventSound(event);
  }
  switch (event.kind) {
    case "fire":
      if (
        !predicted &&
        event.weaponName !== "Combat Knife" &&
        event.weaponName !== "Punch"
      ) {
        addMuzzleFlash(event);
        addShell(event);
      }
      break;
    case "hit":
      emitBloodSplatters(event.x, event.y, event.impactVX, event.impactVY, 14);
      addVisualEffect({
        kind: "blood",
        x: event.x,
        y: event.y,
        bornAt: Date.now(),
        duration: 360,
      });
      break;
    case "death":
      recordDeathPresentation(event);
      if ((event.targetId ?? event.playerId) === localId) {
        audio.play("playerdeath.wav");
      }
      emitBloodSplatters(event.x, event.y, event.impactVX, event.impactVY, 28);
      addVisualEffect({
        kind: "blood",
        x: event.x,
        y: event.y,
        bornAt: Date.now(),
        duration: 620,
      });
      break;
    case "objectivePickup":
    case "objectiveReturn":
    case "objectiveCapture":
      recordObjectivePresentation(event);
      if (event.kind === "objectiveCapture") {
        addVisualEffect({
          kind: "spawn",
          x: event.x,
          y: event.y,
          bornAt: Date.now(),
          duration: 520,
        });
      }
      break;
    case "explosion":
      emitExplosionDebris(event.x, event.y);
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

function playGameEventSound(event: ServerGameEvent): void {
  if (!event.sound) return;
  const sound = event.kind === "death" && event.sound === "death.wav"
    ? ["death.wav", "death2.wav", "death3.wav"][Math.floor(Math.random() * 3)]!
    : event.sound;
  if (event.soundGlobal) {
    audio.play(sound);
    return;
  }
  const authoritativeLocal = snapshots.players.find((player) => player.id === localId);
  const listener = localPredicted ?? authoritativeLocal ?? camera;
  for (const instruction of soldatSpatialAudioInstructions(
    sound,
    listener,
    { x: event.x, y: event.y },
    // The original cvar is optional; enabling it preserves near audio and
    // adds the native distant battle layer out to 1,500 world units.
    { battleEffects: true },
  )) {
    audio.play(instruction.file, instruction.volume, instruction.pan);
  }
}

function recordObjectivePresentation(event: ServerGameEvent): void {
  const objective = event.objectiveKind === "yellow"
    ? "Yellow Flag"
    : event.objectiveKind === "bow"
      ? "Rambo Bow"
      : `${event.objectiveKind === "bravo" ? "Bravo" : "Alpha"} Flag`;
  const text = event.message ?? (
    event.kind === "objectivePickup"
      ? `${event.playerName ?? "A player"} got the ${objective}`
      : `${objective} returned`
  );
  const team = event.team ?? event.playerTeam ?? 0;
  const color = team === 1
    ? 0xffea3530
    : team === 2
      ? 0xff356bea
      : 0xfff0e86a;
  killPresentation = {
    ...killPresentation,
    bigMessage: {
      text,
      color,
      remainingTicks: event.kind === "objectiveCapture" ? 7 * 60 : 6 * 60,
    },
  };
}

function recordDeathPresentation(event: ServerGameEvent): void {
  const victimId = event.targetId ?? event.playerId;
  if (!victimId) {
    return;
  }
  const killerId = event.playerId ?? victimId;
  const killer = presentationPlayer(killerId);
  const victim = presentationPlayer(victimId);
  const death: KillPresentationDeath = {
    killerId,
    victimId,
    killerName: presentationPlayerName(event.playerName, killer, killerId),
    victimName: presentationPlayerName(event.targetName, victim, victimId),
    killerKills:
      typeof event.playerScore === "number" && Number.isFinite(event.playerScore)
        ? Math.trunc(event.playerScore)
        : killer?.kills ?? 0,
    killerTeam: event.playerTeam ?? killer?.team ?? 0,
    victimTeam: event.targetTeam ?? victim?.team ?? 0,
    weaponIndex: event.weaponIndex ?? killer?.weaponIndex,
    weaponName: event.weaponName ?? killer?.weaponName,
    bulletStyle: event.bulletStyle,
  };
  killPresentation = recordKillPresentationDeath(
    killPresentation,
    death,
    localId,
  );
}

function presentationPlayer(id: string): SnapshotPlayer | undefined {
  return snapshots.players.find((player) => player.id === id) ??
    snapshotHistory.at(-1)?.players.find((player) => player.id === id);
}

function presentationPlayerName(
  eventName: string | undefined,
  snapshot: SnapshotPlayer | undefined,
  id: string,
): string {
  const name = eventName?.trim();
  if (name) {
    return name;
  }
  return snapshot?.name ?? (id === localId ? playerName : id);
}

function resetKillPresentation(): void {
  killPresentation = createKillPresentationState();
  killPresentationAccumulator = 0;
  lastKillPresentationFrameAt = performance.now();
}

function advanceKillPresentation(now: number): void {
  if (now <= 0) {
    return;
  }
  if (lastKillPresentationFrameAt <= 0 || now < lastKillPresentationFrameAt) {
    lastKillPresentationFrameAt = now;
    return;
  }
  // Run the presentation on whole Soldat ticks while remaining independent of
  // RAF refresh rate. Bound a suspended tab's catch-up work like player render
  // interpolation does; active 60/120/144 Hz rendering remains tick-identical.
  const elapsed = Math.min((now - lastKillPresentationFrameAt) / 1000, 0.25);
  lastKillPresentationFrameAt = now;
  killPresentationAccumulator += elapsed;
  const ticks = Math.floor(killPresentationAccumulator / SOLDAT_TICK_SECONDS);
  killPresentationAccumulator -= ticks * SOLDAT_TICK_SECONDS;
  for (let tick = 0; tick < ticks; tick += 1) {
    killPresentation = tickKillPresentation(killPresentation);
  }
}

function addVisualEffect(effect: VisualEffect): void {
  visualEffects.push(effect);
  if (visualEffects.length > MAX_VISUAL_EFFECTS) {
    visualEffects.splice(0, visualEffects.length - MAX_VISUAL_EFFECTS);
  }
}

function addWorldParticle(particle: WorldParticle): void {
  worldParticles.push(particle);
  if (worldParticles.length > MAX_WORLD_PARTICLES) {
    worldParticles.splice(0, worldParticles.length - MAX_WORLD_PARTICLES);
  }
}

function emitBloodSplatters(
  x: number,
  y: number,
  impactVX: number | undefined,
  impactVY: number | undefined,
  count: number,
): void {
  const direction = normalize({
    x: impactVX ?? (Math.random() - 0.5),
    y: impactVY ?? -0.35,
  });
  for (let i = 0; i < count; i += 1) {
    const spread = (Math.random() - 0.5) * 1.45;
    const speed = 45 + Math.random() * 155;
    const angle = Math.atan2(direction.y, direction.x) + spread;
    addWorldParticle({
      kind: "blood",
      x: x + (Math.random() - 0.5) * 7,
      y: y + (Math.random() - 0.5) * 9,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed - 25 - Math.random() * 50,
      bornAt: Date.now(),
      duration: 520 + Math.random() * 430,
      gravity: 420,
      drag: 0.16,
      scale: 0.18 + Math.random() * 0.28,
      spin: (Math.random() - 0.5) * 8,
      spritePath:
        Math.random() < 0.45
          ? "/assets/shared/sparks-gfx/lilblood.png"
          : "/assets/shared/sparks-gfx/blood.png",
    });
  }
}

function emitExplosionDebris(x: number, y: number): void {
  for (let i = 0; i < 34; i += 1) {
    const angle = Math.random() * Math.PI * 2;
    const speed = 55 + Math.random() * 255;
    const smoke = i < 16;
    addWorldParticle({
      kind: smoke ? "smoke" : "dirt",
      x: x + (Math.random() - 0.5) * 18,
      y: y + (Math.random() - 0.5) * 18,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed - Math.random() * 75,
      bornAt: Date.now(),
      duration: smoke ? 820 + Math.random() * 620 : 500 + Math.random() * 420,
      gravity: smoke ? -42 : 620,
      drag: smoke ? 0.55 : 0.22,
      scale: smoke ? 0.22 + Math.random() * 0.34 : 0.12 + Math.random() * 0.16,
      spin: (Math.random() - 0.5) * 6,
      spritePath: smoke
        ? Math.random() < 0.5
          ? "/assets/shared/sparks-gfx/smoke.png"
          : "/assets/shared/sparks-gfx/bigsmoke.png"
        : Math.random() < 0.5
          ? "/assets/shared/sparks-gfx/sand.png"
          : "/assets/shared/sparks-gfx/odlamek1.png",
    });
  }
}

function emitFootDust(player: SnapshotPlayer, facing: number): void {
  const now = Date.now();
  const previous = lastFootDustByPlayer.get(player.id) ?? 0;
  if (now - previous < 95 || Math.abs(player.vx) < 95 || !player.onGround) {
    return;
  }
  lastFootDustByPlayer.set(player.id, now);
  const speed = clamp(Math.abs(player.vx) / 430, 0.35, 1.25);
  for (let i = 0; i < 3; i += 1) {
    addWorldParticle({
      kind: "dust",
      x: player.x - facing * (2 + Math.random() * 8),
      y: player.y + 4 + Math.random() * 3,
      vx: -Math.sign(player.vx || facing) * (18 + Math.random() * 40) * speed,
      vy: -18 - Math.random() * 42,
      bornAt: now,
      duration: 360 + Math.random() * 220,
      gravity: 160,
      drag: 0.45,
      scale: 0.1 + Math.random() * 0.12,
      spin: (Math.random() - 0.5) * 5,
      spritePath:
        Math.random() < 0.6
          ? "/assets/shared/sparks-gfx/sand.png"
          : "/assets/shared/sparks-gfx/puff.png",
    });
  }
}

function draw(now = 0): void {
  requestAnimationFrame(draw);
  pumpInputClock(performance.now());
  updateFps(now);
  advanceKillPresentation(now);
  if (!map) {
    context.clearRect(0, 0, canvasWidth, canvasHeight);
    return;
  }

  updateMouseWorld();
  updateInputFromControls();
  const simulationDt = simulationFrameSeconds(now);

  const players = renderPlayers(now, simulationDt);
  // Authoritative matching claims predicted effects before the latter are
  // collected, guaranteeing one rendered object even on the first snapshot.
  const authoritativeProjectiles = renderProjectiles();
  const localProjectiles = renderLocalProjectileEffects();
  const projectiles = [...authoritativeProjectiles, ...localProjectiles];
  const pickups = interpolateWeaponPickups();
  const local = players.find((player) => player.id === localId);
  if (local) {
    updateCamera(local, simulationDt);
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
  drawWeaponPickups(pickups, viewBounds);
  drawObjectives(players, viewBounds);
  drawJetTrails(viewBounds);
  drawPlayers(players, viewBounds);
  drawWorldParticles(viewBounds);
  drawVisualEffects(viewBounds);
  drawStaticMapLayer(map, 1, viewBounds);
  context.restore();
  drawDefaultInterface(local);
  drawKillPresentation();
}

function drawObjectives(players: SnapshotPlayer[], viewBounds: Bounds): void {
  if (!roundState) return;
  for (const objective of roundState.objectives) {
    const carrier = objective.carrierId
      ? players.find((player) => player.id === objective.carrierId)
      : undefined;
    const position = objectivePresentationPosition(
      objective,
      carrier,
      carrier ? gostekFlagAttachmentOffset(carrier) : undefined,
    );
    if (position.x < viewBounds.minX - 40 || position.x > viewBounds.maxX + 40 || position.y < viewBounds.minY - 40 || position.y > viewBounds.maxY + 40) continue;
    const color = objective.kind === "alpha" ? "#e3443e"
      : objective.kind === "bravo" ? "#3d8eff"
      : objective.kind === "bow" ? "#d2a65a" : "#f5df3d";
    context.save();
    context.translate(position.x, position.y);
    context.strokeStyle = "#17120b";
    context.fillStyle = color;
    context.lineWidth = 2;
    context.beginPath();
    context.moveTo(-2, 12);
    context.lineTo(-2, -14);
    context.lineTo(15, -9);
    context.lineTo(-2, -2);
    context.closePath();
    context.fill();
    context.stroke();
    context.restore();
  }
}

function drawWeaponPickups(pickups: SnapshotWeaponPickup[], viewBounds: Bounds): void {
  for (const pickup of pickups) {
    const kitKind = snapshotMapKitKind(pickup.weaponIndex, pickup.weaponName);
    if (kitKind) {
      if (!pointInBounds(pickup.x, pickup.y, viewBounds, 28)) continue;
      const kit = drawableFor(
        kitKind === "medical"
          ? "/assets/shared/textures/objects/medikit.png"
          : "/assets/shared/textures/objects/grenadekit.png",
      );
      if (kit) {
        // BoxSkeleton loads kit.po at 2.15: its native quad is 10.75 × 8.6.
        context.drawImage(kit, pickup.x, pickup.y, 10.75, 8.6);
      }
      continue;
    }
    if (!weaponPickupBitmapVisible(pickup.ageTicks)) continue;
    if (!pointInBounds(pickup.x, pickup.y, viewBounds, 48)) continue;
    const sprite = weaponSprite(pickup.weaponName, pickup.flipped === true);
    const knifeGeometry = droppedKnifeRenderGeometry(pickup);
    context.save();
    if (sprite && knifeGeometry) {
      const width = drawableWidth(sprite) * DROPPED_KNIFE_TEXTURE_SCALE;
      const height = drawableHeight(sprite) * DROPPED_KNIFE_TEXTURE_SCALE;
      context.translate(
        knifeGeometry.drawX + knifeGeometry.pivotX,
        knifeGeometry.drawY + knifeGeometry.pivotY,
      );
      context.rotate(knifeGeometry.rotation);
      context.drawImage(
        sprite,
        -knifeGeometry.pivotX,
        -knifeGeometry.pivotY,
        width,
        height,
      );
      context.restore();
      continue;
    }
    context.translate(pickup.x, pickup.y);
    const moving = Math.hypot(pickup.vx, pickup.vy) > 0.1;
    context.rotate(moving ? Math.atan2(pickup.vy, pickup.vx) : pickup.ageTicks * 0.045);
    if (sprite) {
      const scale = pickup.weaponName === "Combat Knife" ? 0.33 : 0.27;
      const width = drawableWidth(sprite) * scale;
      const height = drawableHeight(sprite) * scale;
      context.drawImage(sprite, -width / 2, -height / 2, width, height);
    } else {
      context.fillStyle = "#d8c58d";
      context.fillRect(-8, -3, 16, 6);
    }
    context.restore();
  }
}

function drawDefaultInterface(player: SnapshotPlayer | undefined): void {
  if (!player || !map) {
    return;
  }

  const layout = createDefaultInterfaceLayout(projection.gameWidth);
  const weapon = weapons[player.weaponIndex];
  const ammoCapacity = Math.max(1, weapon?.ammo ?? player.ammoInClip);
  const ammoProgress = player.reloading
    ? player.reloadProgress
    : player.ammoInClip / ammoCapacity;
  const fireProgress = weapon
    ? (localPredicted?.fireCooldown ?? 0) / Math.max(0.001, fireIntervalSeconds(weapon))
    : 0;

  context.save();
  context.translate(projection.offsetX, projection.offsetY);
  context.scale(projection.scale, projection.scale);
  context.imageSmoothingEnabled = false;

  drawDefaultInterfaceSprite(DEFAULT_INTERFACE_ASSETS.health, layout.healthIcon);
  drawDefaultInterfaceBar(
    DEFAULT_INTERFACE_ASSETS.healthBar,
    layout.healthBar,
    player.health / SOLDAT_DEFAULT_HEALTH,
  );
  drawDefaultInterfaceSprite(DEFAULT_INTERFACE_ASSETS.ammo, layout.ammoIcon);
  drawDefaultInterfaceBar(
    DEFAULT_INTERFACE_ASSETS.reloadBar,
    layout.ammoBar,
    ammoProgress,
  );
  drawDefaultInterfaceSprite(
    DEFAULT_INTERFACE_ASSETS.fireBarBackground,
    layout.fireBarBackground,
  );
  drawDefaultInterfaceBar(
    DEFAULT_INTERFACE_ASSETS.fireBar,
    layout.fireBar,
    fireProgress,
    false,
  );
  drawDefaultInterfaceSprite(DEFAULT_INTERFACE_ASSETS.jet, layout.jetIcon);
  drawDefaultInterfaceBar(
    DEFAULT_INTERFACE_ASSETS.jetBar,
    layout.jetBar,
    player.jetFuel / Math.max(1, jetFuelLimitForMap(map)),
  );
  drawTeamScoreInterface();

  if (player.health > 0) {
    drawDefaultInterfaceText(
      String(player.ammoInClip),
      layout.bulletsText,
      "#f2f428",
      "right",
    );
    drawDefaultInterfaceText(
      player.weaponName,
      layout.weaponText,
      "#fff5b1",
      "right",
    );
  }

  if (player.health <= 0) {
    drawRespawnStatus(player, layout);
  }
  if (player.health > 0 && !configPanelOpen && !leaderboard.open && !leaderboard.matchOpen) {
    drawDefaultInterfaceCursor();
  }
  context.restore();
}

function drawTeamScoreInterface(): void {
  if (
    !roundState ||
    !["ctf", "infiltration", "htf", "teammatch"].includes(roundState.mode)
  ) return;

  const teamCount = roundState.mode === "teammatch" ? 4 : 2;
  const layout = createDefaultTeamBoxLayout(
    projection.gameWidth,
    teamCount,
  );
  const background = drawableFor(DEFAULT_INTERFACE_ASSETS.back);
  if (background) {
    context.save();
    context.globalAlpha = (200 * 0.56) / 255;
    context.drawImage(
      background,
      layout.background.x,
      layout.background.y,
      layout.background.width,
      layout.background.height,
    );
    context.restore();
  }

  const colors = ["", "rgb(210, 15, 5)", "rgb(5, 15, 210)", "rgb(210, 210, 5)", "rgb(5, 210, 5)"];
  const teams = Array.from({ length: teamCount }, (_, index) => index + 1)
    .sort((left, right) =>
      roundState!.teamScores[right]! - roundState!.teamScores[left]! || left - right
    );
  for (let row = 0; row < teams.length; row += 1) {
    const team = teams[row]!;
    drawDefaultInterfaceText(
      String(roundState.teamScores[team] ?? 0),
      layout.scoreRows[row]!,
      colors[team]!,
      "left",
    );
  }

  if (roundState.mode === "ctf") {
    const alpha = roundState.objectives.find((objective) => objective.kind === "alpha");
    const bravo = roundState.objectives.find((objective) => objective.kind === "bravo");
    if (alpha && alpha.status !== "base") {
      drawTintedNoFlag(layout.alphaFlagAway, "#ff0000");
    }
    if (bravo && bravo.status !== "base") {
      drawTintedNoFlag(layout.bravoFlagAway, "#0000ff");
    }
  } else if (roundState.mode === "infiltration") {
    const bravo = roundState.objectives.find((objective) => objective.kind === "bravo");
    if (bravo && bravo.status !== "base") {
      drawTintedNoFlag(layout.centeredFlag, "#0000ff");
    }
  } else if (roundState.mode === "htf") {
    const flag = roundState.objectives.find((objective) => objective.kind === "yellow");
    const carrier = flag?.carrierId
      ? snapshots.players.find((player) => player.id === flag.carrierId)
      : undefined;
    if (flag?.status === "carried" && carrier) {
      drawTintedNoFlag(layout.centeredFlag, carrier.team === 1 ? "#ff0000" : "#0000ff");
    }
  }
}

function drawTintedNoFlag(point: InterfacePoint, color: string): void {
  const sprite = drawableFor(DEFAULT_INTERFACE_ASSETS.noFlag);
  if (!sprite) return;
  const size = 16;
  const tinted = document.createElement("canvas");
  tinted.width = size;
  tinted.height = size;
  const tintedContext = tinted.getContext("2d");
  if (!tintedContext) return;
  tintedContext.imageSmoothingEnabled = false;
  tintedContext.drawImage(sprite, 0, 0, size, size);
  tintedContext.globalCompositeOperation = "source-in";
  tintedContext.fillStyle = color;
  tintedContext.fillRect(0, 0, size, size);
  context.drawImage(tinted, point.x, point.y, size, size);
}

function drawKillPresentation(): void {
  const rows = layoutKillConsoleRows(
    killPresentation.rows,
    projection.gameWidth,
  );
  if (rows.length === 0 && !killPresentation.bigMessage) {
    return;
  }

  context.save();
  context.translate(projection.offsetX, projection.offsetY);
  context.scale(projection.scale, projection.scale);
  context.imageSmoothingEnabled = false;

  const message = killPresentation.bigMessage;
  const messageAlpha = bigMessageAlpha(message);
  if (message && messageAlpha > 0) {
    context.save();
    context.font = `${BIG_MESSAGE_FONT_SIZE}px "Soldat Interface", sans-serif`;
    const stretchedWidth =
      context.measureText(message.text).width * BIG_MESSAGE_FONT_STRETCH;
    const fit = Math.min(
      1,
      (projection.gameWidth * 0.7) / Math.max(1, stretchedWidth),
    );
    const scaleX = BIG_MESSAGE_FONT_STRETCH * fit;
    context.translate(projection.gameWidth / 2, BIG_MESSAGE_Y);
    context.scale(scaleX, fit);
    context.textAlign = "center";
    context.textBaseline = "alphabetic";

    // GfxTextShadow is an independently colored pass in the source. Drawing
    // it separately avoids Canvas globalAlpha also dimming the shadow.
    const shadowAlpha = Math.trunc(
      Math.pow(messageAlpha / 255, 4) * messageAlpha,
    );
    context.fillStyle = sourceColorWithAlpha(0, shadowAlpha);
    context.fillText(
      message.text,
      1 / Math.max(Number.EPSILON, scaleX),
      1 / Math.max(Number.EPSILON, fit),
    );
    context.fillStyle = sourceColorWithAlpha(message.color, messageAlpha);
    context.fillText(message.text, 0, 0);
    context.restore();
  }

  // The source renders every weapon sprite pass before the console's text
  // pass, so preserve that ordering when rows overlap tightly.
  for (const row of rows) {
    if (!row.iconPath) {
      continue;
    }
    const icon = drawableFor(row.iconPath);
    if (!icon) {
      continue;
    }
    context.save();
    context.globalAlpha = KILL_CONSOLE_ICON_ALPHA / 255;
    context.drawImage(
      icon,
      row.iconX,
      row.iconY,
      drawableWidth(icon) * KILL_CONSOLE_ICON_SCALE,
      drawableHeight(icon) * KILL_CONSOLE_ICON_SCALE,
    );
    context.restore();
  }

  for (const row of rows) {
    context.save();
    context.translate(row.textRightX, row.textY);
    context.scale(KILL_CONSOLE_FONT_STRETCH, 1);
    context.font = `${row.fontSize}px "Soldat Interface", sans-serif`;
    context.textAlign = "right";
    context.textBaseline = "top";
    context.fillStyle = "#000000";
    context.fillText(
      row.text,
      1 / KILL_CONSOLE_FONT_STRETCH,
      1,
    );
    context.fillStyle = sourceColorWithAlpha(
      row.color,
      KILL_CONSOLE_TEXT_ALPHA,
    );
    context.fillText(row.text, 0, 0);
    context.restore();
  }

  context.restore();
}

function sourceColorWithAlpha(color: number, alpha: number): string {
  const byteAlpha = clamp(Math.trunc(alpha), 0, 255)
    .toString(16)
    .padStart(2, "0");
  return `${sourceColorCss(color)}${byteAlpha}`;
}

function drawDefaultInterfaceSprite(
  path: string,
  point: InterfacePoint,
  alpha = 1,
): void {
  const sprite = drawableFor(path);
  if (!sprite) {
    return;
  }
  const scale = defaultInterfaceTextureScale(path);
  context.save();
  context.globalAlpha = alpha;
  context.drawImage(
    sprite,
    point.x,
    point.y,
    drawableWidth(sprite) * scale,
    drawableHeight(sprite) * scale,
  );
  context.restore();
}

function drawDefaultInterfaceBar(
  path: string,
  point: InterfacePoint,
  progress: number,
  leftAligned = true,
): void {
  const sprite = drawableFor(path);
  if (!sprite) {
    return;
  }
  const width = drawableWidth(sprite);
  const height = drawableHeight(sprite);
  const crop = defaultInterfaceBarCrop(width, height, progress, leftAligned);
  if (crop.sourceWidth <= 0) {
    return;
  }
  const scale = defaultInterfaceTextureScale(path);
  context.drawImage(
    sprite,
    crop.sourceX,
    crop.sourceY,
    crop.sourceWidth,
    crop.sourceHeight,
    point.x,
    point.y,
    crop.sourceWidth * scale,
    crop.sourceHeight * scale,
  );
}

function drawDefaultInterfaceText(
  text: string,
  point: InterfacePoint,
  color: string,
  align: CanvasTextAlign,
): void {
  context.save();
  context.font = '12px "Soldat Interface", sans-serif';
  context.textAlign = align;
  context.textBaseline = "top";
  context.fillStyle = color;
  context.fillText(text, point.x, point.y);
  context.restore();
}

function drawRespawnStatus(
  player: SnapshotPlayer,
  layout: ReturnType<typeof createDefaultInterfaceLayout>,
): void {
  const background = drawableFor(DEFAULT_INTERFACE_ASSETS.back);
  if (background) {
    context.save();
    context.globalAlpha = (200 * 0.56) / 255;
    context.drawImage(
      background,
      layout.respawnBack.x,
      layout.respawnBack.y,
      layout.respawnBack.width,
      layout.respawnBack.height,
    );
    context.restore();
  }
  if (player.respawnCounter > 0) {
    drawDefaultInterfaceText(
      `Respawn in... ${(player.respawnCounter / 60).toFixed(1)}`,
      layout.respawnText,
      "rgb(255, 65, 55)",
      "left",
    );
  }
}

function drawDefaultInterfaceCursor(): void {
  const cursor = drawableFor(DEFAULT_INTERFACE_ASSETS.cursor);
  if (!cursor) {
    return;
  }
  const scale = defaultInterfaceTextureScale(DEFAULT_INTERFACE_ASSETS.cursor);
  const width = drawableWidth(cursor) * scale;
  const height = drawableHeight(cursor) * scale;
  const x = (mouse.x - projection.offsetX) / projection.scale - width / 2;
  const y = (mouse.y - projection.offsetY) / projection.scale - height / 2;
  context.save();
  context.globalAlpha = 200 / 255;
  context.drawImage(cursor, x, y, width, height);
  context.restore();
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

function updateCamera(player: SnapshotPlayer, dt: number): void {
  const gameMouseX = clamp(
    (mouse.x - projection.offsetX) / projection.scale,
    0,
    projection.gameWidth,
  );
  const gameMouseY = clamp(
    (mouse.y - projection.offsetY) / projection.scale,
    0,
    projection.gameHeight,
  );
  // OpenSoldat UpdateFrame.pas:315-337. r_zoom is zero here and the current
  // reduced simulation has not yet implemented the sniper AimDistCoef state.
  const aimOffset = soldatCameraAimOffset(
    { x: gameMouseX, y: gameMouseY },
    projection.gameWidth,
    projection.gameHeight,
    SOLDAT_DEFAULT_AIM_DISTANCE,
  );

  const next = stepSoldatCameraElapsed(camera, player, aimOffset, dt);
  camera.x = next.x;
  camera.y = next.y;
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
  const halfHeight = projection.gameHeight / 2;
  const top = soldatBackgroundColorAt(activeMap, camera.y - halfHeight, projection.gameHeight);
  const bottom = soldatBackgroundColorAt(
    activeMap,
    camera.y + halfHeight,
    projection.gameHeight,
  );
  const gradient = context.createLinearGradient(0, 0, 0, canvasHeight);
  gradient.addColorStop(0, rgba(top));
  gradient.addColorStop(1, rgba(bottom));
  context.fillStyle = gradient;
  context.fillRect(0, 0, canvasWidth, canvasHeight);
}

function applyWorldTransform(): void {
  context.translate(
    projection.offsetX + projection.viewportWidth / 2,
    projection.offsetY + projection.viewportHeight / 2,
  );
  context.scale(projection.scale, projection.scale);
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

  context.lineWidth = 1 / projection.scale;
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

function drawProjectiles(projectiles: RenderProjectile[], viewBounds: Bounds): void {
  context.save();
  context.lineCap = "round";
  for (const projectile of projectiles) {
    if (
      projectile.ageTicks !== undefined &&
      !projectileBitmapVisible(projectile.bulletStyle, projectile.ageTicks)
    ) {
      continue;
    }
    const geometry = projectileRenderGeometry(projectile);
    if (!pointInBounds(geometry.headX, geometry.headY, viewBounds, 96)) {
      continue;
    }
    const sprite = projectileSprite(projectile, geometry.velocityX);
    const speedLine = Math.max(5, geometry.speedPerTick);
    drawProjectileTrail(
      projectile,
      geometry.angle,
      speedLine,
      geometry.headX,
      geometry.headY,
    );
    if (sprite) {
      context.save();
      if (projectile.bulletStyle === 13) {
        // Bullets.pas supplies pivot (4,1), not a scale. Gfx.pas applies the
        // stock 1/4.5 texture scale before rotating around that world pivot.
        const width = drawableWidth(sprite) * THROWN_KNIFE_TEXTURE_SCALE;
        const height = drawableHeight(sprite) * THROWN_KNIFE_TEXTURE_SCALE;
        context.translate(
          geometry.headX + THROWN_KNIFE_PIVOT_X,
          geometry.headY + THROWN_KNIFE_PIVOT_Y,
        );
        context.rotate(
          thrownKnifeCanvasRotation(projectile.timeoutTicks, geometry.velocityX),
        );
        context.drawImage(
          sprite,
          -THROWN_KNIFE_PIVOT_X,
          -THROWN_KNIFE_PIVOT_Y,
          width,
          height,
        );
      } else {
        context.translate(geometry.headX, geometry.headY);
        context.rotate(geometry.angle);
        const scale = projectile.bulletStyle === 4 || projectile.bulletStyle === 12
          ? 0.34
          : 0.22;
        const width = drawableWidth(sprite) * scale;
        const height = drawableHeight(sprite) * scale;
        // Native velocity-led sprites are anchored at the leading tip. Their
        // bitmap body extends backward along the shot instead of straddling
        // the physics position.
        const anchorX = projectileVelocityLed(projectile.bulletStyle)
          ? -width
          : -width / 2;
        context.drawImage(sprite, anchorX, -height / 2, width, height);
      }
      context.restore();
    } else {
      context.lineWidth = Math.max(2, projectile.radius * 1.4) / projection.scale;
      context.strokeStyle = projectile.color;
      context.beginPath();
      context.moveTo(
        geometry.headX - Math.cos(geometry.angle) * speedLine,
        geometry.headY - Math.sin(geometry.angle) * speedLine,
      );
      context.lineTo(geometry.headX, geometry.headY);
      context.stroke();
    }
  }
  context.restore();
}

function drawProjectileTrail(
  projectile: RenderProjectile,
  angle: number,
  speedLine: number,
  headX: number,
  headY: number,
): void {
  const color = projectileTrailColor(projectile);
  const length = projectileTrailLength(projectile, speedLine);
  if (length <= 0) {
    return;
  }
  const tailX = headX - Math.cos(angle) * length;
  const tailY = headY - Math.sin(angle) * length;
  const gradient = context.createLinearGradient(tailX, tailY, headX, headY);
  gradient.addColorStop(0, color.replace("ALPHA", "0"));
  gradient.addColorStop(0.35, color.replace("ALPHA", "0.28"));
  gradient.addColorStop(1, color.replace("ALPHA", projectile.bulletStyle === 4 ? "0.88" : "0.62"));

  context.save();
  context.globalCompositeOperation = "lighter";
  context.lineCap = "round";
  context.lineWidth = projectileTrailWidth(projectile) / projection.scale;
  context.strokeStyle = gradient;
  context.beginPath();
  context.moveTo(tailX, tailY);
  context.lineTo(headX, headY);
  context.stroke();
  context.restore();
}

function projectileVisualAgeTicks(projectile: RenderProjectile): number {
  if (projectile.ageTicks !== undefined) return projectile.ageTicks;
  const now = performance.now();
  if (projectileFirstSeenAt.size > 2048) projectileFirstSeenAt.clear();
  const firstSeen = projectileFirstSeenAt.get(projectile.id) ?? now;
  projectileFirstSeenAt.set(projectile.id, firstSeen);
  return (now - firstSeen) / (SOLDAT_TICK_SECONDS * 1000);
}

function projectileTrailLength(projectile: SnapshotProjectile, speedLine: number): number {
  switch (projectile.bulletStyle) {
    case 13:
      return 0;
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
    if (player.health <= 0) {
      continue;
    }
    const facing = player.direction;
    if (player.jetting) {
      emitJetTrail(player, facing);
    }
    if (
      player.onGround &&
      (player.legsAnimation === "run" ||
        player.legsAnimation === "runBack" ||
        player.legsAnimation === "crouchRun" ||
        player.legsAnimation === "crouchRunBack")
    ) {
      emitFootDust(player, facing);
    }
    context.save();
    context.translate(player.x, player.y);

    if (player.jetting) {
      context.save();
      context.scale(facing, 1);
      drawJetFlames(player);
      context.restore();
    }
    drawGostek(player, facing);

    context.restore();

    drawNameplate(player);
  }
}

function drawNameplate(player: SnapshotPlayer): void {
  context.save();
  context.font = `${12 / projection.scale}px system-ui, sans-serif`;
  context.textAlign = "center";
  context.textBaseline = "bottom";
  context.fillStyle = "rgba(0, 0, 0, 0.6)";
  context.fillText(
    player.name,
    player.x + 1 / projection.scale,
    player.y + GOSTEK_NAME_Y + 1 / projection.scale,
  );
  context.fillStyle = "#fffaf0";
  context.fillText(player.name, player.x, player.y + GOSTEK_NAME_Y);
  context.restore();
}

function trianglePath(polygon: PmsPolygon): void {
  context.moveTo(polygon.vertices[0].x, polygon.vertices[0].y);
  context.lineTo(polygon.vertices[1].x, polygon.vertices[1].y);
  context.lineTo(polygon.vertices[2].x, polygon.vertices[2].y);
  context.closePath();
}

function renderPlayers(now: number, dt: number): SnapshotPlayer[] {
  const interpolated = interpolatePlayers();
  if (!localId || !localPredicted || !map) {
    localRenderedPosition = undefined;
    return interpolated;
  }
  const localSnapshot = snapshots.players.find((player) => player.id === localId);
  const predicted = snapshotFromLocalPlayer(localPredicted, localSnapshot);
  localVisualCorrection = decayVisualCorrection(localVisualCorrection, dt);
  const betweenTicks = interpolateCollisionResolvedPlayerPosition(
    localPredicted,
    map,
    localPredictionTickFraction(now),
  );
  const visualDeltaX = betweenTicks.x + localVisualCorrection.x - predicted.x;
  const visualDeltaY = betweenTicks.y + localVisualCorrection.y - predicted.y;
  predicted.x = betweenTicks.x + localVisualCorrection.x;
  predicted.y = betweenTicks.y + localVisualCorrection.y;
  predicted.retainedPoint15X += visualDeltaX;
  predicted.retainedPoint15Y += visualDeltaY;
  predicted.retainedPoint16X += visualDeltaX;
  predicted.retainedPoint16Y += visualDeltaY;
  localRenderedPosition = { x: predicted.x, y: predicted.y };
  const withoutLocal = interpolated.filter((player) => player.id !== localId);
  return [...withoutLocal, predicted];
}

function renderProjectiles(): RenderProjectile[] {
  const remote = interpolateRemoteProjectiles().filter(
    (projectile) => !projectile.terrainTerminated,
  );
  const latestFrame = snapshotHistory.at(-1);
  const localAuthoritative = snapshots.projectiles
    .filter((projectile) => projectile.ownerId === localId)
    .map((projectile) => extrapolateLatestProjectile(projectile, latestFrame?.serverTime))
    .filter((projectile) => !projectile.terrainTerminated);
  return reconcileAuthoritativeProjectiles([...remote, ...localAuthoritative]);
}

function interpolateRemoteProjectiles(): RenderProjectile[] {
  const targetTime = Date.now() + serverClockOffsetMs - INTERPOLATION_DELAY_MS;
  if (snapshotHistory.length === 0) {
    return snapshots.projectiles.filter((projectile) => projectile.ownerId !== localId);
  }
  if (snapshotHistory.length < 2) {
    const frame = snapshotHistory[0];
    return frame.projectiles
      .filter((projectile) => projectile.ownerId !== localId)
      .map((projectile) =>
        extrapolateLatestProjectile(projectile, frame.serverTime, targetTime));
  }
  const afterIndex = snapshotHistory.findIndex((frame) => frame.serverTime >= targetTime);
  if (afterIndex === 0) {
    return snapshotHistory[0].projectiles.filter(
      (projectile) => projectile.ownerId !== localId,
    );
  }
  if (afterIndex === -1) {
    const frame = snapshotHistory.at(-1)!;
    return frame.projectiles
      .filter((projectile) => projectile.ownerId !== localId)
      .map((projectile) =>
        extrapolateLatestProjectile(projectile, frame.serverTime, targetTime));
  }
  const before = snapshotHistory[afterIndex - 1];
  const after = snapshotHistory[afterIndex];
  const t = interpolationAmount(before.serverTime, after.serverTime, targetTime);
  return after.projectiles
    .filter((projectile) => projectile.ownerId !== localId)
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
        timeoutTicks: lerp(previous.timeoutTicks, next.timeoutTicks, t),
        ...(previous.vx !== undefined && next.vx !== undefined
          ? { vx: lerp(previous.vx, next.vx, t) }
          : {}),
        ...(previous.vy !== undefined && next.vy !== undefined
          ? { vy: lerp(previous.vy, next.vy, t) }
          : {}),
      };
    });
}

function interpolateWeaponPickups(): SnapshotWeaponPickup[] {
  const targetTime = Date.now() + serverClockOffsetMs - INTERPOLATION_DELAY_MS;
  if (snapshotHistory.length === 0) {
    return snapshots.pickups;
  }
  if (snapshotHistory.length < 2) {
    const frame = snapshotHistory[0];
    return extrapolateLatestWeaponPickups(frame, targetTime);
  }
  const afterIndex = snapshotHistory.findIndex((frame) => frame.serverTime >= targetTime);
  if (afterIndex === 0) {
    return snapshotHistory[0].pickups;
  }
  if (afterIndex === -1) {
    return extrapolateLatestWeaponPickups(snapshotHistory.at(-1)!, targetTime);
  }
  const before = snapshotHistory[afterIndex - 1];
  const after = snapshotHistory[afterIndex];
  const t = interpolationAmount(before.serverTime, after.serverTime, targetTime);
  return after.pickups.map((next) => {
    const previous = before.pickups.find((pickup) => pickup.id === next.id);
    if (!previous) {
      return next;
    }
    const point2 =
      previous.oldX !== undefined &&
      previous.oldY !== undefined &&
      previous.point2X !== undefined &&
      previous.point2Y !== undefined &&
      previous.point2OldX !== undefined &&
      previous.point2OldY !== undefined &&
      next.oldX !== undefined &&
      next.oldY !== undefined &&
      next.point2X !== undefined &&
      next.point2Y !== undefined &&
      next.point2OldX !== undefined &&
      next.point2OldY !== undefined
        ? {
            oldX: lerp(previous.oldX, next.oldX, t),
            oldY: lerp(previous.oldY, next.oldY, t),
            point2X: lerp(previous.point2X, next.point2X, t),
            point2Y: lerp(previous.point2Y, next.point2Y, t),
            point2OldX: lerp(previous.point2OldX, next.point2OldX, t),
            point2OldY: lerp(previous.point2OldY, next.point2OldY, t),
          }
        : {};
    return {
      ...next,
      x: lerp(previous.x, next.x, t),
      y: lerp(previous.y, next.y, t),
      vx: lerp(previous.vx, next.vx, t),
      vy: lerp(previous.vy, next.vy, t),
      ageTicks: lerp(previous.ageTicks, next.ageTicks, t),
      ...point2,
    };
  });
}

function extrapolateLatestWeaponPickups(
  frame: SnapshotFrame,
  targetServerTime: number,
): SnapshotWeaponPickup[] {
  if (!map) return frame.pickups;
  const elapsedTicks = clamp(
    ((targetServerTime - frame.serverTime) / 1000) / SOLDAT_TICK_SECONDS,
    0,
    6,
  );
  return frame.pickups.map((pickup) =>
    extrapolateDroppedKnifePickup(pickup, map!, elapsedTicks));
}

function extrapolateLatestProjectile(
  projectile: SnapshotProjectile,
  serverTime: number | undefined,
  targetServerTime = Date.now() + serverClockOffsetMs,
): RenderProjectile {
  if (serverTime === undefined) {
    return projectile;
  }
  const elapsedTicks = clamp(
    ((targetServerTime - serverTime) / 1000) / SOLDAT_TICK_SECONDS,
    0,
    6,
  );
  if (projectile.bulletStyle === 13) {
    const vx = projectile.vx ??
      Math.fround((projectile.x - projectile.previousX) * 0.99) * 60;
    const vy = projectile.vy ??
      Math.fround((projectile.y - projectile.previousY) * 0.99) * 60;
    const state = thrownKnifeAuthoritativeRenderState(
      { ...projectile, vx, vy },
      elapsedTicks,
    );
    const terrainCollisionAge = map
      ? projectileMapCollisionAgeTicks(
        {
          id: projectile.id,
          ownerId: projectile.ownerId,
          fireId: projectile.fireId,
          pelletIndex: projectile.pelletIndex,
          x: projectile.x,
          y: projectile.y,
          previousX: projectile.previousX,
          previousY: projectile.previousY,
          vx,
          vy,
          timeoutTicks: Math.max(0, Math.ceil(projectile.timeoutTicks)),
          ttl: Math.max(0, projectile.timeoutTicks) / 60,
          gravityScale: SOLDAT_BULLET_GRAVITY_TICK * 60 * 60 / SIM_GRAVITY,
          radius: projectile.radius,
          damage: 0,
          explosionRadius: 0,
          weaponIndex: projectile.weaponIndex,
          weaponName: projectile.weaponName,
          bulletStyle: projectile.bulletStyle,
          color: projectile.color,
        },
        map,
        Math.max(1, Math.ceil(elapsedTicks)),
        snapshots.players.find((player) => player.id === projectile.ownerId)?.team ?? 0,
      )
      : undefined;
    return {
      ...projectile,
      x: state.x,
      y: state.y,
      previousX: state.x - state.velocityX,
      previousY: state.y - state.velocityY,
      timeoutTicks: state.timeoutTicks,
      renderVelocityX: state.velocityX,
      renderVelocityY: state.velocityY,
      terrainTerminated:
        terrainCollisionAge !== undefined && elapsedTicks >= terrainCollisionAge,
    };
  }
  const tickX = projectile.x - projectile.previousX;
  const tickY = projectile.y - projectile.previousY;
  const x = projectile.x + tickX * elapsedTicks;
  const y = projectile.y + tickY * elapsedTicks;
  return {
    ...projectile,
    x,
    y,
    previousX: x - tickX,
    previousY: y - tickY,
  };
}

function reconcileAuthoritativeProjectiles(
  projectiles: RenderProjectile[],
): RenderProjectile[] {
  const now = performance.now();
  const authoritativeIds = new Set<number>();
  const locallySimulatedKnifeIds = new Set<number>();
  const rendered = projectiles.map((projectile) => {
    if (projectile.ownerId !== localId || projectile.fireId <= 0) {
      return projectile;
    }
    authoritativeIds.add(projectile.id);
    const key = projectilePredictionKey(projectile);
    const effect = localProjectileEffects.find(
      (candidate) => projectilePredictionKey(candidate) === key,
    );
    if (!effect) {
      return projectile;
    }
    if (effect.bulletStyle === 13) {
      // Stock Soldat never replaces the owner's locally-created bullet with
      // the server echo. Presence still acknowledges/terminates it, but the
      // release-time client simulation remains the visual truth throughout.
      effect.authoritativeId ??= projectile.id;
      locallySimulatedKnifeIds.add(projectile.id);
      return projectile;
    }
    if (effect.authoritativeId === undefined) {
      effect.authoritativeId = projectile.id;
      const predictedAgeTicks =
        (now - effect.bornAt) / (SOLDAT_TICK_SECONDS * 1000);
      effect.correction =
        effect.predictedCollisionAgeTicks !== undefined &&
        predictedAgeTicks >= effect.predictedCollisionAgeTicks
          ? { x: 0, y: 0, previousX: 0, previousY: 0 }
          : projectileVisualCorrection(
              localProjectileSnapshot(effect, now),
              projectile,
            );
      effect.correctionAt = now;
    } else {
      const elapsedSeconds = Math.max(0, now - effect.correctionAt) / 1000;
      effect.correction = decayProjectileVisualCorrection(
        effect.correction,
        elapsedSeconds,
      );
      effect.correctionAt = now;
    }
    return {
      ...applyProjectileVisualCorrection(projectile, effect.correction),
      renderVelocityX: projectile.renderVelocityX,
      renderVelocityY: projectile.renderVelocityY,
      ageTicks: (now - effect.bornAt) / (SOLDAT_TICK_SECONDS * 1000),
    };
  });

  for (let index = localProjectileEffects.length - 1; index >= 0; index -= 1) {
    const effect = localProjectileEffects[index];
    if (
      effect.authoritativeId !== undefined &&
      !authoritativeIds.has(effect.authoritativeId)
    ) {
      localProjectileEffects.splice(index, 1);
    }
  }
  return rendered.filter(
    (projectile) => !locallySimulatedKnifeIds.has(projectile.id),
  );
}

function renderLocalProjectileEffects(): RenderProjectile[] {
  const now = performance.now();
  const rendered: SnapshotProjectile[] = [];
  for (let index = localProjectileEffects.length - 1; index >= 0; index -= 1) {
    const effect = localProjectileEffects[index];
    const age = (now - effect.bornAt) / 1000;
    const ageTicks = age / SOLDAT_TICK_SECONDS;
    if (effect.authoritativeId !== undefined && effect.bulletStyle !== 13) {
      continue;
    }
    const locallyTerminated =
      age > effect.visualTtl ||
      (effect.predictedCollisionAgeTicks !== undefined &&
        ageTicks >= effect.predictedCollisionAgeTicks);
    if (locallyTerminated) {
      // Keep an invisible knife identity briefly so a lagged server snapshot
      // cannot resurrect it after the local terrain/timeout termination.
      if (effect.bulletStyle === 13 && age <= effect.visualTtl + 1) {
        continue;
      }
      localProjectileEffects.splice(index, 1);
      continue;
    }
    rendered.push(localProjectileSnapshot(effect, now));
  }
  return rendered;
}

function localProjectileSnapshot(effect: LocalProjectileEffect, now: number): RenderProjectile {
  const age = (now - effect.bornAt) / 1000;
  if (effect.bulletStyle === 13) {
    const elapsedTicks = age / SOLDAT_TICK_SECONDS;
    const state = thrownKnifeCreationRenderState(effect, elapsedTicks);
    return {
      id: effect.id,
      ownerId: effect.ownerId,
      fireId: effect.fireId,
      pelletIndex: effect.pelletIndex,
      x: state.x,
      y: state.y,
      previousX: state.x - state.velocityX,
      previousY: state.y - state.velocityY,
      timeoutTicks: state.timeoutTicks,
      vx: state.velocityX * 60,
      vy: state.velocityY * 60,
      radius: effect.radius,
      weaponIndex: effect.weaponIndex,
      weaponName: effect.weaponName,
      bulletStyle: effect.bulletStyle,
      color: effect.color,
      renderVelocityX: state.velocityX,
      renderVelocityY: state.velocityY,
      ageTicks: elapsedTicks,
    };
  }
  const previousAge = Math.max(0, age - SOLDAT_TICK_SECONDS);
  return {
    id: effect.id,
    ownerId: effect.ownerId,
    fireId: effect.fireId,
    pelletIndex: effect.pelletIndex,
    x: effect.x + effect.vx * age,
    y: effect.y + effect.vy * age + 0.5 * SIM_GRAVITY * effect.gravityScale * age * age,
    previousX: effect.x + effect.vx * previousAge,
    previousY:
      effect.y +
      effect.vy * previousAge +
      0.5 * SIM_GRAVITY * effect.gravityScale * previousAge * previousAge,
    timeoutTicks: Math.max(0, effect.ttl * 60 - age / SOLDAT_TICK_SECONDS),
    radius: effect.radius,
    weaponIndex: effect.weaponIndex,
    weaponName: effect.weaponName,
    bulletStyle: effect.bulletStyle,
    color: effect.color,
    // spawnLocalProjectileEffects already advanced the native creation tick.
    ageTicks: 1 + age / SOLDAT_TICK_SECONDS,
  };
}

function interpolatePlayers(): SnapshotPlayer[] {
  if (snapshotHistory.length < 2) {
    return snapshots.players;
  }
  const targetTime = Date.now() + serverClockOffsetMs - INTERPOLATION_DELAY_MS;
  const afterIndex = snapshotHistory.findIndex((frame) => frame.serverTime >= targetTime);
  if (afterIndex <= 0) {
    return snapshots.players;
  }
  const before = snapshotHistory[afterIndex - 1];
  const after = snapshotHistory[afterIndex];
  const t = interpolationAmount(before.serverTime, after.serverTime, targetTime);
  // Position remains continuous, but stock POA animation is deliberately
  // stepped in whole 60 Hz frames. Anchor the phase to authoritative ticks so
  // 20 Hz snapshot timing jitter cannot make a roll speed up or slow down.
  const targetTick = lerp(before.tick, after.tick, t);
  const animationAmount = interpolationAmount(before.tick, after.tick, targetTick);
  return after.players.map((next) => {
    const previous = before.players.find((player) => player.id === next.id);
    if (!previous) {
      return next;
    }
    const legs = interpolateSoldatAnimationPhase(
      { animation: previous.legsAnimation, frame: previous.poseLegsFrame },
      { animation: next.legsAnimation, frame: next.poseLegsFrame },
      animationAmount,
    );
    const body = interpolateSoldatAnimationPhase(
      { animation: previous.bodyAnimation, frame: previous.poseBodyFrame },
      { animation: next.bodyAnimation, frame: next.poseBodyFrame },
      animationAmount,
    );
    return {
      ...next,
      x: lerp(previous.x, next.x, t),
      y: lerp(previous.y, next.y, t),
      vx: lerp(previous.vx, next.vx, t),
      vy: lerp(previous.vy, next.vy, t),
      aimX: lerp(previous.aimX, next.aimX, t),
      aimY: lerp(previous.aimY, next.aimY, t),
      retainedPoint15X: lerp(previous.retainedPoint15X, next.retainedPoint15X, t),
      retainedPoint15Y: lerp(previous.retainedPoint15Y, next.retainedPoint15Y, t),
      retainedPoint16X: lerp(previous.retainedPoint16X, next.retainedPoint16X, t),
      retainedPoint16Y: lerp(previous.retainedPoint16Y, next.retainedPoint16Y, t),
      legsAnimation: legs.animation,
      poseLegsFrame: legs.frame,
      bodyAnimation: body.animation,
      poseBodyFrame: body.frame,
      poseOffsetX: lerp(previous.poseOffsetX, next.poseOffsetX, t),
      poseOffsetY: lerp(previous.poseOffsetY, next.poseOffsetY, t),
    };
  });
}

function reconcileLocalPlayer(snapshot: SnapshotPlayer | undefined): void {
  if (!snapshot || !map) {
    return;
  }
  const reconciledAt = performance.now();
  const authoritative = simPlayerFromSnapshot(snapshot);
  const weaponSwitchResolution = reconcilePendingWeaponSwitch(
    pendingWeaponSwitch,
    snapshot.inputSeq,
    snapshot.weaponIndex,
  );
  pendingWeaponSwitch = weaponSwitchResolution.pending;
  if (pendingWeaponSwitch) {
    const optimisticWeaponIndex = weaponSwitchResolution.weaponIndex;
    const optimisticAmmo = localPredicted?.ammoByWeapon[optimisticWeaponIndex];
    authoritative.weaponIndex = optimisticWeaponIndex;
    authoritative.input.weaponIndex = optimisticWeaponIndex;
    authoritative.reloadTimer = 0;
    authoritative.reloadDuration = 0;
    authoritative.reloadWeaponIndex = undefined;
    authoritative.reloadAmmo = 0;
    if (optimisticAmmo !== undefined) {
      authoritative.ammoByWeapon[optimisticWeaponIndex] = optimisticAmmo;
    }
  }
  pendingInputs = replayUnacknowledgedInputs(
    authoritative,
    map,
    pendingInputs,
    snapshot.inputSeq,
    {
      gostekAnimations,
      usesPunchAnimation: usesPunchAttack(weapons[selectedWeaponIndex]),
      actionInputsResolved: true,
    },
  );
  if (localPredicted) {
    const lifeStateChanged =
      (localPredicted.health <= 0) !== (authoritative.health <= 0);
    const respawnBoundaryCrossed =
      localPredicted.respawnCounter !== authoritative.respawnCounter &&
      (localPredicted.respawnCounter === 0 || authoritative.respawnCounter === 0);
    const tickFraction = localPredictionTickFraction(reconciledAt);
    let previousVisualPosition = localRenderedPosition;
    if (!previousVisualPosition) {
      const position = interpolateCollisionResolvedPlayerPosition(
        localPredicted,
        map,
        tickFraction,
      );
      previousVisualPosition = {
        x: position.x + localVisualCorrection.x,
        y: position.y + localVisualCorrection.y,
      };
    }
    const reconciledVisualPosition = interpolateCollisionResolvedPlayerPosition(
      authoritative,
      map,
      tickFraction,
    );
    localVisualCorrection = preserveReconciledVisualPosition(
      previousVisualPosition,
      reconciledVisualPosition,
      lifeStateChanged || respawnBoundaryCrossed,
    );
  } else {
    resetLocalPredictionRendering();
  }
  localPredicted = authoritative;
  if (pendingThrowCommandSeq >= 0 && snapshot.inputSeq >= pendingThrowCommandSeq) {
    pendingThrowCommandSeq = -1;
    clearPendingThrowReleaseState();
  }
  if (lastLocalPredictionAt === 0) {
    lastLocalPredictionAt = performance.now();
  }
}

function localPredictionTickFraction(now: number): number {
  if (lastLocalPredictionAt <= 0) {
    return 0;
  }
  return clamp(
    (now - lastLocalPredictionAt) / (SOLDAT_TICK_SECONDS * 1000),
    0,
    1,
  );
}

function resetLocalPredictionRendering(): void {
  localVisualCorrection = { x: 0, y: 0 };
  lastLocalPredictionAt = 0;
  localRenderedPosition = undefined;
}

function predictLocalPlayer(sample: InputState, tickAt: number): void {
  if (!localPredicted || !map || localPredicted.health <= 0) {
    return;
  }
  const wasRolling = isRollAnimation(localPredicted.bodyAnimation);
  const wasJumping = isJumpAnimation(localPredicted.legsAnimation);
  const canPlayGroundRoll =
    localPredicted.onGround &&
    sample.down &&
    (sample.left || sample.right);
  if (
    localPredicted.bodyAnimation === "throwWeapon" &&
    localPredicted.bodyFrame === 2 &&
    localPredicted.bodyFrameTick === 0
  ) {
    audio.play("throwgun.wav", 1);
    recordPredictedLocalEvent("weaponThrow", localPredicted.weaponIndex);
  }
  localPredicted.input = { ...sample };
  localPredicted.weaponIndex = selectedWeaponIndex;
  stepPlayer(localPredicted, map, SOLDAT_TICK_SECONDS, {
    gostekAnimations,
    usesPunchAnimation: usesPunchAttack(weapons[selectedWeaponIndex]),
    actionInputsResolved: true,
  });
  if (!wasJumping && isJumpAnimation(localPredicted.legsAnimation)) {
    audio.play("jump.wav", 1);
    recordPredictedLocalEvent("jump", undefined);
  }
  if (
    canPlayGroundRoll &&
    !wasRolling &&
    isRollAnimation(localPredicted.bodyAnimation)
  ) {
    audio.play("roll.wav", 1);
    recordPredictedLocalEvent("roll", undefined);
  }
  lastLocalPredictionAt = tickAt;
}

function isRollAnimation(animation: SimPlayer["bodyAnimation"]): boolean {
  return animation === "roll" || animation === "rollBack";
}

function isJumpAnimation(animation: SimPlayer["legsAnimation"]): boolean {
  return animation === "jump" || animation === "jumpSide";
}

function bodyUsesPoaLockedArms(animation: SimPlayer["bodyAnimation"]): boolean {
  return isRollAnimation(animation) || animation === "punch" || animation === "throwWeapon";
}

function predictLocalFire(): void {
  if (!localPredicted || weapons.length === 0) {
    return;
  }
  const weapon = weapons[selectedWeaponIndex];
  if (!weapon || localPredicted.health <= 0) {
    return;
  }
  if (usesPunchAttack(weapon)) {
    const strikeTick = localPredicted.meleeStrikeTick;
    if (
      strikeTick === undefined ||
      strikeTick !== localPredicted.simulationTick ||
      strikeTick === lastPredictedMeleeStrikeTick
    ) {
      return;
    }
    lastPredictedMeleeStrikeTick = strikeTick;
    input.fireId += 1;
    if (weapon.name === "Combat Knife") {
      audio.play("knife.wav", 1);
    }
    recordPredictedLocalEvent("fire", weapon.index);
    return;
  }
  const ammoInClip = localPredicted.ammoByWeapon[weapon.index] ?? weapon.ammo;
  const interruptsSpasReload = canInterruptSpasReloadForShot(localPredicted, weapon);
  if (!input.fire || (localPredicted.reloadTimer > 0 && !interruptsSpasReload)) {
    return;
  }
  if (weapon.fireMode === 2 && localPredicted.wasFiring) {
    return;
  }
  const now = performance.now();
  const nextFireAt = schedulePredictedFire(
    now,
    nextPredictedFireAt,
    fireIntervalSeconds(weapon),
  );
  if (nextFireAt === undefined) {
    return;
  }

  if (ammoInClip <= 0) {
    startReload(localPredicted, weapon);
    audio.play(reloadSoundForWeapon(weapon), 1);
    recordPredictedLocalEvent("reload", weapon.index);
    return;
  }

  nextPredictedFireAt = nextFireAt;
  if (interruptsSpasReload) {
    interruptSpasReloadForShot(localPredicted, weapon);
  }
  localPredicted.fireCooldown = fireIntervalSeconds(weapon);
  localPredicted.ammoByWeapon[weapon.index] = Math.max(0, ammoInClip - 1);
  if (localPredicted.ammoByWeapon[weapon.index] === 0 && weapon.reloadTimeTicks > 3) {
    startReload(localPredicted, weapon);
    audio.play(reloadSoundForWeapon(weapon), 1);
    recordPredictedLocalEvent("reload", weapon.index);
  }

  audio.play(fireSoundForWeapon(weapon), 1);
  input.fireId += 1;
  const fireId = input.fireId;
  const player = localPredictedRenderPlayer();
  addMuzzleFlashForPlayer(player, weapon.bulletStyle, player.x, player.y, weapon.name);
  addShellForPlayer(player, weapon.bulletStyle, player.x, player.y, weapon.name);
  spawnLocalProjectileEffects(weapon, fireId);
  recordPredictedLocalEvent("fire", weapon.index);
}

function predictLocalReload(): void {
  if (!localPredicted || !input.reload) {
    return;
  }
  const weapon = weapons[selectedWeaponIndex];
  if (!weapon || !beginManualReload(localPredicted, weapon)) {
    return;
  }
  audio.play(reloadSoundForWeapon(weapon), 1);
  recordPredictedLocalEvent("reload", weapon.index);
}

function predictLocalThrow(sample: InputState): void {
  if (!localPredicted || !map || sample.throwId <= lastPredictedThrowId) return;
  lastPredictedThrowId = sample.throwId;
  const weapon = weapons[localPredicted.weaponIndex];
  if (!weapon || localPredicted.health <= 0 || weapon.name !== "Combat Knife") return;

  const projectile = spawnThrownKnife(
    nextLocalProjectileId--,
    {
      ...localPredicted,
      // stepPlayer has already applied Control.pas' tick-velocity cursor
      // adjustment to this input. Reusing the raw sample here made client and
      // server normalize subtly different throw directions while moving.
      input: { ...localPredicted.input },
      ammoByWeapon: { ...localPredicted.ammoByWeapon },
    },
    weapon,
    sample.throwId,
    sample.throwChargeTicks,
  );
  // Native ClientSendBullet transmits the exact BulletParts state created by
  // the local release. Retain it with the cumulative throwId until input ack;
  // reconstructing from a later server pose bends the authoritative path.
  const releaseState = {
    throwLaunchX: Math.fround(projectile.x),
    throwLaunchY: Math.fround(projectile.y),
    throwVelocityX: Math.fround(projectile.vx / 60),
    throwVelocityY: Math.fround(projectile.vy / 60),
  };
  Object.assign(sample, releaseState);
  Object.assign(input, releaseState);
  if (stepProjectile(
    projectile,
    map,
    SOLDAT_TICK_SECONDS,
    { ownerTeam: localPredicted.team },
  )) {
    const visualTtl = 7;
    const predictedCollisionAgeTicks = projectileMapCollisionAgeTicks(
      projectile,
      map,
      Math.ceil(visualTtl / SOLDAT_TICK_SECONDS),
      localPredicted.team ?? 0,
    );
    const visualDeltaX = (localRenderedPosition?.x ?? localPredicted.x) - localPredicted.x;
    const visualDeltaY = (localRenderedPosition?.y ?? localPredicted.y) - localPredicted.y;
    projectile.x += visualDeltaX;
    projectile.y += visualDeltaY;
    projectile.previousX += visualDeltaX;
    projectile.previousY += visualDeltaY;
    localProjectileEffects.push({
      ...projectile,
      bornAt: performance.now(),
      visualTtl,
      predictedCollisionAgeTicks: predictedCollisionAgeTicks === undefined
        ? undefined
        : 1 + predictedCollisionAgeTicks,
      correction: { x: 0, y: 0, previousX: 0, previousY: 0 },
      correctionAt: performance.now(),
    });
  }
  const punchIndex = weapons.find((candidate) => candidate.name === "Punch")?.index;
  if (punchIndex === undefined) return;
  if (localPredicted.weaponIndex === localPredicted.secondaryWeaponIndex) {
    localPredicted.secondaryWeaponIndex = punchIndex;
  } else {
    localPredicted.primaryWeaponIndex = punchIndex;
  }
  localPredicted.weaponIndex = punchIndex;
  localPredicted.reloadTimer = 0;
  localPredicted.bodyAnimation = "stand";
  localPredicted.bodyFrame = 1;
  localPredicted.bodyFrameTick = 0;
  localPredicted.bodyAnimationSpeed = undefined;
  selectedWeaponIndex = punchIndex;
  input.weaponIndex = punchIndex;
  weaponSelect.value = String(punchIndex);
}

function spawnLocalProjectileEffects(weapon: WeaponDefinition, fireId: number): void {
  if (!localPredicted || !map) {
    return;
  }
  const visualPlayer: SimPlayer = {
    ...localPredicted,
    input: { ...input },
    fireCooldown: 0,
    reloadTimer: 0,
    ammoByWeapon: { ...localPredicted.ammoByWeapon, [weapon.index]: 1 },
  };
  const projectiles = spawnProjectile(
    nextLocalProjectileId,
    visualPlayer,
    weapon,
    gostekAnimations,
    map,
    fireId,
  );
  nextLocalProjectileId -= Math.max(1, projectiles.length);
  const visualDeltaX = (localRenderedPosition?.x ?? localPredicted.x) - localPredicted.x;
  const visualDeltaY = (localRenderedPosition?.y ?? localPredicted.y) - localPredicted.y;
  for (const projectile of projectiles) {
    // Native ServerLoop creates the bullet during Sprite.Update, then advances
    // it through TBullet.Update/BulletParts Euler in that same 60 Hz tick.
    if (!stepProjectile(projectile, map, SOLDAT_TICK_SECONDS)) {
      continue;
    }
    // Reconciliation is render-only. Apply the same presentation offset to
    // the local visual bullet so it leaves the avatar position actually shown
    // on this frame without feeding that correction into authoritative state.
    projectile.x += visualDeltaX;
    projectile.y += visualDeltaY;
    projectile.previousX += visualDeltaX;
    projectile.previousY += visualDeltaY;
    localProjectileEffects.push({
      ...projectile,
      bornAt: performance.now(),
      visualTtl: localProjectileVisualTtl(projectile),
      correction: { x: 0, y: 0, previousX: 0, previousY: 0 },
      correctionAt: performance.now(),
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
      return 0.32;
  }
}

function localPredictedRenderPlayer(): EffectPlayer {
  const localSnapshot = snapshots.players.find((player) => player.id === localId);
  if (!localPredicted) {
    throw new Error("Local fire prediction requires a predicted player");
  }
  const rendered = snapshotFromLocalPlayer(localPredicted, localSnapshot);
  const renderedX = localRenderedPosition?.x ?? localPredicted.x;
  const renderedY = localRenderedPosition?.y ?? localPredicted.y;
  const visualDeltaX = renderedX - rendered.x;
  const visualDeltaY = renderedY - rendered.y;
  rendered.x = renderedX;
  rendered.y = renderedY;
  rendered.retainedPoint15X += visualDeltaX;
  rendered.retainedPoint15Y += visualDeltaY;
  rendered.retainedPoint16X += visualDeltaX;
  rendered.retainedPoint16Y += visualDeltaY;
  rendered.aimX = input.aimX;
  rendered.aimY = input.aimY;
  return rendered;
}

function recordPredictedLocalEvent(
  kind: "fire" | "reload" | "weaponSwitch" | "jump" | "roll" | "weaponThrow",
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
    (event.kind !== "fire" &&
      event.kind !== "reload" &&
      event.kind !== "weaponSwitch" &&
      event.kind !== "jump" &&
      event.kind !== "roll" &&
      event.kind !== "weaponThrow")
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
  const reloadState = reconstructReloadState(snapshot, weapon);
  return {
    id: snapshot.id,
    name: snapshot.name,
    color: snapshot.color,
    team: snapshot.team,
    x: snapshot.x,
    y: snapshot.y,
    vx: snapshot.vx,
    vy: snapshot.vy,
    radius: 14,
    health: snapshot.health,
    respawnCounter: snapshot.respawnCounter,
    jetFuel: snapshot.jetFuel,
    onGround: snapshot.onGround,
    groundNormalX: snapshot.groundNormalX,
    groundNormalY: snapshot.groundNormalY,
    groundPolyType: snapshot.groundPolyType,
    jumpSustainTimer: 0,
    jumpDirection: 0,
    wasJumping: snapshot.wasJumping,
    wasRunningLeft: snapshot.wasRunningLeft,
    proneDirection: snapshot.proneDirection,
    grenadeCanThrow: snapshot.grenadeCanThrow,
    wasFiring: input.fire,
    fireCooldown: 0,
    weaponIndex: snapshot.weaponIndex,
    primaryWeaponIndex: snapshot.primaryWeaponIndex,
    secondaryWeaponIndex: snapshot.secondaryWeaponIndex,
    ammoByWeapon: { [snapshot.weaponIndex]: snapshot.ammoInClip },
    ...reloadState,
    kills: snapshot.kills,
    deaths: snapshot.deaths,
    legsAnimation: snapshot.legsAnimation,
    legsFrame: snapshot.legsFrame,
    legsFrameTick: snapshot.legsFrameTick,
    bodyAnimation: snapshot.bodyAnimation,
    bodyFrame: snapshot.bodyFrame,
    bodyFrameTick: snapshot.bodyFrameTick,
    bodyAnimationSpeed:
      snapshot.bodyAnimation === "throwWeapon" && weapon?.name === "Combat Knife"
        ? 2
        : undefined,
    poseLegsFrame: snapshot.poseLegsFrame,
    poseBodyFrame: snapshot.poseBodyFrame,
    poseOffsetX: snapshot.poseOffsetX,
    poseOffsetY: snapshot.poseOffsetY,
    retainedPoint15X: snapshot.retainedPoint15X,
    retainedPoint15Y: snapshot.retainedPoint15Y,
    retainedPoint16X: snapshot.retainedPoint16X,
    retainedPoint16Y: snapshot.retainedPoint16Y,
    forceX: snapshot.forceX,
    forceY: snapshot.forceY,
    simulationAccumulator: snapshot.simulationAccumulator,
    simulationTick: snapshot.simulationTick,
    direction: snapshot.direction,
    input: {
      ...input,
      seq: snapshot.inputSeq,
      weaponIndex: snapshot.weaponIndex,
      aimX: snapshot.aimX,
      aimY: snapshot.aimY,
    },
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
    team: fallback?.team ?? player.team ?? 0,
    x: player.x,
    y: player.y,
    vx: player.vx,
    vy: player.vy,
    aimX: input.aimX,
    aimY: input.aimY,
    health: fallback?.health ?? player.health,
    respawnCounter: fallback?.respawnCounter ?? 0,
    jetFuel: player.jetFuel,
    onGround: player.onGround,
    groundNormalX: player.groundNormalX,
    groundNormalY: player.groundNormalY,
    groundPolyType: player.groundPolyType,
    jetting: input.jet && player.jetFuel > 0,
    inputSeq: input.seq,
    forceX: player.forceX ?? 0,
    forceY: player.forceY ?? 0,
    simulationAccumulator: player.simulationAccumulator ?? 0,
    simulationTick: player.simulationTick ?? 0,
    direction: player.direction ?? (input.aimX >= player.x ? 1 : -1),
    wasJumping: player.wasJumping,
    wasRunningLeft: player.wasRunningLeft,
    proneDirection: player.proneDirection,
    grenadeCanThrow: player.grenadeCanThrow ?? fallback?.grenadeCanThrow ?? true,
    weaponIndex: player.weaponIndex,
    primaryWeaponIndex: player.primaryWeaponIndex ?? fallback?.primaryWeaponIndex ?? player.weaponIndex,
    secondaryWeaponIndex: player.secondaryWeaponIndex ?? fallback?.secondaryWeaponIndex ?? player.weaponIndex,
    weaponName: weapon?.name ?? fallback?.weaponName ?? "Weapon",
    ammoInClip: predictedAmmo,
    reloading: player.reloadTimer > 0,
    reloadProgress: player.reloadTimer > 0 ? reloadProgressForPlayer(player) : 0,
    kills: fallback?.kills ?? player.kills,
    deaths: fallback?.deaths ?? player.deaths,
    legsAnimation: player.legsAnimation,
    legsFrame: player.legsFrame,
    legsFrameTick: player.legsFrameTick,
    bodyAnimation: player.bodyAnimation,
    bodyFrame: player.bodyFrame,
    bodyFrameTick: player.bodyFrameTick,
    poseLegsFrame: player.poseLegsFrame,
    poseBodyFrame: player.poseBodyFrame,
    poseOffsetX: player.poseOffsetX,
    poseOffsetY: player.poseOffsetY,
    retainedPoint15X: player.retainedPoint15X ?? fallback?.retainedPoint15X ?? player.x,
    retainedPoint15Y: player.retainedPoint15Y ?? fallback?.retainedPoint15Y ?? player.y,
    retainedPoint16X: player.retainedPoint16X ?? fallback?.retainedPoint16X ?? player.x,
    retainedPoint16Y: player.retainedPoint16Y ?? fallback?.retainedPoint16Y ?? player.y,
  };
}

function updateAllowedWeaponChoices(reset: boolean): void {
  const preset = shuffleModes.checked ? undefined : modeWeaponIds(roomMode.value as GameMode);
  for (const checkbox of document.querySelectorAll<HTMLInputElement>("#allowedWeaponChoices input")) {
    const permitted = !preset || preset.includes(checkbox.value);
    checkbox.disabled = !permitted;
    if (reset) checkbox.checked = permitted;
    checkbox.closest("label")!.classList.toggle("weapon-unavailable", !permitted);
  }
}

function currentWeaponChoices(): WeaponDefinition[] {
  const allowed = effectiveWeaponIds(roundState?.mode ?? "deathmatch", roomAllowedWeapons);
  return weapons.filter(weapon => selectableWeapon(weapon) && allowed.includes(weapon.id));
}

function renderWeaponHud(): void {
  const choices = currentWeaponChoices();
  const signature = `${choices.map(weapon => weapon.id).join(",")}:${selectedWeaponIndex}`;
  if (signature === weaponHudSignature) return;
  weaponHudSignature = signature;
  const list = document.querySelector<HTMLElement>("#weaponHudList")!;
  list.replaceChildren();
  for (const [slot, weapon] of choices.entries()) {
    const button = document.createElement("button");
    button.type = "button";
    button.setAttribute("aria-pressed", String(weapon.index === selectedWeaponIndex));
    const key = document.createElement("kbd"); key.textContent = weaponShortcut(slot);
    button.setAttribute("aria-label", `${weapon.name} (${weaponShortcut(slot)})`);
    button.title = `${weapon.name} · ${weaponShortcut(slot)}`;
    const icon = document.createElement("img");
    icon.src = weaponMenuImage(weapon);
    icon.alt = "";
    icon.draggable = false;
    button.append(key, icon);
    button.addEventListener("click", () => { selectWeaponFromMenu(weapon.index); canvas.focus(); });
    list.append(button);
  }
  const grenades = effectiveWeaponIds(roundState?.mode ?? "deathmatch", roomAllowedWeapons).includes("grenade");
  document.querySelector<HTMLElement>("#weaponHudHint")!.textContent = `Q / wheel · swap${grenades ? " · E grenade" : ""}`;
}

function selectWeapon(index: number): void {
  if (index < 0 || index >= weapons.length) {
    return;
  }
  if (
    localPredicted &&
    index !== localPredicted.primaryWeaponIndex &&
    index !== localPredicted.secondaryWeaponIndex
  ) {
    weaponSelect.value = String(selectedWeaponIndex);
    return;
  }
  const previousWeaponIndex = selectedWeaponIndex;
  if (previousWeaponIndex === index) return;
  selectedWeaponIndex = index;
  input.weaponIndex = index;
  weaponSelect.value = String(index);
  if (localPredicted) {
    localPredicted.weaponIndex = index;
    localPredicted.fireCooldown = Math.max(localPredicted.fireCooldown, 0.08);
    localPredicted.reloadTimer = 0;
  }
  if (previousWeaponIndex !== index) {
    pendingWeaponSwitch = beginPendingWeaponSwitch(input.seq, index);
    nextPredictedFireAt = Math.max(nextPredictedFireAt, performance.now() + 80);
    audio.play("changeweapon.wav", 1);
    recordPredictedLocalEvent("weaponSwitch", index);
  }
}

function weaponMenuImage(weapon: WeaponDefinition): string {
  const file = weapon.index < 9 ? String(weapon.index + 1)
    : weapon.index === 9 ? "0" : weapon.index === 10 ? "10"
    : weapon.id === "combat-knife" ? "knife"
    : weapon.id === "m72-law" ? "law" : weapon.id;
  return `/assets/shared/interface-gfx/guns/${file}.png`;
}

function showWeaponPreview(weapon: WeaponDefinition): void {
  const preview = document.querySelector<HTMLElement>("#weaponPreview")!;
  weaponPreviewAnimation?.cancel();
  document.querySelector<HTMLImageElement>("#weaponPreviewImage")!.src = weaponMenuImage(weapon);
  document.querySelector<HTMLElement>("#weaponPreviewName")!.textContent = weapon.name;
  preview.hidden = false;
  const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;
  weaponPreviewAnimation = preview.animate(
    reducedMotion ? [{ opacity: 1 }, { opacity: 1 }] : [
      { opacity: 0, offset: 0 }, { opacity: 1, offset: .1 },
      { opacity: 1, offset: .75 }, { opacity: 0, offset: 1 },
    ],
    { duration: 1600, easing: "ease-out" },
  );
  weaponPreviewAnimation.onfinish = () => { preview.hidden = true; };
}

function selectWeaponFromMenu(index: number, preview = true): void {
  if (!localPredicted || index < 0 || index >= weapons.length) {
    weaponSelect.value = String(selectedWeaponIndex);
    return;
  }
  const weapon = weapons[index];
  if (!currentWeaponChoices().some(choice => choice.index === index)) return;
  try { saveWeaponPreference(localStorage, weapon); } catch { /* Browser storage can be disabled. */ }
  if (weapon.name === "Combat Knife" || index === localPredicted.primaryWeaponIndex || index === localPredicted.secondaryWeaponIndex) {
    selectWeapon(index);
    if (preview && selectedWeaponIndex === index) showWeaponPreview(weapon);
    return;
  }
  if (!isLoadoutPrimaryWeapon(weapon)) {
    weaponSelect.value = String(selectedWeaponIndex);
    return;
  }

  const knife = weapons.find((candidate) => candidate.name === "Combat Knife");
  localPredicted.primaryWeaponIndex = index;
  localPredicted.preferredPrimaryWeaponIndex = index;
  localPredicted.secondaryWeaponIndex = knife && currentWeaponChoices().some(choice => choice.index === knife.index) ? knife.index : weapons.find(weapon => weapon.name === "Punch")!.index;
  localPredicted.ammoByWeapon[index] = 0;
  net?.send({ type: "loadout", primaryWeaponIndex: index });
  selectWeapon(index);
  startReload(localPredicted, weapon);
  if (preview) showWeaponPreview(weapon);
}

function switchOwnedWeapon(): void {
  if (!localPredicted) return;
  const primary = localPredicted.primaryWeaponIndex ?? localPredicted.weaponIndex;
  const secondary = localPredicted.secondaryWeaponIndex ?? localPredicted.weaponIndex;
  selectWeapon(localPredicted.weaponIndex === primary ? secondary : primary);
}

function updateOwnedWeaponUi(snapshot: SnapshotPlayer | undefined): void {
  if (!snapshot) return;
  const available = new Set(currentWeaponChoices().map(weapon => weapon.index));
  for (const [index, option] of [...weaponSelect.options].entries()) {
    option.hidden = !available.has(index);
    option.disabled = !available.has(index);
  }
  if (pendingThrowCommandSeq < 0 && !pendingWeaponSwitch) {
    selectedWeaponIndex = snapshot.weaponIndex;
    input.weaponIndex = snapshot.weaponIndex;
    weaponSelect.value = String(snapshot.weaponIndex);
  } else if (pendingWeaponSwitch) {
    selectedWeaponIndex = pendingWeaponSwitch.weaponIndex;
    input.weaponIndex = pendingWeaponSwitch.weaponIndex;
    weaponSelect.value = String(pendingWeaponSwitch.weaponIndex);
  }
  renderWeaponHud();
}

function drawGostek(player: SnapshotPlayer, direction: -1 | 1): void {
  const pose = gostekPoseForPlayer(player, direction);
  const records = createGostekCoreDrawRecords(pose, direction);
  let equipmentDrawn = false;

  for (const record of records) {
    if (!equipmentDrawn && record.definition.equipmentLayer === "inFrontOfEquipment") {
      drawHeldWeapon(player, pose, direction);
      equipmentDrawn = true;
    }
    drawGostekCoreRecord(player, record);
  }
  if (!equipmentDrawn) {
    drawHeldWeapon(player, pose, direction);
  }
}

function gostekPoseForPlayer(player: SnapshotPlayer, direction: -1 | 1): GostekSkeletonPose {
  const pose = composeGostekSkeleton(
    {
      // Native builds the visible skeleton before its map-collision pass and
      // advances the POA counters only afterward. The pose descriptor keeps
      // presentation at that exact phase without feeding it back into sim.
      origin: { x: player.poseOffsetX, y: player.poseOffsetY },
      aim: { x: player.aimX - player.x, y: player.aimY - player.y },
      direction,
      position: gostekPositionForLegsAnimation(player.legsAnimation),
      legs: { animation: player.legsAnimation, frame: player.poseLegsFrame },
      body: { animation: player.bodyAnimation, frame: player.poseBodyFrame },
    },
    gostekAnimations,
  );
  if (!bodyUsesPoaLockedArms(player.bodyAnimation)) {
    // Keep ordinary held weapons on the retained Fire-phase anchors. During a
    // POA-locked body animation both endpoints must instead come from the same
    // discrete render phase as the torso; independently lerping the retained
    // anchors was the visible mixed-frame roll bug.
    pose.points[14] = {
      x: player.retainedPoint15X - player.x,
      y: player.retainedPoint15Y - player.y,
    };
    pose.points[15] = {
      x: player.retainedPoint16X - player.x,
      y: player.retainedPoint16Y - player.y,
    };
  }
  return pose;
}

function gostekFlagAttachmentOffset(player: SnapshotPlayer): Vec2 {
  // Things.pas attaches a carried flag's Skeleton.Pos[1] to the carrier's
  // Gostek Skeleton.Pos[8]. This pose is already interpolated for remote
  // players and predicted for the local player.
  return gostekPoseForPlayer(player, player.direction).points[7] ?? { x: 0, y: 0 };
}

function drawGostekCoreRecord(
  player: SnapshotPlayer,
  record: GostekCoreDrawRecord,
): void {
  const path = `${GOSTEK_ASSET_ROOT}/${record.sprite}`;
  const source = drawableFor(path);
  if (!source) {
    return;
  }
  const sprite =
    record.definition.color === "main"
      ? gostekTintFor(path, source, player.color) ?? source
      : source;

  context.save();
  context.translate(record.x, record.y);
  context.rotate(record.rotation);
  context.scale(
    record.scaleX * SOLDAT_DEFAULT_TEXTURE_SCALE,
    record.scaleY * SOLDAT_DEFAULT_TEXTURE_SCALE,
  );
  context.drawImage(
    sprite,
    -record.pivotX * drawableWidth(sprite),
    -record.pivotY * drawableHeight(sprite),
  );
  context.restore();
}

function gostekTintFor(
  path: string,
  source: CanvasImageSource,
  color: string,
): HTMLCanvasElement | undefined {
  const width = drawableWidth(source);
  const height = drawableHeight(source);
  const cacheKey = `${path}:${color}:${width}x${height}`;
  if (gostekTintCache.has(cacheKey)) {
    return gostekTintCache.get(cacheKey);
  }

  const tinted = document.createElement("canvas");
  tinted.width = width;
  tinted.height = height;
  const tintContext = tinted.getContext("2d");
  if (!tintContext) {
    gostekTintCache.set(cacheKey, undefined);
    return undefined;
  }
  tintContext.drawImage(source, 0, 0);
  tintContext.globalCompositeOperation = "multiply";
  tintContext.fillStyle = color;
  tintContext.fillRect(0, 0, width, height);
  tintContext.globalCompositeOperation = "destination-in";
  tintContext.drawImage(source, 0, 0);
  gostekTintCache.set(cacheKey, tinted);
  return tinted;
}

function drawHeldWeapon(
  player: SnapshotPlayer,
  pose: GostekSkeletonPose,
  direction: -1 | 1,
): void {
  const record = heldWeaponDrawRecord(player.weaponName, pose, direction);
  if (!record) return;
  const sprite = weaponSprite(player.weaponName, record.flipped);
  const geometry = weaponGeometry(player.weaponName);
  context.save();
  context.translate(record.x, record.y);
  context.rotate(record.rotation);
  if (sprite) {
    const width = drawableWidth(sprite) * SOLDAT_DEFAULT_TEXTURE_SCALE;
    const height = drawableHeight(sprite) * SOLDAT_DEFAULT_TEXTURE_SCALE;
    context.drawImage(
      sprite,
      -width * record.pivotX,
      -height * record.pivotY,
      width,
      height,
    );
  } else {
    context.strokeStyle = "#2c2925";
    context.lineWidth = 5 / projection.scale;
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

function weaponSprite(name: string, flipped = false): CanvasImageSource | undefined {
  const file = weaponSpriteFile(name);
  if (!file) {
    return undefined;
  }
  const resolved = flipped ? flippedWeaponSpriteFile(file) : file;
  return drawableFor(`/assets/shared/weapons-gfx/${resolved}`);
}

function flippedWeaponSpriteFile(file: string): string {
  if (file === "knife.png" || file === "chainsaw.png") {
    return file.replace(/\.png$/i, "2.png");
  }
  return file.replace(/\.png$/i, "-2.png");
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

function projectileSprite(
  projectile: SnapshotProjectile,
  renderVelocityX?: number,
): CanvasImageSource | undefined {
  const file = projectileSpriteFile(projectile, renderVelocityX);
  return drawableFor(`/assets/shared/weapons-gfx/${file}`);
}

function projectileSpriteFile(
  projectile: SnapshotProjectile,
  renderVelocityX?: number,
): string {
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
    case 13:
      return (renderVelocityX ?? projectile.x - projectile.previousX) >= 0
        ? "knife.png"
        : "knife2.png";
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
  const weaponPose =
    event.weaponPoint15X !== undefined &&
    event.weaponPoint15Y !== undefined &&
    event.weaponPoint16X !== undefined &&
    event.weaponPoint16Y !== undefined &&
    event.direction !== undefined
      ? {
          point15: { x: event.weaponPoint15X, y: event.weaponPoint15Y },
          point16: { x: event.weaponPoint16X, y: event.weaponPoint16Y },
          direction: event.direction,
        }
      : undefined;
  addMuzzleFlashForPlayer(
    player,
    event.bulletStyle ?? 1,
    event.x,
    event.y,
    event.weaponName,
    true,
    weaponPose,
  );
}

type WeaponEffectPose = {
  point15: Vec2;
  point16: Vec2;
  direction: -1 | 1;
};

function addMuzzleFlashForPlayer(
  player: EffectPlayer | undefined,
  bulletStyle: number,
  fallbackX = player?.x ?? camera.x,
  fallbackY = player?.y ?? camera.y,
  weaponName?: string,
  authoritativeOrigin = false,
  explicitWeaponPose?: WeaponEffectPose,
): void {
  const direction = player
    ? bulletStyle === 11
      ? normalize({
          x: player.retainedPoint15X - player.retainedPoint16X,
          y: player.retainedPoint15Y - player.retainedPoint16Y,
        })
      : normalize({
          x: player.aimX - player.retainedPoint15X,
          y: player.aimY - player.retainedPoint15Y,
        })
    : { x: 1, y: 0 };
  const origin = player && !authoritativeOrigin
    ? fireOriginForEffectPlayer(player)
    : { x: fallbackX, y: fallbackY };
  const fireSprite = weaponName === undefined ? undefined : weaponFireSpriteFile(weaponName);
  const weaponPose = explicitWeaponPose ?? (player
    ? {
        point15: { x: player.retainedPoint15X, y: player.retainedPoint15Y },
        point16: { x: player.retainedPoint16X, y: player.retainedPoint16Y },
        direction: player.direction,
      }
    : undefined);
  const fireRecord = weaponPose
    ? weaponFireDrawRecord(
        weaponName,
        weaponPose.point15,
        weaponPose.point16,
        weaponPose.direction,
      )
    : undefined;
  if (fireSprite && fireRecord) {
    addVisualEffect({
      kind: "weaponFire",
      x: fireRecord.x,
      y: fireRecord.y,
      bornAt: Date.now(),
      duration: SOLDAT_TICK_SECONDS * 1000,
      angle: fireRecord.rotation,
      spritePath: `/assets/shared/weapons-gfx/${fireSprite}`,
      scale: SOLDAT_DEFAULT_TEXTURE_SCALE,
      pivotX: fireRecord.pivotX,
      pivotY: fireRecord.pivotY,
      scaleY: fireRecord.scaleY,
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
  const origin = fireOriginForEffectPlayer(player);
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

function fireOriginForEffectPlayer(player: EffectPlayer): Vec2 {
  return fireOriginForPlayer(
    {
      x: player.x,
      y: player.y,
      direction: player.direction,
      legsAnimation: player.legsAnimation,
      legsFrame: player.legsFrame,
      bodyAnimation: player.bodyAnimation,
      bodyFrame: player.bodyFrame,
      firePoint15X: player.retainedPoint15X,
      firePoint15Y: player.retainedPoint15Y,
      firePoint16X: player.retainedPoint16X,
      firePoint16Y: player.retainedPoint16Y,
      input: { aimX: player.aimX, aimY: player.aimY },
    },
    gostekAnimations,
    map,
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

function drawWorldParticles(viewBounds: Bounds): void {
  const now = Date.now();
  for (let index = worldParticles.length - 1; index >= 0; index -= 1) {
    const particle = worldParticles[index];
    const elapsed = now - particle.bornAt;
    const t = elapsed / particle.duration;
    if (t >= 1) {
      worldParticles.splice(index, 1);
      continue;
    }
    const age = elapsed / 1000;
    const drag = Math.max(0, 1 - particle.drag * t);
    const x = particle.x + particle.vx * age * drag;
    const y = particle.y + particle.vy * age * drag + 0.5 * particle.gravity * age * age;
    if (!pointInBounds(x, y, viewBounds, 96)) {
      continue;
    }
    const sprite = drawableFor(particle.spritePath);
    context.save();
    context.translate(x, y);
    context.rotate((particle.angle ?? 0) + particle.spin * age);
    context.globalAlpha = particle.kind === "smoke" || particle.kind === "dust" ? (1 - t) * 0.45 : 1 - t * 0.25;
    if (particle.kind === "smoke") {
      context.globalCompositeOperation = "source-over";
    }
    if (sprite) {
      const growth = 1 + t * (particle.kind === "smoke" ? 1.7 : 0.55);
      const width = drawableWidth(sprite) * particle.scale * growth;
      const height = drawableHeight(sprite) * particle.scale * growth;
      context.drawImage(sprite, -width / 2, -height / 2, width, height);
    } else {
      context.fillStyle = particle.kind === "blood" ? "#8d1212" : "rgba(170, 145, 108, 0.75)";
      context.beginPath();
      context.arc(0, 0, 4 * particle.scale * (1 + t), 0, Math.PI * 2);
      context.fill();
    }
    context.restore();
  }
}

function drawVisualEffects(viewBounds: Bounds): void {
  const now = Date.now();
  for (let index = visualEffects.length - 1; index >= 0; index -= 1) {
    const effect = visualEffects[index];
    const elapsed = now - effect.bornAt;
    const t = elapsed / effect.duration;
    // A one-native-tick fire overlay can arrive just after a browser frame.
    // Keep it for one actual draw in that case, then retire it immediately.
    if (
      t >= 1 &&
      (effect.kind !== "weaponFire" || effect.drawn || elapsed > 1000)
    ) {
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
          effect.drawn = drawWeaponFireEffect(effect, effect.spritePath);
        }
        break;
    }
  }
}

function drawWeaponFireEffect(effect: VisualEffect, path: string): boolean {
  const sprite = drawableFor(path);
  if (!sprite) {
    return false;
  }
  const scale = effect.scale ?? SOLDAT_DEFAULT_TEXTURE_SCALE;
  const width = drawableWidth(sprite) * scale;
  const height = drawableHeight(sprite) * scale;
  context.save();
  context.translate(effect.x, effect.y);
  context.rotate(effect.angle ?? 0);
  context.scale(1, effect.scaleY ?? 1);
  context.drawImage(
    sprite,
    -width * (effect.pivotX ?? 0),
    -height * (effect.pivotY ?? 0),
    width,
    height,
  );
  context.restore();
  return true;
}

function drawExplosionEffect(effect: VisualEffect, t: number): void {
  drawSpriteEffect(effect, explosionFrame(t), 0.34 + t * 0.32, 1 - t * 0.25);
  const smoke = drawableFor("/assets/shared/sparks-gfx/explosion/smoke5.png") ??
    drawableFor("/assets/shared/sparks-gfx/bigsmoke.png");
  context.save();
  context.translate(effect.x, effect.y);
  context.globalAlpha = Math.max(0, 0.38 - t * 0.32);
  context.strokeStyle = `rgba(255, 238, 185, ${0.65 - t * 0.5})`;
  context.lineWidth = (2.5 + t * 2.5) / projection.scale;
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

async function preloadRenderAssets(): Promise<void> {
  await Promise.allSettled(PRELOADED_DRAWABLE_PATHS.map((path) => preloadDrawable(path)));
}

async function loadGostekAnimations(): Promise<GostekAnimationLibrary> {
  const entries = Object.entries(SOLDAT_ANIMATION_POA_FILES);
  const loaded = await Promise.all(
    entries.map(async ([animation, file]) => {
      const path = `${GOSTEK_ANIMATION_ROOT}/${file}`;
      const response = await fetch(path);
      if (!response.ok) {
        const error = await response.json().catch(() => null);
    throw new Error(error?.error ?? `${path} returned ${response.status}`);
      }
      return [animation, parsePoaAnimation(await response.text())] as const;
    }),
  );
  return Object.fromEntries(loaded) as GostekAnimationLibrary;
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
    (mouse.x - projection.offsetX - projection.viewportWidth / 2) / projection.scale + camera.x;
  mouse.worldY =
    (mouse.y - projection.offsetY - projection.viewportHeight / 2) / projection.scale + camera.y;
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

async function fetchJson<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, init);
  if (!response.ok) {
    const error = await response.json().catch(() => null);
    throw new Error(error?.error ?? `${path} returned ${response.status}`);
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
  tick: number;
  receivedAt: number;
  serverTime: number;
  players: SnapshotPlayer[];
  projectiles: SnapshotProjectile[];
  pickups: SnapshotWeaponPickup[];
};

type PredictedLocalEvent = {
  kind: "fire" | "reload" | "weaponSwitch" | "jump" | "roll" | "weaponThrow";
  weaponIndex: number | undefined;
  createdAt: number;
};

type EffectPlayer = SnapshotPlayer;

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
  pivotX?: number;
  pivotY?: number;
  scaleY?: -1 | 1;
  drawn?: boolean;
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
  predictedCollisionAgeTicks?: number;
  authoritativeId?: number;
  correction: ProjectileVisualCorrection;
  correctionAt: number;
};

type RenderProjectile = SnapshotProjectile & {
  /** Client-only native age, including the creation tick. */
  ageTicks?: number;
  /** Interpolated native BulletParts velocity in pixels per 60 Hz tick. */
  renderVelocityX?: number;
  renderVelocityY?: number;
  /** Latest-state extrapolation reached native sampled terrain this frame. */
  terrainTerminated?: boolean;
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

type WorldParticle = {
  kind: "blood" | "smoke" | "dirt" | "dust";
  x: number;
  y: number;
  vx: number;
  vy: number;
  bornAt: number;
  duration: number;
  gravity: number;
  drag: number;
  scale: number;
  spin: number;
  spritePath: string;
  angle?: number;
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

  play(file: string, volume = 1, pan = 0): void {
    if (!this.unlocked || volume <= 0) {
      return;
    }

    const now = Date.now();
    const throttleKey = `${file}:${Math.round(volume * 10)}:${Math.round(pan * 10)}`;
    const last = this.lastPlayedAt.get(throttleKey) ?? 0;
    if (now - last < 28) {
      return;
    }
    this.lastPlayedAt.set(throttleKey, now);

    const playbackRate = 1;
    if (this.playBuffered(file, Math.max(0, volume), playbackRate, pan)) {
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

  private playBuffered(
    file: string,
    volume: number,
    playbackRate: number,
    pan: number,
  ): boolean {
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
    if (typeof context.createStereoPanner === "function") {
      const panner = context.createStereoPanner();
      panner.pan.value = clamp(pan, -1, 1);
      gain.connect(panner);
      panner.connect(context.destination);
    } else {
      gain.connect(context.destination);
    }
    source.start();
    return true;
  }
}

const WEBTRANSPORT_RETRY_COOLDOWN_MS = 15_000;

class NetClient {
  private socket: WebSocket | undefined;
  private transport: WebTransport | undefined;
  private reliableWriter: WritableStreamDefaultWriter<Uint8Array> | undefined;
  private datagramWriter: WritableStreamDefaultWriter<Uint8Array> | undefined;
  private reliableWrite = Promise.resolve();
  private readonly snapshotFragments = new SnapshotFragmentReassembler();
  private reconnectTimer: number | undefined;
  private webTransportCooldownUntil = 0;
  private connectInProgress = false;
  private accessRejected = false;

  constructor(
    private readonly transportConfig: WebTransportConfigResponse,
    private readonly onMessage: (message: ServerMessage) => void,
    private readonly onStatus: (status: string) => void,
    private readonly onConnected: (authTicket: string) => void,
  ) {}

  async connect(): Promise<void> {
    if (this.connectInProgress) {
      return;
    }
    this.connectInProgress = true;
    if (this.reconnectTimer !== undefined) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = undefined;
    }
    try {
      this.onStatus("connecting");
      const response = await fetch("/api/auth/ticket", {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ roomId: selectedRoomId, ...(selectedRoomVisibility === "private" ? { name: playerName } : {}) }),
      });
      if ([401, 403, 404, 409].includes(response.status)) { this.accessRejected = true; location.reload(); return; }
      if (!response.ok) throw new Error("Could not authorize game connection");
      const { ticket } = await response.json() as { ticket: string };
      if (this.shouldTryWebTransport()) {
        try {
          await this.connectWebTransport();
          if (!this.transport) {
            throw new Error("WebTransport closed during setup");
          }
          this.onStatus("webtransport");
          this.onConnected(ticket);
          return;
        } catch (error) {
          console.info("WebTransport unavailable, falling back to WebSocket", error);
          this.beginWebTransportCooldown();
          this.clearWebTransport();
        }
      }
      try {
        await this.connectWebSocket();
        this.onStatus("websocket");
        this.onConnected(ticket);
      } catch (error) {
        console.info("WebSocket unavailable", error);
        this.scheduleReconnect();
      }
    } catch (error) {
      console.info("Connection authorization failed", error);
      this.scheduleReconnect();
    } finally {
      this.connectInProgress = false;
      if (!this.transport && !this.socket && this.reconnectTimer === undefined) {
        this.scheduleReconnect();
      }
    }
  }

  send(message: ClientMessage): void {
    if (this.reliableWriter && this.datagramWriter) {
      if (deliveryForClientMessage(message) === "unreliable") {
        // Recent samples in the next datagram recover brief backpressure.
        if ((this.datagramWriter.desiredSize ?? 1) > 0) {
          void this.datagramWriter.write(encodeDatagramMessage(message)).catch(() => undefined);
        }
      } else {
        const frame = encodeReliableMessage(message);
        const transport = this.transport;
        const writer = this.reliableWriter;
        this.reliableWrite = this.reliableWrite
          .then(() => writer.write(frame))
          .then(() => undefined)
          .catch((error) => {
            if (transport && this.transport === transport) {
              console.warn("WebTransport reliable write failed", error);
              this.handleWebTransportFailure(transport);
            }
          });
      }
      return;
    }
    if (this.socket?.readyState === WebSocket.OPEN) {
      this.socket.send(JSON.stringify(message));
    }
  }

  private shouldTryWebTransport(): boolean {
    return (
      this.transportConfig.enabled &&
      "WebTransport" in window &&
      Date.now() >= this.webTransportCooldownUntil
    );
  }

  private async connectWebTransport(): Promise<void> {
    const WebTransportCtor = (window as unknown as { WebTransport: typeof WebTransport })
      .WebTransport;
    const port = this.transportConfig.port ?? 4433;
    const path = this.transportConfig.path ?? "/wt";
    const url =
      this.transportConfig.url ?? `https://${location.hostname}:${port}${path}`;
    const options = this.transportConfig.certificateHash
      ? {
          serverCertificateHashes: [
            {
              algorithm: "sha-256",
              value: decodeBase64(this.transportConfig.certificateHash),
            },
          ],
        }
      : undefined;
    const transport = new WebTransportCtor(url, options);
    this.transport = transport;
    await withTimeout(transport.ready, 5_000, "WebTransport handshake timed out");

    const reliableStream = await transport.createBidirectionalStream();
    this.reliableWriter = reliableStream.writable.getWriter();
    const datagrams = transport.datagrams as typeof transport.datagrams & {
      createWritable?: () => WritableStream<Uint8Array>;
      writable?: WritableStream<Uint8Array>;
    };
    const datagramWritable = datagrams.createWritable?.() ?? datagrams.writable;
    if (!datagramWritable) {
      throw new Error("WebTransport datagram writer unavailable");
    }
    this.datagramWriter = datagramWritable.getWriter();
    void this.consumeReliableMessages(reliableStream.readable, transport);
    void this.consumeDatagrams(transport.datagrams.readable, transport);
    void transport.closed.then(
      () => this.handleWebTransportClosed(transport),
      () => this.handleWebTransportClosed(transport),
    );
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
      if (this.socket === socket) {
        this.socket = undefined;
        this.scheduleReconnect();
      }
    });
    this.socket = socket;
  }

  private async consumeReliableMessages(
    readable: ReadableStream<Uint8Array>,
    transport: WebTransport,
  ): Promise<void> {
    const decoder = new ReliableMessageDecoder<ServerMessage>();
    const reader = readable.getReader();
    let failure: unknown;
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (this.transport !== transport) {
          return;
        }
        if (done) {
          failure = new Error("WebTransport reliable stream ended");
          break;
        }
        for (const message of decoder.push(value)) {
          this.onMessage(message);
        }
      }
    } catch (error) {
      if (this.transport === transport) {
        console.warn("WebTransport reliable stream failed", error);
        failure = error;
      }
    } finally {
      reader.releaseLock();
    }
    if (failure && this.transport === transport) {
      this.handleWebTransportFailure(transport);
    }
  }

  private async consumeDatagrams(
    readable: ReadableStream<Uint8Array>,
    transport: WebTransport,
  ): Promise<void> {
    const decoder = new TextDecoder();
    const snapshotFragments = this.snapshotFragments;
    const reader = readable.getReader();
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done || this.transport !== transport) {
          return;
        }
        if (isSnapshotDatagram(value) || isSnapshotFragmentDatagram(value)) {
          try {
            const snapshot = snapshotFragments.push(value);
            if (snapshot) {
              this.onMessage(decodeSnapshotDatagram(snapshot));
            }
          } catch (error) {
            console.warn("Bad binary snapshot", error);
          }
        } else {
          this.readPacket(decoder.decode(value));
        }
      }
    } catch (error) {
      if (this.transport === transport) {
        console.warn("WebTransport datagram reader failed", error);
      }
    } finally {
      reader.releaseLock();
    }
  }

  private handleWebTransportClosed(transport: WebTransport): void {
    this.handleWebTransportFailure(transport);
  }

  private handleWebTransportFailure(transport: WebTransport): void {
    if (this.transport !== transport) {
      return;
    }
    this.beginWebTransportCooldown();
    this.clearWebTransport();
    // If setup is still in progress, connect() will immediately take its
    // WebSocket fallback branch. Otherwise schedule exactly one reconnect.
    if (!this.connectInProgress) {
      this.scheduleReconnect();
    }
  }

  private beginWebTransportCooldown(): void {
    this.webTransportCooldownUntil = Date.now() + WEBTRANSPORT_RETRY_COOLDOWN_MS;
  }

  private clearWebTransport(): void {
    const transport = this.transport;
    this.transport = undefined;
    this.reliableWriter = undefined;
    this.datagramWriter = undefined;
    this.reliableWrite = Promise.resolve();
    this.snapshotFragments.reset();
    try {
      transport?.close();
    } catch {
      // A failed handshake can already have closed the session.
    }
  }

  private scheduleReconnect(): void {
    if (this.accessRejected) return;
    if (this.reconnectTimer !== undefined) {
      return;
    }
    this.onStatus("offline");
    this.reconnectTimer = window.setTimeout(() => {
      this.reconnectTimer = undefined;
      void this.connect();
    }, 900);
  }

  private readPacket(packet: string): void {
    try {
      this.onMessage(JSON.parse(packet) as ServerMessage);
    } catch (error) {
      console.warn("Bad server packet", error);
    }
  }
}

function decodeBase64(value: string): Uint8Array<ArrayBuffer> {
  return Uint8Array.from(atob(value), (character) => character.charCodeAt(0));
}

async function withTimeout<T>(promise: Promise<T>, timeoutMs: number, message: string): Promise<T> {
  let timeout: number | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<T>((_, reject) => {
        timeout = window.setTimeout(() => reject(new Error(message)), timeoutMs);
      }),
    ]);
  } finally {
    if (timeout !== undefined) {
      clearTimeout(timeout);
    }
  }
}

const leaderboard = createLeaderboard(clearGameControls);
audio = new AudioManager();
void boot().catch((error) => {
  document.querySelector<HTMLElement>("#gameLoading")!.hidden = true;
  const message = error instanceof Error ? error.message : "Could not load Soldat Web. Please reload.";
  document.querySelector<HTMLElement>("#login")!.hidden = false;
  document.querySelector<HTMLElement>("#privateEntry")!.hidden = true;
  lobby.hidden = false;
  document.querySelector<HTMLElement>("#loginStatus")!.textContent = message;
  lobbyError.textContent = message;
});
