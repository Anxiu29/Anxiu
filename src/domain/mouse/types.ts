import type { KeyCode } from './model';
import type { MouseMacro } from './macros';
export const MOUSE_FILE_FORMAT = 'CB75-Mouse' as const;
/** 旧 TLW 字节快照仅供 TLW 适配器和旧格式文件编解码使用。 */
export interface LegacyMouseConfiguration {
    basic: {
        keyCount: number;
        keyBytes: number;
        macroBytes: number;
        dpiStep: number;
        dpiRank: number;
        dpiStart: number;
        independentXY: boolean;
        dpiStageCount: number;
        firmwareVersion?: string;
        vendorId: number;
        productId: number;
    };
    basicRaw: Uint8Array;
    functions: Uint8Array;
    keysRaw: Uint8Array;
    keys: KeyCode[];
    defaultKeys: KeyCode[];
    battery: {
        percent: number;
        charging: number;
    };
    macro?: MouseMacro;
}
/** 公共配置只描述用户能理解的值；不同协议的字节偏移不进入页面。 */
export interface MouseConfiguration {
    basic: {
        keyCount: number;
        macroBytes: number;
        dpiStageCount: number;
        firmwareVersion?: string;
        vendorId: number;
        productId: number;
    };
    performance: {
        activeStage: number;
        reportRateHz: number;
        stages: {
            index: number;
            enabled: boolean;
            independentXY: boolean;
            x: number;
            y: number;
            color: string;
        }[];
    };
    keys: import('./semantic').MouseAssignment[];
    defaultKeys: import('./semantic').MouseAssignment[];
    battery: {
        /** 设备未提供电量时为 null，不能当作 0% 或 100%。 */
        percent: number | null;
        charging: number | null;
    };
    macros: {
        slot: number;
        macro: import('./semantic').SemanticMouseMacro;
    }[];
    lighting?: {
        mode: number;
        brightness: number;
        speed: number;
        color: string;
    };
    parameters?: {
        debounceMs: number;
        lodMm: number;
        sleepSec: number;
        deepSleepSec: number;
    };
    limits: {
        dpi: {
            min: number;
            max: number;
            step: number;
            threshold?: number;
            stepAbove?: number;
        };
        ratesHz: number[];
        dpiDirections: ('up' | 'down' | 'cycle')[];
        deviceActions?: ('battery')[];
        independentXY: boolean;
        editableKeyIndices: number[];
        macro: {
            maxActions: number;
            minDelay: number;
            maxDelay: number;
            maxRepeat: number;
            multiple: boolean;
            readback: boolean;
            playbackModes?: readonly { value: 0 | 1 | 2 | 3; behavior: 'repeat' | 'hold' | 'toggle' | 'releaseImmediately' }[];
        };
        lighting?: {
            modes: number[];
            brightnessMax: number;
            speedMax: number;
        };
        parameters?: {
            debounceMs: number[];
            lodMm: number[];
            sleepSec: number[];
        };
    };
}
export interface MouseIdentity {
    profileModel?: string;
    fileVersion?: 1 | 2;
    demo?: boolean;
    capabilities: readonly string[];
    name: string;
    connection: 'wired' | 'wireless';
    storage: {
        profiles: string;
        macros: string;
    };
}
