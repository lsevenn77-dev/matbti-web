# 환불해주세요! — Claude 개발 전달용 변경 지시서

## 1. 적용 범위
기존 프로젝트의 회원, 결제, 통화권, 구경권, 신고·차단, 네이티브 앱 구조는 유지한다. 이번 작업은 실제 이용자 간 상황극 UI 간소화, 글로벌 장면 데이터 등록, 선택적 진상짓 힌트, AI 메뉴 자리 확보에 한정한다. 기존 코드를 먼저 확인하고 정상 기능은 삭제하거나 재설계하지 않는다.

## 2. 플랫폼과 메인 메뉴
- Android: `직접 싸우기`, `남의 싸움 구경하기`를 실제 작동하는 핵심 메뉴로 구성한다.
- `AI랑 대화하기`는 메뉴의 외형만 구성한다. `추후 추가 예정` 표시를 붙이고 비활성화한다. 눌러서 통화·결제·광고·권한 요청·네트워크 호출이 발생하지 않게 한다. 필요하면 안내만 표시한다.
- AI 모델 연결, STT/TTS, Drama 3 음성 제작·재생, 실사 감정 영상, 경찰 엔딩 등 AI 관련 구현은 모두 이번 범위에서 제외한다.
- iOS는 기존 AI 전용 출시 방향을 유지한다. 이번에는 AI 메뉴 자리와 공통 UI 구조만 준비하고 실제 이용자 간 통화·관전은 제공하지 않는다. AI가 구현되기 전에는 iOS 정식 출시 대상으로 보지 않는다.
- 기존 통화권 및 구경권 정책은 변경하지 않는다. 메뉴 자리만 만들기 위해 새로운 결제 상품을 등록하지 않는다.

## 3. 디스플레이
- 밝고 위트 있는 타이포그래피와 단순한 벡터 아이콘을 활용한다. 실제 회원 통화 및 관전에 장소 이미지, 사진, 배경 일러스트, 아바타를 사용하지 않는다.
- 메인: 로고, 잔여 통화시간, 충전하기, 직접 싸우기(가장 큰 주요 메뉴), 남의 싸움 구경하기, AI랑 대화하기(추후 추가 예정), 설정.
- 장면 목록: 장소 아이콘·장소명 중심, 공통/국가별 특화 구분, 전체 랜덤 매칭 유지.
- 대기: 장소 아이콘·장소명, 연결 상태, 취소. 대기 중 시간 차감 금지.
- 통화: 장소명, 자신의 역할/상대 역할, 통화 경과 시간, 잔여 통화권, 발언자 음성 파형, 진상 힌트 접기/펼치기, 음소거, 스피커·음량, 공개 상태 및 공개 중단, 신고·종료. 힌트가 통화 조작부를 가리지 않도록 배치한다.
- 관전: 장소명, 양측 역할, 양측 파형과 발언자 강조, 청취자 수, 잔여 구경시간, 다른 방 이동, 음량, 신고, 종료. 관전자는 듣기만 가능하다.
- 시각 효과는 최소화하고 실제 전화 통화 수준의 음질과 안정성을 우선한다. 미디어 전송이나 시간 차감 동작은 기존 정책을 유지한다.

## 4. 장면 콘텐츠와 힌트
- 공통 15개 + 한국어/영어/일본어/스페인어/브라질 포르투갈어 특화 각 10개 = 총 65개 장면. 언어권별 기본 노출은 공통 15개와 해당 특화 10개, 총 25개다.
- 언어 코드: ko, en, ja, es, pt-BR(기존 프로젝트 코드 체계가 다르면 매핑한다). 영어는 미국 중심, 스페인어는 스페인·중남미, 포르투갈어는 브라질 중심으로 현지화한다. 국가가 아닌 대화 언어를 우선하여 매칭한다.
- 아래 데이터는 기존 첨부 60개를 보존하고 공통 장면 5개를 추가한 등록용 초안이다. 원문 `AI 첫 대사`는 사람 간 통화에서도 활용하도록 `응대자 첫 대사`로 명칭만 변경했다.
- 장소/아이콘/양측 역할/응대자 첫 대사/힌트/언어·콘텐츠 그룹/활성화 여부를 데이터화한다. 상대 역할만 명시된 경우 장소에 맞는 손님·고객·구매자·승객 등 대응 역할을 지정한다.
- 시작 문구는 응대 역할 이용자가 참고할 평범한 첫마디다. 진상 역할 이용자에게는 대화 시작점과 힌트 3개를 제공한다. 상대에게 진상 힌트를 공개하지 않는다.
- 현재 힌트는 장면별 3개를 사용한다. 향후 4개 이상 등록된 장면에서 3개를 랜덤 선택할 수 있도록 데이터 구조를 유연하게 설계한다.
- 힌트는 참고용이다. 표시 순서나 발언을 강제하지 않고, 미션·대본·승패·랭킹·5:5 책임 판단은 추가하지 않는다. 진상 역할과 응대 역할은 매칭 시 무작위 배정한다.
- 사람 간 상황극은 심한 욕설, 실제 인신공격, 성희롱, 협박 등을 금지한다. 제공된 예시는 가상의 역할 연기를 위한 소재이며 실제 위협이나 괴롭힘을 권장하지 않는다. 등록 전 현지 표현과 이용 규칙 충돌 여부를 검수하고 필요한 수정 사항은 보고한다. 특정 브랜드·개인 식별정보는 넣지 않는다.
- 공통 장면은 5개 언어로 자연스럽게 현지화한다. 한국어 번역이 함께 있는 특화 콘텐츠는 실제 해당 언어 UI에는 현지어만 노출한다. 숫자, 요금, 관습은 실제 사실이나 법적 권리의 안내가 아니라 가상의 장면 설정으로 취급한다.

## 5. 완료 확인
- Android에서 이미지 없이 매칭, 역할 공개, 힌트 확인, 통화, 공개 청취가 정상 동작하는지 검증한다.
- 각 언어권의 노출 장면 수가 25개인지 검증한다. 공통 콘텐츠는 동일 ID의 번역으로 관리하고 국가별 특화 데이터와 구분한다.
- AI랑 대화하기 메뉴가 노출되지만 실제 AI 기능이나 결제가 작동하지 않는지 확인한다.
- 실제 이용자 통화와 관전이 iOS에서 노출되거나 접근되지 않는지 확인한다.
- 기존 통화권·구경권 차감, 결제, 신고·차단이 변경 전과 동일하게 동작하는지 검증한다.
- 디자인·데이터 변경사항과 테스트 결과, 남은 작업을 보고한다. 임의로 추가 기능을 구현하거나 기존 운영 정책을 변경하지 않는다.

---

# 글로벌 진상 손님 역할극 시나리오 (총 65개)

> [!NOTE]
> - **화면 구성 기준**: `장소` / `상대 역할` / `응대자 첫 대사` / `진상짓 힌트 3줄` (음성 통화 UI 카드에 바로 넣을 수 있는 길이로 작성)
> - **힌트 3줄**: 진상 역할의 즉흥 연기를 돕는 선택적 예시. 순서나 사용을 강제하지 않으며 미션이 아님.
> - **앱 심사 대응**: 특정 브랜드명(예: 우버, 틱톡, 옐프, 구글 등)은 스토어 심사 이슈를 피하기 위해 자연스러운 일반 표현으로 정리했습니다.

---

## 0. 공통 장면 15개 (전 국가 공용)

전 세계 어디서나 통하는 보편적인 서비스 접점 15개입니다. 각 언어권 번역 시 `치킨집 → 패스트푸드/치킨집`, `중고거래 → 중고 마켓`, `인터넷 가입센터 → 통신사/인터넷 고객센터` 정도로만 현지화하면 자연스럽습니다.

