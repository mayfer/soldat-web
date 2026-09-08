import { describe, expect, test } from 'bun:test';
import { GameRoom } from '../src/server/room';
import { RoomRegistry } from '../src/server/roomRegistry';
import { DEFAULT_ROOM_CONFIG, sanitizeRoomConfig, type GameMode } from '../src/shared/gameModes';
import { ROOM_WEAPON_IDS, effectiveWeaponIds, weaponShortcut, weaponShortcutSlot } from '../src/shared/weaponRules';
import { PROTOCOL_VERSION, type ServerMessage } from '../src/shared/protocol';
import { createEmptyInput, type SimPlayer, type SimWeaponPickup } from '../src/shared/sim';
import { isLoadoutPrimaryWeapon } from '../src/shared/weapons';

type DebugRoom = { players: Map<string, SimPlayer>; tick: number; lastClockAt: number; pumpClock(now: number): void; step(dt: number): void; resetPlayerWeapons(player: SimPlayer): void; grenadeAmmo: Map<string, number>; weaponPickups: Map<number, unknown>; stepWeaponPickups(): void; startNextRound(): Promise<void> };
const debug = (room: GameRoom) => room as unknown as DebugRoom;
async function room(mode: GameMode = 'deathmatch', allowedWeapons?: string[], botCount = 0) {
  return GameRoom.create({config:{...DEFAULT_ROOM_CONFIG, modePolicy:'fixed', modes:[mode], maps:['Arena.pms'], botCount, ...(allowedWeapons ? {allowedWeapons}: {})}});
}
function join(room: GameRoom, id: string) {
  const messages: ServerMessage[] = [];
  room.addConnection({id,transport:'websocket',sendReliable:raw=>messages.push(JSON.parse(raw)),sendUnreliable:()=>{}});
  room.handleParsedMessage(id,{type:'hello',protocol:PROTOCOL_VERSION});
  return {player:debug(room).players.get(id)!,messages};
}

describe('room population targets', () => {
  test('four bots yield one-for-one to humans and refill on departure', async () => {
    const value=await room('deathmatch',undefined,4);
    expect(value.botPlayerCount).toBe(4);
    for(let humans=1;humans<=5;humans++) {
      join(value,`human-${humans}`);
      expect(value.humanPlayerCount).toBe(humans);
      expect(value.botPlayerCount).toBe(Math.max(0,4-humans));
    }
    for(let humans=5;humans>=1;humans--) {
      value.removeConnection(`human-${humans}`);
      expect(value.botPlayerCount).toBe(Math.max(0,4-(humans-1)));
    }
  });
  test('empty bot rooms freeze simulation without accumulating catch-up time', async () => {
    const value=await room('deathmatch',undefined,4), state=debug(value);
    const positions=[...state.players.values()].map(p=>[p.x,p.y]);
    const tick=state.tick;
    state.pumpClock(100000);
    state.pumpClock(200000);
    expect(state.tick).toBe(tick);
    expect([...state.players.values()].map(p=>[p.x,p.y])).toEqual(positions);
    join(value,'human');
    state.pumpClock(200020);
    expect(state.tick-tick).toBe(1);
    value.removeConnection('human');
    state.pumpClock(300000);
    expect(state.tick-tick).toBe(1);
  });
  test('default servers provide all presets with four-player bot targets',async()=>{
    const registry=await RoomRegistry.create();
    try {
      expect(registry.publicRooms().map(r=>r.name).sort()).toEqual(['Capture The Flag','General Admission','Knives Only','Open Deathmatch','Snipers Only']);
      expect(registry.publicRooms().every(r=>r.permanent&&r.botPlayerCount===4&&r.humanPlayerCount===0)).toBe(true);
      expect(registry.roomSummary('capture-the-flag')!.map).toMatch(/^ctf_/i);
    } finally { registry.stop(); }
  });
});

