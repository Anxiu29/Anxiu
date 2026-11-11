import { describe, expect, it } from 'vitest'
import { CB75Driver } from '@/devices/cb75/CB75Driver'
import { decodeTlwAssignment, encodeTlwAssignment, decodeTlwMacro, encodeTlwMacro } from '@/protocol/tlw/semanticDevice'
import { validateDpi, snapshotConfiguration, validateSnapshot, validateSnapshotCompatibility } from '@/domain/mouse/semantic'

describe('协议无关的鼠标配置',()=>{
  it('在 10000 DPI 处改变步进，不接受 10050 或 10150',()=>{
    const limits={min:50,max:12000,step:50,threshold:10000,stepAbove:100}
    for(const value of [50,9950,10000,10100,12000]) expect(()=>validateDpi(value,limits)).not.toThrow()
    for(const value of [0,51,10050,10150,12050]) expect(()=>validateDpi(value,limits)).toThrow()
  })
  it('把动作含义与 TLW 类型字节隔离，同时保留未知编码',()=>{
    expect(decodeTlwAssignment([0x10,1,0])).toEqual({kind:'mouse',button:1})
    expect(encodeTlwAssignment({kind:'keyboard',modifiers:1,usage:4})).toEqual([0x20,1,4])
    expect(encodeTlwAssignment(decodeTlwAssignment([0xa0,16,0]))).toEqual([0xa0,16,0])
    expect(()=>encodeTlwAssignment({kind:'unknown',protocol:'rdr',bytes:[0x40,0,1]})).toThrow()
  })
  it('旧 TLW 宏无损转换，按下状态不会泄漏到页面',()=>{
    const raw={name:'宏',actions:[{delay:20,typeAndStatus:0x8a,code:4},{delay:30,typeAndStatus:1,code:1}]}
    const macro=decodeTlwMacro(raw)
    expect(macro.actions[0]).toEqual({kind:'keyboard',pressed:true,code:4,delay:20})
    expect(encodeTlwMacro(macro)).toEqual(raw)
  })
  it('CB75 外部使用 Hz 与实际 DPI，旧文件仍为 v1',async()=>{
    const session=new CB75Driver().createDemoSession(), initial=await session.load()
    expect(initial.limits.editableKeyIndices).not.toContain(3)
    const changed=await session.device.setRate(125)
    expect(changed.performance.reportRateHz).toBe(125)
    const edited=await session.device.setDpi(0,800)
    expect(edited.performance.stages[0].x).toBe(800)
    const snapshot=snapshotConfiguration(edited,'CB75-Mouse','配置')
    const encoded=session.device.profileCodec.encode(snapshot) as {version:number;functions:number[]}
    expect(encoded.version).toBe(1)
    expect(encoded.functions[11]).toBe(0)
    expect(session.device.profileCodec.decode(encoded)).toMatchObject(snapshot)
    await session.close()
  })
  it('整份快照先验证，拒绝类型错误、跨型号和不存在的宏',async()=>{
    const session=new CB75Driver().createDemoSession(), current=await session.load()
    const snapshot=snapshotConfiguration(current,'CB75-Mouse','配置')
    expect(()=>validateSnapshot(snapshot,'CB68-Mouse')).toThrow()
    const invalid=structuredClone(snapshot);invalid.keys[0]={kind:'macro',slot:0,mode:0,count:1}
    expect(()=>validateSnapshotCompatibility(invalid,current)).toThrow('配置缺少')
    const malformed=structuredClone(snapshot);malformed.performance.stages[0].enabled=1 as unknown as boolean
    expect(()=>validateSnapshot(malformed,'CB75-Mouse')).toThrow()
    await session.close()
  })
  it('旧 v1 文件的保留字节和未编辑 DPI 排列经过转换仍保持原值',async()=>{
    const session=new CB75Driver().createDemoSession(), current=await session.load()
    const raw=session.device.profileCodec.encode(snapshotConfiguration(current,'CB75-Mouse','旧配置')) as {version:1;functions:number[];keys:number[]}
    raw.functions[120]=0xa7
    raw.functions.splice(16,4,15,15,0,0)
    const decoded=session.device.profileCodec.decode(raw)
    const encoded=session.device.profileCodec.encode(decoded) as typeof raw
    expect(encoded.functions).toEqual(raw.functions)
    expect(encoded.keys).toEqual(raw.keys)
    await session.close()
  })
})
