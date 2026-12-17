// 탭 키보드 조작. 화살표 좌우, Home, End 로 탭을 옮기고, 탭 줄은 하나만 Tab 키로 들어간다(roving tabindex).
// 선택된 탭(aria-selected=true)만 tabindex 0 이고 나머지는 -1 이다. 선택이 바뀌면 자동으로 다시 맞춘다.
export function tabKeys(list) {
  const tabs = () => [...list.querySelectorAll('[role=tab]')];
  const sync = () => {
    for (const tab of tabs()) tab.tabIndex = tab.getAttribute('aria-selected') === 'true' ? 0 : -1;
  };
  // 선택이 코드에서 바뀌어도(aria-selected 가 바뀌어도) tabindex 를 맞춘다
  new MutationObserver(sync).observe(list, { attributes: true, attributeFilter: ['aria-selected'], subtree: true });
  sync();

  list.addEventListener('keydown', event => {
    const all = tabs();
    const index = all.indexOf(document.activeElement);
    if (index < 0) return;
    const move = { ArrowRight: index + 1, ArrowLeft: index - 1, Home: 0, End: all.length - 1 }[event.key];
    if (move === undefined) return;
    event.preventDefault();
    // 맨 끝에서 넘어가면 반대쪽 끝으로 돈다
    const next = all[(move + all.length) % all.length];
    next.focus();
    next.click(); // 포커스만 옮기면 내용이 안 바뀌므로 눌린 것처럼 탭을 연다
  });
}