describe('live primary reloads', () => {
  test('every replacement starts empty, including switching back to a previously loaded gun', async () => {
    const value = await room();
    const {player} = join(value, 'human');
    const primaries = value.getWeaponDefinitions().filter(isLoadoutPrimaryWeapon);
    for (const weapon of [...primaries, primaries[0]]) {
      if (player.primaryWeaponIndex === weapon.index) continue;
      player.ammoByWeapon[weapon.index] = weapon.ammo;
      value.handleParsedMessage(player.id, {type: 'loadout', primaryWeaponIndex: weapon.index});
      expect(player.weaponIndex).toBe(weapon.index);
      expect(player.ammoByWeapon[weapon.index]).toBe(0);
      expect(player.reloadWeaponIndex).toBe(weapon.index);
      expect(player.reloadTimer).toBeGreaterThan(0);
      expect(player.reloadTimer).toBe(player.reloadDuration);
    }
  });

  test('blocks fire until reloaded and duplicate selections cannot refill or restart the timer', async () => {
    const value = await room();
    const {player, messages} = join(value, 'human');
    const weapon = value.getWeaponDefinitions().find(w => w.name === 'M79')!;
    const select = () => value.handleParsedMessage(player.id, {type: 'loadout', primaryWeaponIndex: weapon.index});
    select();
    player.input = {...createEmptyInput(), weaponIndex: weapon.index, fire: true, fireId: 1, aimX: player.x + 100, aimY: player.y};
    for (let tick = 0; tick < 10; tick++) {
      player.input.fireId = tick + 1;
      debug(value).step(1 / 60);
    }
    expect(messages.filter(m => m.type === 'event' && m.event.kind === 'fire')).toHaveLength(0);
    const remaining = player.reloadTimer;
    select();
    expect(player.reloadTimer).toBe(remaining);
    expect(player.ammoByWeapon[weapon.index]).toBe(0);
    player.input.fire = false;
    for (let tick = 10; tick < weapon.reloadTimeTicks; tick++) debug(value).step(1 / 60);
    expect(player.reloadTimer).toBe(0);
    expect(player.ammoByWeapon[weapon.index]).toBe(weapon.ammo);
    expect(messages.filter(m => m.type === 'event' && m.event.kind === 'reload')).toHaveLength(1);
    value.handleParsedMessage(player.id, {type: 'input', input: {...player.input, seq: 1, fire: true, fireId: 11}});
    debug(value).step(1 / 60);
    expect(messages.filter(m => m.type === 'event' && m.event.kind === 'fire')).toHaveLength(1);
    player.ammoByWeapon[weapon.index] = 0;
    select();
    expect(player.ammoByWeapon[weapon.index]).toBe(0);
  });

  test('primary to knife and back keeps the existing magazine without imposing a reload', async () => {
    const value = await room();
    const {player} = join(value, 'human');
    const primary = player.primaryWeaponIndex!;
    player.ammoByWeapon[primary] = 3;
    for (const [i, index] of [player.secondaryWeaponIndex!, primary].entries()) {
      value.handleParsedMessage(player.id, {type: 'input', input: {...createEmptyInput(), seq: i + 1, weaponIndex: index}});
      debug(value).step(1 / 60);
      expect(player.weaponIndex).toBe(index);
      expect(player.reloadTimer).toBe(0);
    }
    expect(player.ammoByWeapon[primary]).toBe(3);
  });
});

describe('automatic weapon pickups', () => {
  for (const slot of ['primary', 'secondary'] as const) {
    test(`walking over a gun fills an empty ${slot} slot without a pickup command`, async () => {
      const value = await room();
      const {player, messages} = join(value, 'human');
      const state = value as unknown as {
        weaponPickups: Map<number, SimWeaponPickup>;
        beginWeaponThrow(player: SimPlayer, throwId: number, chargeTicks: number): void;
        createWeaponPickup(index: number, x: number, y: number, vx: number, vy: number, ammo: number): void;
      };
      const weapons = value.getWeaponDefinitions();
      const punch = weapons.find(w => w.name === 'Punch')!;
      const gun = weapons.find(w => w.name === 'Ak-74')!;
      const originalPrimary = player.primaryWeaponIndex!;
      const originalSecondary = player.secondaryWeaponIndex!;
      const held = slot === 'primary' ? originalPrimary : originalSecondary;
      value.handleParsedMessage(player.id, {type: 'input', input: {...createEmptyInput(), seq: 1, weaponIndex: held}});

      // Merely touching a gun while holding a weapon must not replace it.
      state.createWeaponPickup(gun.index, player.x, player.y, 0, 0, 7);
      const pickup = [...state.weaponPickups.values()][0];
      pickup.ageTicks = 31;
      debug(value).step(1 / 60);
      expect(player.weaponIndex).toBe(held);
      expect(state.weaponPickups.has(pickup.id)).toBe(true);

      // Knife releases immediately; a firearm finishes its drop animation.
      player.bodyAnimation = 'stand';
      state.beginWeaponThrow(player, 1, 0);
      for (let tick = 0; tick < 19; tick++) {
        pickup.x = player.x + 200;
        pickup.y = player.y;
        debug(value).step(1 / 60);
      }
      expect(player.weaponIndex).toBe(punch.index);

      // Move onto the pickup and run the normal room tick with no actions.
      player.x = pickup.x;
      player.y = pickup.y;
      player.vx = 0;
      player.vy = 0;
      player.input = {...createEmptyInput(), weaponIndex: punch.index};
      debug(value).step(1 / 60);
      expect(player.weaponIndex).toBe(gun.index);
      expect(player.primaryWeaponIndex).toBe(slot === 'primary' ? gun.index : originalPrimary);
      expect(player.secondaryWeaponIndex).toBe(slot === 'secondary' ? gun.index : originalSecondary);
      expect(player.ammoByWeapon[gun.index]).toBe(7);
      expect(player.reloadTimer).toBe(0);
      expect(state.weaponPickups.has(pickup.id)).toBe(false);
      expect(messages.filter(m => m.type === 'event' && m.event.kind === 'weaponPickup')).toHaveLength(1);
    });
  }
});