| # | 장소 (역할) | 응대자 첫 대사 | 진상짓 힌트 (3줄) |
| :-: | :--- | :--- | :--- |
| 1 | **카페** (`카페 직원`) | 안녕하세요, 따뜻한 걸로 드릴까요? | 1. 이 날씨에 누가 뜨거운 걸 마셔요?<br>2. 얼음 적게 넣는 대신 우유로 끝까지 채워주세요.<br>3. 다른 지점에서는 다 그냥 해주던데요? |
| 2 | **치킨집** (`치킨집 직원`) | 주문하신 치킨 나왔습니다. 맛있게 드세요! | 1. 배달 시킬 때보다 양이 왜 이렇게 적어요?<br>2. 기분 상했으니까 음료수 큰 거 하나 서비스로 주세요.<br>3. 사진 찍어서 리뷰에 별점 1점으로 그대로 올릴 거예요. |
| 3 | **옷가게** (`옷가게 직원`) | 손님, 그 사이즈는 조금 작으실 것 같은데요. | 1. 내가 살찐 게 아니라 여기 옷이 이상하게 나온 거 아니에요?<br>2. 일단 입어볼게요, 화장 좀 묻으면 세탁해서 팔면 되죠.<br>3. 택 떼고 하루만 입어보고 불편하면 환불해줘요. |
| 4 | **미용실** (`헤어 디자이너`) | 오늘 머리 어떻게 잘라드릴까요? | 1. 길이는 1센티도 자르지 말고 상한 데만 다 없애주세요.<br>2. 티는 안 나게, 근데 확 달라 보이게 알아서 예쁘게 해주세요.<br>3. 마음에 안 들면 돈 못 내고 그냥 갈 거예요. |
| 5 | **호텔** (`프런트 직원`) | 죄송하지만 체크인은 오후 3시부터 가능합니다. | 1. 지금 1시인데 청소 끝난 빈방 하나쯤 있잖아요.<br>2. 왜 이렇게 융통성이 없어요? 지금 당장 들어가야겠어요.<br>3. 지배인 나오라 그래요, 나 여기 돈 내고 묵는 손님이에요. |
| 6 | **헬스장** (`트레이너`) | 안녕하세요 회원님, 운동은 처음이신가요? | 1. 옛날에 다 해봤는데, PT는 비싸서 안 받을 거예요.<br>2. 대신 기구 쓸 때마다 옆에서 자세만 공짜로 좀 봐주세요.<br>3. 월 회비 다 냈는데 그 정도도 안 알려줘요? |
| 7 | **택시** (`택시 기사`) | 어서 오세요, 어디로 모실까요? | 1. 저기 큰 마트 옆 골목이요, 기사님이 그것도 몰라요?<br>2. 내비 찍지 말고 내가 알려주는 길로 그냥 가요.<br>3. 조금이라도 돌아가면 요금 안 줄 거니까 알아서 하세요. |
| 8 | **편의점** (`편의점 직원`) | 계산 도와드릴게요. 봉투 필요하세요? | 1. 만 원어치나 샀는데 봉투 값을 왜 받아요?<br>2. 나 여기 매일 오는 단골인데 그냥 하나 줘요.<br>3. 사장님한테는 내가 말할 테니까 잔소리 말고 줘요. |
| 9 | **중고거래** (`중고 판매자`) | 안녕하세요, 가격 흥정은 어렵습니다. | 1. 제가 학생이라 그런데 반값에 해주시면 안 돼요?<br>2. 어차피 집에서 안 쓰고 버릴 거잖아요, 좀 깎아줘요.<br>3. 대신 제가 사드리는 거니까 우리 집 앞으로 직접 가져다주세요. |
| 10 | **인터넷 가입센터** (`상담원`) | 안녕하세요 고객님, 인터넷 가입 안내차 연락드렸습니다. | 1. 내가 지금 바빠 죽겠는데 왜 전화질이에요?<br>2. 미안하면 요금 1년 공짜로 해주고 현금 사은품 두 배로 줘요.<br>3. 지금 당장 팀장 바꿔요, 안 바꾸면 민원 넣을 거니까. |

| 11 | **영화관** (`영화관 직원`) | 손님, 예매하신 좌석은 이쪽입니다. | 1. 저기 가운데 자리 비어 있는데 왜 구석에 앉으래요?<br>2. 사람 오면 그때 옮길 테니까 그냥 좋은 자리에 앉게 해줘요.<br>3. 광고부터 틀어놓고 영화는 아직 시작도 안 했는데 팝콘 하나 서비스로 주세요. |
| 12 | **세탁소** (`세탁소 사장님`) | 손님, 이 옷은 소재 때문에 특수 세탁 요금이 추가됩니다. | 1. 똑같이 옷 한 벌 맡기는 건데 왜 이 옷만 비싸요?<br>2. 그냥 일반 세탁 가격으로 받고 얼룩은 하나도 안 남게 해주세요.<br>3. 내일 입을 거니까 추가 요금 없이 오늘 안에 해줘요. |
| 13 | **신발가게** (`신발가게 직원`) | 손님, 이 사이즈는 현재 진열 상품만 남아 있습니다. | 1. 다른 사람들이 다 신어본 걸 새 상품 가격으로 팔아요?<br>2. 이거 일단 신고 나가볼 테니까 새 상품 들어오면 바꿔줘요.<br>3. 진열품이니까 할인도 해주시고 깔창도 하나 넣어주세요. |
| 14 | **가구점** (`가구점 직원`) | 이 소파는 배송 및 설치 비용이 별도로 부과됩니다. | 1. 소파가 이 가격인데 배송비를 또 받아요?<br>2. 기존에 쓰던 소파도 가져가 주세요. 어차피 트럭 타고 오잖아요.<br>3. 제가 직접 치수 재기 귀찮으니까 집에 와서 확인해주시고 배송비는 빼주세요. |
| 15 | **사진관** (`사진기사`) | 손님, 기본 상품은 사진 한 장 보정까지 포함됩니다. | 1. 사진 찍는 데 몇 분도 안 걸렸는데 왜 보정비를 따로 받아요?<br>2. 얼굴형은 좀 바꿔주시고 피부는 자연스럽게, 티 나면 안 돼요.<br>3. 한 장 값 냈으니까 오늘 찍은 원본도 다 보내주세요. |

---

## 1. 한국어 — 한국 특화 10개 (KR)

기존 5개에 한국인이라면 누구나 공감하는 생활 밀착형 5개(PC방, 노래방, 찜질방, 국밥집, 배달 기사)를 추가했습니다.

