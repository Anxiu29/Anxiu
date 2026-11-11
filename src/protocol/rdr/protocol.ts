import type { MouseDevice } from '@/application/MouseSession';
import type { MouseConfiguration } from '@/domain/mouse/types';
import type { MouseAssignment, MouseSnapshot, SemanticMouseMacro, MouseProfileCodec, MouseMacroCodec } from '@/domain/mouse/semantic';
import { assignmentId, validateDpi, validateSemanticMacro, validateSnapshot, validateSnapshotCompatibility } from '@/domain/mouse/semantic';
import { rdrRead16, rdrWrite16, rdrUnsigned } from './codec';
import { RDR_BASIC_BYTES, RDR_FUNCTION_BYTES, RDR_HID, RDR_MATRIX_READ_BYTES, RDR_MATRIX_WRITE_BYTES, RdrCommand } from './commands';
import { decodeRdrAssignment, decodeRdrBattery, decodeRdrBasicCapabilities, decodeRdrPerformance, encodeRdrAssignment, RDR_DPI_LIMITS, RDR_PARAMETER_LIMITS, RDR_RATES, rdrColor, rdrColorBytes, rdrPhysicalKeyIndices, rdrRead24, rdrWrite24 } from './configCodec';
import { decodeRdrMacroBank, encodeRdrMacroBank, RDR_MACRO_LIMITS } from './macroCodec';
import type { RdrMacroBank } from './macroCodec';
import { RdrTransport } from './transport';
export const RDR_PROFILE_CODEC: MouseProfileCodec = {
    decode: value => {
        const profile = validateSnapshot(value, 'CB68-Mouse');
        // 旧版导出的电量显示键还属于 unknown；只迁移已确认的这一种编码。
        profile.keys = profile.keys.map(key => key.kind === 'unknown' && key.protocol === 'rdr' && key.bytes[0] === 0x50 && key.bytes[1] === 0x12 && key.bytes[2] === 0
            ? { kind: 'device', action: 'battery' } : key);
        return profile;
    },
    encode: value => validateSnapshot(value, 'CB68-Mouse'),
};
export const RDR_SEMANTIC_MACRO_CODEC: MouseMacroCodec = {
    decode: value => validateSemanticMacro(value, RDR_MACRO_LIMITS),
    encode: value => validateSemanticMacro(value, RDR_MACRO_LIMITS),
};
interface RawState {
    basic: Uint8Array;
    functions: Uint8Array;
    keys: Uint8Array;
    defaults: Uint8Array;
    bank: RdrMacroBank;
    battery: MouseConfiguration['battery'];
    modes: number[];
}
/** CB68 有线/无线的语义适配器：页面看到 Hz、DPI 和动作，原始偏移始终留在协议层。
 * 每次写入结束会话后重新读取目标区域；只有回读一致才更新缓存并返回成功。
 */
