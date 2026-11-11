import { decodeRdrResponse, encodeRdrFrame, rdrRead16, rdrUnsigned } from './codec';
import type { RdrFrameOptions, RdrResponse } from './codec';
import { RDR_HID, RDR_REPORT_BYTES, RDR_WIRELESS_REPORT_BYTES, RdrCommand } from './commands';

export interface RdrTransportOptions { timeoutMs?: number; reportId?: number }
export interface RdrSession {
    command(command: RdrCommand, length?: number): Promise<RdrResponse>;
    readRange(command: RdrCommand, address: number, length: number): Promise<Uint8Array>;
    writeRange(command: RdrCommand, address: number, data: Uint8Array): Promise<void>;
}
export interface RdrWirelessStatus { count: number; vendorId: number; productId: number; status: number; online: boolean }
interface Pending {
    command: number; address: number; length: number; readLength: number;
    resolve(response: RdrResponse): void; reject(error: Error): void;
    timer: ReturnType<typeof setTimeout>;
}
class RdrRejectedCommand extends Error {
    constructor(readonly command: number, readonly result: number) {
        super(`CB68 拒绝命令 0x${command.toString(16)}（结果 0x${result.toString(16)}）`);
    }
}
const offline = () => new Error('CB68 无线鼠标离线，请唤醒鼠标后重新读取');

/** 只接纳日常配置通信接口，排除 FF00/0001 的升级接口和系统鼠标接口。 */
export function isRdrCommunicationDevice(device: Pick<HIDDevice, 'vendorId' | 'productId' | 'collections'>): boolean {
    return device.vendorId === RDR_HID.vendorId &&
        (device.productId === RDR_HID.productId || device.productId === RDR_HID.receiverProductId) &&
        device.collections.some(collection => collection.usagePage === RDR_HID.usagePage && collection.usage === RDR_HID.usage);
}
export function rdrReportId(device: Pick<HIDDevice, 'collections'>): number {
    const collection = device.collections.find(item => item.usagePage === RDR_HID.usagePage && item.usage === RDR_HID.usage);
    const ids = collection?.outputReports?.map(report => report.reportId).filter((id): id is number => typeof id === 'number') ?? [];
    if (!ids.length) throw new Error('CB68 通信接口没有输出报告');
    return ids.includes(0) ? 0 : Math.min(...ids);
}
/** 串行化完整业务事务。无线 D0 不属于 AP 会话，不能与配置回包混用。
 * 超时关闭通道；只允许对明确的 0F 会话拒绝做一次 Begin 后重试。
 */
export class RdrTransport {
    readonly wireless: boolean;
    readonly reportBytes: number;
    readonly dataSize: number;
    private queue: Promise<unknown> = Promise.resolve();
    private pending?: Pending;
    private stopped?: Error;
    private readonly reportId: number;
    private readonly timeoutMs: number;
    private status?: RdrWirelessStatus;
    private revision = 0;
    private notificationRevision = 0;
    private readonly listeners = new Set<(status: RdrWirelessStatus) => void>();
    get unavailable(): boolean { return !!this.stopped; }