describe('authoritative weapon restrictions',()=>{
  test('snipers spawn with a permitted rifle and reject injected loadouts',async()=>{
    const value=await room('sniperDeathmatch',undefined,2);
    const {player,messages}=join(value,'human');
    const weapons=value.getWeaponDefinitions();
    for(const p of debug(value).players.values()) expect(['Ruger 77','Barret M82A1']).toContain(weapons[p.weaponIndex].name);
    expect(debug(value).grenadeAmmo.get(player.id)).toBe(0);
    const original=player.weaponIndex;
    value.handleParsedMessage(player.id,{type:'loadout',primaryWeaponIndex:2});
    expect(player.weaponIndex).toBe(original);
    const barret=weapons.find(w=>w.name==='Barret M82A1')!;
    value.handleParsedMessage(player.id,{type:'loadout',primaryWeaponIndex:barret.index});
    expect(player.weaponIndex).toBe(barret.index);
    value.handleParsedMessage(player.id,{type:'input',input:{...createEmptyInput(),seq:1,weaponIndex:2,grenade:true}});
    debug(value).step(1/60);
    expect(player.weaponIndex).toBe(barret.index);
    expect(player.input.grenade).toBe(false);
    expect(messages.some(m=>m.type==='notice')).toBe(true);
    await debug(value).startNextRound();
    expect(player.weaponIndex).toBe(barret.index);
  });
  test('custom weapon selections apply to humans, bots, respawns, pickups, and welcome metadata',async()=>{
    const value=await room('deathmatch',['hk-mp5'],3);
    const {player,messages}=join(value,'human');
    const weapons=value.getWeaponDefinitions(), mp5=weapons.find(w=>w.id==='hk-mp5')!;
    for(const p of debug(value).players.values()) expect(p.weaponIndex).toBe(mp5.index);
    expect(messages.find(m=>m.type==='welcome')).toMatchObject({allowedWeapons:['hk-mp5']});
    player.preferredPrimaryWeaponIndex=2;
    debug(value).resetPlayerWeapons(player);
    expect(player.weaponIndex).toBe(mp5.index);
    debug(value).weaponPickups.set(123,{id:123,weaponIndex:2});
    debug(value).stepWeaponPickups();
    expect(debug(value).weaponPickups.size).toBe(0);
  });
  test('knife-only disallows grenade and unarmed attacks after dropping the knife',async()=>{
    const value=await room('knifeDeathmatch');
    const {player,messages}=join(value,'human');
    const weapons=value.getWeaponDefinitions();
    expect(weapons[player.weaponIndex].name).toBe('Combat Knife');
    expect(debug(value).grenadeAmmo.get(player.id)).toBe(0);
    player.weaponIndex=weapons.find(w=>w.name==='Punch')!.index;
    player.input={...createEmptyInput(),fire:true,fireId:10,grenade:true,weaponIndex:player.weaponIndex};
    for(let i=0;i<60;i++) debug(value).step(1/60);
    expect(messages.filter(m=>m.type==='event'&&['fire','grenadeThrow'].includes(m.event.kind))).toHaveLength(0);
  });
  test('configuration rejects empty, unknown-only, and mode-incompatible weapon choices',()=>{
    for(const allowedWeapons of [[],['bogus'],['grenade']]) expect(()=>sanitizeRoomConfig({allowedWeapons},['Arena.pms'])).toThrow('Choose at least one usable weapon');
    expect(()=>sanitizeRoomConfig({modes:['knifeDeathmatch'],allowedWeapons:['hk-mp5']},['Arena.pms'])).toThrow('Knife-Only');
    expect(sanitizeRoomConfig({maxBots:4,maxPlayers:16,allowedWeapons:['hk-mp5','bogus','hk-mp5']},['Arena.pms'])).toMatchObject({botCount:4,allowedWeapons:['hk-mp5']});
    expect(effectiveWeaponIds('sniperDeathmatch',ROOM_WEAPON_IDS)).toEqual(['ruger-77','barret-m82a1']);
  });
  test('number shortcuts map every selectable slot without using Shift/jetpack',()=>{
    for(let slot=0;slot<14;slot++) {
      const digit=slot<10?(slot+1)%10:slot-9;
      expect(weaponShortcutSlot(`Digit${digit}`,slot>=10)).toBe(slot);
      expect(weaponShortcut(slot)).toBe(slot<10?String(digit):`Alt+${digit}`);
    }
    expect(weaponShortcutSlot('KeyQ',false)).toBeUndefined();
  });
});
