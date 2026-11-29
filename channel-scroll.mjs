// The MSX interaction protocol exposes focus changes, but no remote keyup.
function accelerateScroll(appOrigin) {
  var previous = null;
  var pending = null;
  var expected = null;
  var serial = 0;
  var repeatWindow = 480;
  var repeatSteps = 3;
  var maxJump = 8; // Twice the previous four-row acceleration cap.

  function send(action, data) {
    parent.postMessage({type: 'interactionPlugin', sender: 'plugin', target: 'app', action: action, data: data}, appOrigin);
  }

  function onFocus(focus) {
    if (!focus || typeof focus.list !== 'string' || !Number.isInteger(focus.index) ||
        !Number.isInteger(focus.count) || focus.index < 0 || focus.index >= focus.count) return;
    var now = Date.now();
    if (previous && previous.list === focus.list && previous.index === focus.index) return;
    pending = null;
    var step = previous && previous.list === focus.list && now - previous.time <= repeatWindow
      ? focus.index - previous.index : 0;
    var direction = Math.abs(step) === 1 ? step : 0;
    var steps = direction && previous && direction === previous.direction ? previous.steps + 1 : direction ? 1 : 0;
    if (expected && expected.list === focus.list && expected.target === focus.index) {
      direction = expected.direction;
      steps = expected.steps;
      expected = null;
      previous = {list: focus.list, index: focus.index, time: now, direction: direction, steps: steps};
      return;
    }
    expected = null;
    previous = {list: focus.list, index: focus.index, time: now, direction: direction, steps: steps};
    if (steps < repeatSteps) return;
    // Ramp up with successive native focus events rather than starting at full speed.
    var jump = Math.min(maxJump, 2 * (steps - repeatSteps + 1));
    var target = Math.max(0, Math.min(focus.count - 1, focus.index + direction * jump));
    if (target === focus.index) return;
    pending = {serial: ++serial, list: focus.list, index: focus.index, direction: direction, steps: steps, target: target, time: now};
    send('interaction:commit:info:content', {scroll: pending.serial});
  }

  addEventListener('message', function (event) {
    if (event.source !== parent || event.origin !== appOrigin) return;
    var message = event.data;
    if (!message || message.type !== 'interactionPlugin' || message.sender !== 'app') return;
    var payload = message.data;
    if (!payload) return;
    if (payload.event === 'custom:heysmart-channel-focus') {
      onFocus(payload.data);
      return;
    }
    if (!pending || !payload.info || !payload.info.content || !payload.data || payload.data.scroll !== pending.serial) return;
    var move = pending;
    pending = null;
    var state = payload.info.content.state;
    if (Date.now() - move.time > repeatWindow || !state || !state.contentVisible || state.panelVisible ||
        state.contentFlag !== move.list || state.contentFocus !== 'channel-' + move.index) return;
    expected = move;
    send('focus:channel-' + move.target);
  });
  send('interaction:init');
}

export function channelScrollPlugin(origin) {
  const script = '(' + accelerateScroll.toString() + ')(' + JSON.stringify(origin) + ');';
  return {script, html: '<!doctype html><meta charset="utf-8"><title>HeySmart TV</title><script>' + script + '</script>'};
}