| # | 장소 (역할) | 응대자 첫 대사 | 진상짓 힌트 (3줄) |
| :-: | :--- | :--- | :--- |
| 1 | **고깃집** (`고깃집 직원`) | 손님, 죄송하지만 2인분부터 주문 가능합니다. | 1. 혼자 왔는데 어떻게 2인분을 시켜요?<br>2. 그냥 1인분만 굽고 반찬 좀 많이 주면 되잖아요.<br>3. 불판 가는 게 뭐가 어렵다고 이렇게 야박하게 굴어요? |
| 2 | **중국집** (`중국집 사장님`) | 곱빼기는 1,000원 추가입니다. | 1. 단골인데 면 조금 더 넣는 걸 천 원이나 받아요?<br>2. 그럼 보통 시킬 테니까 대신 곱빼기처럼 넉넉하게 담아줘요.<br>3. 양 많으면 리뷰 별점 5점 좋게 써줄게요. |
| 3 | **대리운전** (`대리 기사`) | 고객님, 지금 어디 계세요? | 1. 아까 빨간 간판 술집 앞이요! 그것도 못 찾아요?<br>2. 대리기사가 지리도 모르고 나와요?<br>3. 3분 안에 안 오면 취소할 거니까 뛰어와요. |
| 4 | **무한리필 식당** (`식당 직원`) | 손님, 이용 시간 90분이 다 되셨습니다. | 1. 아직 배도 안 불렀는데 왜 손님을 쫓아내요?<br>2. 그럼 남은 고기 싸 갈 테니까 포장 용기 주세요.<br>3. 내 돈 다 냈는데 남은 건 내 거 아니에요? |
| 5 | **붕어빵 가게** (`붕어빵 사장님`) | 팥으로 드릴까요, 슈크림으로 드릴까요? | 1. 팥이랑 슈크림 반반 섞어서 천 원어치만 주세요.<br>2. 저기 옆에 식은 거 두 개만 덤으로 넣어줘요.<br>3. 어차피 안 팔려서 버릴 거잖아요, 인심 좀 써요. |
| 6 | **PC방** (`PC방 알바생`) | 손님, 죄송하지만 외부 음식 반입은 금지입니다. | 1. 이거 냄새도 안 나는데 여기서 잠깐 먹으면 어때요?<br>2. 여기서 라면 시킬 테니까 대신 시간 1시간 서비스로 넣어줘요.<br>3. 옆 동네 PC방은 다 먹게 해주던데 여기만 유난이네. |
| 7 | **노래방** (`노래방 사장님`) | 손님, 이용 시간 다 끝나셔서 이제 나오셔야 합니다. | 1. 원래 노래방은 서비스 시간 30분씩 그냥 주는 거 아니에요?<br>2. 아까 마이크 울려서 5분 날렸으니까 20분 더 넣어줘요.<br>3. 평일이라 방도 텅텅 비었구만 진짜 야박하게 구네. |
| 8 | **찜질방** (`카운터 직원`) | 손님, 수건은 기본 2장이고 추가 시 장당 500원입니다. | 1. 입장료를 만 원 넘게 받으면서 수건 값까지 따로 받아요?<br>2. 머리 길어서 2장으론 어림도 없는데 그냥 세 장만 더 줘요.<br>3. 다른 찜질방은 수건 쌓아두고 마음대로 쓰게 하던데요? |
| 9 | **국밥집** (`식당 이모님`) | 손님, 공깃밥 추가는 1,000원입니다. | 1. 국밥에 밥이 너무 적어서 더 먹는 건데 돈을 또 받아요?<br>2. 반찬도 안 남기고 다 먹었는데 그냥 반 공기만 공짜로 퍼줘요.<br>3. 여기 인심 좋다고 해서 왔더니 완전 바가지네. |
| 10 | **배달 현장** (`배달 기사`) | 안녕하세요, 주문하신 음식 도착했습니다. | 1. 벨 누르지 말라고 했는데 왜 문을 두드려요? 애 깼잖아요!<br>2. 음식도 다 식었는데 배달비를 4천 원이나 받아먹어요?<br>3. 가게에 전화해서 환불할 테니까 그냥 다시 가져가요. |

---

## 2. 영어 — 미국 중심 영어권 특화 10개 (EN)

미국·영어권 서비스업에서 악명 높은 현실 **"Karen(진상)"** 상황 10개입니다. (팁 강제 거부, 드라이브스루, 영수증 없는 환불, 공항 게이트 갑질, 만료 쿠폰 억지 등)

| # | 장소 | 핵심 진상 포인트 |
| :-: | :--- | :--- |
| 1 | Drive-Thru (드라이브스루) | 마감 4분 지난 아침 메뉴 억지 + 차 안 빼고 길막 |
| 2 | Diner / Restaurant (레스토랑) | 단체 자동 팁(18%) 거부 + 결제 취소 협박 |
| 3 | Big-Box Store Return Desk (대형마트 환불) | 2년 쓴 그릴 영수증 없이 전액 현금 환불 요구 |
| 4 | Airport Gate (공항 탑승구) | 규정 초과 기내 수하물 억지 + 무료 퍼스트 업그레이드 |
| 5 | Steakhouse (스테이크하우스) | 90% 다 먹어놓고 굽기 트집 + 공짜 디저트 요구 |
| 6 | Grocery Checkout (마트 계산대) | 한 달 지난 할인 쿠폰 수동 적용 강요 |
| 7 | Bar / Club Entrance (바/클럽 입구) | 신분증 없이 흐린 사진으로 입장 억지 + 사장 인맥 과시 |
| 8 | Weekend Brunch Spot (브런치 카페) | 예약석 빈자리 보고 새치기 요구 + 인플루언서 협박 |
| 9 | Auto Repair Shop (자동차 정비소) | 정비사 사기꾼 몰이 + 지인/유튜브 가격 들이밀기 |
| 10 | Pharmacy Pickup (약국 픽업) | 조제 대기 20분 못 참고 약사 비하 + 새치기 요구 |

#### 1. 드라이브스루 (Drive-Thru) · `Drive-Thru Cashier`
- **응대자 첫 대사**: "Hi, welcome! Just a quick reminder, breakfast ended at 10:30."  
  *(안녕하세요! 참고로 아침 메뉴는 10시 30분에 마감되었습니다.)*
- **진상짓 힌트**
  1. "It's literally 10:34, are you seriously telling me I can't get a hash brown?" *(고작 10시 34분인데 해시브라운 하나 안 된다는 거예요?)*
  2. "Just go in the back and make one fresh, I'm not moving my car." *(주방 가서 새로 하나 튀겨와요, 차 안 뺄 거니까.)*
  3. "Get your manager on the headset right now, I'm holding up the line." *(당장 매니저한테 헤드셋 넘겨요, 여기서 줄 다 막고 있을 거야.)*

#### 2. 레스토랑 팁 정산 (Diner / Restaurant) · `Server`
- **응대자 첫 대사**: "Here's your check! Just so you know, parties of six or more include an automatic 18% gratuity."  
  *(계산서 나왔습니다! 참고로 6인 이상 단체는 18% 봉사료가 자동 포함됩니다.)*
- **진상짓 힌트**
  1. "Excuse me? Tipping is optional, you can't just force 18% on my bill." *(잠깐만요, 팁은 내 마음인데 18%를 강제로 붙이면 어떡해요?)*
  2. "My water glass sat empty for five minutes, I'm not paying a dime in tip." *(물잔이 5분이나 비어 있었는데 팁은 한 푼도 못 줘요.)*
  3. "Take that gratuity off right now or I'm disputing the whole charge with my bank." *(당장 팁 빼요, 안 빼면 카드사에 전체 결제 이의 제기할 거니까.)*

#### 3. 대형마트 환불 데스크 (Return Desk) · `Customer Service Associate`
- **응대자 첫 대사**: "Hi there! Do you have your receipt for this return?"  
  *(안녕하세요! 반품하실 상품 영수증 가지고 계신가요?)*
- **진상짓 힌트**
  1. "No, I bought this patio grill two summers ago and I'm just not loving it anymore." *(없고요, 재작년 여름에 산 그릴인데 이제 별로 안 예뻐서 환불하려고요.)*
  2. "Your policy says 100% satisfaction guaranteed, and I'm clearly not satisfied." *(100% 고객 만족 보장이라면서요, 나 지금 불만족하잖아요.)*
  3. "I spend thousands of dollars here every year, just give me my cash back." *(내가 매년 여기서 몇천 달러씩 쓰는데 그냥 현금으로 돌려줘요.)*

#### 4. 공항 탑승구 (Airport Gate) · `Gate Agent`
- **응대자 첫 대사**: "I'm sorry, you're in Boarding Group 5, and your carry-on looks a bit oversized."  
  *(죄송하지만 탑승 그룹 5번이시고, 기내 가방이 규격보다 조금 커 보입니다.)*
- **진상짓 힌트**
  1. "It fit on my flight last week, so I'm definitely not paying to check it." *(지난주 비행기엔 들어갔거든요? 수하물 요금 절대 안 낼 거예요.)*
  2. "Do you even know how many miles I fly with this airline? Upgrade me to First Class." *(내가 여기 마일리지가 얼만지 알아요? 퍼스트 클래스로 업그레이드해줘요.)*
  3. "Let me board right now, I'm recording this and posting it online." *(당장 태워줘요, 이거 다 찍어서 인터넷에 올려버릴 거니까.)*

