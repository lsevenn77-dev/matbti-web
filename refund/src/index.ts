// 실행: npm start
// 환경변수
//   PORT                      기본 8080
//   DATABASE_URL              PostgreSQL
//   REDIS_URL                 기본 redis://localhost:6379
//   AUTH_SECRET               토큰 서명 키 (32자 이상, 필수)
//   DEV_AUTH=1                개발용 로그인 POST /v1/auth/dev 켜기 (운영 금지)
//   REALTIME_SFU_APP_ID / REALTIME_SFU_APP_SECRET 또는 REALTIME_SFU_KEY_FILE   Cloudflare Realtime (없으면 음성 꺼짐)

import { Redis } from 'ioredis';
import { createPool } from './db/pool.ts';
import { migrate } from './db/migrate.ts';
import { createApp } from './app.ts';

const secret = process.env.AUTH_SECRET;
if (!secret) {
  console.error('AUTH_SECRET 이 필요하다 (32자 이상)');
  process.exit(1);
}
const db = createPool();
await migrate(db, console.log);
const redis = new Redis(process.env.REDIS_URL ?? 'redis://localhost:6379');
const app = await createApp({ db, redis, authSecret: secret, devAuth: process.env.DEV_AUTH === '1' });
const port = Number(process.env.PORT ?? 8080);
app.server.listen(port, () => console.log(`환불해주세요! 서버 :${port}${process.env.DEV_AUTH === '1' ? ' (개발 로그인 켜짐)' : ''}`));

for (const sig of ['SIGINT', 'SIGTERM'] as const) {
  process.once(sig, async () => {
    await app.close();
    redis.disconnect();
    await db.end();
    process.exit(0);
  });
}
