import type { MouseDevice } from '@/application/MouseSession';
import type { LegacyMouseConfiguration, MouseConfiguration } from '@/domain/mouse/types';
import { MOUSE_FILE_FORMAT } from '@/domain/mouse/types';
import type { KeyCode } from '@/domain/mouse/model';
import { encodeKeys } from '@/domain/mouse/model';
import type { MouseMacro } from '@/domain/mouse/macros';
import { validateMacro } from '@/domain/mouse/macros';
import { validateProfile, type MouseProfile } from '@/domain/mouse/profiles';
import { validateProfileCompatibility } from '@/domain/mouse/profileCompatibility';
import { changeDpi, changeDpiColor, changeColor, readDpi, VERIFIED_RATES } from '@/domain/mouse/settings';
import { assignmentId, snapshotConfiguration, validateAssignment, validateSnapshot, validateSnapshotCompatibility, validateSemanticMacro, type MouseAssignment, type SemanticMouseMacro, type MouseSnapshot } from '@/domain/mouse/semantic';
/** 只约束旧设备的公开端口，真实设备和内存演示设备都可实现。 */
interface LegacyDevice {
    readConfiguration(): Promise<LegacyMouseConfiguration>;
    readDpiStage(): Promise<number>;
    setKey(index: number, key?: KeyCode): Promise<LegacyMouseConfiguration>;
    resetKeys(): Promise<LegacyMouseConfiguration>;
    setDpi(index: number, dpi: number): Promise<LegacyMouseConfiguration>;
    selectDpi(index: number): Promise<LegacyMouseConfiguration>;
    setDpiEnabled(index: number, enabled: boolean): Promise<LegacyMouseConfiguration>;
    setDpiColor(index: number, color: string): Promise<LegacyMouseConfiguration>;
    setRate(code: number): Promise<LegacyMouseConfiguration>;
    setColor(color: string): Promise<LegacyMouseConfiguration>;
    setBrightness(level: number): Promise<LegacyMouseConfiguration>;
    setLightMode(mode: number): Promise<LegacyMouseConfiguration>;
    setLightSpeed(speed: number): Promise<LegacyMouseConfiguration>;
    bindMacro(index: number, macro: MouseMacro): Promise<LegacyMouseConfiguration>;
    applyProfile(profile: MouseProfile): Promise<LegacyMouseConfiguration>;
    restoreFactory(): Promise<LegacyMouseConfiguration>;
}
/** 把 TLW 的三字节键码转换成动作含义，避免页面把 0x10 误当作 RDR 键盘键。 */
export function decodeTlwAssignment(bytes: KeyCode): MouseAssignment {
    const [type, a, b] = bytes;
    if (type === 0x10 && [1, 2, 4, 8, 16].includes(a) && b === 0)
        return { kind: 'mouse', button: a };
    if (type === 0x20)
        return { kind: 'keyboard', modifiers: a, usage: b };
    if (type === 0x30)
        return { kind: 'consumer', usage: a | b << 8 };
    if (type === 0x13 && [1, 2].includes(a))
        return { kind: 'dpi', direction: a === 1 ? 'up' : 'down' };
    if (type === 0x70 || type === 0x71)
        return { kind: 'macro', slot: a, mode: type === 0x70 ? b as 0 | 1 | 2 | 3 : 0, count: type === 0x71 ? b : 1 };
    return { kind: 'unknown', protocol: 'tlw', bytes: [...bytes] };
}
export function encodeTlwAssignment(key: MouseAssignment): KeyCode {
    validateAssignment(key);
    switch (key.kind) {
        case 'device': throw new Error('该鼠标不支持此设备按键功能');
        case 'mouse': return [0x10, key.button, 0];
        case 'keyboard': return [0x20, key.modifiers, key.usage];
        case 'consumer': return [0x30, key.usage & 255, key.usage >>> 8];
        case 'dpi':
            if (key.direction === 'cycle')
                throw new Error('该鼠标不支持 DPI 循环键');
            return [0x13, key.direction === 'up' ? 1 : 2, 0];
        case 'macro':
            if (key.slot !== 0)
                throw new Error('TLW 只有共享宏槽 0');
            return key.count > 1 && key.mode === 0 ? [0x71, 0, key.count] : [0x70, 0, key.mode];
        case 'unknown':
            if (key.protocol !== 'tlw')
                throw new Error('未知键码不属于当前协议');
            return key.bytes as unknown as KeyCode;
    }
}
export function decodeTlwMacro(value: unknown): SemanticMouseMacro {
    const macro = validateMacro(value);
    return { ...macro, actions: macro.actions.map(a => ({ kind: (a.typeAndStatus & 0x7f) === 1 ? 'mouse' : 'keyboard', code: a.code, pressed: !!(a.typeAndStatus & 0x80), delay: a.delay })) };
}
export function encodeTlwMacro(value: SemanticMouseMacro): MouseMacro {
    const macro = validateSemanticMacro(value);
    return validateMacro({ ...macro, actions: macro.actions.map(a => ({ typeAndStatus: (a.kind === 'mouse' ? 1 : 10) | (a.pressed ? 0x80 : 0), code: a.code, delay: a.delay })) });
}
const rgb = (data: Uint8Array, offset: number) => '#' + [...data.slice(offset, offset + 3)].map(v => v.toString(16).padStart(2, '0')).join('');
/** 旧协议和演示设备都走同一转换器，因此页面测试不会绕过真实的领域转换。 */
export function normalizeTlwConfiguration(raw: LegacyMouseConfiguration, disabledIndices: readonly number[] = []): MouseConfiguration {
    const { basic, functions } = raw;
    return {
        basic: { keyCount: basic.keyCount, macroBytes: basic.macroBytes, dpiStageCount: basic.dpiStageCount, firmwareVersion: basic.firmwareVersion, vendorId: basic.vendorId, productId: basic.productId },
        performance: { activeStage: functions[12], reportRateHz: VERIFIED_RATES.find(r => r.code === functions[11])?.hz ?? 0, stages: Array.from({ length: basic.dpiStageCount }, (_, index) => ({ index, enabled: !!functions[14 + index * 9], independentXY: false, x: readDpi(functions, index, basic), y: readDpi(functions, index, basic), color: rgb(functions, 20 + index * 9) })) },
        keys: raw.keys.map(decodeTlwAssignment), defaultKeys: raw.defaultKeys.map(decodeTlwAssignment), battery: { ...raw.battery },
        macros: raw.macro ? [{ slot: 0, macro: decodeTlwMacro(raw.macro) }] : [],
        lighting: { mode: functions[1], brightness: functions[2], speed: functions[3], color: rgb(functions, 6) },
        limits: { dpi: { min: basic.dpiStart, max: basic.dpiStart + Math.min(basic.dpiRank, 255) * basic.dpiStep, step: basic.dpiStep }, ratesHz: VERIFIED_RATES.map(r => r.hz), dpiDirections: ['up', 'down'], independentXY: false, editableKeyIndices: raw.defaultKeys.flatMap((k, i) => !disabledIndices.includes(i) && k.some(v => v !== 0) ? [i] : []), macro: { maxActions: 750, minDelay: 0, maxDelay: 65535, maxRepeat: 255, multiple: false, readback: false }, lighting: { modes: [0, 1, 2, 3, 4, 5, 6], brightnessMax: 4, speedMax: 3 } },
    };
}
/**
 * 装饰旧协议：内部保留完整 raw 区块，外部只返回语义快照。
 * v1 文件编解码也留在这里，迁移 UI 不会破坏用户已有的 .rk 文件和本地配置。
 */