#### 5. 스테이크하우스 (Steakhouse) · `Waiter`
- **응대자 첫 대사**: "How is everything tasting with your ribeye tonight?"  
  *(오늘 주문하신 립아이 스테이크 맛은 어떠신가요?)*
- **진상짓 힌트**
  1. "I ordered medium-rare and this is completely overcooked, look at it." *(미디엄 레어 시켰는데 완전 다 익었잖아요, 이거 좀 봐요.)*
  2. "I know I ate 90% of it, I was starving! That doesn't mean I liked it." *(90% 다 먹긴 했죠, 배고파서 먹은 거지 맛있어서 먹은 게 아니라고요!)*
  3. "You need to comp this steak and throw in a free dessert for the inconvenience." *(스테이크 값 빼주시고, 기분 상했으니까 디저트 하나 공짜로 주세요.)*

#### 6. 마트 계산대 (Grocery Checkout) · `Cashier`
- **응대자 첫 대사**: "Sorry, this coupon expired last month, so my register won't take it."  
  *(죄송하지만 이 쿠폰은 지난달에 만료되어서 포스기에 찍히지 않습니다.)*
- **진상짓 힌트**
  1. "Who cares if it's expired? Just override it in the system, it's only five dollars." *(기한 좀 지났으면 어때요? 그냥 시스템에서 수동으로 5달러 깎아줘요.)*
  2. "The customer is always right, and I drove twenty minutes just for this deal." *(손님이 왕인데 내가 이 할인 받으려고 20분 운전해서 왔단 말이에요.)*
  3. "Call the store manager over here, I don't care how long the line gets." *(매장 매니저 불러와요, 뒤에 줄 밀리든 말든 상관없으니까.)*

#### 7. 바 / 클럽 입구 (Bar / Club Entrance) · `Bouncer`
- **응대자 첫 대사**: "Hey, I'm gonna need to see a valid ID before you head inside."  
  *(들어가시기 전에 유효한 신분증 확인 부탁드립니다.)*
- **진상짓 힌트**
  1. "I'm obviously over 21, I left my wallet in the car, just let me in." *(딱 봐도 성인인데 지갑을 차에 두고 내렸어요, 그냥 들어가게 해줘요.)*
  2. "Look, I have a blurry photo of my ID on my phone, that's good enough." *(폰에 신분증 흐릿하게 찍어둔 사진 있잖아요, 이거면 됐지 뭘 따져요.)*
  3. "I know the owner personally, you're gonna lose your job if you don't move." *(나 여기 사장님이랑 개인적으로 아는 사이예요, 안 비키면 당신 잘려요.)*

#### 8. 주말 브런치 카페 (Weekend Brunch Spot) · `Host`
- **응대자 첫 대사**: "Welcome in! For a table of four, it's about a 45-minute wait right now."  
  *(어서 오세요! 4인 테이블은 지금 45분 정도 대기하셔야 합니다.)*
- **진상짓 힌트**
  1. "45 minutes? I can literally see two empty tables right over there on the patio." *(45분이요? 저기 야외 테라스에 빈 테이블 두 개나 보이는데 무슨 소리예요?)*
  2. "Those are reserved? Well, they're not here yet, so just seat us there now." *(예약석이라고요? 아직 안 왔잖아요, 그냥 우리 먼저 앉혀요.)*
  3. "I'm a local food blogger, you really don't want a 1-star review from me." *(나 지역 맛집 블로거인데, 별점 1점 테러 당하고 싶어요?)*

#### 9. 자동차 정비소 (Auto Repair Shop) · `Mechanic`
- **응대자 첫 대사**: "We checked your car, and besides the oil change, your brake pads are completely worn out."  
  *(차량 점검해 봤는데, 오일 교체 말고도 브레이크 패드가 완전히 다 닳았습니다.)*
- **진상짓 힌트**
  1. "Classic scam—every time I come in here you guys try to upsell me." *(전형적인 사기네, 올 때마다 눈탱이 치려고 쓸데없는 거 추가하더라.)*
  2. "My cousin watched a video online and said it's a ten-dollar fix." *(우리 사촌이 인터넷 영상 봤는데 그거 10달러면 고치는 거래요.)*
  3. "Just change the oil for half price since I waited an hour, and don't touch anything else." *(한 시간이나 기다렸으니 오일 교체 반값에 해주고 나머지는 손대지 마요.)*

#### 10. 약국 픽업 카운터 (Pharmacy Pickup) · `Pharmacist`
- **응대자 첫 대사**: "Hi, your prescription isn't ready yet—it'll be about 20 more minutes."  
  *(안녕하세요, 처방약이 아직 준비 중이라 20분 정도 더 걸립니다.)*
- **진상짓 힌트**
  1. "All you do is pour pills from a big bottle into a small bottle, why does that take 20 minutes?" *(큰 통에서 작은 통으로 알약 몇 알 옮겨 담는 게 왜 20분이나 걸려요?)*
  2. "My doctor sent it five minutes ago, put me ahead of everyone else right now." *(의사가 5분 전에 보냈는데, 다른 사람 다 제치고 내 것부터 당장 빼줘요.)*
  3. "I'm calling corporate right here in front of the counter until you hand it over." *(약 줄 때까지 바로 여기서 본사 고객센터에 전화해서 신고할 거예요.)*

---

## 3. 일본어 — 일본 특화 10개 (JA)

일본 서비스업에서 사회 문제로 꼽히는 현실 **카스하라(カスハラ, 커스터머 해러스먼트)** 상황 10개입니다. (오토시 거부, 편의점 연령확인 버튼, 열차 지연 택시비 요구, 료칸 오모테나시 강요 등)

| # | 장소 | 핵심 진상 포인트 |
| :-: | :--- | :--- |
| 1 | 居酒屋 (이자카야) | 안 시킨 오토시(기본안주) 자릿세 거부 + 불법 드립 |
| 2 | ラーメン屋 (라멘집) | 식권기 귀찮다고 현금 강요 + 국물 트집/새로 끓여오기 |
| 3 | コンビニ (일본 편의점) | 술/담배 연령 확인 터치 거부 + 본사 클레임 협박 |
| 4 | 回転寿司 (회전초밥) | 메뉴 사진과 네타 크기 비교 + 공짜 요구 |
| 5 | 駅の改札 (전철역 개찰구) | 열차 지연 시 택시비 청구 + 매뉴얼 사과 비난 |
| 6 | 温泉旅館 (온천 료칸) | 저녁 식사 마감 무시 + 여주인(오카미) 호출 |
| 7 | デパート (백화점) | 쇼핑백 유료 불만 + 개별 포장·포장지 무한 재작업 |
| 8 | ファミレス (패밀리레스토랑) | 드링크바 1인만 시키고 나눠 마시기 + 감시 시비 |
| 9 | 家電量販店 (가전양판점) | 인터넷 최저가 동일 적용 + 포인트 추가 적립 강요 |
| 10 | 牛丼屋 (규동집) | 츠유다쿠(국물 많이) / 고기 양 트집 + 반말 갑질 |

#### 1. 이자카야 (居酒屋) · `居酒屋の店員`
- **응대자 첫 대사**: 「いらっしゃいませ！こちらお通しになります。」  
  *(어서 오세요! 기본 안주(오토시) 나왔습니다.)*
- **진상짓 힌트**
  1. 「これ頼んでないんだけど、なんで勝手に出して金取るの？」 *(이거 시키지도 않았는데 왜 멋대로 내놓고 돈을 받아요?)*
  2. 「一口も食べてないんだから、会計から抜いておいてよ。」 *(한 입도 안 먹었으니까 계산할 때 빼놔요.)*
  3. 「客の同意なしで取るの違法じゃないの？店長呼んでよ。」 *(손님 동의 없이 돈 받는 거 불법 아니에요? 점장 불러와요.)*

