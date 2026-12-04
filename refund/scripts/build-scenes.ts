// 장면 데이터 만들기: db/seed/source/scenarios_65.md (기획 원문) + db/seed/common_i18n.json (공통 15개 번역) → db/seed/scenes.json
// 실행: node scripts/build-scenes.ts
//
// - 공통 15개: 한국어 첫 대사 · 힌트는 원문 표에서, 다른 4개 언어는 common_i18n.json 에서
// - 언어별 특화 10개씩: 원문에서 현지어 첫 대사 · 힌트를 읽고, 괄호 속 한국어 번역은 운영자 참고용(ref_ko)으로만 남긴다
// - 장소명(현지어) · 진상 역할 이름 · 아이콘은 아래 META 에서 정한다

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const md = fs.readFileSync(path.join(ROOT, 'db/seed/source/scenarios_65.md'), 'utf8');
const common = JSON.parse(fs.readFileSync(path.join(ROOT, 'db/seed/common_i18n.json'), 'utf8'));

type Text = { place: string; customer: string; staff: string; opening: string; hints: string[] };
interface Scene {
  code: string;
  group: 'common' | 'ko' | 'en' | 'ja' | 'es' | 'pt';
  icon: string;
  sort: number;
  i18n: Partial<Record<'ko' | 'en' | 'ja' | 'es' | 'pt', Text>>;
  ref_ko?: { place: string; opening: string; hints: string[] };
}

/** 특화 장면: [현지 장소명, 진상 역할, 응대 역할, 아이콘] (원문 순서대로) */
const META: Record<'ko' | 'en' | 'ja' | 'es' | 'pt', [string, string, string, string][]> = {
  ko: [
    ['고깃집', '손님', '고깃집 직원', 'outdoor_grill'],
    ['중국집', '손님', '중국집 사장님', 'ramen_dining'],
    ['대리운전', '고객', '대리 기사', 'directions_car'],
    ['무한리필 식당', '손님', '식당 직원', 'restaurant'],
    ['붕어빵 가게', '손님', '붕어빵 사장님', 'bakery_dining'],
    ['PC방', '손님', 'PC방 알바생', 'computer'],
    ['노래방', '손님', '노래방 사장님', 'mic'],
    ['찜질방', '손님', '카운터 직원', 'hot_tub'],
    ['국밥집', '손님', '식당 이모님', 'soup_kitchen'],
    ['배달 현장', '주문자', '배달 기사', 'delivery_dining'],
  ],
  en: [
    ['Drive-Thru', 'Customer', 'Drive-Thru Cashier', 'drive_eta'],
    ['Diner', 'Customer', 'Server', 'restaurant'],
    ['Return Desk', 'Customer', 'Customer Service Associate', 'assignment_return'],
    ['Airport Gate', 'Passenger', 'Gate Agent', 'flight'],
    ['Steakhouse', 'Diner', 'Waiter', 'kebab_dining'],
    ['Grocery Checkout', 'Shopper', 'Cashier', 'shopping_cart'],
    ['Club Entrance', 'Guest', 'Bouncer', 'nightlife'],
    ['Brunch Spot', 'Guest', 'Host', 'brunch_dining'],
    ['Auto Repair Shop', 'Car Owner', 'Mechanic', 'car_repair'],
    ['Pharmacy Pickup', 'Customer', 'Pharmacist', 'local_pharmacy'],
  ],
  ja: [
    ['居酒屋', 'お客', '居酒屋の店員', 'sports_bar'],
    ['ラーメン屋', 'お客', 'ラーメン屋の店員', 'ramen_dining'],
    ['コンビニ', 'お客', 'コンビニ店員', 'local_convenience_store'],
    ['回転寿司', 'お客', '回転寿司の店員', 'set_meal'],
    ['駅の改札', '乗客', '駅員', 'train'],
    ['温泉旅館', '宿泊客', '旅館の仲居', 'hot_tub'],
    ['デパート', 'お客', 'デパートの販売員', 'shopping_bag'],
    ['ファミレス', 'お客', 'ファミレスの店員', 'restaurant'],
    ['家電量販店', 'お客', '家電量販店の店員', 'tv'],
    ['牛丼屋', 'お客', '牛丼屋の店員', 'rice_bowl'],
  ],
  es: [
    ['Taquería', 'Cliente', 'Taquero', 'lunch_dining'],
    ['Mercado', 'Cliente', 'Vendedor', 'storefront'],
    ['Terraza', 'Cliente', 'Mesero', 'deck'],
    ['Tienda de conveniencia', 'Cliente', 'Cajero', 'local_convenience_store'],
    ['Panadería', 'Cliente', 'Panadero', 'bakery_dining'],
    ['Club de playa', 'Cliente', 'Mesero de playa', 'beach_access'],
    ['Barbería', 'Cliente', 'Barbero', 'content_cut'],
    ['Farmacia', 'Cliente', 'Farmacéutico', 'local_pharmacy'],
    ['Autobús', 'Pasajero', 'Chofer', 'directions_bus'],
    ['Restaurante', 'Cliente', 'Mesero', 'local_pizza'],
  ],
  pt: [
    ['Churrascaria', 'Cliente', 'Passador', 'outdoor_grill'],
    ['Boteco', 'Cliente', 'Garçom', 'sports_bar'],
    ['Barraca de praia', 'Cliente', 'Garçom de praia', 'beach_access'],
    ['Açaiteria', 'Cliente', 'Atendente', 'icecream'],
    ['Padaria', 'Cliente', 'Balconista', 'bakery_dining'],
    ['Feira livre', 'Cliente', 'Feirante', 'storefront'],
    ['Salão de beleza', 'Cliente', 'Manicure', 'spa'],
    ['Lanchonete', 'Cliente', 'Atendente', 'delivery_dining'],
    ['Estacionamento', 'Motorista', 'Atendente', 'local_parking'],
    ['Supermercado', 'Cliente', 'Operador de caixa', 'shopping_cart'],
  ],
};

