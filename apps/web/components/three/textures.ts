import * as THREE from "three";

/**
 * All scene textures are painted procedurally on small canvases: no image downloads,
 * tiny GPU memory, and sizes follow the device quality tier.
 */

function canvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  return [c, c.getContext("2d")!];
}

function toTexture(c: HTMLCanvasElement, repeat = false): THREE.CanvasTexture {
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  // Anisotropic filtering only pays off on larger (high/medium tier) textures.
  t.anisotropy = c.width >= 512 ? 4 : 1;
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

function grain(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  amount: number,
  alpha: number,
): void {
  for (let i = 0; i < amount; i++) {
    ctx.fillStyle = `rgba(${Math.random() > 0.5 ? "255,255,255" : "60,40,20"},${Math.random() * alpha})`;
    ctx.fillRect(Math.random() * w, Math.random() * h, 1 + Math.random() * 2, 1);
  }
}

export function woodTexture(size: number): THREE.CanvasTexture {
  const [c, ctx] = canvas(size, size / 2);
  const g = ctx.createLinearGradient(0, 0, 0, c.height);
  g.addColorStop(0, "#8b5a34");
  g.addColorStop(0.5, "#764a2a");
  g.addColorStop(1, "#5e3a20");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, c.width, c.height);
  // grain lines
  for (let i = 0; i < 70; i++) {
    const y = Math.random() * c.height;
    ctx.strokeStyle = `rgba(${Math.random() > 0.6 ? "40,22,10" : "150,100,60"},${0.08 + Math.random() * 0.15})`;
    ctx.lineWidth = 0.5 + Math.random() * 2;
    ctx.beginPath();
    ctx.moveTo(0, y);
    for (let x = 0; x <= c.width; x += 16)
      ctx.lineTo(x, y + Math.sin(x / 60 + i) * 3 + (Math.random() - 0.5) * 1.5);
    ctx.stroke();
  }
  // knots & scratches (a well-used school desk)
  for (let k = 0; k < 3; k++) {
    const x = Math.random() * c.width;
    const y = Math.random() * c.height;
    for (let r = 14; r > 2; r -= 3) {
      ctx.strokeStyle = `rgba(45,25,12,${0.12 + (14 - r) * 0.02})`;
      ctx.beginPath();
      ctx.ellipse(x, y, r * 2.2, r, 0, 0, Math.PI * 2);
      ctx.stroke();
    }
  }
  ctx.strokeStyle = "rgba(255,230,200,0.12)";
  for (let s = 0; s < 12; s++) {
    ctx.beginPath();
    const x = Math.random() * c.width;
    const y = Math.random() * c.height;
    ctx.moveTo(x, y);
    ctx.lineTo(x + 20 + Math.random() * 60, y + (Math.random() - 0.5) * 12);
    ctx.stroke();
  }
  grain(ctx, c.width, c.height, size * 6, 0.08);
  return toTexture(c);
}

