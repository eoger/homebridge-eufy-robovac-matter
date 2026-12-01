'use strict';
// Unit tests for the room-name helpers. Synthetic data only: no file, no network, no robot.
const test = require('node:test');
const assert = require('node:assert/strict');

const r = require('../dist/rooms');

const PLATFORM = 'EufyRobovacMatter';
const config = (device) => ({
    bridge: { name: 'Homebridge' },
    platforms: [{ platform: 'SomethingElse', devices: [{ name: 'Robot', rooms: [{ id: 1, name: 'Room 1' }] }] }, { platform: PLATFORM, devices: [device] }],
});

test('dedupe: repeated names get a numbered suffix, the first keeps its name', () => {
    const out = r.dedupeRoomNames([{ id: 1, name: 'Kitchen' }, { id: 2, name: 'Kitchen' }, { id: 3, name: 'Hall' }, { id: 4, name: 'Kitchen' }]);
    assert.deepEqual(out.map((x) => x.name), ['Kitchen', 'Kitchen (2)', 'Hall', 'Kitchen (3)']);
    assert.deepEqual(out.map((x) => x.id), [1, 2, 3, 4]);
});

test('dedupe: a suffix never collides with a name that already exists', () => {
    const out = r.dedupeRoomNames([{ name: 'Kitchen' }, { name: 'Kitchen (2)' }, { name: 'Kitchen' }]);
    assert.deepEqual(out.map((x) => x.name), ['Kitchen', 'Kitchen (2)', 'Kitchen (3)']);
});

test('dedupe does not modify its input', () => {
    const input = [{ id: 1, name: 'A' }, { id: 2, name: 'A' }];
    r.dedupeRoomNames(input);
    assert.deepEqual(input, [{ id: 1, name: 'A' }, { id: 2, name: 'A' }]);
});

test('normalize: empty name becomes "Room <id>", names are trimmed and deduped, bad or repeated ids are dropped', () => {
    const out = r.normalizeDiscoveredRooms([
        { id: 4, name: '' }, { id: 5, name: '  Kitchen ' }, { id: 6, name: 'Kitchen' }, { id: 7 },
        { id: 5, name: 'Again' }, { id: 'x', name: 'Bad' }, { id: -1, name: 'Negative' }, { id: '8', name: 'Text id' },
    ]);
    assert.deepEqual(out, [
        { id: 4, name: 'Room 4' }, { id: 5, name: 'Kitchen' }, { id: 6, name: 'Kitchen (2)' }, { id: 7, name: 'Room 7' }, { id: 8, name: 'Text id' },
    ]);
});

test('placeholder detection', () => {
    for (const name of ['Room 1', 'Room 12', ' Room 3 ', '', '   ', undefined, null]) {
        assert.equal(r.isPlaceholderRoomName(name), true, JSON.stringify(name));
    }
    for (const name of ['Kitchen', 'Room', 'Room one', 'room 1', 'Room 1 upstairs', 'Living Room 2', 'Room 1a']) {
        assert.equal(r.isPlaceholderRoomName(name), false, name);
    }
});

test('merge: untouched placeholders take the robot names', () => {
    const merged = r.mergeDiscoveredRooms(
        [{ id: 1, name: 'Room 1' }, { id: 2, name: 'Room 2' }, { id: 3, name: 'Room 3' }],
        [{ id: 1, name: 'Kitchen' }, { id: 2, name: 'Hall' }, { id: 3, name: 'Bedroom' }],
    );
    assert.deepEqual(merged, [{ id: 1, name: 'Kitchen' }, { id: 2, name: 'Hall' }, { id: 3, name: 'Bedroom' }]);
});

test('merge: a name the user typed is never overwritten', () => {
    const current = [{ id: 1, name: 'My Lounge' }, { id: 2, name: 'Room 2' }, { id: 3, name: 'Office' }];
    const merged = r.mergeDiscoveredRooms(current, [{ id: 1, name: 'Living Room' }, { id: 2, name: 'Kitchen' }, { id: 3, name: 'Study' }]);
    assert.deepEqual(merged, [{ id: 1, name: 'My Lounge' }, { id: 2, name: 'Kitchen' }, { id: 3, name: 'Office' }]);
    assert.strictEqual(merged[0], current[0], 'the user entry is the very same object');
    assert.deepEqual(current, [{ id: 1, name: 'My Lounge' }, { id: 2, name: 'Room 2' }, { id: 3, name: 'Office' }], 'input not modified');
});

test('merge: nothing is changed when the config holds no placeholder', () => {
    const current = [{ id: 1, name: 'Lounge' }, { id: 2, name: 'Office' }];
    assert.equal(r.mergeDiscoveredRooms(current, [{ id: 1, name: 'Living Room' }, { id: 2, name: 'Study' }, { id: 3, name: 'Kitchen' }]), null);
});

