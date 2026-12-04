// 장면 65개 (UI 시나리오 지시서 4절): 공통 15개 + 언어권별 특화 10개 × 5
// - 대화 언어별로 공통 15개 + 그 언어 특화 10개 = 25개만 보인다
// - 이미지 없이 아이콘 이름과 장소명으로 보여 준다
// - 역할은 진상(customer) · 응대(staff). 응대 역할에게는 첫 대사, 진상 역할에게는 힌트 3개만 준다 (상대 것은 주지 않는다)
// - 처음 실행할 때 db/seed/scenes.json 을 넣고, 그 뒤로는 어드민에서 고친다 (다시 넣어도 고친 내용은 덮어쓰지 않는다)

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { withTx, type Db } from '../db/pool.ts';

const SEED = path.join(path.dirname(fileURLToPath(import.meta.url)), '../../db/seed/scenes.json');
export const SCENE_LANGS = ['ko', 'en', 'ja', 'es', 'pt'] as const;
export type SceneRole = 'customer' | 'staff';

/** 장면 목록 카드 */
export interface SceneCard {
  id: number;
  code: string;
  group: string;
  icon: string;
  place: string;
  roleCustomer: string;
  roleStaff: string;
}

/** 매칭된 사람에게 보내는 장면 (역할에 따라 첫 대사 또는 힌트만) */
export interface SceneForRole {
  id: number;
  icon: string;
  place: string;
  myRole: string;
  otherRole: string;
  role: SceneRole;
  /** 응대 역할만 */
  openingLine?: string;
  /** 진상 역할만 (참고용, 순서 · 사용 강제 없음) */
  hints?: string[];
}

interface Row {
  id: string;
  code: string;
  group_code: string;
  icon: string;
  sort_order: number;
  locale: string;
  place_name: string;
  role_customer: string;
  role_staff: string;
  opening_line: string;
  hints: string[];
}

type SeedText = { place: string; customer: string; staff: string; opening: string; hints: string[] };
interface SeedRow {
  code: string;
  group: string;
  icon: string;
  sort: number;
  i18n: Record<string, SeedText>;
  ref_ko?: unknown;
}

/** 힌트가 n개보다 많으면 n개를 무작위로 (순서도 섞는다) */
export function pickHints(all: string[], n = 3): string[] {
  const a = [...all];
  for (let i = a.length - 1; i > 0; i--) {
    const j = crypto.randomInt(i + 1);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return all.length <= n ? [...all] : a.slice(0, n);
}

export class Scenes {
  private db: Db;

  constructor(db: Db) {
    this.db = db;
  }

  async seed(file = SEED): Promise<number> {
    const rows = JSON.parse(fs.readFileSync(file, 'utf8')) as SeedRow[];
    let added = 0;
    await withTx(this.db, async (tx) => {
      for (const r of rows) {
        const s = await tx.query<{ id: string; inserted: boolean }>(
          `INSERT INTO scenes (code, group_code, icon, sort_order, ref_ko) VALUES ($1, $2, $3, $4, $5)
           ON CONFLICT (code) DO UPDATE SET code = EXCLUDED.code RETURNING id, (xmax = 0) AS inserted`,
          [r.code, r.group, r.icon, r.sort, r.ref_ko ? JSON.stringify(r.ref_ko) : null],
        );
        if (s.rows[0].inserted) added++;
        for (const [locale, t] of Object.entries(r.i18n)) {
          await tx.query(
            `INSERT INTO scene_translations (scene_id, locale, place_name, role_customer, role_staff, opening_line, hints)
             VALUES ($1, $2, $3, $4, $5, $6, $7) ON CONFLICT DO NOTHING`,
            [s.rows[0].id, locale, t.place, t.customer, t.staff, t.opening, JSON.stringify(t.hints)],
          );
        }
      }
    });
    return added;
  }

  /** 그 언어에서 보이는 장면 (공통 + 그 언어 특화). 번역은 그 언어 → en → ko 순서로 */
  private static SELECT = `
    SELECT DISTINCT ON (s.id) s.id, s.code, s.group_code, s.icon, s.sort_order,
           t.locale, t.place_name, t.role_customer, t.role_staff, t.opening_line, t.hints
      FROM scenes s JOIN scene_translations t ON t.scene_id = s.id
     WHERE s.active AND s.group_code IN ('common', $1) AND t.locale IN ($1, 'en', 'ko')`;
  private static ORDER = `ORDER BY s.id, (t.locale = $1) DESC, (t.locale = 'en') DESC`;

  async list(lang: string): Promise<SceneCard[]> {
    const r = await this.db.query<Row>(`SELECT * FROM (${Scenes.SELECT} ${Scenes.ORDER}) x ORDER BY (group_code = 'common') DESC, sort_order, id`, [lang]);
    return r.rows.map((x) => ({ id: Number(x.id), code: x.code, group: x.group_code, icon: x.icon, place: x.place_name, roleCustomer: x.role_customer, roleStaff: x.role_staff }));
  }

  private async row(id: number, lang: string): Promise<Row | null> {
    const r = await this.db.query<Row>(`${Scenes.SELECT} AND s.id = $2 ${Scenes.ORDER}`, [lang, id]);
    return r.rows[0] ?? null;
  }

  /** 그 언어 이용자가 고를 수 있는 장면인가 */
  async isAvailable(id: number, lang: string): Promise<boolean> {
    return (await this.row(id, lang)) !== null;
  }

  /** 둘 다 '전체 랜덤'일 때 그 언어에서 보이는 장면 중 하나 */
  async randomId(lang: string): Promise<number | null> {
    const r = await this.db.query<{ id: string }>(`SELECT id FROM scenes WHERE active AND group_code IN ('common', $1) ORDER BY random() LIMIT 1`, [lang]);
    return r.rows[0] ? Number(r.rows[0].id) : null;
  }

  /** 역할에 맞춰 보낼 장면 정보. 진상 역할은 힌트(최대 3개)만, 응대 역할은 첫 대사만 */
  async forRole(id: number, lang: string, role: SceneRole): Promise<SceneForRole | null> {
    const x = await this.row(id, lang);
    if (!x) return null;
    const base = { id: Number(x.id), icon: x.icon, place: x.place_name, role };
    return role === 'customer'
      ? { ...base, myRole: x.role_customer, otherRole: x.role_staff, hints: pickHints(x.hints, 3) }
      : { ...base, myRole: x.role_staff, otherRole: x.role_customer, openingLine: x.opening_line };
  }

  /** 구경하는 사람에게: 장소와 양측 역할만 (첫 대사 · 힌트 없음) */
  async forListener(id: number, lang: string): Promise<{ id: number; icon: string; place: string; roleCustomer: string; roleStaff: string } | null> {
    const x = await this.row(id, lang);
    return x ? { id: Number(x.id), icon: x.icon, place: x.place_name, roleCustomer: x.role_customer, roleStaff: x.role_staff } : null;
  }
}
