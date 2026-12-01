/**
 * Room-name helpers for the cloud backend's Service Area. Pure functions (no
 * file, network or Homebridge access) so they can be unit-tested with plain
 * node:
 *   - cleaning up a room list read from the robot (`normalizeDiscoveredRooms`),
 *   - merging it into the configured rooms without ever touching a name the
 *     user typed (`mergeDiscoveredRooms`, `applyDiscoveredRoomsToConfig`),
 *   - the room-id discovery log (`RoomDiscoveryLog`).
 */

export interface RoomDef {
    id: number;
    name: string;
}

/** A room entry as it appears in config.json (hand-edited, so loosely typed). */
export type RawRoom = { id?: unknown; name?: unknown };

function parseRoomId(value: unknown): number {
    return typeof value === 'number' ? value : parseInt(String(value), 10);
}

/** `base`, or `base (2)`, `base (3)`, ... - the first one not in `taken`. */
function uniqueName(base: string, taken: Set<string>): string {
    let name = base;
    for (let n = 2; taken.has(name); n++) {
        name = `${base} (${n})`;
    }
    return name;
}

/**
 * Make room names unique by suffixing repeats: two rooms named "Kitchen"
 * become "Kitchen" and "Kitchen (2)". The first occurrence keeps its name.
 */
export function dedupeRoomNames<T extends { name: string }>(rooms: T[]): T[] {
    const taken = new Set<string>();
    return rooms.map((room) => {
        const name = uniqueName(room.name, taken);
        taken.add(name);
        return { ...room, name };
    });
}

/**
 * Clean up a room list read from the robot: drop entries without a usable id
 * and repeated ids (the first wins), trim names, name unnamed rooms
 * `Room <id>`, and make the names unique.
 */
export function normalizeDiscoveredRooms(rooms: Array<{ id: unknown; name?: unknown }>): RoomDef[] {
    const seen = new Set<number>();
    const cleaned: RoomDef[] = [];
    for (const room of rooms) {
        const id = parseRoomId(room.id);
        if (!Number.isInteger(id) || id < 0 || seen.has(id)) {
            continue;
        }
        seen.add(id);
        const name = typeof room.name === 'string' ? room.name.trim() : '';
        cleaned.push({ id, name: name || `Room ${id}` });
    }
    return dedupeRoomNames(cleaned);
}

/**
 * True for a name the user never typed: missing, blank, or still the seeded
 * `Room <number>` form.
 */
export function isPlaceholderRoomName(name: unknown): boolean {
    return typeof name !== 'string' || name.trim() === '' || /^Room \d+$/.test(name.trim());
}

/**
 * Merge a room list read from the robot into the configured one. The rule:
 * only untouched placeholders are ever replaced.
 *   - A room whose name the user typed is kept exactly as it is.
 *   - A placeholder takes the robot's name for its id, or is dropped when the
 *     robot has no room with that id.
 *   - Rooms the robot has and the config lacks are appended.
 *   - A robot name that would repeat another name gets a ` (2)` suffix.
 * Returns the new list, or null when nothing may or needs to change: the
 * config holds no placeholder (every name is the user's, or the user emptied
 * the list), or the result would be identical.
 * `current` undefined means rooms were never configured: the robot's list is
 * then taken as is.
 */
export function mergeDiscoveredRooms(current: RawRoom[] | undefined, discovered: RoomDef[]): RawRoom[] | null {
    const found = normalizeDiscoveredRooms(discovered);
    if (found.length === 0) {
        return null;
    }
    if (current === undefined) {
        return found.map((r) => ({ ...r }));
    }
    if (!Array.isArray(current) || !current.some((r) => isPlaceholderRoomName(r?.name))) {
        return null;
    }

    const foundById = new Map(found.map((r) => [r.id, r.name]));
    const taken = new Set<string>();
    const configuredIds = new Set<number>();
    for (const room of current) {
        configuredIds.add(parseRoomId(room?.id));
        if (!isPlaceholderRoomName(room?.name)) {
            taken.add(String(room.name).trim());
        }
    }
    const claim = (name: string): string => {
        const unique = uniqueName(name, taken);
        taken.add(unique);
        return unique;
    };

    const merged: RawRoom[] = [];
    for (const room of current) {
        if (!isPlaceholderRoomName(room?.name)) {
            merged.push(room); // the user's own entry, untouched
            continue;
        }
        const id = parseRoomId(room?.id);
        const name = foundById.get(id);
        if (name !== undefined) {
            merged.push({ ...room, id, name: claim(name) });
        }
    }
    for (const room of found) {
        if (!configuredIds.has(room.id)) {
            merged.push({ id: room.id, name: claim(room.name) });
        }
    }
    return JSON.stringify(merged) === JSON.stringify(current) ? null : merged;
}

