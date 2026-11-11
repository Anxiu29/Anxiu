import type { MouseDriver } from '@/application/DeviceDriverRegistry';
import { MouseSession } from '@/application/MouseSession';
import { RdrProtocol } from '@/protocol/rdr/protocol';
import { RdrTransport } from '@/protocol/rdr/transport';
import { CB68_CONFIG } from './config';
import { DemoRdrDevice } from './DemoRdrDevice';
/** 型号装配只决定身份与生命周期，命令字节和设备能力交给睿鼎荣协议。 */
export class CB68Driver implements MouseDriver {
    readonly manifest = {
        id: CB68_CONFIG.id,
        displayName: CB68_CONFIG.name,
        kind: 'mouse',
        protocolFamily: 'rdr',
        protocolId: 'rdr-mouse-v1',
        transportId: 'webhid',
        // CB68 没有普通 RGB 灯效；DPI 指示颜色属于 performance，不注册 lighting 页面。
        capabilities: ['device-profile', 'keymap', 'configuration', 'factory-reset', 'performance', 'macro'],
        hid: {
            vendorId: CB68_CONFIG.vendorId,
            productIds: CB68_CONFIG.connections.map(connection => connection.productId),
            usagePage: CB68_CONFIG.hid.usagePage,
            usage: CB68_CONFIG.hid.usage,
        },
    } as const;
    createDemoSession() {
        const device = new DemoRdrDevice();
        return new MouseSession(device, {
            demo: true,
            name: CB68_CONFIG.name,
            profileModel: CB68_CONFIG.profileModel,
            fileVersion: 2,
            capabilities: this.manifest.capabilities,
            connection: 'wired',
            storage: {
                profiles: CB68_CONFIG.storage.profiles + '.demo',
                macros: CB68_CONFIG.storage.macros + '.demo',
            },
        }, async () => device.close());
    }
    async connect(onDisconnect: () => void, selectedDevice?: HIDDevice) {
        if (!selectedDevice)
            throw new Error('请先选择 CB68 鼠标');
        const device = selectedDevice;
        const connection = CB68_CONFIG.connections.find(item => item.productId === device.productId);
        if (!connection || device.vendorId !== CB68_CONFIG.vendorId ||
            !device.collections.some(collection => collection.usagePage === CB68_CONFIG.hid.usagePage && collection.usage === CB68_CONFIG.hid.usage))
            throw new Error('CB68 鼠标 HID 通信接口不匹配');
        let disconnected = false;
        let protocol: RdrProtocol | undefined;
        const release = async () => {
            disconnected = true;
            protocol?.close();
            navigator.hid.removeEventListener('disconnect', unplug);
            if (device.opened)
                await device.close();
        };
        const unplug = (event: HIDConnectionEvent) => {
            if (event.device !== device || disconnected)
                return;
            disconnected = true;
            protocol?.close();
            navigator.hid.removeEventListener('disconnect', unplug);
            onDisconnect();
        };
        navigator.hid.addEventListener('disconnect', unplug);
        try {
            if (!device.opened)
                await device.open();
            if (disconnected)
                throw new Error('CB68 鼠标已断开');
            // Report ID 从匹配集合的输出描述符读取；0xAA 是业务头，不是 WebHID Report ID。
            protocol = new RdrProtocol(new RdrTransport(device));
            await protocol.init();
            if (disconnected)
                throw new Error('CB68 鼠标已断开');
            return new MouseSession(protocol, {
                name: CB68_CONFIG.name,
                profileModel: CB68_CONFIG.profileModel,
                fileVersion: 2,
                capabilities: this.manifest.capabilities,
                connection: connection.mode,
                storage: CB68_CONFIG.storage,
            }, release);
        }
        catch (error) {
            await release();
            throw error;
        }
    }
}
