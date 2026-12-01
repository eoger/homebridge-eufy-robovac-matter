'use strict';
// Unit tests for the cloud backend's room handling and state decoding, driven
// by a stub session and synthetic DPS values. Nothing here opens a socket:
// localControl is off and the session never leaves this file.
const test = require('node:test');
const assert = require('node:assert/strict');

const { EufyCloudBackend } = require('../dist/backends/eufy-cloud-backend');
const { decodeWorkStatus } = require('../dist/eufy/protos');
const { operationalStateAttributes } = require('../dist/matter-mapping');

/** Length-delimited protobuf, base64: the shape the robot uses for its DPS. */
const dp = (...bytes) => Buffer.from([bytes.length, ...bytes]).toString('base64');
/** WorkStatus { mode { value }, state } (dp 153). */
const workStatus = (mode, state) => dp(...(mode === null ? [] : [0x0a, 0x02, 0x08, mode]), 0x10, state);
/** ErrorCode { error: [code] } (dp 177). */
const errorCode = (code) => dp(0x12, 0x01, code);
const MODE = { AUTO: 0, SELECT_ROOM: 1 };
const STATE = { CHARGING: 3, CLEANING: 5, GO_HOME: 7 };

function harness(config = {}, roomSource) {
    const lines = [];
    const log = { info: (...a) => lines.push(a.join(' ')), warn: () => {}, error: () => {}, debug: () => {} };
    const robot = { dps: { 163: 80 }, sent: [] };
    const tuya = {
        getDevice: async () => ({ devId: 'DEVICE_ID_PLACEHOLDER', dps: robot.dps }),
        sendCommand: async (_id, dps) => { robot.sent.push(dps); },
    };
    const session = { login: async () => {}, call: async (fn) => fn(tuya) };
    const persisted = [];
    const backend = new EufyCloudBackend(
        {
            name: 'Robot', email: 'user@example.com', password: 'PASSWORD_PLACEHOLDER', deviceId: 'DEVICE_ID_PLACEHOLDER',
            localControl: false, session, persistRooms: (d) => persisted.push(d), ...config,
        },
        log,
        roomSource,
    );
    return { backend, robot, lines, persisted };
}

test('work status decode exposes the cleaning mode', () => {
    assert.deepEqual(decodeWorkStatus(workStatus(MODE.SELECT_ROOM, STATE.CLEANING)), { mode: 'SELECT_ROOM', state: 'CLEANING', chargingDone: false, cleaningPaused: false });
    assert.equal(decodeWorkStatus(dp(0x0a, 0x00, 0x10, STATE.CLEANING)).mode, 'AUTO', 'a mode message without a value is the default, AUTO');
    assert.equal(decodeWorkStatus(workStatus(null, STATE.CLEANING)).mode, undefined);
});

test('dp 177 error -> Matter error state, and it clears when the dp clears', async () => {
    const { backend, robot } = harness();
    robot.dps = { 163: 55, 153: workStatus(MODE.AUTO, STATE.CLEANING), 177: errorCode(2) };
    let state = await backend.refresh();
    assert.equal(state.activity, 'error');
    assert.equal(state.error, 'wheel stuck');
    assert.deepEqual(operationalStateAttributes(state), { operationalState: 3, operationalError: { errorStateId: 76 } });

    robot.dps = { 163: 55, 153: workStatus(MODE.AUTO, STATE.CLEANING), 177: '' };
    state = await backend.refresh();
    assert.equal(state.activity, 'cleaning');
    assert.equal(state.error, null);
    assert.deepEqual(operationalStateAttributes(state), { operationalState: 1, operationalError: { errorStateId: 0 } });
});

test('without a RoomSource rooms come from the config and nothing is synced', async () => {
    const { backend, persisted } = harness({ rooms: [{ id: 1, name: 'Room 1' }], mapId: 2 });
    let changes = 0;
    backend.onServiceAreaChange(() => changes++);
    await backend.syncRooms();
    assert.deepEqual(backend.getServiceArea(), { areas: [{ areaId: 1, mapId: 2, name: 'Room 1' }], maps: [{ mapId: 2, name: 'Map' }] });
    assert.equal(changes, 0);
    assert.deepEqual(persisted, []);
});

