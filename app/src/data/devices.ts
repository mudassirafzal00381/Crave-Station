// The devices and their bill numbers, for the manager (migration 0025).
import { call } from './api';

export interface DeviceInfo { series: string; name: string; lastSeen: string; lastNo: number; bills: number; /** Numbers that never arrived. */ missing: string[] }
export async function fetchDevices(): Promise<DeviceInfo[]> {
  const rows = (await call('list_devices')) as { series: string; name: string; last_seen_at: string; last_no: number; bills: number; missing: string[] }[] | null;
  return (rows ?? []).map(r => ({ series: r.series, name: r.name, lastSeen: r.last_seen_at, lastNo: Number(r.last_no), bills: Number(r.bills), missing: r.missing ?? [] }));
}
