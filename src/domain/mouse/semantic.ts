import type { MouseConfiguration } from './types';
import { KEYBOARD_BINDINGS, MACRO_KEYBOARD_BINDINGS, MEDIA_BINDINGS } from './settings';
/** HID usage 和鼠标按钮掩码是动作含义；协议类型字节由各适配器添加。 */
export type MouseAssignment = {
    kind: 'device';
    action: 'battery';
} | {
    kind: 'mouse';
    button: number;
} | {
    kind: 'keyboard';
    usage: number;
    modifiers: number;
} | {
    kind: 'consumer';
    usage: number;
} | {
    kind: 'dpi';
    direction: 'up' | 'down' | 'cycle';
} | {
    kind: 'macro';
    slot: number;
    mode: 0 | 1 | 2 | 3;
    count: number;
} | {
    kind: 'unknown';
    protocol: 'tlw' | 'rdr';
    bytes: number[];
};
export interface SemanticMacroAction {
    kind: 'keyboard' | 'mouse';
    code: number;
    pressed: boolean;
    delay: number;
}
export interface SemanticMouseMacro {
    name: string;
    actions: SemanticMacroAction[];
    playbackMode?: 0 | 1 | 2 | 3;
    playbackCount?: number;
}
/** 配置文件的内存形态统一为 v2；CB75 文件仍由专用 codec 转回原来的 v1。 */
export interface MouseSnapshot {
    version: 2;
    model: string;
    name: string;
    performance: MouseConfiguration['performance'];
    keys: MouseAssignment[];
    macros: MouseConfiguration['macros'];
    lighting?: MouseConfiguration['lighting'];
    parameters?: MouseConfiguration['parameters'];
    /** 旧文件的扩展由型号 codec 解释；页面仅原样复制，不读取协议字节。 */
    opaque?: unknown;
}
export interface MouseProfileCodec {
    decode(value: unknown): MouseSnapshot;
    encode(value: MouseSnapshot): unknown;
}
export interface MouseMacroCodec {
    decode(value: unknown): SemanticMouseMacro;
    encode(value: SemanticMouseMacro): unknown;
}
// 这些目录沿用现有的键名和标准 HID usage，输出不再携带 TLW 类型字节。
export const KEYBOARD_OPTIONS = KEYBOARD_BINDINGS.map(b => ({ label: b.label, eventCode: b.eventCode, value: { kind: 'keyboard', modifiers: 0, usage: b.value[2] } as MouseAssignment }));
export const MACRO_KEYBOARD_OPTIONS = MACRO_KEYBOARD_BINDINGS.map(b => ({ label: b.label, eventCode: b.eventCode, usage: b.value[2] }));
export const MOUSE_OPTIONS = [1, 2, 4, 8, 16].map((button, i) => ({ label: `mouse${i}`, value: { kind: 'mouse', button } as MouseAssignment }));
export const DEVICE_OPTIONS = [{ label: '电量显示', value: { kind: 'device', action: 'battery' } }] as const;
export const DPI_OPTIONS = [{ label: 'mouse5', value: { kind: 'dpi', direction: 'up' } }, { label: 'mouse6', value: { kind: 'dpi', direction: 'down' } }, { label: 'DPI 切换', value: { kind: 'dpi', direction: 'cycle' } }] as const;
export const MEDIA_OPTIONS = MEDIA_BINDINGS.map(b => ({ label: b.label, labelKey: 'labelKey' in b ? b.labelKey : undefined, value: (b.value[0] === 0x30 ? { kind: 'consumer', usage: b.value[1] | b.value[2] << 8 } : { kind: 'keyboard', modifiers: b.value[1], usage: b.value[2] }) as MouseAssignment }));
/** 固定字段顺序比较动作，JSON 属性排列不会导致不必要的设备重编码。 */
export function assignmentId(value: MouseAssignment): string {
    switch (value.kind) {
        case 'device': return JSON.stringify(['device', value.action]);
        case 'mouse': return JSON.stringify(['mouse', value.button]);
        case 'keyboard': return JSON.stringify(['keyboard', value.modifiers, value.usage]);
        case 'consumer': return JSON.stringify(['consumer', value.usage]);
        case 'dpi': return JSON.stringify(['dpi', value.direction]);
        case 'macro': return JSON.stringify(['macro', value.slot, value.mode, value.count]);
        case 'unknown': return JSON.stringify(['unknown', value.protocol, ...value.bytes]);
    }
}
export function dpiStep(value: number, limits: MouseConfiguration['limits']['dpi']) { return limits.threshold !== undefined && value >= limits.threshold ? limits.stepAbove ?? limits.step : limits.step; }
export function validateDpi(value: number, limits: MouseConfiguration['limits']['dpi']) {
    const anchor = limits.threshold !== undefined && value >= limits.threshold ? limits.threshold : limits.min;
    if (!Number.isInteger(value) || value < limits.min || value > limits.max || (value - anchor) % dpiStep(value, limits) !== 0)
        throw new Error('DPI 数值超出范围或不符合步进');
}
export function validateSemanticMacro(value: unknown, limits?: MouseConfiguration['limits']['macro']): SemanticMouseMacro {
    const v = value as SemanticMouseMacro;
    if (!v || typeof v.name !== 'string' || !v.name.trim() || v.name.length > 80 || !Array.isArray(v.actions) || v.actions.length > (limits?.maxActions ?? 750) || ![0, 1, 2, 3].includes(v.playbackMode ?? 0) || !Number.isInteger(v.playbackCount ?? 1) || (v.playbackCount ?? 1) < 1 || (v.playbackCount ?? 1) > (limits?.maxRepeat ?? 255))
        throw new Error('宏格式或容量无效');
    for (const a of v.actions) {
        if (!a || !['keyboard', 'mouse'].includes(a.kind) || typeof a.pressed !== 'boolean' || !Number.isInteger(a.code) || (a.kind === 'mouse' ? ![1, 2, 4, 8, 16].includes(a.code) : a.code < 4 || a.code > 0xe7) || !Number.isInteger(a.delay) || a.delay < (limits?.minDelay ?? 0) || a.delay > (limits?.maxDelay ?? 65535))
            throw new Error('宏动作无效');
    }
    return structuredClone({ ...v, name: v.name.trim() });
}
export function createSemanticFireMacro(name: string, count: number, interval: number, minDelay = 0): SemanticMouseMacro {
    return validateSemanticMacro({ name, playbackMode: 0, playbackCount: count, actions: [{ kind: 'mouse', code: 1, pressed: true, delay: minDelay }, { kind: 'mouse', code: 1, pressed: false, delay: interval }] });
}
export function insertSemanticMacroDelay(actions: SemanticMacroAction[], index: number, delay: number, max = 65535) {
    if (!Number.isInteger(index) || index < 1 || index > actions.length || !Number.isInteger(delay) || delay < 1 || actions[index - 1].delay + delay > max)
        throw new Error('宏延时插入无效');
    actions[index - 1].delay += delay;
}
export function snapshotConfiguration(configuration: MouseConfiguration, model: string, name: string): MouseSnapshot {
    const { performance, keys, macros, lighting, parameters } = configuration;
    return structuredClone({ version: 2, model, name, performance, keys, macros, ...(lighting ? { lighting } : {}), ...(parameters ? { parameters } : {}) });
}
export function validateSnapshot(value: unknown, model: string): MouseSnapshot {
    const v = value as MouseSnapshot;
    if (!v || v.version !== 2 || v.model !== model || typeof v.name !== 'string' || !v.name.trim() || v.name.length > 80 || !v.performance || !Array.isArray(v.performance.stages) || v.performance.stages.length < 1 || v.performance.stages.length > 8 || !Number.isInteger(v.performance.activeStage) || v.performance.activeStage < 0 || v.performance.activeStage >= v.performance.stages.length || !Number.isInteger(v.performance.reportRateHz) || !Array.isArray(v.keys) || v.keys.length > 256 || !Array.isArray(v.macros) || v.macros.length > 256)
        throw new Error('配置文件与型号不匹配或格式无效');
    for (const k of v.keys)
        validateAssignment(k);
    v.performance.stages.forEach((s, i) => {
        if (!s || s.index !== i || typeof s.enabled !== 'boolean' || typeof s.independentXY !== 'boolean' || !Number.isInteger(s.x) || !Number.isInteger(s.y) || s.x < 0 || s.y < 0 || !/^#[\da-f]{6}$/i.test(s.color))
            throw new Error('DPI 档位格式无效');
    });
    if (!v.performance.stages[v.performance.activeStage].enabled)
        throw new Error('当前 DPI 档位未启用');
    const slots = new Set<number>();
    for (const entry of v.macros) {
        if (!entry || !Number.isInteger(entry.slot) || entry.slot < 0 || entry.slot > 255 || slots.has(entry.slot))
            throw new Error('宏槽位无效');
        slots.add(entry.slot);
        validateSemanticMacro(entry.macro);
    }
    if (v.lighting && (!Number.isInteger(v.lighting.mode) || !Number.isInteger(v.lighting.brightness) || !Number.isInteger(v.lighting.speed) || !/^#[\da-f]{6}$/i.test(v.lighting.color)))
        throw new Error('灯效参数无效');
    if (v.parameters && Object.values(v.parameters).some(n => !Number.isInteger(n) || n < 0 || n > 0xffffff))
        throw new Error('鼠标参数无效');
    return structuredClone({ ...v, name: v.name.trim() });
}
/** 导入时先做整份配置验证，任何一项失败都不能开始写设备。 */
export function validateSnapshotCompatibility(profile: MouseSnapshot, current: MouseConfiguration): void {
    const p = profile.performance, limits = current.limits;
    if (p.stages.length !== current.performance.stages.length || profile.keys.length !== current.keys.length || !limits.ratesHz.includes(p.reportRateHz))
        throw new Error('配置能力与鼠标不匹配');
    for (const s of p.stages) {
        validateDpi(s.x, limits.dpi);
        validateDpi(s.y, limits.dpi);
        if ((s.independentXY || s.x !== s.y) && !limits.independentXY)
            throw new Error('当前设备不支持独立 XY');
    }
    for (let i = 0; i < profile.keys.length; i++) {
        const key = profile.keys[i];
        if (!limits.editableKeyIndices.includes(i) && assignmentId(key) !== assignmentId(current.keys[i]))
            throw new Error('配置修改了不可编辑按键');
        if (key.kind === 'dpi' && !limits.dpiDirections.includes(key.direction))
            throw new Error('不支持该 DPI 按键功能');
        if (key.kind === 'device' && !limits.deviceActions?.includes(key.action))
            throw new Error('不支持该设备按键功能');
        if (key.kind === 'unknown' && assignmentId(key) !== assignmentId(current.keys[i]))
            throw new Error('未知按键编码只能原样保留');
        // 未识别的设备宏不能被 UI 重编码；只允许原样保留当前已有的绑定。
        if (key.kind === 'macro' && !profile.macros.some(m => m.slot === key.slot) && !(assignmentId(key) === assignmentId(current.keys[i]) && !current.macros.some(m => m.slot === key.slot)))
            throw new Error('配置缺少已绑定宏');
    }
    if (!profile.keys.some((k, i) => limits.editableKeyIndices.includes(i) && k.kind === 'mouse' && k.button === 1))
        throw new Error('请保留至少一个鼠标左键');
    for (const m of profile.macros)
        validateSemanticMacro(m.macro, limits.macro);
    if (!limits.macro.multiple && (profile.macros.length > 1 || profile.macros.some(m => m.slot !== 0)))
        throw new Error('当前设备只有共享宏槽');
    if (profile.lighting) {
        const l = limits.lighting, v = profile.lighting;
        if (!l || !l.modes.includes(v.mode) || v.brightness < 0 || v.brightness > l.brightnessMax || v.speed < 0 || v.speed > l.speedMax)
            throw new Error('不支持的灯效参数');
    }
    if (profile.parameters) {
        const l = limits.parameters, v = profile.parameters;
        if (!l || !l.debounceMs.includes(v.debounceMs) || !l.lodMm.includes(v.lodMm) || v.sleepSec < 1 || v.deepSleepSec < v.sleepSec)
            throw new Error('不支持的鼠标参数');
    }
}
export function validateAssignment(k: MouseAssignment) {
    if (k?.kind === 'device') {
        if (k.action !== 'battery') throw new Error('按键功能无效');
        return;
    }
    const byte = (n: number) => Number.isInteger(n) && n >= 0 && n <= 255;
    if (!k || (k.kind === 'mouse' ? ![1, 2, 4, 8, 16].includes(k.button) : k.kind === 'keyboard' ? !byte(k.usage) || !byte(k.modifiers) : k.kind === 'consumer' ? !Number.isInteger(k.usage) || k.usage < 0 || k.usage > 65535 : k.kind === 'dpi' ? !['up', 'down', 'cycle'].includes(k.direction) : k.kind === 'macro' ? !byte(k.slot) || ![0, 1, 2, 3].includes(k.mode) || !byte(k.count) || k.count < 1 : k.kind === 'unknown' ? !['tlw', 'rdr'].includes(k.protocol) || !Array.isArray(k.bytes) || k.bytes.length !== 3 || !k.bytes.every(byte) : true))
        throw new Error('按键功能无效');
}