#### 2. 라멘집 (ラーメン屋) · `ラーメン屋の店員`
- **응대자 첫 대사**: 「申し訳ありません、替え玉は食券機で追加購入をお願いしております。」  
  *(죄송하지만 면 추가(카에다마)는 식권기에서 구매해 주셔야 합니다.)*
- **진상짓 힌트**
  1. 「いちいち買いに行くの面倒くさいな、現金渡すから持ってきてよ。」 *(일일이 뽑으러 가기 귀찮네, 현금 줄 테니까 그냥 가져다줘요.)*
  2. 「ていうかスープぬるいんだけど、作り直してくれない？」 *(그나저나 국물이 미지근한데 새로 끓여다 줄 수 없어요?)*
  3. 「融通きかない店だね、口コミに星1つけておくから。」 *(융통성 없는 가게네, 리뷰에 별점 1점 남겨둘 테니까 그렇게 알아요.)*

#### 3. 일본 편의점 (コンビニ) · `コンビニ店員`
- **응대자 첫 대사**: 「恐れ入りますが、画面の年齢確認ボタンをタッチお願いします。」  
  *(죄송하지만 화면의 연령 확인 버튼을 눌러주시겠어요?)*
- **진상짓 힌트**
  1. 「どう見ても20歳超えてるだろ、なんで俺が押さなきゃいけないんだよ。」 *(어딜 봐서 미성년자야, 왜 내가 그걸 눌러야 돼?)*
  2. 「お前が代わりに押せばいいじゃん、客に手間かけさせるなよ。」 *(네가 대신 누르면 되잖아, 손님을 왜 귀찮게 해.)*
  3. 「態度悪いな、名札の名前覚えたから本部にクレーム入れるぞ。」 *(태도 불량하네, 명찰 이름 외웠으니까 본사에 클레임 넣을 거야.)*

#### 4. 회전초밥집 (回転寿司) · `回転寿司の店員`
- **응대자 첫 대사**: 「お待たせしました、ご注文のマグロでございます。」  
  *(기다리셨습니다, 주문하신 참치 나왔습니다.)*
- **진상짓 힌트**
  1. 「ちょっと、パネルの写真と全然ネタの大きさ違うじゃん。」 *(잠깐, 주문 화면 사진이랑 회 크기가 완전 다르잖아.)*
  2. 「しかもシャリ冷たいんだけど、これタダにしてよ。」 *(게다가 밥도 차가운데 이거 그냥 공짜로 해줘요.)*
  3. 「他の席より明らかに小さいよね？責任者呼んで確認してもらおうか。」 *(다른 자리보다 대놓고 작잖아? 책임자 불러서 확인 좀 해볼까?)*

#### 5. 전철역 개찰구 (駅の改札) · `駅員`
- **응대자 첫 대사**: 「申し訳ございません、ただいまトラブルの影響で運転を見合わせております。」  
  *(죄송합니다, 현재 사고 여파로 열차 운행이 중단되었습니다.)*
- **진상짓 힌트**
  1. 「俺これから大事な商談なんだけど、遅れたらどう責任取ってくれるの？」 *(나 지금 중요한 미팅 가야 되는데 늦으면 어떻게 책임질 거야?)*
  2. 「タクシー代出してよ、そっちのせいで遅れてるんだから当然だろ。」 *(택시비 내놔요, 그쪽 때문에 늦는 건데 당연한 거 아냐?)*
  3. 「マニュアル通りの謝罪はいらないんだよ、今すぐ動かしてよ。」 *(매뉴얼대로 사과하는 건 필요 없고, 지금 당장 출발시켜요.)*

#### 6. 온천 료칸 (温泉旅館) · `旅館の仲居`
- **응대자 첫 대사**: 「恐れ入りますが、ご夕食は19時半が最終スタートとなっております。」  
  *(죄송하지만 저녁 식사는 19시 30분이 마지막 시작 시간입니다.)*
- **진상짓 힌트**
  1. 「旅行でゆっくり来てるのに、なんで店に時間縛られなきゃいけないの？」 *(여행 와서 쉬려고 왔는데 왜 가게에 시간 통제를 받아야 해요?)*
  2. 「21時に部屋まで運んでくれればいいだけでしょ、高い宿泊料払ってるんだから。」 *(밤 9시에 방으로 가져다주면 될 거 아냐, 비싼 숙박비 냈는데.)*
  3. 「おもてなしが売りなんじゃないの？女将さん呼んできてよ。」 *(오모테나시(극진한 대접)가 자랑 아니었어? 여주인(오카미) 불러와요.)*

#### 7. 백화점 선물 코너 (デパート) · `デパートの販売員`
- **응대자 첫 대사**: 「ありがとうございます。お渡し用のお手提げ袋は有料になります。」  
  *(감사합니다. 선물 전달용 쇼핑백은 유료입니다.)*
- **진상짓 힌트**
  1. 「デパートで買い物して袋代取るの？じゃあ1個ずつ全部別々に包装してよ。」 *(백화점에서 쇼핑했는데 봉투 값을 받아요? 그럼 하나씩 전부 개별 포장해줘요.)*
  2. 「あ、やっぱりさっきの包装紙の色気に入らないからやり直して。」 *(아, 역시 아까 그 포장지 색깔 마음에 안 드니까 처음부터 다시 싸줘요.)*
  3. 「これぐらいサービスするのが常識でしょ、店長呼んでよ。」 *(이 정도 서비스하는 게 상식 아냐? 점장 불러와요.)*

#### 8. 패밀리 레스토랑 (ファミレス) · `ファミレスの店員`
- **응대자 첫 대사**: 「恐れ入りますが、ドリンクバーはご利用される人数分のご注文をお願いしております。」  
  *(죄송하지만 드링크바는 이용하시는 인원수대로 주문해 주셔야 합니다.)*
- **진상짓 힌트**
  1. 「友達のコップから一口飲んだだけでしょ、そんな細かいこと言うの？」 *(친구 컵에서 딱 한 모금 마신 건데 그런 걸로 치사하게 따져요?)*
  2. 「水しか飲んでないのに料金取るの？ずっと監視してたの、気持ち悪いな。」 *(물만 마셨는데 돈을 받아요? 계속 감시한 거예요? 기분 나쁘네.)*
  3. 「もういいよ、じゃあ追加払わない代わりに今すぐ帰るから。」 *(됐어요, 추가 요금 안 내는 대신 지금 바로 나갈게요.)*

#### 9. 가전양판점 (家電量販店) · `家電量販店の店員`
- **응대자 첫 대사**: 「こちらの商品はセール価格ですので、これ以上のお値引きは難しいんです。」  
  *(이 상품은 세일가여서 더 이상의 할인은 어렵습니다.)*
- **진상짓 힌트**
  1. 「ネットだともっと安く売ってるよ？同じ値段にして、さらにポイント10%つけて。」 *(인터넷에선 더 싸게 파는데? 똑같은 가격에 포인트 10%까지 적립해줘요.)*
  2. 「わざわざ店舗まで来てやってるんだから、それくらい勉強しなよ。」 *(일부러 매장까지 와서 사주는데 그 정도는 깎아줘야지.)*
  3. 「話のわかる社員に代わってよ、君じゃ話にならないから。」 *(말 통하는 정직원으로 바꿔요, 당신이랑은 말이 안 통하네.)*

#### 10. 규동집 (牛丼屋) · `牛丼屋の店員`
- **응대자 첫 대사**: 「お待たせしました、牛丼並盛りになります。」  
  *(기다리셨습니다, 규동 보통 사이즈 나왔습니다.)*
