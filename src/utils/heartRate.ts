export type HeartRateStatus = 'disconnected' | 'connecting' | 'connected' | 'unsupported';

interface BluetoothRemoteGATTCharacteristicLike extends EventTarget {
  value?: DataView;
  startNotifications(): Promise<BluetoothRemoteGATTCharacteristicLike>;
  stopNotifications(): Promise<BluetoothRemoteGATTCharacteristicLike>;
}

interface BluetoothRemoteGATTServiceLike {
  getCharacteristic(characteristic: string | number): Promise<BluetoothRemoteGATTCharacteristicLike>;
}

interface BluetoothRemoteGATTServerLike {
  connected: boolean;
  connect(): Promise<BluetoothRemoteGATTServerLike>;
  disconnect(): void;
  getPrimaryService(service: string | number): Promise<BluetoothRemoteGATTServiceLike>;
}

interface BluetoothDeviceLike extends EventTarget {
  id: string;
  name?: string;
  gatt?: BluetoothRemoteGATTServerLike;
}

interface NavigatorBluetoothLike {
  requestDevice(options: {
    filters?: Array<{ services?: Array<string | number>; namePrefix?: string }>;
    optionalServices?: Array<string | number>;
    acceptAllDevices?: boolean;
  }): Promise<BluetoothDeviceLike>;
}

function getBluetooth(): NavigatorBluetoothLike | null {
  if (typeof navigator === 'undefined') return null;
  const nav = navigator as Navigator & { bluetooth?: NavigatorBluetoothLike };
  return nav.bluetooth ?? null;
}

export function isWebBluetoothSupported(): boolean {
  return getBluetooth() !== null;
}

/**
 * Standard Bluetooth GATT Heart Rate Measurement (0x2A37) parser.
 * Bit 0 of flags byte: 0 = UINT8 HR at offset 1, 1 = UINT16 LE HR at offset 1..2.
 */
export function parseHeartRateMeasurement(data: DataView): number | null {
  if (data.byteLength < 2) return null;
  const flags = data.getUint8(0);
  const is16Bit = (flags & 0x01) !== 0;
  if (is16Bit) {
    if (data.byteLength < 3) return null;
    return data.getUint16(1, true);
  }
  return data.getUint8(1);
}

export interface HeartRateZoneInfo {
  label: string;
  badgeClass: string;
}

export function getHeartRateZone(bpm: number): HeartRateZoneInfo {
  if (bpm < 95) {
    return { label: 'Rest', badgeClass: 'bg-zinc-800 text-zinc-300 border-zinc-700' };
  }
  if (bpm < 115) {
    return { label: 'Warm-Up', badgeClass: 'bg-sky-500/15 text-sky-300 border-sky-500/30' };
  }
  if (bpm < 135) {
    return { label: 'Zone 2', badgeClass: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30' };
  }
  if (bpm < 155) {
    return { label: 'Zone 3', badgeClass: 'bg-amber-500/15 text-amber-300 border-amber-500/30' };
  }
  if (bpm < 172) {
    return { label: 'Zone 4', badgeClass: 'bg-orange-500/15 text-orange-300 border-orange-500/30' };
  }
  return { label: 'Peak', badgeClass: 'bg-rose-500/15 text-rose-300 border-rose-500/35' };
}

export interface HeartRateConnection {
  deviceName: string;
  disconnect: () => void;
}

const HEART_RATE_SERVICE = 0x180d;
const HEART_RATE_MEASUREMENT = 0x2a37;

export async function connectHeartRateMonitor(callbacks: {
  onBpm: (bpm: number) => void;
  onDisconnect: () => void;
}): Promise<HeartRateConnection> {
  const bt = getBluetooth();
  if (!bt) {
    throw new Error('Web Bluetooth is not supported in this browser. Use Chrome on Android.');
  }

  const device = await bt.requestDevice({
    filters: [{ services: [HEART_RATE_SERVICE] }],
    optionalServices: [HEART_RATE_SERVICE],
  });

  if (!device.gatt) {
    throw new Error('Selected device does not expose a Bluetooth GATT server.');
  }

  const server = await device.gatt.connect();
  const service = await server.getPrimaryService(HEART_RATE_SERVICE);
  const characteristic = await service.getCharacteristic(HEART_RATE_MEASUREMENT);

  const handleNotification = (event: Event) => {
    const target = event.target as BluetoothRemoteGATTCharacteristicLike | null;
    if (!target?.value) return;
    const bpm = parseHeartRateMeasurement(target.value);
    if (bpm !== null && bpm > 25 && bpm < 240) {
      callbacks.onBpm(bpm);
    }
  };

  let cleanedUp = false;
  const handleDisconnected = () => {
    if (cleanedUp) return;
    cleanedUp = true;
    characteristic.removeEventListener('characteristicvaluechanged', handleNotification);
    device.removeEventListener('gattserverdisconnected', handleDisconnected);
    callbacks.onDisconnect();
  };

  characteristic.addEventListener('characteristicvaluechanged', handleNotification);
  device.addEventListener('gattserverdisconnected', handleDisconnected);

  await characteristic.startNotifications();

  return {
    deviceName: device.name || 'Heart Rate Monitor',
    disconnect: () => {
      if (cleanedUp) return;
      cleanedUp = true;
      characteristic.removeEventListener('characteristicvaluechanged', handleNotification);
      device.removeEventListener('gattserverdisconnected', handleDisconnected);
      try {
        void characteristic.stopNotifications();
      } catch {
        // Ignore teardown errors
      }
      try {
        if (device.gatt?.connected) {
          device.gatt.disconnect();
        }
      } catch {
        // Ignore teardown errors
      }
      callbacks.onDisconnect();
    },
  };
}
