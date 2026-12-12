# 블렌더 굽기 (땅 그림자 AO)

1. `export.cjs` (Playwright): 로컬 서버(8099)에 접속해 게임을 시작하고, 고정 물체(집·나무·소품)의 삼각형을 `bake/village.f32` 로 뽑는다. (`park.cjs` 의 `signup()` 도우미를 같은 폴더에 두고 실행)
2. `blender -b -P bake_ground.py -- village.f32 ao_2048.png 2048 64` : Cycles 로 220×200m 땅에 AO 를 굽는다 (4코어 약 1분).
3. 1.2px 흐리게 해서 `client/public/img/village-ao.png` 로 저장 → `scene.js` 가 땅 재질의 aoMap 으로 쓴다.

마을 배치(집·나무·소품 위치)를 바꾸면 다시 구워야 한다.
