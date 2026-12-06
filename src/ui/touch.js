/**
 * Touch controls for phones and tablets.
 *
 *   left half    floating joystick (appears under the thumb); push it to the
 *                rim to sprint
 *   right half   drag anywhere to look
 *   buttons      FIRE (drag on it to keep aiming while firing), AIM toggle,
 *                JUMP, CROUCH (slide when sprinting), RELOAD, GRENADE, SWAP,
 *                SCORES (hold), PAUSE
 *
 * Everything goes through the same Input object the keyboard and gamepad use
 * (virtual key codes, a virtual stick and look deltas), so no gameplay code
 * knows the difference.
 */

const CSS = `
.owt{position:fixed;inset:0;z-index:30;pointer-events:none;touch-action:none;user-select:none;-webkit-user-select:none}
.owt .zone{position:absolute;top:0;bottom:0;pointer-events:auto}
.owt .zl{left:0;width:45%}.owt .zr{right:0;width:55%}
.owt .stick{position:absolute;width:120px;height:120px;margin:-60px 0 0 -60px;border-radius:50%;border:2px solid #ffffff55;
  background:#00000033;display:none;pointer-events:none}
.owt .stick i{position:absolute;left:50%;top:50%;width:52px;height:52px;margin:-26px 0 0 -26px;border-radius:50%;background:#ffffffaa}
.owt .btn{position:absolute;pointer-events:auto;border-radius:50%;background:#00000055;border:2px solid #ffffff66;color:#fff;
  display:flex;align-items:center;justify-content:center;font:700 11px/1 "Barlow","Arial Narrow",sans-serif;letter-spacing:.12em;
  -webkit-tap-highlight-color:transparent}
.owt .btn.on{background:#e0a64099;border-color:#ffcf5a}
.owt .fire{width:96px;height:96px;right:max(24px,env(safe-area-inset-right));bottom:120px;background:#b5322888;font-size:13px}
.owt .aim{width:64px;height:64px;right:140px;bottom:180px}
.owt .jump{width:62px;height:62px;right:max(36px,env(safe-area-inset-right));bottom:30px}
.owt .crouch{width:62px;height:62px;right:118px;bottom:42px}
.owt .reload{width:54px;height:54px;right:200px;bottom:90px}
.owt .nade{width:50px;height:50px;right:140px;bottom:262px}
.owt .swap{width:50px;height:50px;right:30px;bottom:236px}
.owt .scores{width:48px;height:34px;border-radius:6px;left:50%;margin-left:-60px;top:max(10px,env(safe-area-inset-top))}
.owt .pause{width:48px;height:34px;border-radius:6px;left:50%;margin-left:12px;top:max(10px,env(safe-area-inset-top))}
`;

export function isTouchDevice() {
  const q = new URLSearchParams(location.search).get('touch');
  if (q === '1') return true;
  if (q === '0') return false;
  return matchMedia?.('(pointer: coarse)').matches || navigator.maxTouchPoints > 1;
}

