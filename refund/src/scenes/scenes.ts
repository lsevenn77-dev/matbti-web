// 장면 50종 (설계서 16절). 처음 실행할 때 db/seed/scenes.json 을 넣고, 그 뒤로는 어드민에서 고친다
// 번역이 없는 언어는 영어 → 한국어 순으로 대신 보여 준다

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { withTx, type Db } from '../db/pool.ts';

const SEED = path.join(path.dirname(fileURLToPath(import.meta.url)), '../../db/seed/scenes.json');

export interface SceneView {
  id: number;
  code: string;
  imageUrl: string;
  place: string;
  roleA: string;
  roleB: string;
  situation: string;
  locale: string;
}

interface SeedRow {
  code: string;
  sort: number;
  [locale: string]: unknown;
}

type Text = { place: string; roleA: string; roleB: string; situation: string };

export class Scenes {
  private db: Db;
  private imageBase: () => string;

  constructor(db: Db, imageBase: () => string) {
    this.db = db;
    this.imageBase = imageBase;
  }

  /** 없는 장면 · 없는 번역만 넣는다 (어드민이 고친 내용은 덮어쓰지 않는다) */
  async seed(file = SEED): Promise<number> {
    const rows = JSON.parse(fs.readFileSync(file, 'utf8')) as SeedRow[];
    let added = 0;
    await withTx(this.db, async (tx) => {
      for (const r of rows) {
        const s = await tx.query<{ id: string; inserted: boolean }>(
          `INSERT INTO scenes (code, sort_order) VALUES ($1, $2)
           ON CONFLICT (code) DO UPDATE SET code = EXCLUDED.code RETURNING id, (xmax = 0) AS inserted`,
          [r.code, r.sort],
        );
        if (s.rows[0].inserted) added++;
        for (const [locale, v] of Object.entries(r)) {
          if (locale === 'code' || locale === 'sort') continue;
          const t = v as Text;
          await tx.query(
            `INSERT INTO scene_translations (scene_id, locale, place_name, role_a, role_b, situation) VALUES ($1, $2, $3, $4, $5, $6)
             ON CONFLICT DO NOTHING`,
            [s.rows[0].id, locale, t.place, t.roleA, t.roleB, t.situation],
          );
        }
      }
    });
    return added;
  }

  private view(r: { id: string; code: string; image_version: number; locale: string; place_name: string; role_a: string; role_b: string; situation: string }): SceneView {
    return {
      id: Number(r.id),
      code: r.code,
      imageUrl: `${this.imageBase().replace(/\/$/, '')}/${r.code}.webp?v=${r.image_version}`,
      place: r.place_name,
      roleA: r.role_a,
      roleB: r.role_b,
      situation: r.situation,
      locale: r.locale,
    };
  }

  /** 언어별로 가장 알맞은 번역 하나씩 (요청 언어 → en → ko) */
  private static SELECT = `
    SELECT DISTINCT ON (s.id) s.id, s.code, s.image_version, s.sort_order, t.locale, t.place_name, t.role_a, t.role_b, t.situation
      FROM scenes s JOIN scene_translations t ON t.scene_id = s.id
     WHERE t.locale IN ($1, 'en', 'ko') AND s.active`;
  private static ORDER = `ORDER BY s.id, (t.locale = $1) DESC, (t.locale = 'en') DESC`;

  async list(locale: string): Promise<SceneView[]> {
    const r = await this.db.query(`SELECT * FROM (${Scenes.SELECT} ${Scenes.ORDER}) x ORDER BY sort_order, id`, [locale]);
    return r.rows.map((x) => this.view(x));
  }

  async get(id: number, locale: string): Promise<SceneView | null> {
    const r = await this.db.query(`${Scenes.SELECT} AND s.id = $2 ${Scenes.ORDER}`, [locale, id]);
    return r.rows[0] ? this.view(r.rows[0]) : null;
  }

  async isActive(id: number): Promise<boolean> {
    return (await this.db.query('SELECT 1 FROM scenes WHERE id = $1 AND active', [id])).rowCount === 1;
  }

  /** 둘 다 '아무 장면'일 때 무작위 하나 */
  async randomActiveId(): Promise<number | null> {
    const r = await this.db.query<{ id: string }>('SELECT id FROM scenes WHERE active ORDER BY random() LIMIT 1');
    return r.rows[0] ? Number(r.rows[0].id) : null;
  }
}
