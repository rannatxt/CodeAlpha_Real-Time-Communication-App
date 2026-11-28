// Collaborative whiteboard. Coordinates are normalised (0..1) so every screen size matches.
export class Whiteboard {
  constructor(canvas, onChunk) {
    this.c = canvas; this.ctx = canvas.getContext('2d');
    this.onChunk = onChunk; // called with an array of drawing ops (to be encrypted + sent)
    this.tool = 'pen'; this.color = '#111111'; this.size = 4;
    this.drawing = false; this.last = null; this.queue = [];
    this.clear(false);
    canvas.addEventListener('pointerdown', (e) => this.down(e));
    canvas.addEventListener('pointermove', (e) => this.move(e));
    window.addEventListener('pointerup', () => { this.drawing = false; this.last = null; this.flush(); });
    setInterval(() => this.flush(), 60);
  }
  pos(e) {
    const r = this.c.getBoundingClientRect();
    return { x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height };
  }
  down(e) {
    const p = this.pos(e);
    if (this.tool === 'text') {
      const s = prompt('Text to write:');
      if (s) this.emit({ t: 't', x: p.x, y: p.y, s: s.slice(0, 200), c: this.color, w: this.size });
      return;
    }
    this.drawing = true; this.last = p;
    this.emit({ t: 'l', x0: p.x, y0: p.y, x1: p.x, y1: p.y, c: this.stroke(), w: this.width() });
  }
  move(e) {
    if (!this.drawing) return;
    const p = this.pos(e);
    this.emit({ t: 'l', x0: this.last.x, y0: this.last.y, x1: p.x, y1: p.y, c: this.stroke(), w: this.width() });
    this.last = p;
  }
  stroke() { return this.tool === 'eraser' ? '#ffffff' : this.color; }
  width() { return this.tool === 'eraser' ? this.size * 4 : this.size; }
  emit(op) { this.apply(op); this.queue.push(op); }
  flush() { if (this.queue.length) { this.onChunk(this.queue); this.queue = []; } }
  apply(op) {
    const { ctx, c } = this;
    if (op.t === 'l') {
      ctx.strokeStyle = op.c; ctx.lineWidth = op.w; ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(op.x0 * c.width, op.y0 * c.height); ctx.lineTo(op.x1 * c.width, op.y1 * c.height); ctx.stroke();
    } else if (op.t === 't') {
      ctx.fillStyle = op.c; ctx.font = `${Math.max(14, op.w * 5)}px sans-serif`;
      ctx.fillText(op.s, op.x * c.width, op.y * c.height);
    }
  }
  applyAll(ops) { if (Array.isArray(ops)) ops.forEach((o) => this.apply(o)); }
  clear() { this.ctx.fillStyle = '#fff'; this.ctx.fillRect(0, 0, this.c.width, this.c.height); }
}
