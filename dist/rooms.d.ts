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
export type RawRoom = {
    id?: unknown;
    name?: unknown;
};
/**
 * Make room names unique by suffixing repeats: two rooms named "Kitchen"
 * become "Kitchen" and "Kitchen (2)". The first occurrence keeps its name.
 */
export declare function dedupeRoomNames<T extends {
    name: string;
}>(rooms: T[]): T[];
/**
 * Clean up a room list read from the robot: drop entries without a usable id
 * and repeated ids (the first wins), trim names, name unnamed rooms
 * `Room <id>`, and make the names unique.
 */
export declare function normalizeDiscoveredRooms(rooms: Array<{
    id: unknown;
    name?: unknown;
}>): RoomDef[];
/**
 * True for a name the user never typed: missing, blank, or still the seeded
 * `Room <number>` form.
 */
export declare function isPlaceholderRoomName(name: unknown): boolean;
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
export declare function mergeDiscoveredRooms(current: RawRoom[] | undefined, discovered: RoomDef[]): RawRoom[] | null;
/**
 * Apply `mergeDiscoveredRooms` to a parsed config.json, in place, for the
 * device at `index` of the `platformName` platform block. The entry is found
 * the way the default-room seeding finds it: by position, with the name
 * guarding against the file having been edited since it was loaded. `mapId` is
 * only filled in together with a room change, and only when it is not set.
 * Returns true when the config object was changed and should be written back.
 */
export declare function applyDiscoveredRoomsToConfig(cfg: unknown, platformName: string, index: number, deviceName: string, discovered: {
    mapId?: number;
    rooms: RoomDef[];
}): boolean;
/** The parts of a decoded WorkStatus the discovery log reports. */
export interface DiscoveryWorkStatus {
    /** WorkStatus.Mode name (e.g. `SELECT_ROOM`), or undefined when the robot did not report one. */
    mode?: string | number;
    /** WorkStatus.State name (e.g. `CLEANING`). */
    state?: string | number;
}
/**
 * Room-id discovery log (config option `roomDiscovery`). It never sends
 * anything: it only turns what the plugin already sees into log lines. When
 * the owner starts a room clean from their Matter app, `commandSent` reports
 * the id(s) that went to the robot; each change of the robot's WorkStatus
 * after that is reported by `workStatus`, until the robot is back on its
 * dock. Watching where the robot goes then tells which real room an id is.
 */
export declare class RoomDiscoveryLog {
    private readonly rooms;
    private readonly mapId?;
    private pending;
    private lastReport;
    private leftDock;
    constructor(rooms: RoomDef[], mapId?: number | undefined);
    private describe;
    /** One line, for startup, saying what to do. */
    intro(): string;
    /** A room clean for `roomIds` was just sent to the robot. */
    commandSent(roomIds: number[]): string;
    /**
     * The robot's WorkStatus as last seen. Returns a line to log when it
     * changed since a room clean was sent, else null.
     */
    workStatus(status: DiscoveryWorkStatus): string | null;
}