test('merge: a list the user emptied stays empty', () => {
    assert.equal(r.mergeDiscoveredRooms([], [{ id: 1, name: 'Kitchen' }]), null);
});

test('merge: placeholders the robot does not have are dropped, extra robot rooms are appended', () => {
    const merged = r.mergeDiscoveredRooms(
        [{ id: 1, name: 'Room 1' }, { id: 2, name: 'Room 2' }, { id: 3, name: 'Room 3' }],
        [{ id: 2, name: 'Kitchen' }, { id: 7, name: 'Hall' }, { id: 9, name: '' }],
    );
    assert.deepEqual(merged, [{ id: 2, name: 'Kitchen' }, { id: 7, name: 'Hall' }, { id: 9, name: 'Room 9' }]);
});

test('merge: a robot name equal to a user name is suffixed, the user name is left alone', () => {
    const merged = r.mergeDiscoveredRooms(
        [{ id: 1, name: 'Kitchen' }, { id: 2, name: 'Room 2' }],
        [{ id: 1, name: 'Whatever' }, { id: 2, name: 'Kitchen' }],
    );
    assert.deepEqual(merged, [{ id: 1, name: 'Kitchen' }, { id: 2, name: 'Kitchen (2)' }]);
});

test('merge: no rooms configured at all takes the robot list; an empty robot list changes nothing', () => {
    assert.deepEqual(r.mergeDiscoveredRooms(undefined, [{ id: 1, name: 'Kitchen' }, { id: 2, name: 'Kitchen' }]), [
        { id: 1, name: 'Kitchen' }, { id: 2, name: 'Kitchen (2)' },
    ]);
    assert.equal(r.mergeDiscoveredRooms([{ id: 1, name: 'Room 1' }], []), null);
});

test('merge: returns null when the result would be identical (no needless config write)', () => {
    assert.equal(r.mergeDiscoveredRooms([{ id: 1, name: 'Room 1' }, { id: 2, name: 'Hall' }], [{ id: 1, name: '' }, { id: 2, name: 'Other' }]), null);
});

test('write-back: replaces placeholders only, in the right platform block, and fills in a missing mapId', () => {
    const cfg = config({ name: 'Robot', email: 'user@example.com', rooms: [{ id: 1, name: 'Room 1' }, { id: 2, name: 'Den' }, { id: 3, name: 'Room 3' }] });
    const changed = r.applyDiscoveredRoomsToConfig(cfg, PLATFORM, 0, 'Robot', {
        mapId: 4, rooms: [{ id: 1, name: 'Kitchen' }, { id: 2, name: 'Living Room' }, { id: 3, name: 'Kitchen' }],
    });
    assert.equal(changed, true);
    assert.deepEqual(cfg.platforms[1].devices[0], {
        name: 'Robot', email: 'user@example.com', mapId: 4,
        rooms: [{ id: 1, name: 'Kitchen' }, { id: 2, name: 'Den' }, { id: 3, name: 'Kitchen (2)' }],
    });
    assert.deepEqual(cfg.platforms[0].devices[0].rooms, [{ id: 1, name: 'Room 1' }], 'another platform is not touched');
    assert.deepEqual(cfg.bridge, { name: 'Homebridge' });
});

test('write-back: user-typed names and a user-typed mapId are never overwritten', () => {
    const device = { name: 'Robot', mapId: 1, rooms: [{ id: 1, name: 'Lounge' }, { id: 2, name: 'Office' }] };
    const cfg = config(device);
    const before = JSON.stringify(cfg);
    assert.equal(r.applyDiscoveredRoomsToConfig(cfg, PLATFORM, 0, 'Robot', { mapId: 9, rooms: [{ id: 1, name: 'A' }, { id: 2, name: 'B' }, { id: 3, name: 'C' }] }), false);
    assert.equal(JSON.stringify(cfg), before);

    const cfg2 = config({ name: 'Robot', mapId: 1, rooms: [{ id: 1, name: 'Lounge' }, { id: 2, name: 'Room 2' }] });
    assert.equal(r.applyDiscoveredRoomsToConfig(cfg2, PLATFORM, 0, 'Robot', { mapId: 9, rooms: [{ id: 1, name: 'A' }, { id: 2, name: 'B' }] }), true);
    assert.deepEqual(cfg2.platforms[1].devices[0], { name: 'Robot', mapId: 1, rooms: [{ id: 1, name: 'Lounge' }, { id: 2, name: 'B' }] });
});

