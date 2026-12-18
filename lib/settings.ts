/** Company-wide switches stored in OrgSetting, changed from Admin pages and always audited. */
import { db } from './db'

export const SETTINGS = {
  /** Let the person who started a payment or bank change approve it when nobody else can. Off by default. */
  solo_approval: 'false',
} as const
export type SettingKey = keyof typeof SETTINGS

export async function getSetting(key: SettingKey): Promise<string> {
  const row = await db.orgSetting.findUnique({ where: { key } })
  return row?.value ?? SETTINGS[key]
}

export async function setSetting(key: SettingKey, value: string, by: string) {
  return db.orgSetting.upsert({ where: { key }, create: { key, value, updatedBy: by }, update: { value, updatedBy: by } })
}

export const soloApprovalOn = async () => (await getSetting('solo_approval')) === 'true'