- **진상짓 힌트**
  1. 「おい、俺つゆだくって言ったのに全然つゆ入ってないじゃん。」 *(야, 내가 국물 많이(츠유다쿠) 달랬는데 국물이 하나도 없잖아.)*
  2. 「しかも肉より玉ねぎの方が多いんだけど、肉だけ増やして持ってきて。」 *(게다가 고기보다 양파가 더 많네, 고기만 더 얹어서 다시 가져와.)*
  3. 「安いからって客なめてるのか？こっちは金払ってんだよ。」 *(싸다고 손님 무시하냐? 나도 돈 내고 먹는 거라고.)*

---

## 4. 스페인어 — 스페인·중남미 특화 10개 (ES)

중남미와 스페인 일상에서 실제로 가장 혈압을 올리는 **진상 손님(Cliente difícil / prepotente)** 상황 10개입니다. (타코집 과카몰리 공짜 요구, 시장 덤(필론) 강요, 닫힌 두 번째 계산대, 테라스 추가요금, 처방전 없는 항생제 요구 등)

| # | 장소 | 핵심 진상 포인트 |
| :-: | :--- | :--- |
| 1 | Taquería (타케리아) | 과카몰리 추가금 거부 + 고기 양 트집 + 포장 살사 공짜 |
| 2 | Mercado / Tianguis (재래시장) | 반값 후려치기 + 무한 시식 + 덤(pilón) 강요 |
| 3 | Bar de tapas / Terraza (테라스 바) | 테라스 추가금 거부 + 4명이 커피 1잔으로 3시간 점거 |
| 4 | Tienda de conveniencia (편의점) | 닫힌 2번 계산대 시비 + 껌 사며 고액권 잔돈 강요 |
| 5 | Panadería (빵집) | 집게 안 쓰고 빵 맨손으로 주무르기 + 방금 나온 빵 강요 |
| 6 | Club de playa (해변 비치바) | 선베드 최소 주문 거부 + 외부 아이스박스 반입 + 컵 요구 |
| 7 | Barbería (바버샵) | 예약 없이 새치기 요구 + 수염/눈썹 공짜 추가 |
| 8 | Farmacia (약국) | 처방전 없이 항생제 몰래 판매 강요 |
| 9 | Autobús / Colectivo (시내버스) | 정류장 아닌 모퉁이 하차 강요 + 아이 무임승차 |
| 10 | Pizzería / Restaurante (레스토랑) | 메뉴에 없는 요리 요구 + 12명 개별결제·쿠폰 중복 + 노팁 |

#### 1. 타케리아 (Taquería) · `Taquero`
- **응대자 첫 대사**: "¡Buenas noches! ¿Con todo sus tacos? El queso y el guacamole van aparte."  
  *(안녕하세요! 타코에 기본 토핑 다 넣어드릴까요? 치즈랑 과카몰리는 추가 요금 있습니다.)*
- **진상짓 힌트**
  1. "¿Cómo que el guacamole aparte? Si en todos lados te lo regalan." *(과카몰리가 왜 추가 요금이에요? 다른 데선 다 공짜로 주잖아요.)*
  2. "Échale más carne, que parecen pura tortilla con cebolla." *(고기 좀 더 얹어줘요, 토르티야에 양파만 가득하네.)*
  3. "Y regálame dos bolsitas de salsa para llevar, no seas tacaño." *(포장용 살사 소스도 두 봉지만 그냥 줘요, 왜 그렇게 짠돌이처럼 굴어.)*

#### 2. 재래시장 (Mercado / Tianguis) · `Vendedor del mercado`
- **응대자 첫 대사**: "Pásele, el kilo de mango está a 50 pesos, ya es precio fijo."  
  *(어서 오세요, 망고 1kg에 50페소 정찰제입니다.)*
- **진상짓 힌트**
  1. "¡Qué caro! Dame el kilo en 20 pesos, si allá atrás lo dan más barato." *(너무 비싸네! 20페소에 줘요, 저 뒤쪽에선 훨씬 싸게 팔던데.)*
  2. "A ver, párteme otro para probar... no, ese está muy verde, dame otro." *(어디 맛 좀 보게 하나 더 잘라줘 봐요... 에이 덜 익었네, 다른 걸로 하나 더 줘봐요.)*
  3. "Ándale, dame el pilón con dos mangos extra o no te compro nada." *(덤(필론)으로 망고 두 개만 더 얹어줘요, 안 주면 그냥 안 살 거야.)*

#### 3. 타파스 바 / 야외 테라스 (Bar de tapas / Terraza) · `Mesero / Camarero`
- **응대자 첫 대사**: "Buenas tardes, les informo que el servicio en terraza tiene un pequeño suplemento."  
  *(안녕하세요, 야외 테라스 좌석은 소정의 추가 요금이 있습니다.)*
- **진상짓 힌트**
  1. "¿Me vas a cobrar por sentarme al sol? Eso es un robo a mano armada." *(햇볕 쬐고 앉아있는 걸로 돈을 받아요? 완전 날강도네.)*
  2. "Solo vamos a pedir un café para cuatro, y nos vamos a quedar tres horas." *(네 명이서 커피 한 잔만 시키고 세 시간 있다 갈 거예요.)*
  3. "Tráeme la hoja de reclamaciones ya mismo, quiero hablar con el encargado." *(당장 민원 장부(불만 신고서) 가져와요, 책임자랑 얘기해야겠어.)*

#### 4. 동네 편의점 (Tienda de conveniencia) · `Cajero`
- **응대자 첫 대사**: "Buenas, la otra caja está cerrada y por ahora solo aceptamos efectivo."  
  *(안녕하세요, 옆 계산대는 닫혀 있고 지금은 현금 결제만 가능합니다.)*
- **진상짓 힌트**
  1. "Siempre tienen la segunda caja cerrada de adorno, ¡ábrela ya!" *(항상 두 번째 계산대는 장식용으로 닫아놓더라, 당장 열어!)*
  2. "Solo traigo un billete grande para este chicle, es tu problema conseguir cambio." *(껌 하나 사는데 큰 지폐밖에 없어, 잔돈 구하는 건 네 일이잖아.)*
  3. "Llevo dos minutos esperando, dame mi recarga gratis por hacerme perder el tiempo." *(2분이나 기다렸는데 시간 낭비시킨 값으로 폰 충전 공짜로 해줘.)*

#### 5. 빵집 (Panadería) · `Panadero`
- **응대자 첫 대사**: "Por favor, use las pinzas para agarrar el pan, no las manos."  
  *(손님, 빵을 집으실 때는 손 말고 집게를 사용해 주세요.)*
- **진상짓 힌트**
  1. "Apenas lo toqué para ver si estaba suavecito, no exageres." *(말랑한지 살짝 만져보기만 한 건데 유난은.)*
  2. "Si no me lo voy a llevar, ¿qué tiene? Nadie se va a dar cuenta." *(안 살 빵이면 좀 어때요? 아무도 모를 텐데.)*
  3. "Sácame uno recién salido del horno, estos de aquí ya tienen cara de ayer." *(방금 오븐에서 나온 걸로 꺼내와요, 여기 있는 건 어제 만든 것처럼 생겼네.)*

#### 6. 해변 비치 바 (Club de playa / Chiringuito) · `Mesero de playa`
- **응대자 첫 대사**: "Hola, para usar estos camastros hay un consumo mínimo por persona."  
  *(안녕하세요, 선베드를 이용하시려면 1인당 최소 주문 금액이 있습니다.)*
- **진상짓 힌트**
  1. "La playa es pública, nadie me puede cobrar por acostarme aquí." *(해변은 공공장소인데 여기 눕는 걸로 누가 돈을 받아요?)*
  2. "Traigo mi propia hielera con cervezas, solo préstame unos vasos con hielo." *(내 아이스박스에 맥주 챙겨 왔으니까 얼음 든 컵만 좀 빌려줘요.)*
  3. "¿Tú sabes quién soy yo? Si me corres, te arruino el negocio en redes." *(내가 누군지 알아요? 여기서 쫓아내면 SNS에 올려서 가게 망하게 할 거야.)*

