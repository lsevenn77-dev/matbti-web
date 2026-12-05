// 운영 값 (설계서 11절). DB app_config 에 있으면 그 값, 없으면 기본값. 어드민에서 바꾸면 refresh 주기 안에 반영된다
// 앱에 보여도 되는 값만 PUBLIC_KEYS 로 GET /v1/config 에 내보낸다

import type { Db } from '../db/pool.ts';

export const DEFAULTS = {
  match_confirm_sec: 10,
  match_region_first_ms: 3000,
  rematch_cooldown_min: 30,
  billing_lease_ms: 15_000,
  billing_checkpoint_ms: 30_000,
  billing_disconnect_grace_ms: 30_000,
  billing_final_rounding: 'floor' as 'floor' | 'ceil',
  heartbeat_interval_ms: 5000,
  low_balance_warn_sec: [60, 30, 10],
  opus_bitrate_kbps: { start: 24, min: 16, max: 24 },
  call_start_notice: {
    ko: '상황극일 뿐입니다. 통화가 끝날 때는 서로 매너를 지키며 인사해 주세요.',
    en: "It's just role-play. When the call ends, please be kind and say goodbye to each other.",
    ja: 'これはただのロールプレイです。通話の終わりには、お互いマナーを守ってあいさつしましょう。',
    es: 'Es solo un juego de rol. Al terminar la llamada, despídanse con respeto.',
    pt: 'É só uma encenação. No fim da ligação, despeçam-se com educação.',
  } as Record<string, string>,
  public_auto_private_reports: { upTo10: 2, over10: 3 },
  sanction_ladder: ['warn', '1d', '3d', '7d', 'permanent'],
  strike_reset_days: 90,
  free_call_sec: 600,
  rules_version: 1,
  self_declared_min_age: 18,
  /** 이용자끼리 통화 · 구경을 쓸 수 있는 앱 플랫폼 (iOS 는 AI 전용으로 출시하므로 뺀다) */
  user_call_platforms: ['android'] as string[],
  watch_max_listeners: 100,
  watch_disconnect_grace_ms: 15_000,
  ad_reward_watch_sec: 600,
  /** 통화가 끝난 뒤 '반대 역할로 한 번 더'를 받을 수 있는 시간 */
  rematch_window_sec: 30,
  /** 같은 역할을 원하는 사람끼리라도 이 시간이 지나면 맞춘다 */
  match_role_first_ms: 5000,
};

export type ConfigValues = typeof DEFAULTS;
const PUBLIC_KEYS: (keyof ConfigValues)[] = ['match_confirm_sec', 'heartbeat_interval_ms', 'low_balance_warn_sec', 'opus_bitrate_kbps', 'call_start_notice', 'rules_version', 'user_call_platforms'];

export class AppConfig {
  private db: Db | null;
  private values: ConfigValues = structuredClone(DEFAULTS);

  constructor(db: Db | null) {
    this.db = db;
  }

  async refresh(): Promise<void> {
    if (!this.db) return;
    const r = await this.db.query<{ key: string; value: unknown }>('SELECT key, value FROM app_config');
    const next = structuredClone(DEFAULTS) as Record<string, unknown>;
    for (const row of r.rows) if (row.key in next) next[row.key] = row.value;
    this.values = next as ConfigValues;
  }

  get<K extends keyof ConfigValues>(k: K): ConfigValues[K] {
    return this.values[k];
  }

  publicValues(): Partial<ConfigValues> {
    return Object.fromEntries(PUBLIC_KEYS.map((k) => [k, this.values[k]]));
  }
}