test('with a RoomSource: placeholders take the robot names, user names stay, listeners and persistRooms are called', async () => {
    const source = { fetchRooms: async () => ({ mapId: 6, rooms: [{ id: 1, name: 'Kitchen' }, { id: 2, name: 'Kitchen' }, { id: 3, name: '' }] }) };
    const { backend, persisted } = harness({ rooms: [{ id: 1, name: 'Room 1' }, { id: 2, name: 'Den' }] }, source);
    const seen = [];
    backend.onServiceAreaChange((def) => seen.push(def));
    await backend.selectAreas([1]);
    await backend.syncRooms();
    const expected = {
        areas: [{ areaId: 1, mapId: 6, name: 'Kitchen' }, { areaId: 2, mapId: 6, name: 'Den' }, { areaId: 3, mapId: 6, name: 'Room 3' }],
        maps: [{ mapId: 6, name: 'Map' }],
    };
    assert.deepEqual(backend.getServiceArea(), expected);
    assert.deepEqual(seen, [expected]);
    assert.deepEqual(persisted, [{ mapId: 6, rooms: [{ id: 1, name: 'Kitchen' }, { id: 2, name: 'Kitchen (2)' }, { id: 3, name: 'Room 3' }] }]);

    // A second identical read changes nothing.
    await backend.syncRooms();
    assert.equal(seen.length, 1);
});

test('with a RoomSource: a configured mapId wins; null or a failing source leaves everything alone', async () => {
    const rooms = [{ id: 1, name: 'Room 1' }];
    const a = harness({ rooms, mapId: 1 }, { fetchRooms: async () => ({ mapId: 6, rooms: [{ id: 1, name: 'Hall' }] }) });
    await a.backend.syncRooms();
    assert.deepEqual(a.backend.getServiceArea(), { areas: [{ areaId: 1, mapId: 1, name: 'Hall' }], maps: [{ mapId: 1, name: 'Map' }] });

    for (const fetchRooms of [async () => null, async () => { throw new Error('no answer'); }, async () => ({ mapId: 1, rooms: [] })]) {
        const b = harness({ rooms }, { fetchRooms });
        let changes = 0;
        b.backend.onServiceAreaChange(() => changes++);
        await b.backend.syncRooms();
        assert.deepEqual(b.backend.getServiceArea(), { areas: [{ areaId: 1, mapId: null, name: 'Room 1' }], maps: [] });
        assert.equal(changes, 0);
        assert.deepEqual(b.persisted, []);
    }
});

test('roomDiscovery: logs the id sent and the WorkStatus mode that comes back; off by default', async () => {
    const rooms = [{ id: 1, name: 'Room 1' }, { id: 2, name: 'Room 2' }];
    for (const roomDiscovery of [true, false]) {
        const { backend, robot, lines } = harness({ rooms, roomDiscovery });
        robot.dps = { 163: 100, 153: workStatus(MODE.AUTO, STATE.CHARGING) };
        await backend.refresh();
        await backend.selectAreas([2]);
        await backend.startCleaning(); // goes to the stub session only
        assert.equal(robot.sent.length, 1);
        assert.deepEqual(Object.keys(robot.sent[0]), ['152']);
        robot.dps = { 163: 99, 153: workStatus(MODE.SELECT_ROOM, STATE.CLEANING) };
        await backend.refresh();
        await backend.refresh();
        robot.dps = { 163: 90, 153: workStatus(MODE.SELECT_ROOM, STATE.CHARGING) };
        await backend.refresh();
        await backend.stop();

        const discovery = lines.filter((l) => l.includes('room discovery'));
        if (!roomDiscovery) {
            assert.deepEqual(discovery, []);
            continue;
        }
        assert.deepEqual(discovery, [
            '[Robot] room discovery: sent room clean for room id 2 ("Room 2"), map id not set.',
            '[Robot] room discovery: room id 2 ("Room 2") -> robot reports mode SELECT_ROOM, state CLEANING. Note which room it is cleaning.',
            '[Robot] room discovery: room id 2 ("Room 2") -> robot reports mode SELECT_ROOM, state CHARGING. The robot is back on its dock: this run is over.',
        ]);
    }
});

test('roomDiscovery never sends anything by itself', async () => {
    const { backend, robot } = harness({ rooms: [{ id: 1, name: 'Room 1' }], roomDiscovery: true });
    robot.dps = { 163: 100, 153: workStatus(MODE.AUTO, STATE.CHARGING) };
    await backend.refresh();
    await backend.syncRooms();
    await backend.stop();
    assert.deepEqual(robot.sent, []);
});
