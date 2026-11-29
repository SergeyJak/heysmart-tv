// Fractional row position: no page changes, no skipped DOM blocks.
export function createScroll(count, visible) {
  var position = 0, target = 0, selected = 0, direction = 0, start = 0, last = 0;
  var max = Math.max(0, count - 1);
  var clamp = function(n) { return Math.max(0, Math.min(max, n)); };
  function down(dir, now) {
    if (dir !== 1 && dir !== -1 || direction === dir) return;
    direction = dir; start = last = now;
    selected = clamp(selected + dir); target = selected;
  }
  function up(dir) {
    if (dir && direction !== dir) return;
    direction = 0; selected = clamp(Math.round(target)); target = selected;
  }
  function frame(now) {
    var dt = Math.max(0, Math.min(50, now - last));
    last = now;
    if (direction && now - start >= 240) {
      // Start at 6 rows/s and ramp continuously to 16 rows/s.
      var speed = 6 + 10 * Math.min(1, (now - start - 240) / 1000);
      target = clamp(target + direction * speed * dt / 1000);
      selected = clamp(Math.round(target));
    }
    position += (target - position) * (1 - Math.exp(-dt / 45));
    if (Math.abs(target - position) < 0.005) position = target;
    var offset = Math.max(0, Math.min(Math.max(0, count - visible), position - Math.floor(visible / 2)));
    return {selected: selected, position: position, offset: offset, moving: direction !== 0 || position !== target};
  }
  function jump(index) {
    direction = 0; selected = target = position = clamp(index);
  }
  return {down:down, up:up, frame:frame, jump:jump};
}

export function webTvScript() {
  return '(' + createScroll.toString() + ');'; // scroll engine is embedded by webTvClientScript
}