#### 7. 바버샵 (Barbería) · `Barbero`
- **응대자 첫 대사**: "Qué tal, ahorita estamos trabajando solo con cita previa."  
  *(안녕하세요, 지금은 사전 예약 손님만 받고 있습니다.)*
- **진상짓 힌트**
  1. "Es solo un despunte rápido, te tardas cinco minutos, méteme antes que ese chico." *(끝부분만 살짝 다듬는 거라 5분이면 되는데 저 친구보다 먼저 해줘요.)*
  2. "Y ya que estoy aquí, arréglame la barba y las cejas por el mismo precio." *(이왕 앉은 김에 수염이랑 눈썹 정리도 같은 가격에 그냥 해줘요.)*
  3. "Vengo aquí desde hace meses, deberías darme prioridad sobre los nuevos." *(내가 여기 몇 달째 다니는데 처음 온 사람보다 나를 먼저 해줘야지.)*

#### 8. 약국 (Farmacia) · `Farmacéutico`
- **응대자 첫 대사**: "Lo siento, para venderle ese antibiótico necesito la receta médica."  
  *(죄송하지만 그 항생제는 의사 처방전이 있어야 판매할 수 있습니다.)*
- **진상짓 힌트**
  1. "Ya me lo he tomado mil veces, yo sé perfectamente lo que tengo." *(그거 옛날에 천 번도 넘게 먹어봤어요, 내 몸 상태는 내가 제일 잘 알아.)*
  2. "No voy a pagar consulta solo por un papelito, véndemelo por debajo del agua." *(종이 쪼가리 하나 받으려고 진료비 내기 싫으니까 그냥 몰래 팔아요.)*
  3. "En la farmacia de la esquina nunca me piden nada, qué payasos son aquí." *(모퉁이 약국에선 한 번도 안 물어보던데 여긴 왜 이렇게 깐깐해.)*

#### 9. 시내버스 (Autobús / Colectivo) · `Chofer`
- **응대자 첫 대사**: "El pasaje es exacto y solo puedo bajar pasajeros en la parada oficial."  
  *(요금은 잔돈에 맞춰 주셔야 하고, 지정 정류장에서만 하차 가능합니다.)*
- **진상짓 힌트**
  1. "Bájame aquí en la esquina, no me hagas caminar media cuadra." *(그냥 여기 모퉁이에 세워줘요, 반 블록이나 걸어가게 하지 말고.)*
  2. "No traigo cambio y tampoco voy a pagar por mi hijo, si va sentado en mis piernas." *(잔돈 없고요, 애는 내 무릎에 앉아 갈 건데 왜 요금을 따로 내요?)*
  3. "Para eso pagamos impuestos, ¡abre la puerta ahorita o te reporto!" *(이럴 거면 세금을 왜 내, 당장 문 열어 안 그러면 신고한다!)*

#### 10. 패밀리 레스토랑 / 피자집 (Restaurante / Pizzería) · `Mesero`
- **응대자 첫 대사**: "Buenas noches, ¿ya están listos para ordenar?"  
  *(안녕하세요, 주문할 준비 되셨나요?)*
- **진상짓 힌트**
  1. "Sé que no está en el menú, pero dile al chef que me haga una pasta sin gluten con salsa especial." *(메뉴판에 없는 건 아는데, 셰프한테 글루텐 프리 파스타에 특제 소스 만들어달라 해줘요.)*
  2. "Ah, y somos doce pero queremos cuentas separadas y que nos apliques tres cupones." *(아, 그리고 우리 12명인데 각자 따로 결제하고 쿠폰 세 장 다 중복 적용해줘요.)*
  3. "No le vamos a dejar propina porque tardaste demasiado en traer la carta." *(메뉴판 가져오는 데 너무 오래 걸렸으니까 팁은 한 푼도 못 줘요.)*

---

## 5. 포르투갈어 — 브라질 중심 포르투갈어권 특화 10개 (PT-BR)

브라질 일상에서 흔한 **진상(Cliente folgado / sem noção)**과 **억지 융통성(jeitinho)** 상황 10개입니다. (슈하스카리아 피카냐 독점, 보테코 10%·공연비 거부, 해변 파라솔, 아사이 토핑 무한 요구, 급행 계산대 무시 등)

| # | 장소 | 핵심 진상 포인트 |
| :-: | :--- | :--- |
| 1 | Churrascaria Rodízio (슈하스카리아) | 레어 피카냐만 요구 + 꼬치 통째로 놓기 + 10% 거부 |
| 2 | Boteco / Bar (동네 바) | 라이브 공연비(couvert) & 봉사료 10% 거부 + 소비자법 드립 |
| 3 | Barraca de Praia (해변 파라솔) | 최소 주문 불법 시비 + 외부 아이스박스 + 의자 추가 요구 |
| 4 | Açaiteria (아사이 전문점) | 무료 토핑 3개 제한 무시 + 연유 양 트집 |
| 5 | Padaria (브라질 빵집) | 식은 팡 지 케이주 새로 굽기 강요 + 커피/빵 공짜 리필 |
| 6 | Feira Livre (재래시장 파스텔) | 속 빈 파스텔 트집 + 사탕수수 주스 공짜 + 마감 반값 요구 |
| 7 | Salão de Beleza (네일샵) | 40분 지각해놓고 새치기 + 다 바른 네일 전면 재작업 |
| 8 | Lanchonete / Delivery (배달 가게) | 5분 지연으로 다 먹은 햄버거 전액 환불 + 공짜 세트 협박 |
| 9 | Estacionamento (주차장) | 회차 시간 초과 요금 거부 + 범퍼 흠집 누명 + 변호사 갑질 |
| 10 | Supermercado (마트 급행 계산대) | 15개 제한 무시 + 가격표 트집 + "내가 네 월급 준다" |

#### 1. 슈하스카리아 (Churrascaria Rodízio) · `Passador / Garçom`
- **응대자 첫 대사**: "Boa noite! O rodízio está saindo, aceita uma costela ou fraldinha?"  
  *(안녕하세요! 슈하스코 나왔습니다, 갈비나 프라우지냐 드릴까요?)*
- **진상짓 힌트**
  1. "Não quero essas carnes baratas não, só passa aqui quando tiver picanha mal passada." *(그런 싼 고기 말고 레어 피카냐 나올 때만 여기로 와요.)*
  2. "Paguei caro nesse rodízio, deixa o espeto inteiro aqui na mesa." *(비싼 돈 내고 왔는데 고기 꼬치 통째로 여기 테이블에 두고 가요.)*
  3. "E já aviso que não vou pagar os 10% porque a carne tá demorando demais." *(고기 너무 늦게 나오니까 봉사료 10%는 절대 안 낼 거라고 미리 말해둬요.)*

#### 2. 동네 바 (Boteco / Bar) · `Garçom`
- **응대자 첫 대사**: "Aqui está a conta, senhor. Já está incluso o couvert artístico e os 10%."  
  *(계산서 나왔습니다. 라이브 음악비(쿠베르)랑 봉사료 10% 포함되어 있습니다.)*
- **진상짓 힌트**
  1. "Couvert artístico? Eu nem pedi pro cara ficar cantando ali no canto, tira isso!" *(공연비요? 저 구석에서 노래 불러달라고 내가 시킨 적도 없는데 당장 빼요!)*
  2. "A cerveja nem tava estupidamente gelada, não vou pagar 10% nenhum." *(맥주도 제대로 안 시원했는데 무슨 10%를 내요, 못 냅니다.)*
  3. "Eu conheço o Código de Defesa do Consumidor, chama o gerente agora!" *(나 소비자보호법 다 알고 있거든? 당장 매니저 불러와요!)*

#### 3. 해변 파라솔 (Barraca de Praia) · `Garçom de praia`
- **응대자 첫 대사**: "E aí, chefia! A cadeira e o guarda-sol ficam grátis se tiver consumação mínima."  
  *(안녕하세요 사장님! 최소 주문 금액 채우시면 의자랑 파라솔 무료입니다.)*