    constructor(private readonly device: HIDDevice, private readonly options: RdrTransportOptions = {}) {
        if (!isRdrCommunicationDevice(device)) throw new Error('不是 CB68 的日常配置通信接口');
        this.wireless = device.productId === RDR_HID.receiverProductId;
        this.reportBytes = this.wireless ? RDR_WIRELESS_REPORT_BYTES : RDR_REPORT_BYTES;
        this.dataSize = this.reportBytes - 8;
        this.reportId = options.reportId ?? rdrReportId(device);
        this.timeoutMs = options.timeoutMs ?? (this.wireless ? 5000 : 1500);
        device.addEventListener('inputreport', this.onReport);
    }
    subscribeWirelessStatus(listener: (status: RdrWirelessStatus) => void): () => void {
        this.listeners.add(listener);
        return () => { this.listeners.delete(listener); };
    }
    private rememberStatus(data: Uint8Array): RdrWirelessStatus {
        if (data.length < 6) throw new Error('CB68 无线状态回包过短');
        const next = { count: data[0], vendorId: rdrRead16(data, 1), productId: rdrRead16(data, 3), status: data[5], online: data[0] > 0 && data[5] === 4 };
        const previous = this.status;
        this.status = next;
        if (!previous || (['count', 'vendorId', 'productId', 'status'] as const).some(key => previous[key] !== next[key])) {
            this.revision++;
            for (const listener of this.listeners) listener({ ...next });
        }
        return { ...next };
    }
    private onReport = (event: HIDInputReportEvent): void => {
        const view = event.data;
        // 无线严格检查描述符长度，避免键鼠报告或损坏通知污染在线状态。
        if (this.stopped || this.wireless && (event.reportId !== this.reportId || view.byteLength !== this.reportBytes)) return;
        const bytes = new Uint8Array(view.buffer, view.byteOffset, view.byteLength);
        if (bytes[0] !== 0xaa) return;
        if (this.wireless && bytes[1] === RdrCommand.WirelessStatus && rdrRead16(bytes, 2) === 0 && bytes[4] === 24 && bytes[7] === 0x55) {
            this.notificationRevision++;
            this.rememberStatus(bytes.subarray(8));
            return;
        }
        const pending = this.pending;
        if (!pending || bytes[1] !== pending.command) return;
        let response: RdrResponse;
        try { response = decodeRdrResponse(bytes, this.reportBytes); }
        catch (error) { this.settle(undefined, error instanceof Error ? error : new Error(String(error))); return; }
        if (response.address !== pending.address || response.length !== pending.length) return;
        const statusReply = this.wireless && pending.command === RdrCommand.WirelessStatus;
        if (statusReply ? response.result !== 0 : response.result !== 0x55) {
            this.settle(undefined, new RdrRejectedCommand(pending.command, response.result));
            return;
        }
        if (response.data.length < pending.readLength) { this.settle(undefined, new Error('CB68 回包没有足够的有效数据')); return; }
        this.settle(response);
    };
    private settle(response?: RdrResponse, error?: Error): void {
        const pending = this.pending;
        if (!pending) return;
        clearTimeout(pending.timer); this.pending = undefined;
        if (error) pending.reject(error);
        else if (response) pending.resolve(response);
    }
    private exchange(options: RdrFrameOptions, readLength = 0): Promise<RdrResponse> {
        if (this.stopped) return Promise.reject(this.stopped);
        if (!this.device.opened) return Promise.reject(new Error('CB68 已断开连接'));
        const frame = encodeRdrFrame(options, this.reportBytes);
        return new Promise<RdrResponse>((resolve, reject) => {
            let sent = false;
            const timer = setTimeout(() => {
                const command = options.command.toString(16).toUpperCase().padStart(2, '0');
                const message = sent
                    ? `CB68 响应超时（命令 0x${command}），请重新读取或连接设备`
                    : `CB68 USB 发送超时（命令 0x${command}），请拔插${this.wireless ? '接收器' : '设备'}后重新连接`;
                this.close(new Error(message));
            }, options.command === RdrCommand.FactoryReset ? Math.max(5000, this.timeoutMs) : this.timeoutMs);
            this.pending = { command: options.command, address: options.address ?? 0, length: options.length ?? options.data?.length ?? 0, readLength, resolve, reject, timer };
            this.device.sendReport(this.reportId, frame).then(() => { sent = true; })
                .catch(error => this.close(error instanceof Error ? error : new Error(String(error))));
        });
    }
    private assertRevision(revision: number): void {
        if (this.wireless && revision !== this.revision) throw new Error('CB68 无线连接已变化，请重新读取设备配置');
    }
    private async sessionExchange(revision: number, options: RdrFrameOptions, readLength = 0): Promise<RdrResponse> {
        this.assertRevision(revision);
        let response: RdrResponse;
        try { response = await this.exchange(options, readLength); }
        catch (error) {
            this.assertRevision(revision);
            if (!this.wireless || !(error instanceof RdrRejectedCommand) || error.result !== 0x0f ||
                [RdrCommand.Start, RdrCommand.Stop, RdrCommand.WirelessStatus, RdrCommand.FactoryReset].includes(options.command)) throw error;
            await this.exchange({ command: RdrCommand.Start });
            this.assertRevision(revision);
            response = await this.exchange(options, readLength);
        }
        this.assertRevision(revision);
        return response;
    }
    private serial<T>(work: () => Promise<T>): Promise<T> {
        const result = this.queue.then(work); this.queue = result.catch(() => undefined); return result;
    }
    private async queryStatus(): Promise<RdrWirelessStatus> {
        const version = this.notificationRevision;
        const response = await this.exchange({ command: RdrCommand.WirelessStatus }, 6);
        // 查询期间的新通知优先；旧查询结果不能把刚离线的鼠标标回在线。
        return version === this.notificationRevision ? this.rememberStatus(response.data) : { ...this.status! };
    }
    private async checkedStatus(): Promise<RdrWirelessStatus> {
        let status = await this.queryStatus();
        if (status.online && (!status.vendorId || !status.productId)) {
            await this.exchange({ command: RdrCommand.Start });
            status = await this.queryStatus();
        }
        if (status.online && (status.vendorId !== RDR_HID.vendorId || status.productId !== RDR_HID.productId))
            throw new Error('CB68 接收器连接的鼠标身份不匹配');
        return status;
    }
    readWirelessStatus(): Promise<RdrWirelessStatus | undefined> {
        return this.serial(async () => this.wireless ? this.checkedStatus() : undefined);
    }
    private session(revision: number): RdrSession {
        let queue: Promise<unknown> = Promise.resolve();
        const serial = <T>(work: () => Promise<T>): Promise<T> => {
            const result = queue.then(work); queue = result.catch(() => undefined); return result;
        };
        return {
            command: (command, length = 0) => serial(() => this.sessionExchange(revision, { command, length })),
            readRange: (command, address, length) => serial(async () => {
                rdrUnsigned(address, 0xffff, '读取地址'); rdrUnsigned(length, 0x10000 - address, '读取长度');
                const data = new Uint8Array(length);
                for (let offset = 0; offset < length; offset += this.dataSize) {
                    const count = Math.min(this.dataSize, length - offset);
                    const response = await this.sessionExchange(revision, { command, address: address + offset, length: count }, count);
                    data.set(response.data.subarray(0, count), offset);
                }
                return data;
            }),
            writeRange: (command, address, data) => serial(async () => {
                rdrUnsigned(address, 0xffff, '写入地址'); rdrUnsigned(data.length, 0x10000 - address, '写入长度');
                for (let offset = 0; offset < data.length; offset += this.dataSize) {
                    const chunk = data.slice(offset, offset + this.dataSize);
                    await this.sessionExchange(revision, { command, address: address + offset, data: chunk,
                        macroChecksum: !this.wireless && command === RdrCommand.WriteMacros });
                }
            }),
        };
    }
    transaction<T>(work: (session: RdrSession) => Promise<T>): Promise<T> {
        return this.serial(async () => {
            if (this.wireless && !(await this.checkedStatus()).online) throw offline();
            const revision = this.revision;
            await this.sessionExchange(revision, { command: RdrCommand.Start });
            try {
                const value = await work(this.session(revision));
                this.assertRevision(revision);
                // RK 已验证接收器需要保持 AP 通道，11 会中断后续无线通讯。
                if (!this.wireless) await this.exchange({ command: RdrCommand.Stop });
                return value;
            } catch (error) {
                if (!this.wireless && !this.stopped)
                    try { await this.exchange({ command: RdrCommand.Stop }); } catch { /* 保留原始错误 */ }
                throw error;
            }
        });
    }
    reconnect(): RdrTransport { this.close(); return new RdrTransport(this.device, this.options); }
    close(error = new Error('CB68 通信通道已关闭')): void {
        if (this.stopped) return;
        this.stopped = error;
        this.device.removeEventListener('inputreport', this.onReport);
        this.listeners.clear(); this.settle(undefined, error);
    }
}
