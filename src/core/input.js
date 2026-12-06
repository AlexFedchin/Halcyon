// Keyboard + mouse with pointer lock. `pressed(code)` is true for one frame after a key goes down.
export class Input {
  constructor(el) {
    this.el = el;
    this.keys = new Set();
    this.down = new Set();
    this.mouse = { dx: 0, dy: 0, left: false, right: false };
    this.locked = false;
    this.enabled = true;
    this.onLockChange = null;
    addEventListener('keydown', (e) => {
      if (e.repeat) return;
      if (e.target instanceof HTMLElement && e.target.matches('input, textarea')) return;   // typing in a text field
      if (['Tab', 'F8', 'Space'].includes(e.code)) e.preventDefault();
      this.keys.add(e.code);
      this.down.add(e.code);
    });
    addEventListener('keyup', (e) => this.keys.delete(e.code));
    addEventListener('blur', () => this.keys.clear());
    addEventListener('mousemove', (e) => {
      if (!this.locked) return;
      // guard against the occasional huge jump some drivers report after lock
      if (Math.abs(e.movementX) > 400 || Math.abs(e.movementY) > 400) return;
      this.mouse.dx += e.movementX;
      this.mouse.dy += e.movementY;
    });
    addEventListener('mousedown', (e) => { if (e.button === 0) this.mouse.left = true; if (e.button === 2) this.mouse.right = true; });
    addEventListener('mouseup', (e) => { if (e.button === 0) this.mouse.left = false; if (e.button === 2) this.mouse.right = false; });
    addEventListener('contextmenu', (e) => e.preventDefault());
    document.addEventListener('pointerlockchange', () => {
      this.locked = document.pointerLockElement === this.el;
      this.onLockChange?.(this.locked);
    });
  }
  lock() { if (!this.locked) this.el.requestPointerLock?.()?.catch?.(() => {}); }
  unlock() { if (document.pointerLockElement) document.exitPointerLock(); }
  held(code) { return this.enabled && this.keys.has(code); }
  pressed(code) { return this.down.has(code); }
  consumeMouse() { const d = { x: this.mouse.dx, y: this.mouse.dy }; this.mouse.dx = this.mouse.dy = 0; return d; }
  endFrame() { this.down.clear(); }
}
