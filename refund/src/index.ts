// 실행: npm start
// 환경변수
//   PORT                      기본 8080
//   DATABASE_URL              PostgreSQL
//   REDIS_URL                 기본 redis://localhost:6379
//   AUTH_SECRET               토큰 서명 키 (32자 이상, 필수)
//   IDENTITY_HASH_SECRET      본인인증 CI 해시 키 (32자 이상, 필수. 바꾸면 기존 회원과 대조할 수 없으니 바꾸지 않는다)
//   APPLE_AUDIENCES           Apple 로그인 번들 ID (쉼표로 여러 개)
//   GOOGLE_AUDIENCES          Google 로그인 클라이언트 ID (쉼표로 여러 개)
//   KAKAO_APP_ID              Kakao 앱 ID
//   DEV_AUTH=1                개발용 로그인 POST /v1/auth/dev 켜기 (운영 금지)
//   REALTIME_SFU_APP_ID / REALTIME_SFU_APP_SECRET 또는 REALTIME_SFU_KEY_FILE   Cloudflare Realtime (없으면 음성 꺼짐)

import { Redis } from 'ioredis';
import { createPool } from './db/pool.ts';
import { migrate } from './db/migrate.ts';
import { createApp } from './app.ts';

const secret = process.env.AUTH_SECRET;
const identitySecret = process.env.IDENTITY_HASH_SECRET;
if (!secret || !identitySecret) {
  console.error('AUTH_SECRET 과 IDENTITY_HASH_SECRET 이 필요하다 (각각 32자 이상)');
  process.exit(1);
}
const db = createPool();
await migrate(db, console.log);
const redis = new Redis(process.env.REDIS_URL ?? 'redis://localhost:6379');
const app = await createApp({ db, redis, authSecret: secret, identitySecret, devAuth: process.env.DEV_AUTH === '1' });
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