/** "## 0. 공통" 같은 큰 절 하나의 본문 */
function section(startsWith: string): string {
  const parts = md.split(/\n## /);
  const s = parts.find((p) => p.startsWith(startsWith));
  if (!s) throw new Error(`절 없음: ${startsWith}`);
  return s;
}

/** 공통 · 한국 특화: 표 한 줄 = | # | **장소** (`응대 역할`) | 첫 대사 | 1. …<br>2. …<br>3. … | */
function tableRows(body: string): { place: string; staff: string; opening: string; hints: string[] }[] {
  return body
    .split('\n')
    .filter((l) => /^\|\s*\d+\s*\|/.test(l))
    .map((l) => {
      const c = l.split('|').map((x) => x.trim());
      const m = c[2].match(/\*\*(.+?)\*\*\s*\(`(.+?)`\)/);
      if (!m) throw new Error(`표 줄 해석 실패: ${l}`);
      const hints = c[4].split('<br>').map((h) => h.replace(/^\d+\.\s*/, '').trim());
      return { place: m[1], staff: m[2], opening: c[3], hints };
    });
}

const unquote = (s: string) => s.trim().replace(/^["“「]|["”」]$/g, '').trim();

/** 영어 · 일본어 · 스페인어 · 포르투갈어 특화: #### 블록 */
function blocks(body: string) {
  return body
    .split('\n#### ')
    .slice(1)
    .map((b) => {
      const lines = b.split('\n');
      const title = lines[0].replace(/^\d+\.\s*/, '');
      const koPlace = title.split('(')[0].trim();
      const op = lines.find((l) => l.includes('**응대자 첫 대사**'))!;
      const opening = unquote(op.split('**응대자 첫 대사**:')[1].replace(/\s+$/, ''));
      const opIdx = lines.indexOf(op);
      const openingKo = (lines[opIdx + 1].match(/\*\((.+)\)\*/) ?? [])[1] ?? '';
      const hintLines = lines.filter((l) => /^\s+\d+\.\s/.test(l));
      const hints = hintLines.map((l) => unquote(l.replace(/^\s+\d+\.\s*/, '').split(' *(')[0]));
      const hintsKo = hintLines.map((l) => (l.match(/\*\((.+)\)\*/) ?? [])[1] ?? '');
      return { koPlace, opening, openingKo, hints, hintsKo };
    });
}

const out: Scene[] = [];
let sort = 0;

// 공통 15개
const commonKo = tableRows(section('0. 공통'));
if (commonKo.length !== 15 || common.length !== 15) throw new Error('공통 장면은 15개여야 한다');
commonKo.forEach((k, i) => {
  const c = common[i];
  if (c.ko.place !== k.place) throw new Error(`공통 ${i + 1} 장소가 다르다: ${c.ko.place} / ${k.place}`);
  out.push({
    code: `common_${String(i + 1).padStart(2, '0')}`,
    group: 'common',
    icon: c.icon,
    sort: ++sort,
    i18n: {
      ko: { place: k.place, customer: c.ko.customer, staff: k.staff, opening: k.opening, hints: k.hints },
      en: c.en,
      ja: c.ja,
      es: c.es,
      pt: c.pt,
    },
  });
});

// 한국 특화 10개
tableRows(section('1. 한국어')).forEach((k, i) => {
  const [place, customer, staff, icon] = META.ko[i];
  out.push({ code: `ko_${String(i + 1).padStart(2, '0')}`, group: 'ko', icon, sort: ++sort, i18n: { ko: { place, customer, staff, opening: k.opening, hints: k.hints } } });
});

// 영어 · 일본어 · 스페인어 · 포르투갈어 특화 10개씩
for (const [lang, head] of [['en', '2. 영어'], ['ja', '3. 일본어'], ['es', '4. 스페인어'], ['pt', '5. 포르투갈어']] as const) {
  const bs = blocks(section(head));
  if (bs.length !== 10) throw new Error(`${lang} 특화 장면이 ${bs.length}개`);
  bs.forEach((b, i) => {
    const [place, customer, staff, icon] = META[lang][i];
    if (b.hints.length < 3) throw new Error(`${lang} ${i + 1} 힌트 부족`);
    out.push({
      code: `${lang}_${String(i + 1).padStart(2, '0')}`,
      group: lang,
      icon,
      sort: ++sort,
      i18n: { [lang]: { place, customer, staff, opening: b.opening, hints: b.hints } },
      ref_ko: { place: b.koPlace, opening: b.openingKo, hints: b.hintsKo },
    });
  });
}

if (out.length !== 65) throw new Error(`장면이 ${out.length}개`);
fs.writeFileSync(path.join(ROOT, 'db/seed/scenes.json'), JSON.stringify(out, null, 1) + '\n');
console.log(`장면 ${out.length}개 → db/seed/scenes.json`);