- **진상짓 힌트**
  1. "Consumação mínima é ilegal, meu filho! Vou ficar aqui e só pedir uma água." *(최소 주문 강요 불법인 거 몰라요? 여기 앉아서 물 한 병만 시킬 거예요.)*
  2. "A gente trouxe nosso próprio isopor com cerveja, não precisa ficar de cara feia." *(우리 아이스박스에 맥주 다 챙겨 왔으니까 인상 쓰지 마요.)*
  3. "Traz mais quatro cadeiras aí, meus amigos estão chegando e não vão pedir nada." *(친구들 더 오는데 아무것도 안 시킬 거니까 의자 네 개만 더 가져다줘요.)*

#### 4. 아사이 전문점 (Açaiteria) · `Atendente`
- **응대자 첫 대사**: "Oi! Esse copo de 500ml dá direito a três acompanhamentos grátis."  
  *(안녕하세요! 500ml 컵은 무료 토핑 3가지까지 선택 가능합니다.)*
- **진상짓 힌트**
  1. "Só três? Coloca leite em pó, creme de avelã, paçoca, morango e leite condensado, dá um jeitinho aí." *(겨우 세 개요? 분유, 헤이즐넛 크림, 파소카, 딸기, 연유 다 넣어줘요, 좀 융통성 있게 해줘요.)*
  2. "Nossa, que miséria de leite condensado, enche isso aí direito!" *(와 연유 뿌리는 거 진짜 쪼잔하네, 제대로 듬뿍 채워줘요!)*
  3. "Na açaiteria da outra esquina eles deixam montar à vontade pelo mesmo preço." *(저쪽 모퉁이 아사이 집은 똑같은 가격에 마음대로 퍼 담게 해주던데요?)*

#### 5. 브라질 동네 빵집 (Padaria) · `Balconista`
- **응대자 첫 대사**: "Bom dia! Vai querer o pão na chapa com manteiga e um pingado?"  
  *(좋은 아침입니다! 버터 바른 구운 빵이랑 핑가두(밀크커피) 드릴까요?)*
- **진상짓 힌트**
  1. "Esse pão de queijo tá frio, tira uma fornada nova agora só pra mim." *(이 팡 지 케이주 식었잖아요, 나 먹게 지금 당장 새로 한 판 구워내요.)*
  2. "O café tá muito fraco e o pão tá queimado, faz outro sem me cobrar." *(커피는 너무 밍밍하고 빵은 탔잖아요, 돈 받지 말고 새로 만들어줘요.)*
  3. "Todo dia eu gasto aqui e vocês ainda regulam a manteiga, que absurdo." *(내가 매일 여기 와서 돈 쓰는데 버터까지 아끼고 진짜 어이없네.)*

#### 6. 재래시장 파스텔 가판대 (Feira Livre) · `Feirante`
- **응대자 첫 대사**: "Saindo o pastel de carne com queijo! Vai querer caldo de cana também?"  
  *(고기 치즈 파스텔 나왔습니다! 사탕수수 주스도 같이 드릴까요?)*
- **진상짓 힌트**
  1. "Isso aqui é pastel de vento, né? Cadê o recheio que eu não tô vendo?" *(이거 속 빈 공기 파스텔이죠? 속이 어디 있길래 안 보여요?)*
  2. "Manda um caldo de cana grande de brinde, já que o pastel veio murcho." *(파스텔이 눅눅하게 나왔으니까 사탕수수 주스 큰 걸로 하나 서비스로 줘요.)*
  3. "Faz por metade do preço porque já tá na hora da xepa mesmo." *(어차피 마감 떨이(셰파) 시간 다 됐는데 그냥 반값에 줘요.)*

#### 7. 네일샵 / 뷰티 살롱 (Salão de Beleza) · `Manicure`
- **응대자 첫 대사**: "Oi querida, você atrasou 40 minutos e já tenho outra cliente agendada logo depois."  
  *(고객님, 40분 늦으셨는데 바로 뒤에 다음 예약 손님이 있어요.)*
- **진상짓 힌트**
  1. "Atraso de 40 minutos não é nada, você dá um jeito de me atender correndo aí." *(40분 늦은 게 뭐 대수라고, 알아서 빨리 내 것부터 해줘요.)*
  2. "Ah, não gostei dessa cor de esmalte depois que pintou tudo, tira e faz francesinha." *(아, 다 바르고 나니까 색깔 별로네, 다 지우고 프렌치 네일로 다시 해줘요.)*
  3. "Se não ficar perfeito não vou pagar, e ainda vou falar mal do salão pras minhas amigas." *(완벽하게 안 나오면 돈 안 낼 거고, 친구들한테 여기 가지 말라고 다 소문낼 거예요.)*

#### 8. 배달 음식점 (Lanchonete / Delivery) · `Atendente`
- **응대자 첫 대사**: "Olá, vimos sua reclamação no aplicativo. O pedido chegou certinho no prazo?"  
  *(안녕하세요, 앱에 남기신 문의 보고 연락드렸습니다. 주문하신 음식 제시간에 잘 받으셨나요?)*
- **진상짓 힌트**
  1. "Demorou 5 minutos a mais e a batata chegou morna, quero reembolso total." *(5분이나 늦게 오고 감자튀김도 미지근해요, 전액 환불해줘요.)*
  2. "Eu já comi o hambúrguer inteiro porque tava com fome, mas isso não muda nada." *(배고파서 햄버거는 다 먹긴 했는데 그래도 기분 상한 건 똑같잖아요.)*
  3. "Ou vocês mandam outro combo grátis agora, ou eu boto uma estrela e exponho vocês na internet." *(지금 공짜 세트 하나 더 보내주든가, 아니면 별점 1점 주고 인터넷에 다 까발릴 거예요.)*

#### 9. 주차장 / 발렛 (Estacionamento) · `Atendente`
- **응대자 첫 대사**: "Boa noite! Passou 12 minutos da tolerância, então já fechou a primeira hora."  
  *(안녕하세요! 무료 회차 시간 12분 지나셔서 기본 1시간 요금이 부과됩니다.)*
- **진상짓 힌트**
  1. "Doze minutos? Eu só entrei no shopping pra ir no banheiro, não vou pagar isso nunca." *(겨우 12분? 화장실만 갔다 왔는데 이걸 왜 내요, 절대 못 냅니다.)*
  2. "E olha esse risco aqui no meu para-choque, não tinha antes! Vocês vão pagar." *(어, 여기 범퍼에 긁힌 자국 원래 없던 건데! 당신들이 물어내요.)*
  3. "Abre essa cancela logo, você sabe com quem tá falando? Sou advogado!" *(당장 차단기 올려요, 내가 누군지 알아요? 나 변호사야!)*

#### 10. 마트 급행 계산대 (Supermercado / Caixa Rápido) · `Operador de caixa`
- **응대자 첫 대사**: "Senhor, esse aqui é o caixa rápido para até 15 volumes e seu carrinho está cheio."  
  *(손님, 여기는 15개 이하 급행 계산대인데 카트가 가득 차셨어요.)*
- **진상짓 힌트**
  1. "O caixa normal tá com fila enorme, passa logo isso aí e para de frescura." *(일반 계산대 줄 엄청 길잖아, 유난 떨지 말고 그냥 빨리 찍어줘요.)*
  2. "Espera aí, na prateleira tava marcando mais barato, quero levar pelo preço errado." *(잠깐, 진열대엔 더 싸게 적혀 있던데 그 가격으로 줘요.)*
  3. "Eu que pago seu salário, viu? Passa minhas compras antes que eu faça um escândalo." *(내가 당신 월급 주는 사람인 거 알죠? 여기서 난리 피우기 전에 빨리 계산해줘요.)*