test('write-back: refuses when the entry moved, was renamed, was emptied, or the config is malformed', () => {
    const rooms = { mapId: 1, rooms: [{ id: 1, name: 'Kitchen' }] };
    const renamed = config({ name: 'Other robot', rooms: [{ id: 1, name: 'Room 1' }] });
    assert.equal(r.applyDiscoveredRoomsToConfig(renamed, PLATFORM, 0, 'Robot', rooms), false);
    assert.equal(r.applyDiscoveredRoomsToConfig(config({ name: 'Robot', rooms: [{ id: 1, name: 'Room 1' }] }), PLATFORM, 1, 'Robot', rooms), false);
    assert.equal(r.applyDiscoveredRoomsToConfig(config({ name: 'Robot', rooms: [] }), PLATFORM, 0, 'Robot', rooms), false);
    assert.equal(r.applyDiscoveredRoomsToConfig(config({ name: 'Robot', rooms: 'oops' }), PLATFORM, 0, 'Robot', rooms), false);
    assert.equal(r.applyDiscoveredRoomsToConfig({}, PLATFORM, 0, 'Robot', rooms), false);
    assert.equal(r.applyDiscoveredRoomsToConfig(null, PLATFORM, 0, 'Robot', rooms), false);
    assert.equal(r.applyDiscoveredRoomsToConfig({ platforms: [{ platform: PLATFORM }] }, PLATFORM, 0, 'Robot', rooms), false);
});

test('write-back: applying the same rooms twice changes nothing the second time', () => {
    const cfg = config({ name: 'Robot', rooms: [{ id: 1, name: 'Room 1' }, { id: 2, name: 'Room 2' }] });
    const rooms = { mapId: 1, rooms: [{ id: 1, name: 'Kitchen' }, { id: 2, name: '' }] };
    assert.equal(r.applyDiscoveredRoomsToConfig(cfg, PLATFORM, 0, 'Robot', rooms), true);
    assert.equal(r.applyDiscoveredRoomsToConfig(cfg, PLATFORM, 0, 'Robot', rooms), false);
    assert.deepEqual(cfg.platforms[1].devices[0].rooms, [{ id: 1, name: 'Kitchen' }, { id: 2, name: 'Room 2' }]);
});

test('discovery log: silent until a room clean is sent', () => {
    const log = new r.RoomDiscoveryLog([{ id: 1, name: 'Room 1' }], 1);
    assert.equal(log.workStatus({ mode: 'AUTO', state: 'CLEANING' }), null);
    assert.match(log.intro(), /Configured room ids: 1 \("Room 1"\); map id: 1\./);
});

test('discovery log: reports the id sent and each WorkStatus change, once, until the robot is docked again', () => {
    const log = new r.RoomDiscoveryLog([{ id: 1, name: 'Room 1' }, { id: 2, name: 'Room 2' }]);
    assert.equal(log.commandSent([2]), 'room discovery: sent room clean for room id 2 ("Room 2"), map id not set.');
    // Still on the dock when the command lands: reported, but not the end of the run.
    assert.equal(log.workStatus({ mode: 'AUTO', state: 'CHARGING' }), 'room discovery: room id 2 ("Room 2") -> robot reports mode AUTO, state CHARGING.');
    assert.equal(
        log.workStatus({ mode: 'SELECT_ROOM', state: 'CLEANING' }),
        'room discovery: room id 2 ("Room 2") -> robot reports mode SELECT_ROOM, state CLEANING. Note which room it is cleaning.',
    );
    assert.equal(log.workStatus({ mode: 'SELECT_ROOM', state: 'CLEANING' }), null, 'a repeat is not logged again');
    assert.match(log.workStatus({ mode: 'SELECT_ROOM', state: 'GO_HOME' }), /mode SELECT_ROOM, state GO_HOME\.$/);
    assert.match(log.workStatus({ mode: 'SELECT_ROOM', state: 'CHARGING' }), /state CHARGING\. The robot is back on its dock: this run is over\.$/);
    assert.equal(log.workStatus({ mode: 'AUTO', state: 'CLEANING' }), null, 'silent again after the run');
});

test('discovery log: flags a robot that did not start a room clean, and several rooms at once', () => {
    const log = new r.RoomDiscoveryLog([{ id: 1, name: 'Room 1' }], 3);
    assert.match(log.commandSent([1, 5]), /room id 1 \("Room 1"\), 5, map id 3\. Several rooms were selected/);
    assert.match(log.workStatus({ mode: 'AUTO', state: 'CLEANING' }), /That is not a room clean/);
    assert.match(log.workStatus({ state: 'CLEANING' }), /mode not reported, state CLEANING\. Note which room/);
});
