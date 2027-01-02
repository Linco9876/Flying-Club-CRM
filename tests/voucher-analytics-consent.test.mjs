import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import {runInNewContext} from 'node:vm';

const code = readFileSync(new URL('../public/club-analytics.js', import.meta.url), 'utf8');
const site = 'https://www.bendigoflyingclub.com.au';
const item = {id:'voucher-00000000-0000-4000-8000-000000000001', cents:21500, category:'voucher'};

function checkout() {
  const events = {};
  const messages = [];
  const window = {addEventListener(name, fn) { events[name] = fn; }};
  const location = {origin:'https://portal.bendigoflyingclub.com.au', pathname:'/trial-flight-gift-vouchers'};
  const source = {postMessage(data, origin) { assert.equal(origin, site); messages.push(data); }};
  let frames = 0;
  const document = {
    cookie:'',
    createElement(tag) {
      return {tag, contentWindow:source, remove(){}, setAttribute(){}, addEventListener:window.addEventListener};
    },
    body:{append(el) { if (el.tag === 'iframe') frames++; }},
  };
  runInNewContext(code,{window,top:window,location,document,navigator:{},MutationObserver:class {observe(){}}});
  events['bfc:purchase']({detail:{...item,code:'excluded'}});
  assert.equal(frames,0);
  assert.equal(messages.length,0);
  return {
    location, events, messages,
    choose(value) { events.click({target:{value}}); },
    ready() { events.message({origin:site,source,data:'bfc-ready'}); },
  };
}

test('a confirmed sale waits for opt-in and goes to the frame once', () => {
  const t = checkout();
  t.choose('yes');
  t.ready();
  t.events.focus();
  t.ready();
  assert.deepEqual(t.messages.map(m => m.event), ['page_view','purchase']);
  assert.deepEqual(JSON.parse(JSON.stringify(t.messages[1].purchase)),item);
});

test('declining or leaving the shop drops the pending sale', () => {
  for (const decline of [true,false]) {
    const t = checkout();
    if (decline) t.choose('no');
    else {
      const path = t.location.pathname;
      t.location.pathname = '/admin';
      t.events.popstate();
      t.location.pathname = path;
    }
    t.choose('yes');
    t.ready();
    assert.deepEqual(t.messages.map(m => m.event), ['page_view']);
  }
});