export function notebookTexture(size: number, fontHand: string): THREE.CanvasTexture {
  const [c, ctx] = canvas(size, Math.round(size * 0.7));
  ctx.fillStyle = "#f8f2e2";
  ctx.fillRect(0, 0, c.width, c.height);
  const line = c.height / 18;
  ctx.strokeStyle = "rgba(110,150,200,0.55)";
  ctx.lineWidth = Math.max(1, size / 512);
  for (let y = line * 2; y < c.height; y += line) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(c.width, y);
    ctx.stroke();
  }
  // red margin + spine
  ctx.strokeStyle = "rgba(210,110,100,0.8)";
  ctx.beginPath();
  ctx.moveTo(c.width * 0.08, 0);
  ctx.lineTo(c.width * 0.08, c.height);
  ctx.stroke();
  const spine = ctx.createLinearGradient(c.width * 0.47, 0, c.width * 0.53, 0);
  spine.addColorStop(0, "rgba(0,0,0,0)");
  spine.addColorStop(0.5, "rgba(80,60,40,0.25)");
  spine.addColorStop(1, "rgba(0,0,0,0)");
  ctx.fillStyle = spine;
  ctx.fillRect(c.width * 0.47, 0, c.width * 0.06, c.height);
  // Handwritten tally page: the score sheet every childhood game had.
  ctx.fillStyle = "rgba(35,45,90,0.85)";
  ctx.font = `${Math.round(line * 1.25)}px ${fontHand}`;
  ctx.fillText("চোর পুলিশ খেলা", c.width * 0.11, line * 1.6);
  ctx.font = `${Math.round(line * 0.85)}px ${fontHand}`;
  const names = ["রাজু", "টুনি", "মিঠু", "শিউলি"];
  names.forEach((n, i) => ctx.fillText(n, c.width * 0.11 + i * c.width * 0.085, line * 3.6));
  for (let r = 0; r < 4; r++) {
    names.forEach((_, i) => {
      const v = [1000, 800, 500, 0][(r + i) % 4]!;
      ctx.fillText(
        String(v).replace(/\d/g, (d) => "০১২৩৪৫৬৭৮৯"[Number(d)]!),
        c.width * 0.11 + i * c.width * 0.085,
        line * (4.6 + r),
      );
    });
  }
  // a torn-out stub where slips were ripped
  ctx.fillStyle = "rgba(0,0,0,0.05)";
  ctx.fillRect(c.width * 0.55, line * 2, c.width * 0.4, line * 6);
  grain(ctx, c.width, c.height, size * 3, 0.05);
  return toTexture(c);
}

export function coverTexture(size: number): THREE.CanvasTexture {
  const [c, ctx] = canvas(size / 2, size / 4);
  ctx.fillStyle = "#2f6f8f";
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.fillStyle = "rgba(255,255,255,0.12)";
  for (let i = 0; i < 40; i++)
    ctx.fillRect(Math.random() * c.width, Math.random() * c.height, 30, 2);
  return toTexture(c);
}

export function blankPaperTexture(size: number, ruled: boolean): THREE.CanvasTexture {
  const [c, ctx] = canvas(size / 2, Math.round((size / 2) * 0.35));
  ctx.fillStyle = "#fbf6ea";
  ctx.fillRect(0, 0, c.width, c.height);
  if (ruled) {
    ctx.strokeStyle = "rgba(110,150,200,0.45)";
    for (let y = c.height / 3; y < c.height; y += c.height / 3) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(c.width, y);
      ctx.stroke();
    }
  }
  // torn edge shading
  ctx.fillStyle = "rgba(160,130,90,0.18)";
  for (let x = 0; x < c.width; x += 3) ctx.fillRect(x, 0, 3, 1 + Math.random() * 3);
  grain(ctx, c.width, c.height, size, 0.06);
  return toTexture(c);
}

/** The inside of a slip: role written in handwriting (both scripts when asked). */
export function slipTexture(
  size: number,
  lines: { text: string; font: string; color: string }[],
): THREE.CanvasTexture {
  const [c, ctx] = canvas(size / 2, Math.round((size / 2) * 0.35));
  ctx.fillStyle = "#fbf6ea";
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.strokeStyle = "rgba(110,150,200,0.45)";
  ctx.beginPath();
  ctx.moveTo(0, c.height * 0.92);
  ctx.lineTo(c.width, c.height * 0.92);
  ctx.stroke();
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  const n = lines.length;
  lines.forEach((l, i) => {
    const px = n === 1 ? c.height * 0.62 : i === 0 ? c.height * 0.46 : c.height * 0.3;
    ctx.font = `${Math.round(px)}px ${l.font}`;
    ctx.fillStyle = l.color;
    const y = n === 1 ? c.height * 0.52 : i === 0 ? c.height * 0.38 : c.height * 0.76;
    ctx.fillText(l.text, c.width / 2, y, c.width * 0.92);
  });
  grain(ctx, c.width, c.height, size, 0.05);
  return toTexture(c);
}
