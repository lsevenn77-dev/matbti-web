const qs = new URLSearchParams(location.search);
const code = qs.get('signup_check') ?? qs.get('adult_check');
const note = {
  mismatch: '프로필 생년월일과 인증 정보가 달라. 창을 닫고 나솔너솔 설정에서 생년월일을 확인해 줘.',
  age: '만 19세 이상만 이 기능을 이용할 수 있어.',
  linked: '이미 다른 계정에 연결된 인증이야. 고객센터로 문의해 줘.',
  retry: '인증이 완료되지 않았어. 이 창을 닫고 다시 시도해 줘.',
};
if (note[code]) document.querySelector('#result').textContent = note[code];
if (code === 'ok') window.close();
