import assert from 'node:assert/strict';
import {test} from 'node:test';
import {runInNewContext} from 'node:vm';
import {channelScrollPlugin} from './channel-scroll.mjs';

test('channel scroll accelerates consecutive focus moves within the active list', () => {
  const origin = 'https://msx.benzac.de';
  const {script} = channelScrollPlugin(origin);
  const sent = [];
  let receive;
  let now = 0;
  const parent = {postMessage(message, target) {
    assert.equal(target, origin);
    sent.push(message);
  }};
  runInNewContext(script, {
    parent, Date: {now: () => now},
    addEventListener(name, listener) {
      assert.equal(name, 'message');
      receive = listener;
    }
  });
  assert.equal(sent.pop().action, 'interaction:init');
  const message = (payload, sourceOrigin = origin) => receive({
    source: parent, origin: sourceOrigin,
    data: {type: 'interactionPlugin', sender: 'app', data: payload}
  });
  const focus = (index, elapsed, sourceOrigin = origin) => {
    now += elapsed;
    message({event: 'custom:heysmart-channel-focus', data: {list: 'list-1', index, count: 20}}, sourceOrigin);
  };
  const respond = (index, list = 'list-1') => {
    const request = sent.pop();
    assert.equal(request.action, 'interaction:commit:info:content');
    message({info: {content: {state: {contentVisible: true, contentFlag: list, contentFocus: 'channel-' + index}}}, data: request.data});
  };
  focus(0, 0);
  focus(1, 600);
  focus(2, 600);
  assert.equal(sent.length, 0);
  focus(3, 320);
  focus(4, 320);
  focus(5, 320);
  respond(5, 'other-list');
  assert.equal(sent.length, 0);
  focus(6, 320);
  respond(6);
  assert.equal(sent.pop().action, 'focus:channel-10');
  focus(10, 25);
  assert.equal(sent.length, 0);
  focus(11, 320);
  respond(11);
  assert.equal(sent.pop().action, 'focus:channel-17');
  focus(17, 25);
  focus(18, 320);
  respond(18);
  assert.equal(sent.pop().action, 'focus:channel-19');
  focus(19, 25);
  focus(18, 600);
  focus(17, 320);
  focus(16, 320);
  focus(15, 320);
  respond(15);
  assert.equal(sent.pop().action, 'focus:channel-13');
  focus(13, 25);
  focus(12, 320);
  respond(12);
  assert.equal(sent.pop().action, 'focus:channel-8');
  focus(8, 25);
  focus(7, 320);
  respond(7);
  assert.equal(sent.pop().action, 'focus:channel-1');
  focus(1, 25);
  focus(0, 320);
  assert.equal(sent.length, 0);
  focus(1, 600, 'https://other.example');
  focus(2, 320);
  assert.equal(sent.length, 0);
});