export class RdrProtocol implements MouseDevice {
    readonly profileCodec = RDR_PROFILE_CODEC;
    readonly macroCodec = RDR_SEMANTIC_MACRO_CODEC;
    private raw?: RawState;
    private queue: Promise<unknown> = Promise.resolve();
    private macroNames = new Map<number, string>();
    private closed = false;
    private needsRefresh = false;
    private linkRevision = 0;
    private stopStatus?: () => void;
    private readonly availabilityListeners = new Set<(available: boolean) => void>();
    constructor(private transport: RdrTransport) { this.listenStatus(); }
    private listenStatus(): void {
        this.stopStatus = this.transport.subscribeWirelessStatus(status => {
            this.linkRevision++;
            this.raw = undefined;
            this.macroNames.clear();
            const available = status.online && status.vendorId === RDR_HID.vendorId && status.productId === RDR_HID.productId;
            for (const listener of this.availabilityListeners) listener(available);
        });
    }
    subscribeAvailability(listener: (available: boolean) => void): () => void {
        this.availabilityListeners.add(listener);
        return () => { this.availabilityListeners.delete(listener); };
    }
    private prepareRead(): void {
        if (this.closed) throw new Error('CB68 通信通道已关闭');
        if (this.transport.unavailable) {
            this.stopStatus?.();
            this.transport = this.transport.reconnect();
            this.raw = undefined;
            this.listenStatus();
        }
    }
    readAvailability(): Promise<boolean> {
        return this.serial(async () => {
            this.prepareRead();
            return (await this.transport.readWirelessStatus())?.online ?? true;
        });
    }
    async init(): Promise<MouseConfiguration> { return this.readConfiguration(); }
    close(): void { this.closed = true; this.stopStatus?.(); this.availabilityListeners.clear(); this.transport.close(); }
    private serial<T>(work: () => Promise<T>): Promise<T> {
        const result = this.queue.then(() => {
            if (this.closed) throw new Error('CB68 通信通道已关闭');
            return work();
        });
        this.queue = result.catch(() => undefined);
        return result;
    }
    /** USB 沿用 basic 71 / 矩阵 512；接收器按 RK 真机布局读 64 / 384。
     * 配置本体均为 128 字节，宏按设备声明容量读取。
     */
    private async load(): Promise<MouseConfiguration> {
        const state = await this.transport.transaction(async (session) => {
            const basic = await session.readRange(RdrCommand.Basic, 0, this.transport.wireless ? 64 : RDR_BASIC_BYTES);
            if (basic[0] !== 0xaa || basic[1] !== 0xbb || rdrRead16(basic, 2) !== RDR_HID.vendorId || rdrRead16(basic, 4) !== RDR_HID.productId)
                throw new Error('CB68 基本信息身份或有效标记不匹配');
            if (!basic[12] || basic[12] > 128 || basic[13] > 64)
                throw new Error('CB68 配置容量无效');
            decodeRdrBasicCapabilities(basic);
            const functions = await session.readRange(RdrCommand.ReadFunctions, 0, RDR_FUNCTION_BYTES);
            decodeRdrPerformance(functions);
            const matrixBytes = this.transport.wireless ? RDR_MATRIX_WRITE_BYTES : RDR_MATRIX_READ_BYTES;
            const defaults = await session.readRange(RdrCommand.DefaultKeys, 0, matrixBytes);
            const keys = await session.readRange(RdrCommand.ReadKeys, 0, matrixBytes);
            const macroBytes = basic[13] * 256;
            const macroRaw = macroBytes ? await session.readRange(RdrCommand.ReadMacros, 0, macroBytes) : new Uint8Array(8);
            const bank = decodeRdrMacroBank(macroRaw);
            // CB68 有线模式不依赖电量上报，避免该命令阻塞整个设置页。
            const battery = this.transport.wireless
                ? decodeRdrBattery((await session.command(RdrCommand.Battery, 2)).data)
                : { percent: null, charging: null };
            const modes = basic[14] === 1 && basic[15] > 0 ? Array.from(await session.readRange(RdrCommand.LightModes, 0, basic[15])) : [];
            return { basic, functions, defaults, keys, bank, battery, modes };
        });
        this.raw = state;
        return this.configuration();
    }
    readConfiguration(): Promise<MouseConfiguration> { return this.serial(async () => {
        this.prepareRead();
        const config = await this.load();
        this.needsRefresh = false;
        return config;
    }); }
    private async ready(): Promise<void> {
        if (this.needsRefresh) throw new Error('CB68 上次写入未完成验证，请重新读取设备配置后再修改');
        if (!this.raw) await this.load();
    }
    private configuration(): MouseConfiguration {
        const state = this.raw!;
        const capabilities = decodeRdrBasicCapabilities(state.basic);
        const count = state.basic[12];
        const keys = Array.from({ length: count }, (_, index) => decodeRdrAssignment(state.keys.slice(index * 3, index * 3 + 3)));
        const defaultKeys = Array.from({ length: count }, (_, index) => decodeRdrAssignment(state.defaults.slice(index * 3, index * 3 + 3)));
        const lighting = state.basic[14] === 1 && state.modes.length ? { mode: state.functions[2], brightness: state.functions[3], speed: state.functions[4], color: rdrColor(state.functions, 7) } : undefined;
        const macros = state.bank.slots.flatMap(entry => {
            if (!entry.macro || !entry.raw.length)
                return [];
            const binding = keys.find(key => key.kind === 'macro' && key.slot === entry.slot);
            return [{ slot: entry.slot, macro: { ...entry.macro, name: this.macroNames.get(entry.slot) ?? entry.macro.name, ...(binding?.kind === 'macro' ? { playbackMode: binding.mode, playbackCount: binding.count } : {}) } }];
        });
        return structuredClone({
            basic: { keyCount: count, macroBytes: state.basic[13] * 256, dpiStageCount: 8, firmwareVersion: rdrRead16(state.basic, 6).toString(16).toUpperCase(), vendorId: RDR_HID.vendorId, productId: RDR_HID.productId },
            performance: decodeRdrPerformance(state.functions), keys, defaultKeys, battery: state.battery, macros,
            ...(lighting ? { lighting } : {}),
            parameters: { debounceMs: state.functions[14], lodMm: state.functions[13], sleepSec: rdrRead24(state.functions, 15), deepSleepSec: rdrRead24(state.functions, 18) },
            limits: { dpi: RDR_DPI_LIMITS, ratesHz: RDR_RATES.slice(0, capabilities.rateCount), independentXY: true, dpiDirections: ['cycle'], deviceActions: ['battery'], editableKeyIndices: rdrPhysicalKeyIndices(defaultKeys), macro: { ...RDR_MACRO_LIMITS, maxActions: Math.min(255, Math.max(0, Math.floor((state.basic[13] * 256 - 44) / 4))) }, parameters: RDR_PARAMETER_LIMITS, ...(lighting ? { lighting: { modes: state.modes, brightnessMax: state.basic[16], speedMax: state.basic[17] } } : {}) },
        });
    }
    private assertKey(index: number): void {
        if (!this.configuration().limits.editableKeyIndices.includes(index))
            throw new Error('该物理按键不可编辑');
    }
    private assertLeft(keys: MouseAssignment[]): void {
        if (!this.configuration().limits.editableKeyIndices.some(index => keys[index]?.kind === 'mouse' && keys[index].button === 1))
            throw new Error('请保留至少一个鼠标左键');
    }
    /** 读回在新的 start/stop 会话中完成，不能把写入 ACK 当作保存成功的证据。 */
    private async writeVerified(write: RdrCommand, read: RdrCommand, address: number, expected: Uint8Array): Promise<Uint8Array> {
        const revision = this.linkRevision;
        const check = () => {
            if (revision !== this.linkRevision) throw new Error('CB68 无线连接已变化，请重新读取设备配置');
        };
        try {
            await this.transport.transaction(session => { check(); return session.writeRange(write, address, expected); });
            const actual = await this.transport.transaction(session => { check(); return session.readRange(read, address, expected.length); });
            check();
            if (actual.some((byte, index) => byte !== expected[index]))
                throw new Error('CB68 写入后的回读不一致，请重新读取设备配置');
            return actual;
        }
        catch (error) {
            // 分包失败可能已有部分写入，缓存必须失效，后续操作从设备重新读取真实状态。
            this.raw = undefined;
            this.needsRefresh = true;
            throw error;
        }
    }
    private updateFunctions(change: (bytes: Uint8Array, config: MouseConfiguration) => void): Promise<MouseConfiguration> {
        return this.serial(async () => {
            await this.ready();
            // 修改一项之前先读当前区域，保留固件自更新状态和所有未识别的预留字节。
            const raw = await this.transport.transaction(session => session.readRange(RdrCommand.ReadFunctions, 0, RDR_FUNCTION_BYTES));
            this.raw!.functions = raw;
            const next = raw.slice();
            change(next, this.configuration());
            this.raw!.functions = await this.writeVerified(RdrCommand.WriteFunctions, RdrCommand.ReadFunctions, 0, next);
            return this.configuration();
        });
    }
    readBattery(): Promise<MouseConfiguration['battery']> { return this.serial(async () => {
        if (!this.transport.wireless) return { percent: null, charging: null };
        this.prepareRead();
        // D0 身份确认可能更新链路版本，必须在进入已确认的会话后记录版本。
        let revision = this.linkRevision;
        const battery = await this.transport.transaction(async session => {
            revision = this.linkRevision;
            return decodeRdrBattery((await session.command(RdrCommand.Battery, 2)).data);
        });
        if (revision !== this.linkRevision) throw new Error('CB68 无线连接已变化，请重新读取电量');
        if (this.raw) this.raw.battery = battery;
        // 电量查询不能解除写入失败后的完整配置回读要求。
        return { ...battery };
    }); }
    readDpiStage(): Promise<number> { return this.serial(async () => {
        this.prepareRead();
        const data = await this.transport.transaction(session => session.readRange(RdrCommand.ReadFunctions, 12, 1));
        rdrUnsigned(data[0], 7, 'DPI 档位');
        if (this.raw) this.raw.functions[12] = data[0];
        return data[0];
    }); }
    setDpi(index: number, dpi: number | {
        x: number;
        y: number;
        independentXY: boolean;
    }): Promise<MouseConfiguration> {
        return this.updateFunctions((bytes, config) => { rdrUnsigned(index, 7, 'DPI 档位'); const value = typeof dpi === 'number' ? { x: dpi, y: dpi, independentXY: false } : dpi; validateDpi(value.x, config.limits.dpi); validateDpi(value.y, config.limits.dpi); const offset = 30 + index * 9; bytes[offset + 1] = value.independentXY ? 1 : 0; rdrWrite16(bytes, offset + 2, value.x); rdrWrite16(bytes, offset + 4, value.independentXY ? value.y : value.x); });
    }
    selectDpi(index: number): Promise<MouseConfiguration> { return this.updateFunctions(bytes => { rdrUnsigned(index, 7, 'DPI 档位'); if (!bytes[30 + index * 9])
        throw new Error('DPI 档位未启用'); bytes[12] = index; }); }
    setDpiEnabled(index: number, enabled: boolean): Promise<MouseConfiguration> { return this.updateFunctions(bytes => { rdrUnsigned(index, 7, 'DPI 档位'); if (!enabled && !Array.from({ length: 8 }, (_, i) => i).some(i => i !== index && bytes[30 + i * 9]))
        throw new Error('至少保留一个 DPI 档位'); bytes[30 + index * 9] = enabled ? 1 : 0; if (!enabled && bytes[12] === index)
        bytes[12] = Array.from({ length: 8 }, (_, i) => i).find(i => bytes[30 + i * 9])!; }); }
    setDpiColor(index: number, color: string): Promise<MouseConfiguration> { return this.updateFunctions(bytes => { rdrUnsigned(index, 7, 'DPI 档位'); bytes.set(rdrColorBytes(color), 36 + index * 9); }); }
    setRate(hz: number): Promise<MouseConfiguration> { return this.updateFunctions((bytes, config) => { if (!config.limits.ratesHz.includes(hz))
        throw new Error('不支持的回报率'); bytes[11] = RDR_RATES.indexOf(hz as typeof RDR_RATES[number]); }); }
    private updateLighting(change: (bytes: Uint8Array, limits: NonNullable<MouseConfiguration['limits']['lighting']>) => void): Promise<MouseConfiguration> {
        return this.updateFunctions((bytes, config) => { if (!config.limits.lighting)
            throw new Error('该鼠标没有可配置灯效'); change(bytes, config.limits.lighting); });
    }
    setColor(color: string): Promise<MouseConfiguration> { return this.updateLighting(bytes => { bytes[5] = 0; bytes.set(rdrColorBytes(color), 7); }); }
    setBrightness(level: number): Promise<MouseConfiguration> { return this.updateLighting((bytes, limits) => { bytes[3] = rdrUnsigned(level, limits.brightnessMax, '灯光亮度'); }); }
    setLightMode(mode: number): Promise<MouseConfiguration> { return this.updateLighting((bytes, limits) => { if (!limits.modes.includes(mode))
        throw new Error('不支持的灯光模式'); bytes[2] = mode; }); }
    setLightSpeed(speed: number): Promise<MouseConfiguration> { return this.updateLighting((bytes, limits) => { bytes[4] = rdrUnsigned(speed, limits.speedMax, '灯光速度'); }); }
    setParameters(patch: Partial<NonNullable<MouseConfiguration['parameters']>>): Promise<MouseConfiguration> {
        return this.updateFunctions((bytes, config) => {
            const value = { ...config.parameters!, ...patch };
            // 未修改的未知参数保留原字节；0 是设备默认编码，不能解释为 0ms 或 0mm。
            if (patch.debounceMs !== undefined && !RDR_PARAMETER_LIMITS.debounceMs.includes(value.debounceMs) || patch.lodMm !== undefined && !RDR_PARAMETER_LIMITS.lodMm.includes(value.lodMm) || (patch.sleepSec !== undefined || patch.deepSleepSec !== undefined) && (value.sleepSec < 1 || value.deepSleepSec < value.sleepSec))
                throw new Error('不支持的消抖、LOD 或休眠参数');
            if (patch.debounceMs !== undefined)
                bytes[14] = value.debounceMs;
            if (patch.lodMm !== undefined)
                bytes[13] = value.lodMm;
            if (patch.sleepSec !== undefined)
                rdrWrite24(bytes, 15, value.sleepSec);
            if (patch.deepSleepSec !== undefined)
                rdrWrite24(bytes, 18, value.deepSleepSec);
        });
    }
    setKey(index: number, key?: MouseAssignment): Promise<MouseConfiguration> {
        return this.serial(async () => {
            await this.ready();
            this.assertKey(index);
            const config = this.configuration(), value = key ?? config.defaultKeys[index];
            if (value.kind === 'unknown' && assignmentId(value) !== assignmentId(config.keys[index]) && assignmentId(value) !== assignmentId(config.defaultKeys[index]))
                throw new Error('未知按键只能保留原值');
            if (value.kind === 'macro' && !this.raw!.bank.slots[value.slot]?.raw.length)
                throw new Error('宏槽为空');
            const keys = config.keys.slice();
            keys[index] = value;
            this.assertLeft(keys);
            const actual = await this.writeVerified(RdrCommand.WriteKeys, RdrCommand.ReadKeys, index * 3, encodeRdrAssignment(value));
            this.raw!.keys.set(actual, index * 3);
            return this.configuration();
        });
    }
    resetKeys(): Promise<MouseConfiguration> {
        return this.serial(async () => { await this.ready(); const next = this.raw!.keys.slice(0, RDR_MATRIX_WRITE_BYTES); for (const index of this.configuration().limits.editableKeyIndices)
            next.set(this.raw!.defaults.subarray(index * 3, index * 3 + 3), index * 3); const actual = await this.writeVerified(RdrCommand.WriteKeys, RdrCommand.ReadKeys, 0, next); this.raw!.keys.set(actual); return this.configuration(); });
    }
    /** 分配宏槽时不覆盖未知动作组；先写宏并回读，再绑定按键，避免键指向未写好的宏。 */
    bindMacro(index: number, value: SemanticMouseMacro): Promise<MouseConfiguration> {
        return this.serial(async () => {
            await this.ready();
            this.assertKey(index);
            const macro = validateSemanticMacro(value, this.configuration().limits.macro);
            const bank = decodeRdrMacroBank(await this.transport.transaction(session => session.readRange(RdrCommand.ReadMacros, 0, this.configuration().basic.macroBytes)));
            const existingKeys = this.configuration().keys;
            const current = existingKeys[index];
            const shared = current.kind === 'macro' && existingKeys.filter(key => key.kind === 'macro' && key.slot === current.slot).length > 1;
            // 两键共享宏时复制到新槽，不能把另一个键的宏动作一起改掉。
            const slot = current.kind === 'macro' && bank.slots[current.slot]?.macro && !shared ? current.slot : Array.from({ length: 16 }, (_, i) => i).find(i => !bank.slots[i]?.raw.length && !existingKeys.some(key => key.kind === 'macro' && key.slot === i));
            if (slot === undefined)
                throw new Error('没有可用宏槽；现有未知宏已保留');
            const key: MouseAssignment = { kind: 'macro', slot, mode: macro.playbackMode ?? 0, count: macro.playbackCount ?? 1 };
            const keys = this.configuration().keys.slice();
            keys[index] = key;
            this.assertLeft(keys);
            const next = encodeRdrMacroBank(bank, new Map([[slot, macro]]));
            await this.writeVerified(RdrCommand.WriteMacros, RdrCommand.ReadMacros, 0, next.raw.slice(0, next.usedBytes));
            this.raw!.bank = next;
            this.macroNames.set(slot, macro.name);
            this.raw!.keys.set(await this.writeVerified(RdrCommand.WriteKeys, RdrCommand.ReadKeys, index * 3, encodeRdrAssignment(key)), index * 3);
            return this.configuration();
        });
    }
    applyProfile(value: MouseSnapshot): Promise<MouseConfiguration> {
        return this.serial(async () => {
            await this.ready();
            const profile = validateSnapshot(value, 'CB68-Mouse'), config = this.configuration();
            validateSnapshotCompatibility(profile, config);
            this.assertLeft(profile.keys);
            // 所有编解码和容量验证必须在第一条写命令前完成，避免错误文件造成半份配置。
            const next = this.raw!.functions.slice(), keys = this.raw!.keys.slice(0, RDR_MATRIX_WRITE_BYTES);
            profile.keys.forEach((key, index) => {
                // 相同动作原样保留原矩阵字节，包括基本键 10/11/12 的固件变体。
                if (assignmentId(key) !== assignmentId(config.keys[index]))
                    keys.set(encodeRdrAssignment(key), index * 3);
            });
            next[11] = RDR_RATES.indexOf(profile.performance.reportRateHz as typeof RDR_RATES[number]);
            next[12] = profile.performance.activeStage;
            profile.performance.stages.forEach((stage, index) => { const offset = 30 + index * 9; next[offset] = stage.enabled ? 1 : 0; next[offset + 1] = stage.independentXY ? 1 : 0; rdrWrite16(next, offset + 2, stage.x); rdrWrite16(next, offset + 4, stage.independentXY ? stage.y : stage.x); next.set(rdrColorBytes(stage.color), offset + 6); });
            if (profile.lighting) {
                next[2] = profile.lighting.mode;
                next[3] = profile.lighting.brightness;
                next[4] = profile.lighting.speed;
                next[5] = 0;
                next.set(rdrColorBytes(profile.lighting.color), 7);
            }
            if (profile.parameters) {
                next[13] = profile.parameters.lodMm;
                next[14] = profile.parameters.debounceMs;
                rdrWrite24(next, 15, profile.parameters.sleepSec);
                rdrWrite24(next, 18, profile.parameters.deepSleepSec);
            }
            const bank = encodeRdrMacroBank(this.raw!.bank, new Map(profile.macros.map(entry => [entry.slot, entry.macro])));
            if (profile.macros.length) {
                await this.writeVerified(RdrCommand.WriteMacros, RdrCommand.ReadMacros, 0, bank.raw.slice(0, bank.usedBytes));
                this.raw!.bank = bank;
                for (const entry of profile.macros)
                    this.macroNames.set(entry.slot, entry.macro.name);
            }
            this.raw!.keys.set(await this.writeVerified(RdrCommand.WriteKeys, RdrCommand.ReadKeys, 0, keys));
            this.raw!.functions = await this.writeVerified(RdrCommand.WriteFunctions, RdrCommand.ReadFunctions, 0, next);
            return this.configuration();
        });
    }
    restoreFactory(): Promise<MouseConfiguration> { return this.serial(async () => {
        await this.ready();
        this.needsRefresh = true;
        await this.transport.transaction(session => session.command(RdrCommand.FactoryReset, this.transport.dataSize));
        this.raw = undefined; this.macroNames.clear();
        const config = await this.load();
        this.needsRefresh = false;
        return config;
    }); }
}