export class TouchControls {
  constructor(engine) {
    this.engine = engine;
    this.input = engine.input;
    const s = document.createElement('style');
    s.textContent = CSS;
    document.head.appendChild(s);
    const root = (this.root = document.createElement('div'));
    root.className = 'owt';
    root.innerHTML = `
      <div class="zone zl"></div><div class="zone zr"></div>
      <div class="stick"><i></i></div>
      <div class="btn fire">FIRE</div><div class="btn aim">AIM</div><div class="btn jump">JUMP</div>
      <div class="btn crouch">CROUCH</div><div class="btn reload">RELOAD</div><div class="btn nade">NADE</div>
      <div class="btn swap">SWAP</div><div class="btn scores">TAB</div><div class="btn pause">II</div>`;
    document.body.appendChild(root);
    this.stickEl = root.querySelector('.stick');
    this.knob = root.querySelector('.stick i');
    this.moveId = null;
    this.lookIds = new Map(); // touch id -> last {x,y}
    this.aimOn = false;
    this.lookScale = 1.5;

    const zl = root.querySelector('.zl');
    const zr = root.querySelector('.zr');
    const opts = { passive: false };

    // ---- left: floating joystick ----
    zl.addEventListener('touchstart', (e) => {
      e.preventDefault();
      if (this.moveId !== null) return;
      const t = e.changedTouches[0];
      this.moveId = t.identifier;
      this.origin = { x: t.clientX, y: t.clientY };
      this.stickEl.style.display = 'block';
      this.stickEl.style.left = `${t.clientX}px`;
      this.stickEl.style.top = `${t.clientY}px`;
      this._stick(t);
    }, opts);
    const moveEnd = (e) => {
      for (const t of e.changedTouches) {
        if (t.identifier === this.moveId) {
          this.moveId = null;
          this.stickEl.style.display = 'none';
          this.input.setTouchStick(null);
        }
      }
    };
    zl.addEventListener('touchmove', (e) => {
      e.preventDefault();
      for (const t of e.changedTouches) if (t.identifier === this.moveId) this._stick(t);
    }, opts);
    zl.addEventListener('touchend', moveEnd);
    zl.addEventListener('touchcancel', moveEnd);

    // ---- right: drag to look ----
    const lookStart = (e) => {
      e.preventDefault();
      for (const t of e.changedTouches) this.lookIds.set(t.identifier, { x: t.clientX, y: t.clientY });
    };
    const lookMove = (e) => {
      e.preventDefault();
      for (const t of e.changedTouches) {
        const last = this.lookIds.get(t.identifier);
        if (!last) continue;
        this.input.addLook((t.clientX - last.x) * this.lookScale, (t.clientY - last.y) * this.lookScale);
        last.x = t.clientX;
        last.y = t.clientY;
      }
    };
    const lookEnd = (e) => {
      for (const t of e.changedTouches) this.lookIds.delete(t.identifier);
    };
    zr.addEventListener('touchstart', lookStart, opts);
    zr.addEventListener('touchmove', lookMove, opts);
    zr.addEventListener('touchend', lookEnd);
    zr.addEventListener('touchcancel', lookEnd);

    // ---- buttons ----
    const hold = (sel, code, alsoLook = false) => {
      const b = root.querySelector(sel);
      b.addEventListener('touchstart', (e) => {
        e.preventDefault();
        b.classList.add('on');
        this.input.virtualDown(code);
        if (alsoLook) lookStart(e);
      }, opts);
      if (alsoLook) b.addEventListener('touchmove', lookMove, opts);
      const up = (e) => {
        b.classList.remove('on');
        this.input.virtualUp(code);
        if (alsoLook) lookEnd(e);
      };
      b.addEventListener('touchend', up);
      b.addEventListener('touchcancel', up);
    };
    const tap = (sel, fn) => {
      const b = root.querySelector(sel);
      b.addEventListener('touchstart', (e) => {
        e.preventDefault();
        b.classList.add('on');
        fn(b);
      }, opts);
      const up = () => b.classList.remove('on');
      b.addEventListener('touchend', up);
      b.addEventListener('touchcancel', up);
    };
    const press = (code) => {
      this.input.virtualDown(code);
      setTimeout(() => this.input.virtualUp(code), 80);
    };
    hold('.fire', 'Mouse0', true);
    hold('.scores', 'Tab');
    tap('.jump', () => press('Space'));
    tap('.crouch', () => press('KeyC'));
    tap('.reload', () => press('KeyR'));
    tap('.nade', () => press('KeyG'));
    tap('.swap', () => {
      this.input._pendingWheel = (this.input._pendingWheel ?? 0) + 1;
    });
    tap('.pause', () => press('Escape'));
    tap('.aim', (b) => {
      this.aimOn = !this.aimOn;
      b.classList.toggle('on', this.aimOn);
      if (this.aimOn) this.input.virtualDown('Mouse2');
      else this.input.virtualUp('Mouse2');
    });
  }

  _stick(t) {
    const R = 52;
    let dx = t.clientX - this.origin.x;
    let dy = t.clientY - this.origin.y;
    const l = Math.hypot(dx, dy);
    if (l > R) {
      dx *= R / l;
      dy *= R / l;
    }
    this.knob.style.transform = `translate(${dx}px,${dy}px)`;
    // stick y is "down positive" like a gamepad; pushing past the rim sprints
    const push = Math.min(1, l / R);
    this.input.setTouchStick((dx / R) * (push > 0.98 ? 1 : 0.999), (dy / R) * (push > 0.98 ? 1 : 0.95));
  }

  dispose() {
    this.root.remove();
  }
}
