import type { MouseDevice } from '@/application/MouseSession';
import type { MouseConfiguration } from '@/domain/mouse/types';
import { validateAssignment, validateDpi, validateSemanticMacro, validateSnapshot, validateSnapshotCompatibility, type MouseAssignment, type MouseSnapshot, type SemanticMouseMacro, } from '@/domain/mouse/semantic';
import { RDR_DPI_LIMITS, RDR_EDITABLE_KEYS, RDR_PARAMETER_LIMITS, RDR_RATES } from '@/protocol/rdr/configCodec';
import { RDR_MACRO_LIMITS } from '@/protocol/rdr/macroCodec';
import { CB68_CONFIG } from './config';
/** 演示能力依据本次只读采集，但操作与配置始终保存在内存，不是设备回包。 */
function createDemoConfiguration(): MouseConfiguration {
    const defaultKeys: MouseAssignment[] = [
        { kind: 'mouse', button: 8 },
        { kind: 'mouse', button: 1 },
        { kind: 'mouse', button: 4 },
        { kind: 'mouse', button: 16 },
        { kind: 'mouse', button: 2 },
        { kind: 'unknown', protocol: 'rdr', bytes: [0, 0, 0] },
        { kind: 'dpi', direction: 'cycle' },
        { kind: 'unknown', protocol: 'rdr', bytes: [0, 0, 0] },
    ];
    const values = [800, 1600, 3200, 6400, 12000, 1600, 1600, 1600];
    const colors = ['#ff0000', '#0000ff', '#00ffff', '#ff00ff', '#ffffff', '#0000ff', '#0000ff', '#0000ff'];
    return {
        basic: {
            keyCount: defaultKeys.length,
            macroBytes: 2048,
            dpiStageCount: values.length,
            firmwareVersion: '演示数据',
            vendorId: CB68_CONFIG.vendorId,
            productId: CB68_CONFIG.productId,
        },
        performance: {
            activeStage: 1,
            reportRateHz: 1000,
            stages: values.map((dpi, index) => ({ index, enabled: index < 5, independentXY: false, x: dpi, y: dpi, color: colors[index]! })),
        },
        keys: structuredClone(defaultKeys),
        defaultKeys,
        battery: { percent: null, charging: null },
        macros: [],
        parameters: { debounceMs: 0, lodMm: 0, sleepSec: 60, deepSleepSec: 300 },
        limits: {
            dpi: { ...RDR_DPI_LIMITS },
            ratesHz: [...RDR_RATES],
            dpiDirections: ['cycle'],
            deviceActions: ['battery'],
            independentXY: true,
            editableKeyIndices: [...RDR_EDITABLE_KEYS],
            macro: { ...RDR_MACRO_LIMITS },
            parameters: structuredClone(RDR_PARAMETER_LIMITS),
        },
    };
}
/** 演示实现遵循真实会话端口，但每次操作只改变内存并返回独立副本。 */
export class DemoRdrDevice implements MouseDevice {
    async readBattery() { this.ready(); return structuredClone(this.current.battery); }
    private readonly initial = createDemoConfiguration();
    private current = structuredClone(this.initial);
    private closed = false;
    readonly profileCodec = {
        decode: (value: unknown) => validateSnapshot(value, CB68_CONFIG.profileModel),
        encode: (value: MouseSnapshot) => validateSnapshot(value, CB68_CONFIG.profileModel),
    };
    readonly macroCodec = {
        decode: (value: unknown) => validateSemanticMacro(value, this.current.limits.macro),
        encode: (value: SemanticMouseMacro) => validateSemanticMacro(value, this.current.limits.macro),
    };
    private ready() {
        if (this.closed)
            throw new Error('演示鼠标已关闭');
    }
    private update(change: (next: MouseConfiguration) => void): MouseConfiguration {
        this.ready();
        const next = structuredClone(this.current);
        change(next);
        this.current = next;
        return structuredClone(next);
    }
    private keyIndex(index: number) {
        if (!this.current.limits.editableKeyIndices.includes(index))
            throw new Error('此按键不可编辑');
    }
    private stage(index: number, config = this.current) {
        if (!Number.isInteger(index) || index < 0 || index >= config.performance.stages.length)
            throw new Error('DPI 档位无效');
        return config.performance.stages[index]!;
    }
    private color(value: string) {
        if (!/^#[\da-f]{6}$/i.test(value))
            throw new Error('RGB 颜色无效');
        return value.toLowerCase();
    }
    private keepLeft(config: MouseConfiguration) {
        if (!config.keys.some((key, index) => config.limits.editableKeyIndices.includes(index) && key.kind === 'mouse' && key.button === 1))
            throw new Error('请至少保留一个鼠标左键');
    }
    private macroCapacity(config: MouseConfiguration) {
        const bytes = 16 + config.macros.length * 2 + config.macros.reduce((sum, entry) => sum + 4 + entry.macro.actions.length * 4, 0);
        if (bytes > config.basic.macroBytes)
            throw new Error('宏超过设备存储容量');
    }
    async readConfiguration() {
        this.ready();
        return structuredClone(this.current);
    }
    async readDpiStage() {
        this.ready();
        return this.current.performance.activeStage;
    }
    async setKey(index: number, key?: MouseAssignment) {
        this.keyIndex(index);
        const value = structuredClone(key ?? this.current.defaultKeys[index]!);
        validateAssignment(value);
        if (value.kind === 'dpi' && value.direction !== 'cycle')
            throw new Error('此鼠标只支持 DPI 循环切换');
        if (value.kind === 'macro' && !this.current.macros.some(entry => entry.slot === value.slot))
            throw new Error('按键引用的宏不存在');
        return this.update(next => { next.keys[index] = value; this.keepLeft(next); });
    }
    async resetKeys() {
        return this.update(next => { next.keys = structuredClone(next.defaultKeys); });
    }
    async setDpi(index: number, dpi: number | {
        x: number;
        y: number;
        independentXY: boolean;
    }) {
        const value = typeof dpi === 'number' ? { x: dpi, y: dpi, independentXY: false } : dpi;
        validateDpi(value.x, this.current.limits.dpi);
        validateDpi(value.y, this.current.limits.dpi);
        if (!value.independentXY && value.x !== value.y)
            throw new Error('未启用独立 XY 时，两轴 DPI 必须相同');
        return this.update(next => {
            const stage = this.stage(index, next);
            Object.assign(stage, value);
            // 与真实 RDR 行为一致：修改档位数值不切换当前档位，切换由 selectDpi 完成。
        });
    }
    async selectDpi(index: number) {
        if (!this.stage(index).enabled)
            throw new Error('此 DPI 档位已停用');
        return this.update(next => { next.performance.activeStage = index; });
    }
    async setDpiEnabled(index: number, enabled: boolean) {
        return this.update(next => {
            this.stage(index, next).enabled = enabled;
            const firstEnabled = next.performance.stages.find(stage => stage.enabled);
            if (!firstEnabled)
                throw new Error('请至少保留一个 DPI 档位');
            if (!this.stage(next.performance.activeStage, next).enabled)
                next.performance.activeStage = firstEnabled.index;
        });
    }
    async setDpiColor(index: number, color: string) {
        const value = this.color(color);
        return this.update(next => { this.stage(index, next).color = value; });
    }
    async setRate(hz: number) {
        if (!this.current.limits.ratesHz.includes(hz))
            throw new Error('不支持此回报率');
        return this.update(next => { next.performance.reportRateHz = hz; });
    }
    async setColor(color: string): Promise<MouseConfiguration> {
        void color;
        throw new Error('此鼠标不支持普通灯光设置');
    }
    async setBrightness(level: number): Promise<MouseConfiguration> {
        void level;
        throw new Error('此鼠标不支持普通灯光设置');
    }
    async setLightMode(mode: number): Promise<MouseConfiguration> {
        void mode;
        throw new Error('此鼠标不支持普通灯光设置');
    }
    async setLightSpeed(speed: number): Promise<MouseConfiguration> {
        void speed;
        throw new Error('此鼠标不支持普通灯光设置');
    }
    async bindMacro(index: number, input: SemanticMouseMacro) {
        this.keyIndex(index);
        const macro = validateSemanticMacro(input, this.current.limits.macro);
        if (!macro.actions.length)
            throw new Error('不能绑定空宏');
        return this.update(next => {
            const old = next.keys[index];
            const used = new Set(next.macros.map(entry => entry.slot));
            const slot = old?.kind === 'macro' ? old.slot : Array.from({ length: 256 }, (_, i) => i).find(i => !used.has(i));
            if (slot === undefined)
                throw new Error('宏槽位已满');
            next.macros = next.macros.filter(entry => entry.slot !== slot);
            next.macros.push({ slot, macro });
            next.keys[index] = { kind: 'macro', slot, mode: macro.playbackMode ?? 0, count: macro.playbackCount ?? 1 };
            this.keepLeft(next);
            this.macroCapacity(next);
        });
    }
    async setParameters(patch: Partial<NonNullable<MouseConfiguration['parameters']>>) {
        const limits = this.current.limits.parameters!;
        for (const [name, value] of Object.entries(patch)) {
            if (!['debounceMs', 'lodMm', 'sleepSec', 'deepSleepSec'].includes(name))
                throw new Error('未知性能参数');
            const options = name === 'debounceMs' ? limits.debounceMs : name === 'lodMm' ? limits.lodMm : limits.sleepSec;
            if (!options.includes(value))
                throw new Error('性能参数超出可选范围');
        }
        return this.update(next => {
            Object.assign(next.parameters!, patch);
            if (next.parameters!.deepSleepSec < next.parameters!.sleepSec)
                throw new Error('二级休眠不能早于一级休眠');
        });
    }
    async applyProfile(input: MouseSnapshot) {
        const profile = this.profileCodec.decode(input);
        validateSnapshotCompatibility(profile, this.current);
        return this.update(next => {
            next.performance = structuredClone(profile.performance);
            next.keys = structuredClone(profile.keys);
            next.macros = profile.macros.map(entry => ({ slot: entry.slot, macro: validateSemanticMacro(entry.macro, next.limits.macro) }));
            if (profile.parameters)
                next.parameters = structuredClone(profile.parameters);
            this.keepLeft(next);
            this.macroCapacity(next);
        });
    }
    async restoreFactory() {
        return this.update(next => Object.assign(next, structuredClone(this.initial)));
    }
    close() { this.closed = true; }
}
