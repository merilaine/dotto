// Phones record HDR video. On ordinary screens it looks grey, unless its colours
// are worked out again. This writes a colour table for ffmpeg, which is about
// ten times faster than calculating every dot of every frame.
const N = 33;
const WHITE = 203; // how bright plain white is in HDR, in nits

const hlg = (v: number) => (v <= 0.5 ? (v * v) / 3 : (Math.exp((v - 0.55991073) / 0.17883277) + 0.28466892) / 12);
const pq = (v: number) => {
  const p = v ** (1 / 78.84375);
  return 10000 * (Math.max(p - 0.8359375, 0) / (18.8515625 - 18.6875 * p)) ** (1 / 0.1593017578125);
};

export type Hdr = 'pq' | 'hlg';

export function colourTable(kind: Hdr) {
  const lines = [`LUT_3D_SIZE ${N}`];
  for (let b = 0; b < N; b++) {
    for (let g = 0; g < N; g++) {
      for (let r = 0; r < N; r++) {
        let c = [r, g, b].map((n) => n / (N - 1));
        if (kind === 'pq') c = c.map((n) => pq(n) / WHITE);
        else {
          c = c.map(hlg);
          const y = 0.2627 * c[0] + 0.678 * c[1] + 0.0593 * c[2];
          c = c.map((n) => (y > 0 ? (n * y ** 0.2 * 1000) / WHITE : 0));
        }
        // Keep normal brightness as it is and let the bright parts fade out softly.
        const top = Math.max(...c);
        if (top > 0.7) {
          const k = (0.7 + 0.3 * (1 - Math.exp(-(top - 0.7) / 0.9))) / top;
          c = c.map((n) => n * k);
        }
        // From the wide colours of HDR (BT.2020) to those of ordinary screens (BT.709)
        const [R, G, B] = c;
        c = [1.6605 * R - 0.5876 * G - 0.0728 * B, -0.1246 * R + 1.1329 * G - 0.0083 * B, -0.0182 * R - 0.1006 * G + 1.1187 * B];
        lines.push(c.map((n) => (Math.min(1, Math.max(0, n)) ** (1 / 2.2)).toFixed(5)).join(' '));
      }
    }
  }
  return new TextEncoder().encode(lines.join('\n') + '\n');
}
