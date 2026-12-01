/**
 * Eufy cloud backend: controls newer "novel"-protocol RoboVacs (e.g. the L60)
 * via the eufy/Tuya cloud. Logs in with eufy account credentials, polls the
 * device's protobuf-encoded DPS for state, and sends protobuf ModeCtrlRequest
 * commands. Self-contained port of the relevant eufy-clean logic.
 *
 * Local first: unless disabled, the backend also keeps a LAN link to the robot
 * (`NovelLocalLink`). These robots speak the Tuya LAN protocol with the very
 * same protobuf DPS, and push every change over it, so while the link is up
 * commands go over the LAN and state updates arrive instantly; the cloud is
 * then only a slow resync and the fallback for when the link is down. The
 * robot's local key comes from its cloud device record, so nothing extra has
 * to be configured.
 */
import type { Logger } from '../robovac-api';
import { EufyCloudSession } from '../eufy/eufy-login';
import { type CleanModeOption, type DiscoveredRooms, type RoomSource, type ServiceAreaDef, type VacuumBackend, type VacuumState } from './backend';
export interface EufyCloudConfig {
    name: string;
    email: string;
    password: string;
    deviceId: string;
    /** Mop-capable model (e.g. L60 Hybrid): expose Vacuum/Mop/Vacuum & Mop clean modes. */
    mop?: boolean;
    /** User-defined rooms for Service Area (id must match the robot's map room id). */
    rooms?: Array<{
        id: number;
        name: string;
    }>;
    /** Map id the rooms belong to (optional). */
    mapId?: number;
    /** Directory for persisting the Tuya session across restarts (Homebridge storage path). */
    storagePath?: string;
    /** A logged-in (or lazily logging-in) session to share between robots on the same account. */
    session?: EufyCloudSession;
    /** Also control the robot over the LAN when it is reachable (default true). */
    localControl?: boolean;
    /** Robot's LAN IP for the local link; found by Tuya UDP discovery when omitted. */
    deviceIp?: string;
    /** Tuya LAN protocol version for the local link (default 3.3). */
    protocolVersion?: string;
    /** Log the room id sent and the robot's reported mode for each room clean (see `RoomDiscoveryLog`). */
    roomDiscovery?: boolean;
    /**
     * Called with a room list read from the robot (already cleaned up) so the
     * owner can save it; only used when the backend was given a `RoomSource`.
     */
    persistRooms?: (discovered: DiscoveredRooms) => void;
}
/** Build the per-account session-cache path used by every backend of that account. */
export declare function sessionFilePath(storagePath: string | undefined, email: string): string | undefined;
export declare class EufyCloudBackend implements VacuumBackend {
    private readonly config;
    private readonly log;
    private readonly roomSource?;
    readonly kind: string;
    readonly cleanModes: CleanModeOption[];
    private readonly session;
    private serviceArea;
    private rooms;
    /** Map id sent with room cleans: the configured one, else the one read from the robot. */
    private mapId;
    private selectedRoomIds;
    private readonly listeners;
    private readonly serviceAreaListeners;
    private readonly discovery?;
    private pollTimer?;
    private roomSyncTimer?;
    private postCommandTimer?;
    /** Latest known value of every DP, merged from cloud reads and LAN pushes. */
    private dps;
    /** DPs the robot has reported over the LAN since the link last came up. */
    private readonly localSeen;
    private readonly local?;
    private localKey?;
    private lastCloudReadAt;
    /**
     * `roomSource` is optional: when given, the robot's real room list is read
     * through it on start and then hourly (see `syncRooms`). Nothing provides
     * one today, in which case rooms come from the config alone.
     */
    constructor(config: EufyCloudConfig, log: Logger, roomSource?: RoomSource | undefined);
    /** Read the robot's record from the cloud and fold it into the DP cache. */
    private readCloud;
    private getLocalKey;
    private onLocalDps;
    private onLocalConnectionChange;
    getServiceArea(): ServiceAreaDef | null;
    onServiceAreaChange(listener: (def: ServiceAreaDef) => void): void;
    /**
     * Read the robot's room list through the `RoomSource` (when there is one)
     * and adopt it: names the user typed are kept, untouched `Room N`
     * placeholders take the robot's names (see `mergeDiscoveredRooms`). The
     * result is handed to `persistRooms` for saving. Never throws.
     */
    syncRooms(): Promise<void>;
    selectAreas(areaIds: number[]): Promise<void>;
    start(): Promise<void>;
    stop(): Promise<void>;
    onState(listener: (state: VacuumState) => void): void;
    private emit;
    refresh(): Promise<VacuumState>;
    private toState;
    private currentCleanMode;
    private stateToActivity;
    private send;
    startCleaning(): Promise<void>;
    pause(): Promise<void>;
    resume(): Promise<void>;
    goHome(): Promise<void>;
    setCleanMode(index: number): Promise<void>;
    findRobot(): Promise<void>;
}