/**
 * Apply `mergeDiscoveredRooms` to a parsed config.json, in place, for the
 * device at `index` of the `platformName` platform block. The entry is found
 * the way the default-room seeding finds it: by position, with the name
 * guarding against the file having been edited since it was loaded. `mapId` is
 * only filled in together with a room change, and only when it is not set.
 * Returns true when the config object was changed and should be written back.
 */
export function applyDiscoveredRoomsToConfig(
    cfg: unknown,
    platformName: string,
    index: number,
    deviceName: string,
    discovered: { mapId?: number; rooms: RoomDef[] },
): boolean {
    const platforms = (cfg as { platforms?: unknown } | null)?.platforms;
    if (!Array.isArray(platforms)) {
        return false;
    }
    const block = (platforms as Array<Record<string, unknown> | null>).find((p) => p && p.platform === platformName);
    const devices = block && Array.isArray(block.devices) ? (block.devices as Array<Record<string, unknown> | null>) : null;
    const dev = devices?.[index];
    if (!dev || typeof dev !== 'object') {
        return false;
    }
    const sameEntry = typeof dev.name !== 'string' || dev.name.trim() === '' || dev.name.trim() === deviceName;
    if (!sameEntry || (dev.rooms !== undefined && !Array.isArray(dev.rooms))) {
        return false;
    }
    const merged = mergeDiscoveredRooms(dev.rooms as RawRoom[] | undefined, discovered.rooms);
    if (!merged) {
        return false;
    }
    dev.rooms = merged;
    if (dev.mapId === undefined && typeof discovered.mapId === 'number' && Number.isInteger(discovered.mapId)) {
        dev.mapId = discovered.mapId;
    }
    return true;
}

/** The parts of a decoded WorkStatus the discovery log reports. */
export interface DiscoveryWorkStatus {
    /** WorkStatus.Mode name (e.g. `SELECT_ROOM`), or undefined when the robot did not report one. */
    mode?: string | number;
    /** WorkStatus.State name (e.g. `CLEANING`). */
    state?: string | number;
}

/** States in which the robot is back on (or asleep at) its dock. */
const RESTING_STATES = new Set<unknown>(['CHARGING', 'SLEEP']);

/**
 * Room-id discovery log (config option `roomDiscovery`). It never sends
 * anything: it only turns what the plugin already sees into log lines. When
 * the owner starts a room clean from their Matter app, `commandSent` reports
 * the id(s) that went to the robot; each change of the robot's WorkStatus
 * after that is reported by `workStatus`, until the robot is back on its
 * dock. Watching where the robot goes then tells which real room an id is.
 */
export class RoomDiscoveryLog {
    private pending: string | null = null;
    private lastReport: string | null = null;
    private leftDock = false;

    constructor(private readonly rooms: RoomDef[], private readonly mapId?: number) {}

    private describe(roomIds: number[]): string {
        return roomIds
            .map((id) => {
                const room = this.rooms.find((r) => r.id === id);
                return room ? `${id} ("${room.name}")` : String(id);
            })
            .join(', ');
    }

    /** One line, for startup, saying what to do. */
    intro(): string {
        const list = this.rooms.length > 0 ? this.describe(this.rooms.map((r) => r.id)) : 'none';
        return `room discovery is on. Configured room ids: ${list}; map id: ${this.mapId ?? 'not set'}. `
            + 'Select ONE room in your Matter app and start a clean, watch which room the robot goes to, then send it home. '
            + 'The id sent and the mode the robot reports are logged here. Rename the room to match, and turn roomDiscovery off when done.';
    }

    /** A room clean for `roomIds` was just sent to the robot. */
    commandSent(roomIds: number[]): string {
        this.pending = this.describe(roomIds);
        this.lastReport = null;
        this.leftDock = false;
        return `room discovery: sent room clean for room id ${this.pending}, map id ${this.mapId ?? 'not set'}.`
            + (roomIds.length > 1 ? ' Several rooms were selected: select one at a time to tell them apart.' : '');
    }

    /**
     * The robot's WorkStatus as last seen. Returns a line to log when it
     * changed since a room clean was sent, else null.
     */
    workStatus(status: DiscoveryWorkStatus): string | null {
        if (this.pending === null) {
            return null;
        }
        const mode = status.mode ?? 'not reported';
        const state = status.state ?? 'not reported';
        const report = `${mode}/${state}`;
        if (report === this.lastReport) {
            return null;
        }
        this.lastReport = report;
        const resting = RESTING_STATES.has(status.state);
        let line = `room discovery: room id ${this.pending} -> robot reports mode ${mode}, state ${state}.`;
        if (!resting) {
            this.leftDock = true;
        }
        if (status.state === 'CLEANING' && status.mode !== undefined && status.mode !== 'SELECT_ROOM') {
            line += ' That is not a room clean: the robot did not accept this room id (or map id) and may be cleaning everywhere.';
        } else if (status.state === 'CLEANING') {
            line += ' Note which room it is cleaning.';
        } else if (resting && this.leftDock) {
            line += ' The robot is back on its dock: this run is over.';
            this.pending = null;
        }
        return line;
    }
}
