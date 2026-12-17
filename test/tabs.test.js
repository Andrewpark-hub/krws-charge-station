import test from 'node:test';
import assert from 'node:assert/strict';
import { arrowTabs } from '../public/api.js';

// 브라우저 없이 돌리려고 탭과 탭 줄, 문서를 흉내 낸다
function fakeTab(selected) {
  return {
    role: 'tab', selected: selected ? 'true' : 'false', tabIndex: 0, clicks: 0,
    getAttribute(name) { return name === 'aria-selected' ? this.selected : null; },
    focus() { document.activeElement = this; },
    // 실제 화면처럼 눌린 탭만 선택되고, 그다음 줄의 click 처리가 돈다
    click() { this.clicks++; for (const tab of this.siblings) tab.selected = 'false'; this.selected = 'true'; handlers.click?.(); },
  };
}

let handlers = {};
function setup(selectedAt = 0) {
  const tabs = [fakeTab(false), fakeTab(false), fakeTab(false)];
  for (const tab of tabs) tab.siblings = tabs;
  tabs[selectedAt].selected = 'true';
  handlers = {};
  globalThis.document = { activeElement: tabs[0] };
  const list = {
    querySelectorAll: () => tabs,
    addEventListener: (type, fn) => { handlers[type] = fn; },
  };
  arrowTabs(list);
  const press = key => { let prevented = false; handlers.keydown({ key, preventDefault: () => { prevented = true; } }); return prevented; };
  return { tabs, press, focusOn: i => { document.activeElement = tabs[i]; } };
}

test('처음 열 때 선택된 탭만 Tab 키로 들어가게 tabindex 를 맞춘다', () => {
  const { tabs } = setup(1);
  assert.deepEqual(tabs.map(tab => tab.tabIndex), [-1, 0, -1]);
});

test('오른쪽, 왼쪽 화살표로 옮기고 끝에서는 반대쪽으로 돈다', () => {
  const { tabs, press, focusOn } = setup(0);
  focusOn(0);
  assert.equal(press('ArrowRight'), true);
  assert.equal(document.activeElement, tabs[1]);
  assert.equal(tabs[1].clicks, 1);
  press('ArrowRight');
  press('ArrowRight');
  assert.equal(document.activeElement, tabs[0]);
  press('ArrowLeft');
  assert.equal(document.activeElement, tabs[2]);
});

test('Home 은 첫 탭, End 는 끝 탭으로 간다. 다른 키는 무시한다', () => {
  const { tabs, press, focusOn } = setup(0);
  focusOn(1);
  assert.equal(press('End'), true);
  assert.equal(document.activeElement, tabs[2]);
  press('Home');
  assert.equal(document.activeElement, tabs[0]);
  assert.equal(press('a'), false);
  assert.equal(document.activeElement, tabs[0]);
});

test('탭을 누르면 선택이 바뀌고 tabindex 도 따라 바뀐다', () => {
  const { tabs, press, focusOn } = setup(0);
  focusOn(0);
  press('End');
  assert.deepEqual(tabs.map(tab => tab.tabIndex), [-1, -1, 0]);
});