export class TlwSemanticDevice implements MouseDevice {
    private current: LegacyMouseConfiguration;
    constructor(private readonly legacy: LegacyDevice, initial: LegacyMouseConfiguration, private readonly disabledIndices: readonly number[] = [], private readonly model = MOUSE_FILE_FORMAT) { this.current = structuredClone(initial); }
    private expose(raw: LegacyMouseConfiguration) { this.current = structuredClone(raw); return normalizeTlwConfiguration(raw, this.disabledIndices); }
    private update(work: () => Promise<LegacyMouseConfiguration>) { return work().then(raw => this.expose(raw)); }
    readonly macroCodec = { decode: (value: unknown) => decodeTlwMacro(value), encode: (value: SemanticMouseMacro) => encodeTlwMacro(value) };
    readonly profileCodec = {
        decode: (value: unknown): MouseSnapshot => {
            if ((value as MouseSnapshot)?.version === 2)
                return validateSnapshot(value, this.model);
            const profile = validateProfile(value, this.model);
            const raw = { ...this.current, functions: Uint8Array.from(profile.functions), keysRaw: Uint8Array.from(profile.keys), keys: Array.from({ length: this.current.basic.keyCount }, (_, i) => profile.keys.slice(i * 3, i * 3 + 3) as unknown as KeyCode), macro: profile.macro };
            return { ...snapshotConfiguration(normalizeTlwConfiguration(raw, this.disabledIndices), this.model, profile.name), opaque: { protocol: 'tlw-v1', profile } };
        },
        encode: (value: MouseSnapshot): MouseProfile => this.toLegacyProfile(value),
    };
    private toLegacyProfile(value: MouseSnapshot): MouseProfile {
        const profile = validateSnapshot(value, this.model);
        // 文件中未公开的字节也属于用户配置。opaque 只由本 codec 验证和解释。
        const extension = profile.opaque as { protocol?: string; profile?: unknown } | undefined;
        const original = extension?.protocol === 'tlw-v1' ? validateProfile(extension.profile, this.model) : undefined;
        const raw: LegacyMouseConfiguration = original ? { ...this.current, functions: Uint8Array.from(original.functions), keysRaw: Uint8Array.from(original.keys), keys: Array.from({ length: this.current.basic.keyCount }, (_, i) => original.keys.slice(i * 3, i * 3 + 3) as unknown as KeyCode), macro: original.macro } : this.current;
        const functions = raw.functions.slice();
        const baseline = normalizeTlwConfiguration(raw, this.disabledIndices);
        validateSnapshotCompatibility(profile, baseline);
        if (profile.performance.stages.length !== raw.basic.dpiStageCount || profile.keys.length !== raw.keys.length || profile.macros.some(m => m.slot !== 0) || profile.macros.length > 1)
            throw new Error('配置能力与鼠标不匹配');
        const rate = VERIFIED_RATES.find(r => r.hz === profile.performance.reportRateHz);
        if (!rate)
            throw new Error('Unsupported report rate');
        for (const stage of profile.performance.stages) {
            if (stage.independentXY || stage.x !== stage.y)
                throw new Error('当前鼠标不支持独立 XY');
            const previous = baseline.performance.stages[stage.index];
            // 未修改的 rank 字节有固件特有排列，不能因为导出就把四个字节全部重写。
            if (stage.x !== previous.x) changeDpi(functions, stage.index, stage.x, raw.basic);
            if (stage.color.toLowerCase() !== previous.color) changeDpiColor(functions, stage.index, stage.color, raw.basic);
            if (stage.enabled !== previous.enabled) functions[14 + stage.index * 9] = stage.enabled ? 1 : 0;
        }
        functions[11] = rate.code;
        functions[12] = profile.performance.activeStage;
        if (profile.lighting) {
            functions[1] = profile.lighting.mode;
            functions[2] = profile.lighting.brightness;
            functions[3] = profile.lighting.speed;
            changeColor(functions, profile.lighting.color);
        }
        const keys = raw.keysRaw.slice();
        profile.keys.forEach((key, index) => {
            if (assignmentId(key) !== assignmentId(baseline.keys[index])) keys.set(encodeKeys([encodeTlwAssignment(key)]), index * 3);
        });
        const converted = { version: 1 as const, model: this.model, name: profile.name, functions: [...functions], keys: [...keys], ...(profile.macros[0] ? { macro: encodeTlwMacro(profile.macros[0].macro) } : {}) };
        // 在任何写入前检查完整快照；不能先写宏再发现键位非法。
        validateProfileCompatibility(converted, raw);
        return validateProfile(converted, this.model);
    }
    readConfiguration() { return this.update(() => this.legacy.readConfiguration()); }
    readDpiStage() { return this.legacy.readDpiStage(); }
    setKey(index: number, key?: MouseAssignment) {
        if (!normalizeTlwConfiguration(this.current, this.disabledIndices).limits.editableKeyIndices.includes(index))
            return Promise.reject(new Error('该按键不允许修改'));
        return this.update(() => this.legacy.setKey(index, key ? encodeTlwAssignment(key) : undefined));
    }
    resetKeys() { return this.update(() => this.legacy.resetKeys()); }
    setDpi(index: number, dpi: number | {
        x: number;
        y: number;
        independentXY: boolean;
    }) {
        if (typeof dpi !== 'number' && (dpi.independentXY || dpi.x !== dpi.y))
            return Promise.reject(new Error('当前鼠标不支持独立 XY'));
        return this.update(() => this.legacy.setDpi(index, typeof dpi === 'number' ? dpi : dpi.x));
    }
    selectDpi(index: number) { return this.update(() => this.legacy.selectDpi(index)); }
    setDpiEnabled(index: number, enabled: boolean) { return this.update(() => this.legacy.setDpiEnabled(index, enabled)); }
    setDpiColor(index: number, color: string) { return this.update(() => this.legacy.setDpiColor(index, color)); }
    setRate(hz: number) { const rate = VERIFIED_RATES.find(r => r.hz === hz); if (!rate)
        return Promise.reject(new Error('Unsupported report rate')); return this.update(() => this.legacy.setRate(rate.code)); }
    setColor(color: string) { return this.update(() => this.legacy.setColor(color)); }
    setBrightness(level: number) { return this.update(() => this.legacy.setBrightness(level)); }
    setLightMode(mode: number) { return this.update(() => this.legacy.setLightMode(mode)); }
    setLightSpeed(speed: number) { return this.update(() => this.legacy.setLightSpeed(speed)); }
    bindMacro(index: number, macro: SemanticMouseMacro) { if (!normalizeTlwConfiguration(this.current, this.disabledIndices).limits.editableKeyIndices.includes(index))
        return Promise.reject(new Error('该按键不允许绑定宏')); return this.update(() => this.legacy.bindMacro(index, encodeTlwMacro(macro))); }
    applyProfile(profile: MouseSnapshot) {
        // 导出可以保留文件扩展；真正写入仍必须先通过当前设备的完整能力校验。
        validateSnapshotCompatibility(validateSnapshot(profile, this.model), normalizeTlwConfiguration(this.current, this.disabledIndices));
        return this.update(() => this.legacy.applyProfile(this.toLegacyProfile(profile)));
    }
    restoreFactory() { return this.update(() => this.legacy.restoreFactory()); }
}
