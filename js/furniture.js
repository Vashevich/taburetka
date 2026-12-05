// Параметрические «болванки» мебели.
// Каждая болванка строится в локальных координатах группы:
// x ∈ [-w/2, w/2], y ∈ [0, h], z ∈ [-d/2, d/2]; «лицо» мебели смотрит в +Z.
import * as THREE from 'three';

export const EDGE = new THREE.LineBasicMaterial({ color: 0x1d1d1d });
const noRay = () => {};

function std(color, extra = {}) {
  // грани чуть отодвинуты в глубину, чтобы линии рёбер не тонули в стене и в соседних деталях
  return new THREE.MeshStandardMaterial({ color, roughness: 0.88, metalness: 0, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1, ...extra });
}

function addEdges(mesh, angle = 25) {
  const e = new THREE.LineSegments(new THREE.EdgesGeometry(mesh.geometry, angle), EDGE);
  e.raycast = noRay;
  e.userData.edge = true;
  mesh.add(e);
}

// Швы в одной плоскости не рисуем: если две коробки одной группы стоят вплотную и их грани продолжают друг друга,
// линия между ними убирается. Линии на перепадах, во внутренних углах и на зазорах остаются.
function cleanSeams(group) {
  const boxes = [];
  for (const m of group.children) {
    if (!m.isMesh || m.geometry.type !== 'BoxGeometry') continue;
    const s = m.scale, q = m.quaternion, g = m.geometry.parameters;
    if (Math.abs(q.w) < 0.9999 || Math.min(s.x, s.y, s.z) <= 0) continue;
    const hs = [g.width * s.x / 2, g.height * s.y / 2, g.depth * s.z / 2], c = m.position.toArray();
    boxes.push({ m, s: s.toArray(), c, lo: c.map((v, i) => v - hs[i]), hi: c.map((v, i) => v + hs[i]) });
  }
  if (boxes.length > 1) {
    const E = 0.0008, inside = (B, b, vb, c, vc) => vb > B.lo[b] && vb < B.hi[b] && vc > B.lo[c] && vc < B.hi[c];
    for (const A of boxes) {
      const pos = [];
      let cut = false;
      for (let a = 0; a < 3; a++) {
        const b = (a + 1) % 3, c = (a + 2) % 3;
        for (const sb of [-1, 1]) for (const sc of [-1, 1]) {
          const pb = sb > 0 ? A.hi[b] : A.lo[b], pc = sc > 0 ? A.hi[c] : A.lo[c];
          let segs = [[A.lo[a], A.hi[a]]];
          for (const B of boxes) {
            if (B === A || B.hi[a] <= A.lo[a] || B.lo[a] >= A.hi[a]) continue;
            if (inside(B, b, pb + sb * E, c, pc + sc * E)) continue;          // перепад или внутренний угол — линия нужна
            if (!inside(B, b, pb - sb * E, c, pc + sc * E) && !inside(B, b, pb + sb * E, c, pc - sc * E)) continue;
            const next = [];
            for (const [u, v] of segs) {
              if (B.lo[a] - E > u) next.push([u, Math.min(v, B.lo[a])]);
              if (B.hi[a] + E < v) next.push([Math.max(u, B.hi[a]), v]);
            }
            segs = next.filter(([u, v]) => v - u > 0.001);
            cut = true;
          }
          for (const [u, v] of segs) for (const t of [u, v]) {
            const P = [0, 0, 0];
            P[a] = (t - A.c[a]) / A.s[a]; P[b] = (pb - A.c[b]) / A.s[b]; P[c] = (pc - A.c[c]) / A.s[c];
            pos.push(...P);
          }
        }
      }
      if (!cut) continue;
      const e = A.m.children.find((o) => o.userData.edge);
      if (!e) continue;
      e.geometry.dispose();
      e.geometry = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    }
  }
  for (const m of group.children) if (m.isGroup) cleanSeams(m);
}

class Builder {
  constructor(group, color) {
    this.g = group;
    const c = new THREE.Color(color);
    this.m = std(c);
    this.m2 = std(c.clone().multiplyScalar(0.72));
    this.m3 = std(c.clone().lerp(new THREE.Color('#ffffff'), 0.5));
    this.parts = 0;
  }
  // подвижная часть (дверца, ящик): всё, что строится внутри fn, попадает в отдельную группу
  part(x, y, z, act, fn) {
    const prev = this.g, group = new THREE.Group();
    group.position.set(x, y, z);
    group.userData.act = act;
    group.userData.part = this.parts++;
    this.g = group;
    fn();
    this.g = prev;
    prev.add(group);
    return group;
  }
  finish(mesh) {
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    addEdges(mesh);
    this.g.add(mesh);
    return mesh;
  }
  // x, z — центр; y — низ
  box(w, h, d, x = 0, y = 0, z = 0, m = this.m) {
    const mesh = new THREE.Mesh(
      new THREE.BoxGeometry(Math.max(w, 0.004), Math.max(h, 0.004), Math.max(d, 0.004)), m);
    mesh.position.set(x, y + h / 2, z);
    return this.finish(mesh);
  }
  // «кость» между двумя точками и шар-сустав — для деревянного человечка
  seg(p, q, r, m = this.m) {
    const a = new THREE.Vector3(...p), b = new THREE.Vector3(...q), d = b.clone().sub(a), len = Math.max(d.length(), 0.004);
    const mesh = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.82, r, len, 20), m);
    mesh.position.copy(a).add(b).multiplyScalar(0.5);
    mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.multiplyScalar(1 / len));
    return this.finish(mesh);
  }
  ball(p, r, m = this.m2, sy = 1) {
    const mesh = new THREE.Mesh(new THREE.SphereGeometry(r, 16, 12), m);
    mesh.position.set(...p);
    mesh.scale.y = sy;
    return this.finish(mesh);
  }
  // цилиндр/конус единичного радиуса масштабируется до эллипса sx × sz
  cyl(rTop, rBot, h, x, y, z, m = this.m, sx = 1, sz = 1) {
    h = Math.max(h, 0.004);
    const mesh = new THREE.Mesh(new THREE.CylinderGeometry(rTop, rBot, h, 32), m);
    mesh.position.set(x, y + h / 2, z);
    mesh.scale.set(sx, 1, sz);
    return this.finish(mesh);
  }
}

function legs(b, w, d, h, leg, inset, m = b.m2) {
  const lx = w / 2 - inset - leg / 2, lz = d / 2 - inset - leg / 2;
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) b.box(leg, h, leg, sx * lx, 0, sz * lz, m);
  return { lx, lz };
}

// Фасады: handle 'v' — распашные дверцы, 'h' — выдвижные ящики.
function fronts(b, w, h, d, cols, rows, y0, zc, handle = 'h') {
  const cw = w / cols, rh = h / rows;
  for (let i = 0; i < cols; i++) for (let j = 0; j < rows; j++) {
    const x = -w / 2 + cw * (i + 0.5), y = y0 + rh * j;
    if (handle === 'h') {
      b.part(x, y, zc, { kind: 'drawer', z0: zc, travel: Math.max(0.1, (d - 0.08) * 0.75) }, () => {
        b.box(cw - 0.006, rh - 0.006, 0.02, 0, 0.003, 0, b.m3);
        b.box(Math.min(0.16, cw * 0.4), 0.014, 0.016, 0, rh * 0.72, 0.016, b.m2);
        const dd = Math.max(0.05, d - 0.1), bw = cw - 0.05, bh = Math.max(0.02, rh - 0.06);
        b.box(bw, 0.01, dd, 0, 0.02, -dd / 2 - 0.01, b.m2);
        for (const s of [-1, 1]) b.box(0.012, bh, dd, s * (bw / 2 - 0.006), 0.03, -dd / 2 - 0.01, b.m2);
        b.box(bw - 0.024, bh, 0.012, 0, 0.03, -dd - 0.004, b.m2);
      });
    } else {
      const left = cols === 1 || i % 2 === 0, k = left ? 1 : -1, half = cw / 2 - 0.003;
      b.part(x - k * half, y, zc, { kind: 'door', sign: -k }, () => {
        b.box(cw - 0.006, rh - 0.006, 0.02, k * half, 0.003, 0, b.m3);
        b.box(0.014, Math.min(0.16, rh * 0.3), 0.016, k * (2 * half - 0.05), Math.min(rh * 0.5, 1.0), 0.016, b.m2);
      });
    }
  }
}

export function applyAct(part, t) {
  const a = part.userData.act;
  part.userData.t = t;
  if (a.kind === 'door') part.rotation.y = a.sign * t * (a.ang || 1.9);
  else if (a.kind === 'turn') part.rotation[a.axis] = a.sign * t * a.ang;      // откидные части: крышки, спинки, столешницы
  else if (a.kind === 'stretch') part.scale.z = 1 + t * (a.k - 1);              // выдвижное спальное место
  else if (a.kind === 'slide') part.position.x = a.x0 + t * a.travel;          // сдвижные полотна
  else part.position.z = a.z0 + t * a.travel;
}

// Пустой корпус из панелей: боковины, дно (высотой bot), крышка и задняя стенка.
function carcass(b, w, h, D, zc, t, bot) {
  for (const s of [-1, 1]) b.box(t, h, D, s * (w / 2 - t / 2), 0, zc);
  b.box(w - 2 * t, bot, D, 0, 0, zc);
  b.box(w - 2 * t, t, D, 0, h - t, zc);
  b.box(w - 2 * t, h - t - bot, 0.008, 0, bot, zc - D / 2 + 0.004, b.m2);
}

// Высота сиденья или спального места: по умолчанию считается от общей высоты, либо задана вручную (p.seat).
const SEAT = {
  chair: (h) => Math.min(0.45, h * 0.55), officechair: (h) => Math.min(0.48, h * 0.48), toilet: (h) => Math.min(0.42, h * 0.52),
  sofa: (h) => Math.max(0.1, Math.min(0.3, h * 0.36)) + 0.12, cornersofa: (h) => Math.min(0.28, h * 0.36) + 0.12,
  recliner: (h) => Math.min(0.3, h * 0.36) + 0.12, bed: (h) => Math.min(0.3, h * 0.35) + Math.min(0.22, h * 0.3),
};
SEAT.armchair = SEAT.sofa; SEAT.bed1 = SEAT.bed;
export function seatOf(type, h, p) {
  const fn = SEAT[type];
  if (!fn) return null;
  return p && p.seat > 0 ? Math.max(0.14, Math.min(p.seat, h - 0.06)) : fn(h);
}
// Размеры частей дивана и кресла: по умолчанию от габарита, либо заданные вручную (p.seat, p.arm, p.backd).
export function sofaDims(w, d, h, p = {}) {
  const seat = seatOf('sofa', h, p), baseH = seat - 0.12, armW = Math.min(0.18, w * 0.16);
  const backD = p.backd > 0 ? Math.max(0.06, Math.min(p.backd, d - 0.3)) : Math.min(0.22, d * 0.26);
  const armTop = p.arm > 0 ? Math.max(baseH + 0.03, Math.min(p.arm, h)) : baseH + Math.max(0.05, Math.min(h - baseH - 0.12, 0.3));
  return { seat, baseH, armW, backD, armTop, armH: armTop - baseH };
}
// Параметр части: значение из предмета (p[key]) или значение по умолчанию, всегда в допустимых пределах.
const PV = (p, key, def, lo, hi) => Math.max(lo, Math.min(p && p[key] > 0 ? p[key] : def, Math.max(lo, hi)));
// Ручки частей по типам: где стоит стрелка (в осях предмета), вдоль какой оси тянется, текущее значение и пределы.
// key 'h' и 'd' — общий размер (верх и перёд), sign −1 — стрелка наружу уменьшает значение.
const seatPart = (type, w, d, h, p, z = d * 0.15) => ({ key: 'seat', axis: 'y', pos: [0, seatOf(type, h, p), z], v: seatOf(type, h, p), lo: 0.14, hi: h - 0.06 });
const topPart = (w, d, h, lo, x = 0, z = 0) => ({ key: 'h', axis: 'y', pos: [x, h, z], v: h, lo, hi: 20 });
const barPart = (k) => (w, d, h, p) => [{ key: 'bar', axis: 'y', pos: [0, PV(p, 'bar', h * k, 0.05, h - 0.08), d / 2 - 0.03], v: PV(p, 'bar', h * k, 0.05, h - 0.08), lo: 0.05, hi: h - 0.08 }];
const shelfPart = (def, lo, hi) => (w, d, h, p) => { const v = PV(p, 'shelf', def(h), lo(h), hi(h)); return [{ key: 'shelf', axis: 'y', pos: [0, v, d / 2 - 0.02], v, lo: lo(h), hi: hi(h) }]; };
const WSHELF = [(h) => (h > 1.2 ? h - 0.36 : h / 2), () => 0.2, (h) => h - 0.12], KSHELF = [(h) => 0.1 + (h - 0.14) / 2, () => 0.16, (h) => h - 0.1];
const CSHELF = [(h) => h / 2, () => 0.08, (h) => h - 0.08], TSHELF = [(h) => h * 0.3, () => 0.04, (h) => h - 0.08];
const shelfGap = (h, p) => { const n = Math.max(1, Math.round((h - 0.02) / PV(p, 'gap', (h - 0.02) / Math.max(1, Math.round(h / 0.35)), 0.12, h - 0.02))); return { n, gap: (h - 0.02) / n }; };
export const PARTS = {
  sofa(w, d, h, p) {
    const q = sofaDims(w, d, h, p), ax = w / 2 - q.armW / 2, zc = q.backD / 2;
    return [{ key: 'seat', axis: 'y', pos: [0, q.seat, zc], v: q.seat, lo: 0.14, hi: h - 0.06 },
      { key: 'arm', axis: 'y', pos: [-ax, q.armTop, zc], v: q.armTop, lo: q.seat - 0.09, hi: h },
      { key: 'arm', axis: 'y', pos: [ax, q.armTop, zc], v: q.armTop, lo: q.seat - 0.09, hi: h },
      { key: 'backd', axis: 'z', pos: [0, (q.seat + h) / 2 + 0.06, -d / 2 + q.backD], v: q.backD, lo: 0.06, hi: d - 0.3 },
      topPart(w, d, h, Math.max(q.seat + 0.06, q.armTop), 0, -d / 2 + q.backD / 2),
      { key: 'd', axis: 'z', pos: [0, q.baseH * 0.45, d / 2], v: d, lo: q.backD + 0.3, hi: 20 }];
  },
  cornersofa: (w, d, h, p) => [seatPart('cornersofa', w, d, h, p, -d / 2 + 0.5), topPart(w, d, h, seatOf('cornersofa', h, p) + 0.06, 0, -d / 2 + 0.1)],
  recliner: (w, d, h, p) => [seatPart('recliner', w, d, h, p, 0.05), topPart(w, d, h, seatOf('recliner', h, p) + 0.06, 0, -d / 2 + 0.08)],
  chair: (w, d, h, p) => [seatPart('chair', w, d, h, p, 0), topPart(w, d, h, seatOf('chair', h, p) + 0.06, 0, -d / 2 + 0.02)],
  officechair: (w, d, h, p) => [seatPart('officechair', w, d, h, p, 0.02), topPart(w, d, h, seatOf('officechair', h, p) + 0.1, 0, -d * 0.38)],
  toilet: (w, d, h, p) => [seatPart('toilet', w, d, h, p, 0.1)],
  bed: (w, d, h, p) => [seatPart('bed', w, d, h, p, 0.2), topPart(w, d, h, seatOf('bed', h, p) + 0.06, 0, -d / 2 + 0.03)],
  stool: barPart(0.3), barstool: barPart(0.32), bench: barPart(0.35),
  bunk(w, d, h, p) {
    const up = PV(p, 'up', h * 0.62, 0.8, h - 0.45), low = PV(p, 'low', 0.25, 0.1, up - 0.55);
    return [{ key: 'low', axis: 'y', pos: [0, low + 0.26, d / 2 - 0.1], v: low, lo: 0.1, hi: up - 0.55 },
      { key: 'up', axis: 'y', pos: [0, up + 0.26, d / 2 - 0.1], v: up, lo: Math.max(0.8, low + 0.55), hi: h - 0.45 }];
  },
  table: (w, d, h, p) => { const v = PV(p, 'inset', 0.03, 0, Math.min(w, d) / 2 - 0.1); return [{ key: 'inset', axis: 'x', sign: -1, pos: [w / 2 - v - 0.025, h * 0.45, d / 2 - v - 0.025], v, lo: 0, hi: Math.min(w, d) / 2 - 0.1 }]; },
  desk: (w, d, h, p) => { const v = PV(p, 'side', 0.04, 0.0125, w / 2 - 0.2); return [{ key: 'side', axis: 'x', sign: -1, pos: [w / 2 - v, h * 0.45, d / 2 - 0.03], v, lo: 0.0125, hi: w / 2 - 0.2 }]; },
  coffeetable: shelfPart(...TSHELF), wardrobe: shelfPart(...WSHELF), kitchen: shelfPart(...KSHELF), wallcabinet: shelfPart(...CSHELF),
  shelf: (w, d, h, p) => { const g = shelfGap(h, p); return [{ key: 'gap', axis: 'y', pos: [0, g.gap, d / 2], v: g.gap, lo: 0.12, hi: h - 0.02 }]; },
  sideboard: (w, d, h, p) => { const v = PV(p, 'dr', Math.min(0.18, h * 0.22), 0.08, h * 0.5); return [{ key: 'dr', axis: 'y', sign: -1, pos: [0, h - 0.02 - v, d / 2], v, lo: 0.08, hi: h * 0.5 }]; },
  fridge: (w, d, h, p) => { const v = PV(p, 'split', h * 0.62, 0.4, h - 0.25); return [{ key: 'split', axis: 'y', pos: [0, v, d / 2], v, lo: 0.4, hi: h - 0.25 }]; },
};
PARTS.armchair = PARTS.sofa; PARTS.bed1 = PARTS.bed; PARTS.lowshelf = PARTS.shelf;
export const partsOf = (it) => (PARTS[it.type] ? PARTS[it.type](it.w, it.d, it.h, it.p || {}) : []);
function sofa(b, w, d, h, o = {}) {    // диван и кресло: сиденье выдвигается вперёд, вся глубина становится около 2 м
  const { baseH, armW, backD, armH } = sofaDims(w, d, h, o.p || {});
  b.box(w, baseH, d, 0, 0, 0, b.m2);
  b.box(w, h - baseH, backD, 0, baseH, -d / 2 + backD / 2);
  for (const s of [-1, 1]) b.box(armW, armH, d - backD, s * (w / 2 - armW / 2), baseH, backD / 2);
  const inner = w - 2 * armW, n = Math.max(1, Math.round(inner / 0.7)), cw = inner / n, sd = d - backD;
  b.part(0, 0, -d / 2 + backD, { kind: 'stretch', k: Math.max(1.2, (2 - backD) / sd) }, () => {
    b.box(inner - 0.03, baseH - 0.05, sd + 0.004, 0, 0.03, (sd + 0.004) / 2, b.m2);
    for (let i = 0; i < n; i++)
      b.box(cw - 0.012, 0.12, sd - 0.02, -inner / 2 + cw * (i + 0.5), baseH, (sd - 0.02) / 2, b.m3);
  });
}

const glassM = () => std('#bfe3f2', { transparent: true, opacity: 0.35, roughness: 0.1 });
const POT = '#b0714f';
function blob(b, x, y, z, sx, sy, sz, m = b.m, detail = 1) {   // крона, лист, подушка
  const mesh = new THREE.Mesh(new THREE.IcosahedronGeometry(0.5, detail), m);
  mesh.position.set(x, y, z); mesh.scale.set(sx, sy, sz);
  return b.finish(mesh);
}
function pot(b, w, d, ph) { b.cyl(0.5, 0.38, ph, 0, 0, 0, std(POT), w, d); }
// Рама окна или двери и створки. sections: −1 — петли слева, 1 — петли справа, 0 — глухая часть.
function sashFrame(b, w, d, h, sections, sill = true) {
  const f = 0.05, t = 0.035, sd = Math.min(d * 0.6, 0.05), n = sections.length;
  for (const s of [-1, 1]) b.box(f, h, d, s * (w / 2 - f / 2), 0, 0);
  if (sill) b.box(w - 2 * f, f, d, 0, 0, 0);
  b.box(w - 2 * f, f, d, 0, h - f, 0);
  const y0 = sill ? f : 0, sh = h - f - y0, mul = 0.04, sw = (w - 2 * f - (n - 1) * mul) / n;
  sections.forEach((s, i) => {
    const x0 = -w / 2 + f + i * (sw + mul);              // левый край секции
    if (i) b.box(mul, sh, d, x0 - mul / 2, y0, 0);
    const leaf = (cx) => {
      for (const e of [-1, 1]) b.box(t, sh, sd, cx + e * (sw / 2 - t / 2), 0, 0);
      b.box(sw - 2 * t, t, sd, cx, 0, 0);
      b.box(sw - 2 * t, t, sd, cx, sh - t, 0);
      b.box(sw - 2 * t, sh - 2 * t, 0.008, cx, t, 0, glassM());
    };
    if (!s) { const g = b.g; b.g = new THREE.Group(); b.g.position.set(x0 + sw / 2, y0, 0); leaf(0); g.add(b.g); b.g = g; return; }
    b.part(s < 0 ? x0 : x0 + sw, y0, 0, { kind: 'door', sign: s }, () => {
      leaf(-s * sw / 2);
      b.box(0.02, 0.1, 0.04, -s * (sw - t / 2), Math.min(sh / 2, 1.05) - 0.05, sd / 2 + 0.02, b.m2);   // ручка
    });
  });
}

const BUILD = {
  box(b, w, d, h) { b.box(w, h, d); },
  wall(b, w, d, h) { b.box(w, h, d); },
  rug(b, w, d, h) { b.box(w, h, d); },

  wardrobe(b, w, d, h, o = {}) {
    const D = d - 0.02, zc = -0.01, t = 0.018, sy = PV(o.p, 'shelf', WSHELF[0](h), WSHELF[1](h), WSHELF[2](h));
    carcass(b, w, h, D, zc, t, 0.05);
    b.box(w - 2 * t, t, D - 0.012, 0, sy, zc + 0.004);   // полка; в высоком шкафу под ней штанга
    if (h > 1.2 && sy > 0.6) b.box(w - 2 * t, 0.025, 0.025, 0, sy - 0.1, zc, b.m2);
    fronts(b, w, h - 0.06, d, Math.max(1, Math.round(w / 0.5)), 1, 0.05, d / 2 - 0.01, 'v');
  },
  dresser(b, w, d, h) {
    carcass(b, w, h, d - 0.02, -0.01, 0.018, 0.05);
    fronts(b, w, h - 0.06, d, w > 1.1 ? 2 : 1, Math.max(1, Math.round((h - 0.06) / 0.22)), 0.05, d / 2 - 0.01, 'h');
  },
  kitchen(b, w, d, h, o = {}) {
    const t = 0.04, H = h - t, D = d - 0.04, zc = -0.02;
    carcass(b, w, H, D, zc, 0.018, 0.1);
    b.box(w - 0.036, 0.018, D - 0.012, 0, PV(o.p, 'shelf', KSHELF[0](h), KSHELF[1](h), KSHELF[2](h)), zc + 0.004);
    fronts(b, w, h - t - 0.1, d, Math.max(1, Math.round(w / 0.6)), 1, 0.1, d / 2 - 0.03, 'v');
    b.box(w, t, d, 0, h - t, 0, b.m2);
  },
  fridge(b, w, d, h, o = {}) {
    const split = PV(o.p, 'split', h * 0.62, 0.4, h - 0.25), D = d - 0.03, zc = -0.015, t = 0.03;
    carcass(b, w, h, D, zc, t, t);
    b.box(w - 2 * t, t, D - 0.012, 0, split - t / 2, zc + 0.004);
    for (const y of [split * 0.33, split * 0.66, split + (h - split) / 2])
      b.box(w - 2 * t, 0.012, D - 0.05, 0, y, zc - 0.01, b.m3);
    const hx = w / 2 - 0.003;          // петли справа, ручки слева
    b.part(hx, 0, d / 2 - 0.015, { kind: 'door', sign: 1 }, () => {
      b.box(w - 0.006, split - 0.012, 0.03, -hx, 0.006, 0, b.m3);
      b.box(0.016, 0.3, 0.02, -2 * hx + 0.05, split - 0.4, 0.025, b.m2);
    });
    b.part(hx, split, d / 2 - 0.015, { kind: 'door', sign: 1 }, () => {
      b.box(w - 0.006, h - split - 0.012, 0.03, -hx, 0.006, 0, b.m3);
      b.box(0.016, 0.2, 0.02, -2 * hx + 0.05, 0.08, 0.025, b.m2);
    });
  },
  shelf(b, w, d, h, o = {}) {
    const t = 0.02;
    for (const s of [-1, 1]) b.box(t, h, d, s * (w / 2 - t / 2), 0, 0);
    b.box(w - 2 * t, h, 0.008, 0, 0, -d / 2 + 0.004, b.m2);
    const n = shelfGap(h, o.p).n;
    for (let i = 0; i <= n; i++) b.box(w - 2 * t, t, d - 0.008, 0, i * (h - t) / n, 0.004);
  },
  table(b, w, d, h, o = {}) {
    const t = 0.04;
    b.box(w, t, d, 0, h - t, 0);
    legs(b, w, d, h - t, 0.05, PV(o.p, 'inset', 0.03, 0, Math.min(w, d) / 2 - 0.1));
  },
  desk(b, w, d, h, o = {}) {
    const t = 0.03, sd = PV(o.p, 'side', 0.04, 0.0125, w / 2 - 0.2);
    b.box(w, t, d, 0, h - t, 0);
    for (const s of [-1, 1]) b.box(0.025, h - t, d - 0.06, s * (w / 2 - sd), 0, 0, b.m2);
    b.box(w - 2 * sd - 0.025, (h - t) * 0.4, 0.018, 0, (h - t) * 0.5, -d / 2 + 0.06, b.m2);
  },
  roundtable(b, w, d, h) {
    const t = 0.035;
    b.cyl(0.5, 0.5, t, 0, h - t, 0, b.m, w, d);
    b.cyl(0.04, 0.04, h - t - 0.03, 0, 0.03, 0, b.m2);
    b.cyl(0.5, 0.5, 0.03, 0, 0, 0, b.m2, w * 0.55, d * 0.55);
  },
  chair(b, w, d, h, o = {}) {
    const sh = seatOf('chair', h, o.p), st = 0.04, leg = 0.035;
    b.box(w, st, d, 0, sh - st, 0);
    const { lx, lz } = legs(b, w, d, sh - st, leg, 0);
    for (const s of [-1, 1]) b.box(leg, h - sh, leg, s * lx, sh, -lz, b.m2);
    b.box(w - 2 * leg, (h - sh) * 0.5, 0.02, 0, sh + (h - sh) * 0.45, -lz, b.m3);
  },
  stool(b, w, d, h, o = {}) {
    const bar = PV(o.p, 'bar', h * 0.3, 0.05, h - 0.08);
    const st = 0.03, leg = 0.035, inset = 0.02;
    b.box(w, st, d, 0, h - st, 0);
    const { lx, lz } = legs(b, w, d, h - st, leg, inset);
    for (const s of [-1, 1]) {
      b.box(2 * lx - leg, 0.02, 0.02, 0, bar, s * lz, b.m2);
      b.box(0.02, 0.02, 2 * lz - leg, s * lx, bar, 0, b.m2);
    }
  },
  sofa,
  armchair: sofa,
  cornersofa(b, w, d, h, o = {}) {
    const bh = seatOf('cornersofa', h, o.p) - 0.12, dd = Math.min(0.95, d * 0.5), cw = Math.min(0.95, w * 0.42), bk = 0.2;
    b.box(w, bh, dd, 0, 0, -d / 2 + dd / 2, b.m2);
    b.box(cw, bh, d - dd, w / 2 - cw / 2, 0, -d / 2 + dd + (d - dd) / 2, b.m2);
    b.box(w, h - bh, bk, 0, bh, -d / 2 + bk / 2);
    b.box(0.18, Math.min(0.24, h - bh), dd - bk, -w / 2 + 0.09, bh, -d / 2 + bk + (dd - bk) / 2);
    b.box(w - 0.2 - cw, 0.12, dd - bk - 0.02, -w / 2 + 0.19 + (w - 0.2 - cw) / 2, bh, -d / 2 + bk + (dd - bk) / 2, b.m3);
    b.box(cw - 0.02, 0.12, d - bk - 0.02, w / 2 - cw / 2, bh, -d / 2 + bk + (d - bk) / 2, b.m3);
  },
  bench(b, w, d, h, o = {}) {
    b.box(w, 0.04, d, 0, h - 0.04, 0);
    for (const s of [-1, 1]) b.box(0.04, h - 0.04, d - 0.04, s * (w / 2 - 0.1), 0, 0, b.m2);
    b.box(w - 0.24, 0.03, 0.03, 0, PV(o.p, 'bar', h * 0.35, 0.05, h - 0.08), 0, b.m2);
  },
  barstool(b, w, d, h, o = {}) {
    const bar = PV(o.p, 'bar', h * 0.32, 0.05, h - 0.08);
    b.cyl(0.5, 0.5, 0.04, 0, h - 0.04, 0, b.m, w, d);
    const { lx, lz } = legs(b, w, d, h - 0.04, 0.03, 0.05);
    for (const s of [-1, 1]) {
      b.box(2 * lx - 0.03, 0.02, 0.02, 0, bar, s * lz, b.m2);
      b.box(0.02, 0.02, 2 * lz - 0.03, s * lx, bar, 0, b.m2);
    }
  },
  coffeetable(b, w, d, h, o = {}) {
    b.box(w, 0.03, d, 0, h - 0.03, 0);
    legs(b, w, d, h - 0.03, 0.04, 0.02);
    b.box(w - 0.14, 0.02, d - 0.14, 0, PV(o.p, 'shelf', TSHELF[0](h), TSHELF[1](h), TSHELF[2](h)), 0, b.m3);
  },
  pouf(b, w, d, h) {
    b.cyl(0.5, 0.5, h - 0.012, 0, 0, 0, b.m, w, d);
    b.cyl(0.47, 0.5, 0.012, 0, h - 0.012, 0, b.m3, w, d);
  },
  wallshelf(b, w, d, h) {
    b.box(w, 0.03, d, 0, h - 0.03, 0);
    for (const s of [-1, 1]) b.box(0.02, h - 0.03, d * 0.7, s * (w / 2 - 0.12), 0, -d * 0.15, b.m2);
  },
  picture(b, w, d, h) {
    b.box(w, h, d, 0, 0, 0, b.m2);
    b.box(w - 0.08, h - 0.08, 0.006, 0, 0.04, d / 2, b.m3);
  },
  washer(b, w, d, h) {
    b.box(w, h, d - 0.02, 0, 0, -0.01);
    b.box(w - 0.04, 0.08, 0.012, 0, h - 0.13, d / 2 - 0.014, b.m3);
    const r = Math.min(w, h) * 0.3;
    b.part(-r, h * 0.45, d / 2 - 0.005, { kind: 'door', sign: -1, ang: 1.7 }, () => {   // люк на петле слева
      const door = new THREE.Mesh(new THREE.CylinderGeometry(0.5, 0.5, 0.03, 32), std('#2b2f36', { roughness: 0.35 }));
      door.rotation.x = Math.PI / 2;
      door.scale.set(2 * r, 1, 2 * r);
      door.position.set(r, 0, 0);
      b.finish(door);
    });
  },
  bathtub(b, w, d, h) {
    b.box(w, h, d);
    b.box(w - 0.14, 0.012, d - 0.14, 0, h - 0.006, 0, std('#cfe4ee', { roughness: 0.3 }));
  },
  nightstand(b, w, d, h) { BUILD.dresser(b, w, d, h); },
  tvstand(b, w, d, h) { BUILD.dresser(b, w, d, h); },
  bed(b, w, d, h, o = {}) {
    const st = seatOf('bed', h, o.p), mh = Math.min(0.22, st * 0.45), fh = st - mh, ht = 0.06;
    b.box(w, fh, d - ht, 0, 0, ht / 2, b.m2);
    b.box(w, h, ht, 0, 0, -d / 2 + ht / 2);
    const white = std('#f4f1ea');
    b.box(w - 0.04, mh, d - ht - 0.04, 0, fh, ht / 2, white);
    const n = w > 1.2 ? 2 : 1, pw = Math.min(0.6, (w - 0.1) / n - 0.05);
    for (let i = 0; i < n; i++)
      b.box(pw, 0.1, 0.38, (i - (n - 1) / 2) * (pw + 0.08), fh + mh, -d / 2 + ht + 0.26, b.m3);
  },
  plant(b, w, d, h) {
    const ph = Math.min(0.35, h * 0.3);
    b.cyl(0.5, 0.38, ph, 0, 0, 0, std('#b0714f'), w * 0.55, d * 0.55);
    const leaf = new THREE.Mesh(new THREE.IcosahedronGeometry(0.5, 1), b.m);
    leaf.scale.set(w, h - ph, d);
    leaf.position.set(0, ph + (h - ph) / 2, 0);
    b.finish(leaf);
  },
  lamp(b, w, d, h) {
    const sh = Math.min(0.3, h * 0.25);
    b.cyl(0.5, 0.5, 0.03, 0, 0, 0, b.m2, w * 0.6, d * 0.6);
    b.cyl(0.012, 0.012, h - sh - 0.03, 0, 0.03, 0, b.m2);
    b.cyl(0.36, 0.5, sh, 0, h - sh, 0, std(b.m3.color, { emissive: b.m3.color, emissiveIntensity: 0.25 }), w, d);
  },
  tv(b, w, d, h) {
    b.box(w * 0.4, 0.02, d, 0, 0, 0, b.m2);
    b.box(0.06, h * 0.12, 0.04, 0, 0.02, 0, b.m2);
    b.box(w, h * 0.86, 0.04, 0, h * 0.14, 0);
    b.box(w - 0.03, h * 0.86 - 0.03, 0.004, 0, h * 0.14 + 0.015, 0.022, std('#0d1014', { roughness: 0.3 }));
  },
  door(b, w, d, h) {
    for (const s of [-1, 1]) b.box(0.05, h, d, s * (w / 2 - 0.025), 0, 0, b.m2);
    b.box(w - 0.1, 0.05, d, 0, h - 0.05, 0, b.m2);
    const lw = w - 0.1;
    b.part(-lw / 2, 0, 0, { kind: 'door', sign: -1 }, () => {
      b.box(lw, h - 0.05, 0.04, lw / 2, 0, 0, b.m3);
      b.box(0.02, 0.12, 0.09, lw - 0.08, 1.0 > h ? h / 2 : 1.0, 0, b.m2);
    });
  },
  window(b, w, d, h) { sashFrame(b, w, d, h, [-1, 1]); },
  window1(b, w, d, h) { sashFrame(b, w, d, h, [-1]); },
  window3(b, w, d, h) { sashFrame(b, w, d, h, [-1, 0, 1]); },
  balcony(b, w, d, h) { sashFrame(b, w, d, h, [-1], false); },
  panorama(b, w, d, h) {                 // глухая половина и сдвижная створка поверх неё
    const f = 0.05, t = 0.04, sw = (w - 2 * f) / 2, sh = h - 2 * f;
    for (const s of [-1, 1]) b.box(f, h, d, s * (w / 2 - f / 2), 0, 0);
    b.box(w - 2 * f, f, d, 0, 0, 0);
    b.box(w - 2 * f, f, d, 0, h - f, 0);
    const pane = (z) => {
      for (const e of [-1, 1]) b.box(t, sh, 0.03, e * (sw / 2 - t / 2), 0, z);
      b.box(sw - 2 * t, t, 0.03, 0, 0, z); b.box(sw - 2 * t, t, 0.03, 0, sh - t, z);
      b.box(sw - 2 * t, sh - 2 * t, 0.008, 0, t, z, glassM());
    };
    const g = b.g; b.g = new THREE.Group(); b.g.position.set(sw / 2, f, 0); pane(-0.018); g.add(b.g); b.g = g;
    b.part(-sw / 2, f, 0, { kind: 'slide', x0: -sw / 2, travel: sw - t }, () => {
      pane(0.018);
      b.box(0.02, 0.14, 0.03, sw / 2 - 0.06, Math.min(sh / 2, 1.0), 0.045, b.m2);
    });
  },
  roundwindow(b, w, d, h) {
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.5, 0.035, 10, 40), b.m);
    ring.scale.set(w - 0.07, h - 0.07, d / 0.07); ring.position.set(0, h / 2, 0);
    b.finish(ring);
    const gl = new THREE.Mesh(new THREE.CylinderGeometry(0.5, 0.5, 0.008, 40), glassM());
    gl.rotation.x = Math.PI / 2; gl.scale.set(w - 0.07, 1, h - 0.07); gl.position.set(0, h / 2, 0);
    b.finish(gl);
    b.box(0.03, h - 0.08, 0.03, 0, 0.04, 0); b.box(w - 0.08, 0.03, 0.03, 0, h / 2 - 0.015, 0);
  },
  door2(b, w, d, h) {                    // две распашные створки
    for (const s of [-1, 1]) b.box(0.05, h, d, s * (w / 2 - 0.025), 0, 0, b.m2);
    b.box(w - 0.1, 0.05, d, 0, h - 0.05, 0, b.m2);
    const lw = (w - 0.1) / 2;
    for (const s of [-1, 1]) b.part(s * lw, 0, 0, { kind: 'door', sign: s }, () => {
      b.box(lw - 0.004, h - 0.05, 0.04, -s * lw / 2, 0, 0, b.m3);
      b.box(0.02, 0.12, 0.09, -s * (lw - 0.07), Math.min(1.0, h / 2), 0, b.m2);
    });
  },
  slidedoor(b, w, d, h) {                // полотно уезжает вбок вдоль стены
    for (const s of [-1, 1]) b.box(0.05, h, d, s * (w / 2 - 0.025), 0, 0, b.m2);
    b.box(w - 0.1, 0.05, d, 0, h - 0.05, 0, b.m2);
    b.box(2 * w - 0.1, 0.04, 0.03, w / 2 - 0.05, h, d / 2 + 0.015, b.m2);       // рельс
    b.part(0, 0, d / 2 + 0.025, { kind: 'slide', x0: 0, travel: w - 0.08 }, () => {
      b.box(w - 0.06, h - 0.02, 0.04, 0, 0, 0, b.m3);
      b.box(0.02, 0.3, 0.03, -(w / 2 - 0.1), Math.min(0.95, h / 2), 0.03, b.m2);
    });
  },
  opening(b, w, d, h) {                  // прямой проём без полотна
    for (const s of [-1, 1]) b.box(0.07, h, d, s * (w / 2 - 0.035), 0, 0);
    b.box(w - 0.14, 0.07, d, 0, h - 0.07, 0);
  },
  arch(b, w, d, h) {                     // портал с полукруглым верхом
    const j = 0.1, r = (w - 2 * j) / 2, sp = Math.max(0.1, h - j - r);
    const s = new THREE.Shape();
    s.moveTo(-w / 2, 0); s.lineTo(-w / 2, h); s.lineTo(w / 2, h); s.lineTo(w / 2, 0); s.lineTo(r, 0); s.lineTo(r, sp);
    s.absarc(0, sp, r, 0, Math.PI, false);
    s.lineTo(-r, 0); s.lineTo(-w / 2, 0);
    const geo = new THREE.ExtrudeGeometry(s, { depth: d, bevelEnabled: false, curveSegments: 20 });
    geo.translate(0, 0, -d / 2);
    b.finish(new THREE.Mesh(geo, b.m));
  },
  bed1(b, w, d, h, o) { BUILD.bed(b, w, d, h, o); },
  bunk(b, w, d, h, o = {}) {             // двухъярусная кровать с лестницей
    const p = 0.06, white = std('#f4f1ea'), up = PV(o.p, 'up', h * 0.62, 0.8, h - 0.45), low = PV(o.p, 'low', 0.25, 0.1, up - 0.55);
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) b.box(p, h, p, sx * (w / 2 - p / 2), 0, sz * (d / 2 - p / 2), b.m2);
    for (const y of [low, up]) {
      b.box(w - 2 * p, 0.12, d - 2 * p, 0, y, 0);
      b.box(w - 2 * p - 0.04, 0.14, d - 2 * p - 0.04, 0, y + 0.12, 0, white);
      b.box(w * 0.6, 0.08, 0.34, 0, y + 0.26, -d / 2 + p + 0.24, b.m3);
      for (const sz of [-1, 1]) b.box(w - 2 * p, 0.04, 0.03, 0, y + 0.42, sz * (d / 2 - p / 2));
    }
    b.box(0.03, 0.04, d - 2 * p, -w / 2 + 0.03, up + 0.42, 0);
    for (const sz of [0.12, 0.5]) b.box(0.03, up + 0.3, 0.03, w / 2 + 0.015, 0, d / 2 - sz, b.m2);
    for (let i = 1; i <= 4; i++) b.box(0.03, 0.03, 0.38, w / 2 + 0.015, i * (up) / 4.4, d / 2 - 0.31, b.m2);
  },
  lowshelf(b, w, d, h, o) { BUILD.shelf(b, w, d, h, o); },
  lowwall(b, w, d, h) { b.box(w, h, d); },
  column(b, w, d, h) {
    b.box(w, 0.12, d, 0, 0, 0); b.box(w, 0.1, d, 0, h - 0.1, 0);
    b.cyl(0.5, 0.5, h - 0.22, 0, 0.12, 0, b.m, w * 0.8, d * 0.8);
  },
  // ── раскладная мебель ──
  sofabed(b, w, d, h) {                  // сиденье выезжает вперёд, спинка-подушка откидывается на его место
    const baseH = Math.min(0.3, h * 0.36), armW = Math.min(0.16, w * 0.12), bk = 0.08, ct = 0.16;
    const inner = w - 2 * armW, sd = d - bk - ct, bh = Math.max(0.2, Math.min(h - baseH - 0.02, 0.5));
    b.box(inner, baseH, bk + ct, 0, 0, -d / 2 + (bk + ct) / 2, b.m2);
    b.box(inner, h - baseH, bk, 0, baseH, -d / 2 + bk / 2);
    for (const s of [-1, 1]) b.box(armW, baseH + 0.26, d, s * (w / 2 - armW / 2), 0, 0);
    b.box(inner - 0.04, baseH - 0.04, sd - 0.03, 0, 0, -d / 2 + bk + ct + (sd - 0.03) / 2, b.m2);   // короб под сиденьем
    const zs = -d / 2 + bk + ct;
    b.part(0, 0, zs, { kind: 'drawer', z0: zs, travel: bh }, () => {
      b.box(inner - 0.01, baseH - 0.03, sd, 0, 0.03, sd / 2, b.m2);
      b.box(inner - 0.01, 0.14, sd, 0, baseH, sd / 2, b.m3);
    });
    b.part(0, baseH, zs, { kind: 'turn', axis: 'x', sign: 1, ang: Math.PI / 2 }, () => {
      b.box(inner - 0.01, bh, ct - 0.02, 0, 0, -ct / 2 + 0.01, b.m3);
    });
  },
  recliner(b, w, d, h, o = {}) {         // подножка поднимается, спинка откидывается
    const baseH = seatOf('recliner', h, o.p) - 0.12, armW = Math.min(0.16, w * 0.18), bk = 0.16, D = d - 0.07, zc = -0.035;
    const inner = w - 2 * armW;
    b.box(w, baseH, D, 0, 0, zc, b.m2);
    for (const s of [-1, 1]) b.box(armW, 0.26, D - bk, s * (w / 2 - armW / 2), baseH, zc + bk / 2);
    b.box(inner - 0.01, 0.12, D - bk - 0.02, 0, baseH, zc + bk / 2 - 0.01, b.m3);
    b.part(0, baseH, -d / 2 + bk, { kind: 'turn', axis: 'x', sign: -1, ang: 0.6 }, () => {
      b.box(w, h - baseH, bk, 0, 0, -bk / 2);
    });
    b.part(0, baseH - 0.01, d / 2 - 0.07, { kind: 'turn', axis: 'x', sign: -1, ang: Math.PI / 2 }, () => {
      b.box(inner - 0.02, baseH - 0.05, 0.06, 0, -(baseH - 0.05), 0.03, b.m3);
    });
  },
  officechair(b, w, d, h, o = {}) {
    const sh = seatOf('officechair', h, o.p);
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * Math.PI * 2, leg = b.box(0.04, 0.03, w * 0.48, Math.sin(a) * w * 0.24, 0.04, Math.cos(a) * w * 0.24, b.m2);
      leg.rotation.y = a;
      b.cyl(0.025, 0.025, 0.04, Math.sin(a) * w * 0.46, 0, Math.cos(a) * w * 0.46, b.m2);
    }
    b.cyl(0.025, 0.025, sh - 0.12, 0, 0.06, 0, b.m2);
    b.box(w * 0.85, 0.07, d * 0.8, 0, sh - 0.07, 0.02);
    b.box(0.05, h - sh - 0.25, 0.03, 0, sh - 0.04, -d * 0.36, b.m2);
    b.box(w * 0.8, Math.min(0.5, h - sh - 0.08), 0.06, 0, h - Math.min(0.5, h - sh - 0.08), -d * 0.38, b.m3);
    for (const s of [-1, 1]) { b.box(0.04, 0.2, 0.04, s * w * 0.44, sh - 0.04, 0, b.m2); b.box(0.06, 0.03, d * 0.45, s * w * 0.44, sh + 0.16, 0.02, b.m2); }
  },
  booktable(b, w, d, h) {                // стол-книжка: крылья поднимаются по бокам
    const bw = w - 0.06, t = 0.025, fl = Math.min(h - 0.08, 0.68);
    b.box(bw, t, d, 0, h - t, 0);
    for (const s of [-1, 1]) b.box(0.02, h - t, d - 0.1, s * (bw / 2 - 0.03), 0, 0, b.m2);
    b.box(bw - 0.08, 0.3, 0.02, 0, h - t - 0.3, 0, b.m2);
    for (const s of [-1, 1]) b.part(s * bw / 2, h, 0, { kind: 'turn', axis: 'z', sign: s, ang: Math.PI / 2 }, () => {
      b.box(t, fl, d, s * t / 2, -fl, 0, b.m3);
    });
  },
  exttable(b, w, d, h) {                 // раздвижной: половины столешницы разъезжаются, под ними вставка
    const t = 0.03, ext = Math.min(0.25, w * 0.18);
    legs(b, w - 0.1, d - 0.1, h - t, 0.05, 0);
    b.box(w - 0.12, 0.08, d - 0.12, 0, h - t - 0.08, 0, b.m2);
    b.box(2 * ext + 0.02, t - 0.006, d - 0.01, 0, h - t, 0, b.m3);
    for (const s of [-1, 1]) b.part(s * w / 4, h - t, 0, { kind: 'slide', x0: s * w / 4, travel: s * ext }, () => {
      b.box(w / 2 - 0.002, t, d, 0, 0, 0);
    });
  },
  chest(b, w, d, h) {                    // сундук с откидной крышкой
    const t = 0.025, H = h - 0.04;
    b.box(w, t, d, 0, 0, 0, b.m2);
    for (const s of [-1, 1]) b.box(t, H - t, d, s * (w / 2 - t / 2), t, 0);
    for (const s of [-1, 1]) b.box(w - 2 * t, H - t, t, 0, t, s * (d / 2 - t / 2));
    b.part(0, H, -d / 2, { kind: 'turn', axis: 'x', sign: -1, ang: 1.75 }, () => {
      b.box(w + 0.01, 0.04, d + 0.01, 0, 0, d / 2, b.m3);
      b.box(0.1, 0.03, 0.015, 0, -0.02, d + 0.012, b.m2);
    });
  },
  sideboard(b, w, d, h, o = {}) {        // буфет: внизу дверцы, сверху ряд ящиков
    carcass(b, w, h, d - 0.02, -0.01, 0.018, 0.05);
    const dr = PV(o.p, 'dr', Math.min(0.18, h * 0.22), 0.08, h * 0.5), cols = Math.max(2, Math.round(w / 0.45));
    b.box(w - 0.036, 0.018, d - 0.032, 0, h - 0.02 - dr - 0.018, -0.006);
    fronts(b, w, h - 0.07 - dr, d, cols, 1, 0.05, d / 2 - 0.01, 'v');
    fronts(b, w, dr, d, cols, 1, h - 0.02 - dr, d / 2 - 0.01, 'h');
  },
  wallcabinet(b, w, d, h, o = {}) {
    carcass(b, w, h, d - 0.02, -0.01, 0.018, 0.018);
    b.box(w - 0.036, 0.018, d - 0.032, 0, PV(o.p, 'shelf', CSHELF[0](h), CSHELF[1](h), CSHELF[2](h)), -0.006);
    fronts(b, w, h - 0.02, d, Math.max(1, Math.round(w / 0.45)), 1, 0.01, d / 2 - 0.01, 'v');
  },
  // ── техника и сантехника ──
  stove(b, w, d, h) {                    // плита: дверца духовки откидывается вниз
    const D = d - 0.03, zc = -0.015, t = 0.03;
    carcass(b, w, h - 0.02, D, zc, t, 0.1);
    b.box(w - 2 * t, 0.012, D - 0.06, 0, 0.1 + (h - 0.3) / 2, zc, b.m2);
    b.box(w, 0.02, d, 0, h - 0.02, 0, std('#22262b', { roughness: 0.4 }));
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) b.cyl(0.5, 0.5, 0.006, sx * w * 0.22, h, sz * d * 0.2, std('#0d1014'), w * 0.3, w * 0.3);
    b.box(w - 0.006, 0.12, 0.03, 0, h - 0.145, d / 2 - 0.015, b.m3);
    for (let i = 0; i < 4; i++) b.cyl(0.018, 0.018, 0.02, (i - 1.5) * w * 0.2, h - 0.095, d / 2 + 0.008, b.m2).rotation.x = Math.PI / 2;
    const dh = h - 0.26;
    b.part(0, 0.1, d / 2 - 0.015, { kind: 'turn', axis: 'x', sign: 1, ang: 1.5 }, () => {
      b.box(w - 0.006, dh, 0.03, 0, 0.004, 0, b.m3);
      b.box(w * 0.6, dh * 0.5, 0.006, 0, dh * 0.22, 0.016, std('#1a1d22', { roughness: 0.3 }));
      b.box(w * 0.7, 0.02, 0.03, 0, dh - 0.06, 0.03, b.m2);
    });
  },
  toilet(b, w, d, h, o = {}) {           // крышка поднимается
    const sh = seatOf('toilet', h, o.p), tk = Math.min(0.2, d * 0.28), white = b.m;
    b.box(w, h - sh + 0.02, tk, 0, sh - 0.02, -d / 2 + tk / 2, white);
    b.cyl(0.3, 0.22, sh * 0.55, 0, 0, 0.02, white, w * 0.9, (d - tk) * 0.9);
    b.cyl(0.5, 0.36, sh * 0.45, 0, sh * 0.55 - 0.02, tk / 2, white, w * 0.86, d - tk);
    b.part(0, sh + 0.005, -d / 2 + tk + 0.01, { kind: 'turn', axis: 'x', sign: -1, ang: 1.65 }, () => {
      const lid = new THREE.Mesh(new THREE.CylinderGeometry(0.5, 0.5, 0.025, 28), b.m3);
      lid.scale.set(w * 0.86, 1, d - tk - 0.02); lid.position.set(0, 0.0125, (d - tk - 0.02) / 2);
      b.finish(lid);
    });
  },
  sink(b, w, d, h) {                     // раковина на тумбе с дверцами
    const t = 0.05, H = h - t;
    carcass(b, w, H, d - 0.04, -0.02, 0.018, 0.08);
    fronts(b, w, H - 0.09, d, Math.max(1, Math.round(w / 0.45)), 1, 0.08, d / 2 - 0.03, 'v');
    b.box(w, t, d, 0, H, 0, std('#f4f4f1', { roughness: 0.3 }));
    b.cyl(0.5, 0.5, 0.008, 0, h - 0.004, 0.02, std('#cfe4ee', { roughness: 0.3 }), w * 0.62, d * 0.55);
    b.cyl(0.014, 0.014, 0.16, 0, h, -d / 2 + 0.07, b.m2);
    b.box(0.024, 0.02, 0.12, 0, h + 0.14, -d / 2 + 0.12, b.m2);
  },
  shower(b, w, d, h) {                   // душевая кабина со стеклянной дверью
    b.box(w, 0.08, d, 0, 0, 0, std('#f1f1ee'));
    const p = 0.03;
    for (const [x, z] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) b.box(p, h - 0.08, p, x * (w / 2 - p / 2), 0.08, z * (d / 2 - p / 2), b.m2);
    b.box(w - 2 * p, h - 0.1, 0.008, 0, 0.08, -d / 2 + p / 2, glassM());
    for (const s of [-1, 1]) b.box(0.008, h - 0.1, d - 2 * p, s * (w / 2 - p / 2), 0.08, 0, glassM());
    b.cyl(0.012, 0.012, h - 0.5, -w / 2 + 0.12, 0.3, -d / 2 + 0.08, b.m2);
    b.cyl(0.5, 0.5, 0.02, -w / 2 + 0.2, h - 0.22, -d / 2 + 0.16, b.m2, 0.2, 0.2);
    b.part(-w / 2 + p, 0.08, d / 2 - p / 2, { kind: 'door', sign: -1, ang: 1.6 }, () => {
      b.box(w - 2 * p, h - 0.1, 0.008, (w - 2 * p) / 2, 0, 0, glassM());
      b.box(0.02, 0.3, 0.03, w - 2 * p - 0.06, Math.min(1.0, h / 2), 0.02, b.m2);
    });
  },
  // ── растения и декор ──
  ficus(b, w, d, h) {
    const ph = Math.min(0.32, h * 0.2);
    pot(b, w * 0.5, d * 0.5, ph);
    b.cyl(0.02, 0.03, h * 0.5, 0, ph, 0, std('#7a5a3c'));
    const m2 = std(b.m.color.clone().multiplyScalar(0.85));
    blob(b, 0, h * 0.74, 0, w * 0.8, h * 0.5, d * 0.8);
    blob(b, -w * 0.22, h * 0.6, d * 0.12, w * 0.55, h * 0.3, d * 0.55, m2);
    blob(b, w * 0.2, h * 0.86, -d * 0.1, w * 0.5, h * 0.26, d * 0.5, m2);
  },
  palm(b, w, d, h) {
    const ph = Math.min(0.3, h * 0.18), top = h * 0.72;
    pot(b, w * 0.4, d * 0.4, ph);
    b.cyl(0.025, 0.04, top - ph, 0, ph, 0, std('#7a5a3c'));
    for (let i = 0; i < 8; i++) {                         // листья веером, концы свисают
      const a = (i / 8) * Math.PI * 2, L = w * 0.48, leaf = blob(b, Math.sin(a) * L * 0.5, top + (i % 2 ? 0.02 : h * 0.1), Math.cos(a) * L * 0.5, 0.14, 0.03, L, b.m, 0);
      leaf.rotation.order = 'YXZ';
      leaf.rotation.set(i % 2 ? 0.35 : -0.25, a, 0);
    }
    blob(b, 0, top + h * 0.12, 0, 0.1, h * 0.3, 0.1);
  },
  cactus(b, w, d, h) {
    const ph = Math.min(0.14, h * 0.25);
    pot(b, w * 0.8, d * 0.8, ph);
    blob(b, 0, ph + (h - ph) / 2, 0, w * 0.42, h - ph, d * 0.42);
    blob(b, -w * 0.3, ph + (h - ph) * 0.5, 0, w * 0.24, (h - ph) * 0.45, d * 0.24);
    blob(b, w * 0.3, ph + (h - ph) * 0.62, 0, w * 0.22, (h - ph) * 0.36, d * 0.22);
  },
  sansev(b, w, d, h) {                   // пучок высоких острых листьев
    const ph = Math.min(0.22, h * 0.28);
    pot(b, w * 0.85, d * 0.85, ph);
    const m2 = std(b.m.color.clone().multiplyScalar(0.8));
    [[0, 0, 1, 0], [-0.2, 0.1, 0.8, 0.5], [0.2, -0.08, 0.86, 1.2], [0.05, 0.2, 0.7, 2.1], [-0.1, -0.2, 0.62, 2.8], [0.24, 0.16, 0.55, 0.9]].forEach(([x, z, k, a], i) => {
      const leaf = new THREE.Mesh(new THREE.ConeGeometry(0.5, 1, 4), i % 2 ? m2 : b.m), lh = (h - ph) * k;
      leaf.scale.set(w * 0.2, lh, d * 0.06); leaf.position.set(x * w, ph + lh / 2, z * d); leaf.rotation.y = a;
      b.finish(leaf);
    });
  },
  flowers(b, w, d, h) {                  // ваза с цветами
    const vh = h * 0.45;
    b.cyl(0.3, 0.5, vh, 0, 0, 0, std('#dfe6ea', { roughness: 0.3 }), w * 0.45, d * 0.45);
    const green = std('#5f8f4e');
    [[-0.25, 0.1, 1], [0.2, 0.2, 0.9], [0, -0.22, 0.95], [0.28, -0.12, 0.8], [-0.12, -0.05, 0.86]].forEach(([x, z, k]) => {
      b.seg([0, vh * 0.8, 0], [x * w, h * k - 0.04, z * d], 0.006, green);
      blob(b, x * w, h * k - 0.04, z * d, w * 0.26, 0.08, d * 0.26, b.m, 0);
    });
  },
  roundrug(b, w, d, h) { b.cyl(0.5, 0.5, h, 0, 0, 0, b.m, w, d); },
  mirror(b, w, d, h) {
    b.box(w, h, d, 0, 0, 0, b.m2);
    b.box(w - 0.06, h - 0.06, 0.006, 0, 0.03, d / 2, std('#c9d6dc', { roughness: 0.08, metalness: 0.6 }));
  },
  // Деревянный человечек художника: яйцо-голова, грудь клином, шар-талия, таз колоколом, конечности на шарах.
  // Позы: stand — стоит (начало координат под ступнями); sit — сидит на краю, голени свисают; sitf — сидит, ноги вперёд;
  // lie — лежит на спине, головой в −Z.
  human(b, w, d, h, o = {}) {
    const k = h / 1.75, pose = o.pose || 'stand', sit = pose === 'sit' || pose === 'sitf';
    const root = b.g, fig = new THREE.Group();
    b.g = fig;
    const mj = std(b.m.color.clone().multiplyScalar(0.88));
    const V = (p) => new THREE.Vector3(p[0] * k, p[1] * k, p[2] * k);
    const ell = (p, r, m = b.m) => {                      // эллипсоид
      const mesh = new THREE.Mesh(new THREE.SphereGeometry(1, 20, 14), m);
      mesh.position.copy(V(p)); mesh.scale.set(r[0] * k, r[1] * k, r[2] * k);
      return b.finish(mesh);
    };
    const joint = (p, r) => ell(p, [r, r, r], mj);
    const limb = (p, q, r1, r2) => {                      // конус от p (радиус r1) к q (радиус r2)
      const a = V(p), c = V(q), dir = c.clone().sub(a), len = Math.max(dir.length(), 0.004);
      const mesh = new THREE.Mesh(new THREE.CylinderGeometry(r2 * k, r1 * k, len, 20), b.m);
      mesh.position.copy(a).add(c).multiplyScalar(0.5);
      mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.multiplyScalar(1 / len));
      return b.finish(mesh);
    };
    const tub = (y0, y1, rBot, rTop, sz) => {             // тело вращения, сплюснутое по глубине
      const mesh = new THREE.Mesh(new THREE.CylinderGeometry(rTop * k, rBot * k, (y1 - y0) * k, 24), b.m);
      mesh.position.set(0, ((y0 + y1) / 2) * k, 0); mesh.scale.z = sz;
      return b.finish(mesh);
    };
    const py = sit ? 0.1 : 0.95;                          // высота тазобедренных шаров
    tub(py - 0.04, py + 0.13, 0.15, 0.1, 0.72);           // таз
    ell([0, py - 0.04, 0], [0.15, 0.06, 0.108]);
    joint([0, py + 0.17, 0], 0.072);                      // талия
    tub(py + 0.21, py + 0.5, 0.105, 0.19, 0.6);           // грудь
    ell([0, py + 0.5, 0], [0.19, 0.04, 0.114]);
    joint([0, py + 0.56, 0], 0.04);                       // шея
    ell([0, py + 0.69, 0.005], [0.083, 0.115, 0.095]);    // голова
    for (const s of [-1, 1]) {
      const sh = [s * 0.235, py + 0.46, 0];
      const el = sit ? [s * 0.25, py + 0.2, 0.04] : [s * 0.255, py + 0.19, 0];
      const wr = sit ? [s * 0.2, py + 0.08, 0.26] : [s * 0.255, py - 0.05, 0.03];
      joint(sh, 0.052); limb(sh, el, 0.046, 0.038);
      joint(el, 0.036); limb(el, wr, 0.037, 0.028);
      joint(wr, 0.027);
      if (sit) ell([wr[0], wr[1] - 0.005, wr[2] + 0.075], [0.036, 0.02, 0.08]);
      else ell([wr[0], wr[1] - 0.085, wr[2]], [0.022, 0.085, 0.038]);   // кисть-лепесток
      const x = s * 0.085, hip = [x, py - 0.05, 0];
      const kn = pose === 'stand' || pose === 'lie' ? [x, 0.51, 0] : [x, py - 0.03, 0.43];
      const an = pose === 'sit' ? [x, py - 0.45, 0.43] : pose === 'sitf' ? [x, py - 0.045, 0.84] : [x, 0.085, 0];
      joint(hip, 0.062); limb(hip, kn, 0.066, 0.05);
      joint(kn, 0.047); limb(kn, an, 0.048, 0.034);
      joint(an, 0.032);
      if (pose === 'sitf') ell([x, an[1] + 0.075, an[2] + 0.035], [0.04, 0.115, 0.03]);
      else ell([x, an[1] - 0.055, an[2] + 0.075], [0.042, 0.03, 0.12]);   // ступня
    }
    b.g = root;
    if (pose === 'lie') { fig.rotation.x = -Math.PI / 2; fig.position.set(0, 0.115 * k, 0.875 * k); }
    root.add(fig);
  },


};

// ───── компьютерные столы Г и П (Kranz, ZAMM) ─────
// Данные — подборка Дэна (OFFX, 30.11.2026). A — глубина основного крыла (вдоль задней стороны, на всю ширину w),
// S — глубина бокового крыла (вдоль d); side 1 — боковое крыло справа, −1 — слева; U — П-образный (крылья с обеих сторон).
// top — высота столешницы; extra — надстройка над ней (стеллаж, полка, подставка), входит в общую высоту h.
// Kranz: рама из тонких чёрных труб. ZAMM: опоры из профиля 60×30 мм — P (П), O, trap (трапеция), rtrap (обратная), T.
export const DESK = {
  kranz_adnz004: { top: 0.75, A: 0.6, S: 0.5, t: 0.015, frame: '#1e1e1e', store: ['drawer', 'shelf'] },
  kranz_adnz016: { top: 0.75, A: 0.6, S: 0.45, frame: '#1e1e1e' },
  kranz_x002: { top: 0.75, extra: 0.12, A: 0.6, S: 0.45, frame: '#1e1e1e', store: ['shelf', 'stand'] },
  kranz_djz019: { top: 0.76, A: 0.7, S: 0.5, frame: '#1e1e1e', store: ['drawer2', 'shelf'] },
  kranz_rack: { top: 0.75, extra: 0.79, A: 0.6, S: 0.45, frame: '#1e1e1e', store: ['rack'] },
  kranz_adnz005: { U: true, top: 0.75, extra: 0.35, A: 0.5, S: 0.325, frame: '#1e1e1e', store: ['tumba', 'upshelf', 'stand'] },
  zamm_format: { top: 0.745, A: 0.6, S: 0.4, side: -1, legs: 'P', frame: '#f1f0ea' },
  zamm_zeta: { top: 0.745, A: 0.8, S: 0.6, legs: 'O', frame: '#a5a8a6' },
  zamm_iris: { top: 0.745, A: 0.6, S: 0.4, side: -1, legs: 'rtrap', frame: '#f1f0ea' },
  zamm_kontur: { top: 0.745, A: 0.6, S: 0.5, legs: 'trap', frame: '#0a0a0a' },
  zamm_alfa2l: { top: 0.745, A: 0.7, S: 0.7, legs: 'T', frame: '#f1f0ea', screen: 'ldsp' },
  zamm_alfa2m: { top: 0.745, A: 0.7, S: 0.7, side: -1, legs: 'O', frame: '#0a0a0a', screen: 'metal' },
};
// Брус между двумя точками (наклонные стойки трапеций): сечение a × c.
function beam(b, p, q, a, c, m) {
  const A = new THREE.Vector3(...p), B = new THREE.Vector3(...q), dir = B.clone().sub(A), len = Math.max(dir.length(), 0.004);
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(a, len, c), m);
  mesh.position.copy(A).add(B).multiplyScalar(0.5);
  mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.multiplyScalar(1 / len));
  return b.finish(mesh);
}
// Опора ZAMM в своей плоскости: u — вдоль пролёта L, y — вверх до H; at(u, y) переводит в координаты стола.
// swap — опора поперёк x: у бруса вдоль x вертикальна первая сторона сечения, поэтому сечение меняется местами.
function zammLeg(b, kind, L, H, at, m, swap = false) {
  const P = 0.03, Q = 0.06, bar = (u1, y1, u2, y2) => beam(b, at(u1, y1), at(u2, y2), swap ? Q : P, swap ? P : Q, m), e = L / 2 - P / 2, yt = H - Q / 2, yb = Q / 2;
  if (kind === 'T') { bar(0, yb, 0, yt); bar(-L / 2, yt, L / 2, yt); bar(-L * 0.45, yb, L * 0.45, yb); return; }
  const lo = kind === 'rtrap' ? e * 0.5 : e, hi = kind === 'trap' ? e * 0.55 : e;
  for (const s of [-1, 1]) bar(s * lo, kind === 'P' ? 0 : yb, s * hi, yt);
  bar(-L / 2, yt, L / 2, yt);
  if (kind !== 'P') bar(-lo - P / 2, yb, lo + P / 2, yb);
}
function cdesk(b, w, d, h, s) {
  const sx = s.U ? 1 : (s.side || 1), X = (x) => sx * x;
  const box = (W, H, D, x, y, z, m = b.m) => b.box(W, H, D, X(x), y, z, m);
  const t = s.t || 0.025, extra = s.extra || 0, ty = Math.max(0.1, h * s.top / (s.top + extra)), uy = ty - t;
  const A = Math.min(s.A, d * 0.8), S = Math.min(s.S, w * (s.U ? 0.3 : 0.45)), L = d - A;
  const x0 = -w / 2, x1 = w / 2, z0 = -d / 2, z1 = d / 2, zf = z0 + A + L / 2;
  const fm = std(s.frame), fm2 = std(new THREE.Color(s.frame).multiplyScalar(0.72));
  // столешница: основное крыло на всю ширину вдоль задней стороны и боковые крылья вперёд
  box(w, t, A, 0, uy, z0 + A / 2);
  box(S, t, L, x1 - S / 2, uy, zf);
  if (s.U) box(S, t, L, x0 + S / 2, uy, zf);
  if (s.legs) {                                  // ZAMM: три опоры, столешница парящая, траверсы под ней
    const e = 0.06, i = 0.05, H = uy - 0.004;
    const along = (xc, zc) => (u, y) => [X(xc), y, zc + u], across = (xc, zc) => (u, y) => [X(xc + u), y, zc];
    zammLeg(b, s.legs, A - 2 * i, H, along(x0 + e, z0 + A / 2), fm);
    zammLeg(b, s.legs, A - 2 * i, H, along(x1 - e, z0 + A / 2), fm);
    zammLeg(b, s.legs, S - 2 * i, H, across(x1 - S / 2, z1 - e), fm, true);
    box(w - 2 * e, 0.06, 0.03, 0, H - 0.06, z0 + A / 2, fm);
    box(0.03, 0.06, L + A / 2 - e, x1 - e, H - 0.06, (z0 + A / 2 + z1 - e) / 2, fm);
  } else {                                       // Kranz: тонкие трубы по углам и обвязка под столешницей
    const i = 0.04, r = 0.015, ry = uy - 0.04;
    const pts = s.U
      ? [[x0 + i, z0 + i], [x1 - i, z0 + i], [x0 + i, z1 - i], [x0 + S - i, z1 - i], [x1 - i, z1 - i], [x1 - S + i, z1 - i]]
      : [[x0 + i, z0 + i], [x0 + i, z0 + A - i], [x1 - i, z0 + i], [x1 - i, z1 - i], [x1 - S + i, z1 - i]];
    for (const [x, z] of pts) b.seg([X(x), 0, z], [X(x), uy, z], r, fm);
    const rail = (xa, za, xb, zb) => b.seg([X(xa), ry, za], [X(xb), ry, zb], r * 0.8, fm);
    rail(x0 + i, z0 + i, x1 - i, z0 + i);
    rail(x1 - i, z0 + i, x1 - i, z1 - i);
    rail(x1 - S + i, z1 - i, x1 - i, z1 - i);
    if (s.U) { rail(x0 + i, z0 + i, x0 + i, z1 - i); rail(x0 + i, z1 - i, x0 + S - i, z1 - i); }
    else rail(x0 + i, z0 + i, x0 + i, z0 + A - i);
  }
  const free0 = s.U ? x0 + S : x0, free1 = x1 - S, fc = (free0 + free1) / 2, fw = free1 - free0;
  for (const k of s.store || []) {
    if (k === 'drawer' || k === 'drawer2') {       // подвесные ящики под основным крылом, у левого края
      const n = k === 'drawer2' ? 2 : 1, dw = Math.min(0.4, fw * 0.4), dh = Math.min(0.12, uy / (n + 0.5)), dd = Math.max(0.05, Math.min(0.4, A - 0.1)), xc = free0 + 0.08 + dw / 2;
      for (let j = 0; j < n; j++) {
        const y = uy - (j + 1) * dh;
        box(dw, dh - 0.004, dd, xc, y, z0 + A - 0.05 - dd / 2, b.m2);
        box(Math.min(0.14, dw * 0.4), 0.014, 0.016, xc, y + dh * 0.55, z0 + A - 0.05 + 0.008, fm);
      }
    } else if (k === 'shelf') {                    // нижняя полка под боковым крылом
      const i = 0.04, sy = Math.min(0.15, uy * 0.25), sz0 = z0 + A, sz1 = z1 - i;   // перёд лежит на передних ножках, сзади свои две
      box(S - 2 * i, 0.018, sz1 - sz0, x1 - S / 2, sy, (sz0 + sz1) / 2, b.m2);
      for (const x of [x1 - S + i, x1 - i]) b.seg([X(x), 0, sz0 + i], [X(x), sy, sz0 + i], 0.012, fm);
    } else if (k === 'stand' && ty < h) {          // подставка под монитор на основном крыле, у стены
      const sw = Math.min(0.9, fw * 0.7), sh = h - ty, sd = Math.min(0.24, A * 0.45);
      box(sw, 0.018, sd, fc, ty + sh - 0.018, z0 + 0.02 + sd / 2);
      for (const e of [-1, 1]) box(0.018, sh - 0.018, sd, fc + e * (sw / 2 - 0.009), ty, z0 + 0.02 + sd / 2, b.m2);
    } else if (k === 'rack' && h - ty > 0.2) {     // стеллаж-надстройка над боковым крылом во всю длину
      const rh = h - ty, rd = Math.min(0.26, S * 0.6), n = Math.max(1, Math.round(rh / 0.3)), xc = x1 - rd / 2;
      for (const z of [z0 + 0.009, z1 - 0.009]) box(rd, rh, 0.018, xc, ty, z, b.m2);
      box(0.012, rh, d - 0.036, x1 - 0.006, ty, 0, b.m2);
      for (let j = 1; j <= n; j++) box(rd - 0.012, 0.018, d - 0.036, xc - 0.006, ty + j * (rh - 0.018) / n, 0);
    } else if (k === 'tumba') {                    // тумба под левым крылом: открытый каркас и 3 тканевых ящика
      const tw = Math.max(0.1, S - 0.13), tz = Math.max(0.05, Math.min(0.45, L - 0.1)), tc = z1 - 0.065 - tz / 2, xc = x0 + S / 2, th = uy - 0.02, dh = (th - 0.04) / 3;
      for (const e of [-1, 1]) box(0.015, th, tz, xc + e * (tw / 2 - 0.0075), 0, tc, fm2);
      for (let j = 0; j < 3; j++) box(tw - 0.03, dh - 0.02, tz - 0.04, xc, 0.03 + j * dh, tc, std('#4a4a4a'));   // ящики во всю ширину между стенками
    } else if (k === 'upshelf' && h - ty > 0.1) {  // полка над правым крылом на двух стойках
      const xc = x1 - S / 2;
      box(S - 0.02, 0.018, L - 0.02, xc, h - 0.018, zf);
      for (const z of [zf - L / 2 + 0.03, zf + L / 2 - 0.03]) b.seg([X(xc), ty, z], [X(xc), h - 0.018, z], 0.012, fm);
    }
  }
  if (s.screen) {                                // экран-царга под основным крылом у задней кромки
    const metal = s.screen === 'metal', sh = Math.min(0.3, uy * 0.4);   // от низа столешницы, концами в опоры, в плоскости задних стоек
    box(w - 0.12, sh, metal ? 0.004 : 0.018, 0, uy - sh, z0 + 0.065, metal ? fm : b.m);
  }
}
for (const type in DESK) BUILD[type] = (b, w, d, h) => cdesk(b, w, d, h, DESK[type]);

// ───── компьютерные столы магазина АКМ-мебель (бренд DX и линейки ULTRAGRIP, IMPERIAL, PRESIDENT, APOLLO) ─────
// Данные — akm.json (OFFX, 01.12.2026, 214 записей): одна карточка на модель, цветовые и рамные варианты (BLACK/WHITE, SOFT, ECO…)
// сведены в одну, цвет столешницы — первого варианта (в Табуретке цвет меняется отдельно). Размеры в метрах.
// n — название; f — форма: I прямой, L Г-образный, U П-образный (центр и два крыла), C трапеция с полукруглым вырезом (COPTER).
// top — высота столешницы, t — её толщина; h выше top — надставка или стеллаж над столешницей.
// hmax — верх электроподъёма (справочно: болванка стоит в положении сидя).
// A, S, side, parts — как у DESK: A глубина основного крыла, S боковых, side −1 — крыло слева; parts: 3 — составная столешница.
// cut: trap / arc — эргономичный вырез спереди (прямые), corner — угол Г заполнен косым скосом (PUZZLE, APOLLO), diag — скошенный перед (STEALTH).
// legs: sq — рамы из квадратной трубы, trap — трапеции, tele — телескопические колонны электроподъёма, panel — боковины ЛДСП.
// st — хранение: tumba (тумба с dn ящиками), tumbaS (тумба под боковым крылом), corner (угловой стеллаж), stand (надставка
// под монитор), rack (стеллаж-стойка над столешницей), pull (выдвижная вторая столешница), drawer (подвесной ящик).
export const AKM = {
  akm_apollo: { n: 'APOLLO', f: 'L', w: 2.15, d: 1.64, h: 0.75, top: 0.75, t: 0.022, side: 1, A: 0.7, S: 0.6, cut: 'corner', dn: 3, legs: 'sq', st: ['tumba'], c: '#f2f2f2', fr: '#1e1e1e' },  // 1 вар.
  akm_bekant_director: { n: 'DX BEKANT DIRECTOR', f: 'L', w: 2, d: 1.5, h: 0.76, top: 0.76, t: 0.022, side: 1, A: 0.7, S: 0.55, parts: 3, dn: 3, legs: 'sq', st: ['tumba', 'tumbaS'], c: '#d2b48c', fr: '#1e1e1e' },  // 4 вар.
  // PLUS: без металла, стоит на двух тумбах; форма по фото АКМ (сонома, 0002b/0002a). Старый тип — правый, левый — зеркало
  akm_bekant_director_plus: { n: 'DX BEKANT DIRECTOR PLUS правый', f: 'DP', w: 2, d: 1.5, h: 0.76, top: 0.76, t: 0.022, side: 1, c: '#cdb089', fr: '#1e1e1e' },  // сонома
  akm_bekant_director_plus_l: { n: 'DX BEKANT DIRECTOR PLUS левый', f: 'DP', w: 2, d: 1.5, h: 0.76, top: 0.76, t: 0.022, side: -1, c: '#cdb089', fr: '#1e1e1e' },  // сонома, зеркало правого
  akm_bekant_el: { n: 'DX BEKANT ELECTRIC', f: 'L', w: 2, d: 1.1, h: 0.75, top: 0.75, t: 0.022, hmax: 1.32, side: 1, A: 0.65, S: 0.5, parts: 3, legs: 'tele', c: '#1e1e1e', fr: '#1e1e1e' },  // 4 вар.
  akm_bekant_perf_ecowood_r: { n: 'DX BEKANT PERFORMANCE ECO WOOD правый, белые края', f: 'BP', w: 2, d: 1.1, h: 0.76, top: 0.76, t: 0.022, side: 1, c: '#c9a57e', e: '#f2f2ef', fr: '#f2f2ef' },  // по фото (akm4, 05.12.2026): центр «эко вуд», края и опоры белые
  akm_bekant_performance: { n: 'DX BEKANT PERFORMANCE', f: 'L', w: 2, d: 1.1, h: 0.76, top: 0.76, t: 0.022, side: 1, A: 0.65, S: 0.5, parts: 3, legs: 'sq', c: '#1e1e1e', fr: '#ecebe6' },  // 12 вар.
  akm_bekant_plus_performance: { n: 'DX BEKANT PLUS PERFORMANCE', f: 'L', w: 2, d: 1.1, h: 0.76, top: 0.76, t: 0.022, side: 1, A: 0.65, S: 0.5, parts: 3, dn: 5, legs: 'sq', st: ['tumba'], c: '#1e1e1e', fr: '#1e1e1e' },  // 4 вар.
  akm_elite_symphony_el: { n: 'DX ELITE SYMPHONY ELECTRIC', f: 'L', w: 1.5, d: 1.5, h: 0.75, top: 0.75, t: 0.04, hmax: 1.3, side: 1, A: 0.8, S: 0.5, dn: 3, legs: 'tele', st: ['tumbaS'], c: '#5c3a21', fr: '#1e1e1e' },  // 2 вар.
  akm_hyperpuzzle_sport: { n: 'DX HYPERPUZZLE SPORT', f: 'L', w: 1.86, d: 1.86, h: 0.85, top: 0.75, t: 0.022, side: 1, A: 0.65, S: 0.65, cut: 'corner', dn: 5, legs: 'sq', st: ['tumba', 'tumbaS', 'corner', 'stand'], c: '#f2f2f2', fr: '#1e1e1e' },  // 1 вар.
  akm_king: { n: 'DX KING', f: 'L', w: 1.4, d: 1.2, h: 0.75, top: 0.75, t: 0.022, side: 1, A: 0.6, S: 0.45, legs: 'sq', st: ['drawer'], c: '#4b3621', fr: '#1e1e1e' },  // 1 вар.
  akm_megapuzzle: { n: 'DX MEGAPUZZLE', f: 'L', w: 1.86, d: 1.5, h: 0.75, top: 0.75, t: 0.022, side: 1, A: 0.65, S: 0.6, cut: 'corner', dn: 5, legs: 'sq', st: ['tumba', 'corner'], c: '#9a9a95', fr: '#1e1e1e' },  // 4 вар.
  akm_megapuzzle_sport: { n: 'DX MEGAPUZZLE SPORT правый', f: 'MP', w: 1.86, d: 1.5, h: 0.85, top: 0.75, t: 0.022, side: 1, c: '#cdb089', fr: '#1e1e1e' },  // 4 вар.; по чертежу (akm4, 05.12.2026): сонома, тумба 5 ящиков, О-рама, надставка
  akm_odyssey_1500_arena: { n: 'DX ODYSSEY 1500 ARENA', f: 'L', w: 1.5, d: 1.08, h: 0.78, top: 0.78, t: 0.022, side: 1, A: 0.6, S: 0.5, legs: 'sq', c: '#b22222', fr: '#1e1e1e' },  // 2 вар.
  akm_odyssey_1500_arena_sport: { n: 'DX ODYSSEY 1500 ARENA SPORT', f: 'L', w: 1.5, d: 1.18, h: 0.98, top: 0.75, t: 0.022, side: 1, A: 0.6, S: 0.5, legs: 'sq', st: ['stand'], c: '#9a9a95', fr: '#1e1e1e' },  // 2 вар.
  akm_odyssey_1500_el: { n: 'DX ODYSSEY 1500 ELECTRIC', f: 'L', w: 1.5, d: 1.09, h: 0.75, top: 0.75, t: 0.022, hmax: 1.22, side: 1, A: 0.6, S: 0.5, legs: 'tele', c: '#b22222', fr: '#1e1e1e' },  // 2 вар.
  akm_odyssey_bekant_el: { n: 'DX ODYSSEY BEKANT ELECTRIC', f: 'L', w: 1.8, d: 1.1, h: 0.75, top: 0.75, t: 0.022, hmax: 1.3, side: 1, A: 0.65, S: 0.5, legs: 'tele', c: '#c8a77a', fr: '#1e1e1e' },  // 2 вар.
  akm_odyssey_performance: { n: 'ODYSSEY PERFORMANCE', f: 'L', w: 1.8, d: 1.08, h: 0.76, top: 0.76, t: 0.022, side: 1, A: 0.6, S: 0.5, legs: 'sq', c: '#9a9a95', fr: '#1e1e1e' },  // 2 вар.
  akm_president_executive_set_el: { n: 'PRESIDENT EXECUTIVE SET ELECTRIC', f: 'L', w: 2, d: 1.5, h: 0.75, top: 0.75, t: 0.04, hmax: 1.23, side: 1, A: 0.9, S: 0.5, dn: 3, legs: 'tele', st: ['tumbaS'], c: '#b08a5a', fr: '#1e1e1e' },  // 2 вар.
  akm_puzzle: { n: 'DX PUZZLE', f: 'PZ', w: 1.5, d: 1.5, h: 0.75, top: 0.75, t: 0.022, side: 1, c: '#c8a77a', fr: '#1e1e1e' },  // 3 вар.; по чертежу (akm4, 05.12.2026): дуб Амберг, стыки «пазл», две О-рамы
  akm_puzzle_el: { n: 'DX PUZZLE ELECTRIC', f: 'L', w: 1.5, d: 1.5, h: 0.75, top: 0.75, t: 0.022, hmax: 1.25, side: 1, A: 0.6, S: 0.6, cut: 'corner', legs: 'tele', c: '#9a9a95', fr: '#ecebe6' },  // 2 вар.
  akm_puzzle_sport: { n: 'DX PUZZLE SPORT', f: 'L', w: 1.5, d: 1.5, h: 0.85, top: 0.75, t: 0.022, side: 1, A: 0.6, S: 0.6, cut: 'corner', legs: 'sq', st: ['corner', 'stand'], c: '#9a9a95', fr: '#1e1e1e' },  // 3 вар.
  akm_stealth: { n: 'DX STEALTH', f: 'L', w: 1.02, d: 1.02, h: 0.75, top: 0.75, t: 0.022, side: 1, A: 0.55, S: 0.55, cut: 'diag', legs: 'sq', c: '#c8a77a', fr: '#1e1e1e' },  // 2 вар.
  akm_stealth_el: { n: 'DX STEALTH ELECTRIC', f: 'L', w: 1.02, d: 1.02, h: 0.75, top: 0.75, t: 0.022, hmax: 1.22, side: 1, A: 0.55, S: 0.55, cut: 'diag', legs: 'tele', c: '#c8a77a', fr: '#1e1e1e' },  // 1 вар.
  akm_megabekant_performance: { n: 'DX MEGABEKANT PERFORMANCE', f: 'U', w: 2, d: 1.1, h: 0.76, top: 0.76, t: 0.022, A: 0.6, S: 0.5, parts: 3, legs: 'sq', c: '#9a9a95', fr: '#1e1e1e' },  // 2 вар.
  akm_copter: { n: 'DX COPTER', f: 'C', w: 1.75, d: 0.96, h: 0.78, top: 0.78, t: 0.016, legs: 'trap', c: '#d2b48c', fr: '#1e1e1e' },  // 2 вар.
  akm_copter_el: { n: 'DX COPTER ELECTRIC', f: 'C', w: 1.75, d: 0.96, h: 0.75, top: 0.75, t: 0.016, hmax: 1.38, legs: 'tele', c: '#f2f2f2', fr: '#ecebe6' },  // 2 вар.
  akm_arena: { n: 'DX ARENA', f: 'I', w: 1.5, d: 0.83, h: 0.8, top: 0.8, t: 0.022, legs: 'sq', c: '#c8a77a', fr: '#1e1e1e' },  // 2 вар.
  akm_arena_el: { n: 'DX ARENA ELECTRIC', f: 'I', w: 1.5, d: 0.83, h: 0.75, top: 0.75, t: 0.022, hmax: 1.25, legs: 'tele', c: '#d2b48c', fr: '#1e1e1e' },  // 1 вар.; ширина: семейство DX ARENA
  akm_arena_infinity: { n: 'DX ARENA INFINITY', f: 'AR', w: 1.5, d: 0.83, h: 0.76, top: 0.76, t: 0.022, hmax: 0.83, c: '#3a3d40', fr: '#1e1e1e' },  // 1 вар.; по фото (akm4, 05.12.2026): антрацит, рамы «песочные часы»; регулировка 64–81, болванка в положении 76
  akm_arena_performance: { n: 'DX ARENA PERFORMANCE', f: 'I', w: 1.5, d: 0.83, h: 0.76, top: 0.76, t: 0.022, legs: 'sq', c: '#8b5a2b', fr: '#1e1e1e' },  // 2 вар.; ширина: семейство DX ARENA
  akm_arena_plus: { n: 'DX ARENA PLUS', f: 'I', w: 1.5, d: 0.83, h: 1.21, top: 0.75, t: 0.022, legs: 'sq', st: ['stand'], c: '#d2b48c', fr: '#1e1e1e' },  // 1 вар.; ширина: семейство DX ARENA
  akm_arena_sport: { n: 'DX ARENA SPORT', f: 'I', w: 1.5, d: 0.92, h: 0.98, top: 0.75, t: 0.022, legs: 'sq', st: ['stand'], c: '#9a9a95', fr: '#1e1e1e' },  // 1 вар.; ширина: семейство DX ARENA
  akm_arena_sport_el: { n: 'DX ARENA SPORT ELECTRIC', f: 'I', w: 1.5, d: 0.92, h: 0.98, top: 0.75, t: 0.022, hmax: 1.28, legs: 'tele', st: ['stand'], c: '#9a9a95', fr: '#1e1e1e' },  // 1 вар.; ширина: семейство DX ARENA
  akm_arena_woodwork_lux: { n: 'DX ARENA WOODWORK LUX', f: 'I', w: 1.5, d: 0.83, h: 0.76, top: 0.76, t: 0.04, legs: 'sq', c: '#5c3a21', fr: '#1e1e1e' },  // 1 вар.; ширина: семейство DX ARENA
  akm_arena_woodwork_lux_el: { n: 'DX ARENA WOODWORK LUX ELECTRIC', f: 'I', w: 1.5, d: 0.83, h: 0.75, top: 0.75, t: 0.04, hmax: 1.25, legs: 'tele', c: '#d9b98a', fr: '#1e1e1e' },  // 1 вар.; ширина: семейство DX ARENA
  akm_bekant_liner: { n: 'DX BEKANT LINER', f: 'I', w: 2, d: 0.8, h: 0.76, top: 0.76, t: 0.022, legs: 'sq', c: '#3a3d40', fr: '#1e1e1e' },  // 2 вар.
  akm_bekant_liner_double_el: { n: 'BEKANT LINER DOUBLE ELECTRIC', f: 'I', w: 2, d: 0.9, h: 0.75, top: 0.75, t: 0.022, hmax: 1.32, legs: 'tele', c: '#d2b48c', fr: '#1e1e1e' },  // 2 вар.; ширина: семейство BEKANT LINER
  akm_bekant_liner_el: { n: 'DX BEKANT LINER ELECTRIC', f: 'I', w: 2, d: 0.8, h: 0.75, top: 0.75, t: 0.022, hmax: 1.32, legs: 'tele', c: '#9a9a95', fr: '#1e1e1e' },  // 2 вар.; ширина: семейство DX BEKANT LINER
  akm_bekant_liner_plus: { n: 'DX BEKANT LINER PLUS', f: 'I', w: 2, d: 0.8, h: 0.76, top: 0.76, t: 0.022, legs: 'sq', c: '#8b5a2b', fr: '#1e1e1e' },  // 4 вар.; ширина: семейство DX BEKANT LINER
  akm_carbon_el: { n: 'DX CARBON ELECTRIC', f: 'I', w: 1.2, d: 0.75, h: 0.77, top: 0.77, t: 0.022, hmax: 0.77, legs: 'tele', c: '#c8a77a', fr: '#1e1e1e' },  // 1 вар.; ширина: типичная
  akm_carbon_lite_el: { n: 'DX CARBON LITE ELECTRIC', f: 'I', w: 1.2, d: 0.75, h: 0.74, top: 0.74, t: 0.022, hmax: 0.74, legs: 'tele', c: '#b22222', fr: '#1e1e1e' },  // 2 вар.; ширина: типичная
  akm_colizeum: { n: 'DX COLIZEUM', f: 'I', w: 1.2, d: 0.85, h: 0.76, top: 0.76, t: 0.022, legs: 'sq', c: '#c8a77a', fr: '#1e1e1e' },  // 2 вар.; ширина: типичная
  akm_comfort: { n: 'DX COMFORT', f: 'I', w: 1.2, d: 0.85, h: 0.75, top: 0.75, t: 0.022, legs: 'sq', c: '#c8a77a', fr: '#1e1e1e' },  // 3 вар.; ширина: типичная
  akm_comfort_big: { n: 'DX COMFORT BIG', f: 'I', w: 1.2, d: 0.85, h: 1.49, top: 0.75, t: 0.022, legs: 'sq', st: ['stand'], c: '#f2f2f2', fr: '#1e1e1e' },  // 3 вар.; ширина: типичная
  akm_comfort_big_raptor: { n: 'DX COMFORT BIG RAPTOR', f: 'I', w: 1.2, d: 0.85, h: 1.52, top: 0.75, t: 0.022, legs: 'sq', st: ['stand'], c: '#d2b48c', fr: '#1e1e1e' },  // 2 вар.; ширина: типичная
  akm_comfort_el: { n: 'DX COMFORT ELECTRIC', f: 'I', w: 1.2, d: 0.85, h: 0.75, top: 0.75, t: 0.022, hmax: 1.25, legs: 'tele', c: '#4b3621', fr: '#1e1e1e' },  // 1 вар.; ширина: типичная
  akm_comfort_raptor: { n: 'DX COMFORT RAPTOR', f: 'I', w: 1.2, d: 0.85, h: 0.78, top: 0.78, t: 0.022, legs: 'sq', c: '#d2b48c', fr: '#1e1e1e' },  // 1 вар.; ширина: типичная
  akm_comfort_raptor_sport: { n: 'DX COMFORT RAPTOR SPORT', f: 'I', w: 1.2, d: 0.85, h: 0.91, top: 0.75, t: 0.022, legs: 'sq', st: ['stand'], c: '#ede3d1', fr: '#1e1e1e' },  // 1 вар.; ширина: типичная
  akm_comfort_sport: { n: 'DX COMFORT SPORT', f: 'I', w: 1.2, d: 0.85, h: 0.91, top: 0.75, t: 0.022, legs: 'sq', st: ['stand'], c: '#d2b48c', fr: '#1e1e1e' },  // 4 вар.; ширина: типичная
  akm_constructor: { n: 'DX CONSTRUCTOR', f: 'I', w: 1.2, d: 0.93, h: 0.97, top: 0.75, t: 0.022, legs: 'sq', st: ['stand'], c: '#ede3d1', fr: '#1e1e1e' },  // 3 вар.; ширина: типичная
  akm_elite_150_el: { n: 'DX ELITE 150 ELECTRIC', f: 'I', w: 1.5, d: 0.8, h: 0.75, top: 0.75, t: 0.04, hmax: 1.3, legs: 'tele', c: '#d9b98a', fr: '#1e1e1e' },  // 1 вар.; ширина: семейство DX ELITE 150
  akm_elite_infinity: { n: 'DX ELITE INFINITY', f: 'I', w: 1.2, d: 0.8, h: 0.84, top: 0.84, t: 0.04, legs: 'sq', c: '#d9b98a', fr: '#1e1e1e' },  // 1 вар.; ширина: типичная
  akm_elite_performance: { n: 'DX ELITE PERFORMANCE', f: 'I', w: 1.2, d: 0.8, h: 0.84, top: 0.84, t: 0.04, legs: 'sq', c: '#d9b98a', fr: '#1e1e1e' },  // 1 вар.; ширина: типичная
  akm_elite_ultra_el: { n: 'DX ELITE ULTRA ELECTRIC', f: 'I', w: 1.2, d: 0.8, h: 0.75, top: 0.75, t: 0.04, hmax: 1.3, legs: 'tele', c: '#d9b98a', fr: '#1e1e1e' },  // 1 вар.; ширина: типичная
  akm_enzo: { n: 'DX ENZO', f: 'I', w: 1.2, d: 0.84, h: 0.78, top: 0.78, t: 0.022, legs: 'sq', c: '#d2b48c', fr: '#1e1e1e' },  // 3 вар.; ширина: типичная
  akm_enzo_f1: { n: 'DX ENZO F1', f: 'I', w: 1.2, d: 0.91, h: 0.9, top: 0.75, t: 0.022, legs: 'sq', st: ['stand'], c: '#c8a77a', fr: '#1e1e1e' },  // 1 вар.; ширина: типичная
  akm_evolution: { n: 'DX EVOLUTION', f: 'I', w: 1.2, d: 0.8, h: 0.75, top: 0.75, t: 0.022, legs: 'sq', c: '#c8a77a', fr: '#1e1e1e' },  // 1 вар.; ширина: типичная
  akm_evolution_arena_plus: { n: 'DX EVOLUTION ARENA PLUS', f: 'I', w: 1.2, d: 0.8, h: 1.2, top: 0.75, t: 0.022, legs: 'sq', st: ['stand'], c: '#9a9a95', fr: '#1e1e1e' },  // 1 вар.; ширина: типичная
  akm_evolution_el: { n: 'DX EVOLUTION ELECTRIC', f: 'I', w: 1.2, d: 0.8, h: 0.75, top: 0.75, t: 0.022, hmax: 1.25, legs: 'tele', c: '#b22222', fr: '#1e1e1e' },  // 1 вар.; ширина: типичная
  akm_evolution_sport: { n: 'DX EVOLUTION SPORT', f: 'I', w: 1.2, d: 0.89, h: 0.75, top: 0.75, t: 0.022, legs: 'sq', c: '#f2f2f2', fr: '#1e1e1e' },  // 1 вар.; ширина: типичная
  akm_gladiator_performance: { n: 'DX GLADIATOR PERFORMANCE', f: 'I', w: 1.2, d: 0.86, h: 0.76, top: 0.76, t: 0.022, legs: 'sq', c: '#d2b48c', fr: '#1e1e1e' },  // 1 вар.; ширина: типичная
  akm_imperial_el: { n: 'IMPERIAL ELECTRIC', f: 'I', w: 1.2, d: 0.8, h: 0.75, top: 0.75, t: 0.04, hmax: 1.23, legs: 'tele', c: '#5c3a21', fr: '#1e1e1e' },  // 1 вар.; ширина: типичная
  akm_jaguar_arc: { n: 'DX JAGUAR ARC', f: 'I', w: 1.34, d: 0.92, h: 0.8, top: 0.8, t: 0.022, cut: 'arc', legs: 'sq', c: '#9a9a95', fr: '#1e1e1e' },  // 6 вар.
  akm_jaguar_trap: { n: 'DX JAGUAR TRAP', f: 'I', w: 1.34, d: 0.92, h: 0.8, top: 0.8, t: 0.022, cut: 'trap', legs: 'sq', c: '#1e1e1e', fr: '#ecebe6' },  // 7 вар.
  akm_legion_max: { n: 'DX LEGION MAX', f: 'I', w: 1.2, d: 0.9, h: 0.88, top: 0.75, t: 0.022, legs: 'sq', st: ['stand'], c: '#f2f2f2', fr: '#1e1e1e' },  // 1 вар.; ширина: типичная
  akm_luna: { n: 'DX LUNA', f: 'I', w: 1.2, d: 0.88, h: 0.75, top: 0.75, t: 0.022, legs: 'sq', c: '#9a9a95', fr: '#1e1e1e' },  // 1 вар.; ширина: типичная
  akm_luna_133: { n: 'DX LUNA 133', f: 'I', w: 1.33, d: 0.84, h: 0.75, top: 0.75, t: 0.022, cut: 'trap', legs: 'sq', c: '#9a9a95', fr: '#1e1e1e' },  // 2 вар.
  akm_luna_133_el: { n: 'DX LUNA 133 ELECTRIC', f: 'I', w: 1.33, d: 0.84, h: 0.75, top: 0.75, t: 0.022, hmax: 1.25, cut: 'trap', legs: 'tele', c: '#c8a77a', fr: '#1e1e1e' },  // 1 вар.; ширина: семейство DX LUNA 133
  akm_luna_133_sport: { n: 'DX LUNA 133 SPORT', f: 'I', w: 1.33, d: 0.84, h: 0.88, top: 0.75, t: 0.022, cut: 'trap', legs: 'sq', st: ['stand'], c: '#c8a77a', fr: '#1e1e1e' },  // 1 вар.; ширина: семейство DX LUNA 133
  akm_luna_133_sport_el: { n: 'DX LUNA 133 SPORT ELECTRIC', f: 'I', w: 1.33, d: 0.84, h: 0.88, top: 0.75, t: 0.022, hmax: 1.38, cut: 'trap', legs: 'tele', st: ['stand'], c: '#9a9a95', fr: '#1e1e1e' },  // 1 вар.; ширина: семейство DX LUNA 133
  akm_luna_el: { n: 'DX LUNA ELECTRIC', f: 'I', w: 1.2, d: 0.88, h: 0.75, top: 0.75, t: 0.022, hmax: 1.25, legs: 'tele', c: '#f2f2f2', fr: '#1e1e1e' },  // 1 вар.; ширина: типичная
  akm_luna_sport: { n: 'DX LUNA SPORT', f: 'I', w: 1.2, d: 0.88, h: 0.88, top: 0.75, t: 0.022, legs: 'sq', st: ['stand'], c: '#b22222', fr: '#1e1e1e' },  // 1 вар.; ширина: типичная
  akm_luna_sport_el: { n: 'DX LUNA SPORT ELECTRIC', f: 'I', w: 1.2, d: 0.88, h: 0.88, top: 0.75, t: 0.022, hmax: 1.38, legs: 'tele', st: ['stand'], c: '#f2f2f2', fr: '#1e1e1e' },  // 1 вар.; ширина: типичная
  akm_max_comfort_sport: { n: 'DX MAX COMFORT SPORT', f: 'I', w: 1.2, d: 0.85, h: 0.88, top: 0.75, t: 0.022, legs: 'sq', st: ['stand'], c: '#ede3d1', fr: '#1e1e1e' },  // 1 вар.; ширина: типичная
  akm_monaco: { n: 'DX MONACO', f: 'I', w: 1.2, d: 0.83, h: 0.77, top: 0.77, t: 0.022, legs: 'trap', c: '#1e1e1e', fr: '#ecebe6' },  // 7 вар.; ширина: типичная
  akm_monaco_arena: { n: 'DX MONACO ARENA', f: 'I', w: 1.2, d: 0.83, h: 0.8, top: 0.8, t: 0.022, legs: 'sq', c: '#c8a77a', fr: '#ecebe6' },  // 2 вар.; ширина: типичная
  akm_monaco_el: { n: 'DX MONACO ELECTRIC', f: 'I', w: 1.2, d: 0.83, h: 0.75, top: 0.75, t: 0.022, hmax: 1.33, legs: 'tele', c: '#4b3621', fr: '#ecebe6' },  // 1 вар.; ширина: типичная
  akm_monarch_el: { n: 'DX MONARCH ELECTRIC', f: 'I', w: 1.2, d: 0.9, h: 0.75, top: 0.75, t: 0.04, hmax: 1.29, legs: 'tele', c: '#b08a5a', fr: '#1e1e1e' },  // 1 вар.; ширина: типичная
  akm_mustang: { n: 'DX MUSTANG', f: 'I', w: 1.2, d: 0.67, h: 0.84, top: 0.84, t: 0.022, legs: 'sq', c: '#d2b48c', fr: '#1e1e1e' },  // 1 вар.; ширина: типичная
  akm_panther: { n: 'DX PANTHER', f: 'I', w: 1.2, d: 0.94, h: 0.82, top: 0.82, t: 0.022, legs: 'sq', c: '#7cb342', fr: '#1e1e1e' },  // 2 вар.; ширина: типичная
  akm_phantom_arena: { n: 'DX PHANTOM ARENA', f: 'I', w: 1.2, d: 0.92, h: 0.75, top: 0.75, t: 0.022, legs: 'sq', c: '#c8a77a', fr: '#1e1e1e' },  // 1 вар.; ширина: типичная
  akm_phantom_el: { n: 'DX PHANTOM ELECTRIC', f: 'I', w: 1.2, d: 0.92, h: 0.75, top: 0.75, t: 0.022, hmax: 1.22, legs: 'tele', c: '#c8a77a', fr: '#1e1e1e' },  // 1 вар.; ширина: типичная
  akm_pro: { n: 'DX PRO', f: 'I', w: 1.2, d: 0.92, h: 0.75, top: 0.75, t: 0.022, legs: 'sq', c: '#1e1e1e', fr: '#1e1e1e' },  // 2 вар.; ширина: типичная
  akm_pro_big: { n: 'DX PRO BIG', f: 'I', w: 1.4, d: 0.92, h: 1.48, top: 0.75, t: 0.022, cut: 'trap', dn: 3, legs: 'sq', st: ['tumba', 'stand'], c: '#f2f2f2', fr: '#1e1e1e' },  // 2 вар.
  akm_pro_max: { n: 'DX PRO MAX', f: 'I', w: 1.2, d: 0.92, h: 0.88, top: 0.75, t: 0.022, legs: 'sq', st: ['stand'], c: '#f2f2f2', fr: '#1e1e1e' },  // 1 вар.; ширина: типичная
  akm_pro_sport: { n: 'DX PRO SPORT', f: 'I', w: 1.2, d: 0.92, h: 0.88, top: 0.75, t: 0.022, legs: 'sq', st: ['stand'], c: '#f2f2f2', fr: '#1e1e1e' },  // 2 вар.; ширина: типичная
  akm_puma: { n: 'DX PUMA', f: 'I', w: 1.2, d: 0.94, h: 0.81, top: 0.81, t: 0.022, legs: 'sq', c: '#9a9a95', fr: '#ecebe6' },  // 6 вар.; ширина: типичная
  akm_rocket: { n: 'DX ROCKET', f: 'I', w: 0.88, d: 0.78, h: 1.35, top: 0.75, t: 0.022, legs: 'sq', st: ['rack'], c: '#c8a77a', fr: '#1e1e1e' },  // 2 вар.
  akm_start_arena_plus: { n: 'DX START ARENA PLUS', f: 'I', w: 1.2, d: 0.7, h: 1.2, top: 0.75, t: 0.022, legs: 'sq', st: ['stand'], c: '#c8a77a', fr: '#1e1e1e' },  // 1 вар.; ширина: типичная
  akm_start_el: { n: 'DX START ELECTRIC', f: 'I', w: 1.2, d: 0.7, h: 0.75, top: 0.75, t: 0.022, hmax: 1.28, legs: 'tele', c: '#c8a77a', fr: '#1e1e1e' },  // 1 вар.; ширина: типичная
  akm_turbo: { n: 'DX TURBO', f: 'I', w: 1, d: 0.82, h: 2, top: 0.75, t: 0.022, legs: 'panel', st: ['pull', 'rack'], c: '#c8a77a', fr: '#1e1e1e' },  // 2 вар.
  akm_ultragrip_el: { n: 'ULTRAGRIP ELECTRIC', f: 'I', w: 1.2, d: 0.75, h: 0.75, top: 0.75, t: 0.04, hmax: 1.25, legs: 'tele', c: '#5c3a21', fr: '#1e1e1e' },  // 1 вар.; ширина: типичная
  akm_ultragrip_infinity: { n: 'ULTRAGRIP INFINITY', f: 'I', w: 1.2, d: 0.75, h: 0.83, top: 0.83, t: 0.04, legs: 'sq', c: '#5c3a21', fr: '#1e1e1e' },  // 1 вар.; ширина: типичная
  akm_ultragrip_smart: { n: 'ULTRAGRIP SMART', f: 'I', w: 1.2, d: 0.75, h: 0.84, top: 0.84, t: 0.04, legs: 'sq', c: '#d9b98a', fr: '#1e1e1e' },  // 1 вар.; ширина: типичная
  akm_uno: { n: 'DX UNO', f: 'I', w: 1.2, d: 0.71, h: 0.77, top: 0.77, t: 0.022, legs: 'trap', c: '#c8a77a', fr: '#ecebe6' },  // 7 вар.; ширина: типичная
  akm_uno_arena: { n: 'DX UNO ARENA', f: 'I', w: 1.2, d: 0.71, h: 0.9, top: 0.75, t: 0.022, legs: 'sq', st: ['stand'], c: '#8b5a2b', fr: '#ecebe6' },  // 2 вар.; ширина: типичная
  akm_uno_el: { n: 'DX UNO ELECTRIC', f: 'I', w: 1.2, d: 0.71, h: 0.75, top: 0.75, t: 0.022, hmax: 1.31, legs: 'tele', c: '#d9b98a', fr: '#1e1e1e' },  // 3 вар.; ширина: типичная
  akm_vegas: { n: 'DX VEGAS', f: 'I', w: 1.45, d: 0.8, h: 0.77, top: 0.77, t: 0.016, legs: 'trap', c: '#f2f2f2', fr: '#1e1e1e' },  // 5 вар.
  akm_vegas_arena: { n: 'DX VEGAS ARENA', f: 'I', w: 1.45, d: 0.8, h: 0.9, top: 0.75, t: 0.022, legs: 'sq', st: ['stand'], c: '#f2f2f2', fr: '#1e1e1e' },  // 3 вар.; ширина: семейство DX VEGAS
  akm_vegas_el: { n: 'DX VEGAS ELECTRIC', f: 'I', w: 1.45, d: 0.8, h: 0.75, top: 0.75, t: 0.022, hmax: 1.33, legs: 'tele', c: '#c8a77a', fr: '#1e1e1e' },  // 1 вар.; ширина: семейство DX VEGAS
  akm_vegas_max: { n: 'DX VEGAS MAX', f: 'I', w: 1.45, d: 0.8, h: 0.97, top: 0.75, t: 0.022, legs: 'sq', st: ['stand'], c: '#4b3621', fr: '#ecebe6' },  // 2 вар.; ширина: семейство DX VEGAS
  akm_zeus: { n: 'DX ZEUS', f: 'I', w: 1.2, d: 0.68, h: 0.8, top: 0.8, t: 0.022, legs: 'sq', c: '#d2b48c', fr: '#ecebe6' },  // 1 вар.; ширина: типичная
};
// Плита столешницы по контуру в плане: точки [x, z], толщина t вверх от y.
function slab(b, pts, y, t, m) {
  const s = new THREE.Shape();
  pts.forEach(([x, z], i) => (i ? s.lineTo(x, -z) : s.moveTo(x, -z)));
  const g = new THREE.ExtrudeGeometry(s, { depth: t, bevelEnabled: false });
  g.rotateX(-Math.PI / 2);
  g.translate(0, y, 0);
  return b.finish(new THREE.Mesh(g, m));
}
// Опора в своей плоскости, как zammLeg: u вдоль пролёта L, y вверх до H.
function akmLeg(b, kind, L, H, at, m, swap = false) {
  if (kind === 'trap') return zammLeg(b, 'trap', L, H, at, m, swap);
  const bar = (u1, y1, u2, y2, p) => beam(b, at(u1, y1), at(u2, y2), p, p, m);
  if (kind === 'tele') {                         // лапа на полу, колонна из двух труб (вторая выдвигается), траверса под столешницей
    bar(-L / 2, 0.025, L / 2, 0.025, 0.05);
    bar(0, 0.05, 0, H * 0.5, 0.08);
    bar(0, H * 0.5, 0, H - 0.04, 0.06);
    bar(-L / 2, H - 0.02, L / 2, H - 0.02, 0.04);
    return;
  }
  const P = 0.045, e = L / 2 - P / 2;            // sq: две стойки, полоз и верхняя перемычка
  bar(-e, 0, -e, H, P); bar(e, 0, e, H, P);
  bar(-L / 2, P / 2, L / 2, P / 2, P); bar(-L / 2, H - P / 2, L / 2, H - P / 2, P);
}
// DX BEKANT DIRECTOR PLUS: Г-стол на двух тумбах, без опор. Размеры при 200×150 (см), всё масштабируется по w и d:
// основное крыло у левого торца 80, рабочая зона 72 с плавной выемкой, у угла 80; возврат 55 во всю глубину 150.
// Столешница из трёх частей: левая (50), рабочая зона, угловая с возвратом. Каркас — fr, столешница и фасады — цвет предмета.
function akmDirectorPlus(b, w, d, h, s) {
  const sx = s.side || 1, X = (x) => sx * x, mir = (pts) => pts.map(([x, z]) => [X(x), z]);
  const box = (W, H, D, x, y, z, m = b.m) => b.box(W, H, D, X(x), y, z, m);
  const kx = w / 2, kz = d / 1.5, px = (v) => v * kx, pz = (v) => v * kz, P = 0.018, gap = 0.004;
  const t = s.t || 0.022, ty = Math.max(0.1, h * s.top / s.h), uy = ty - t;
  const x0 = -w / 2, x1 = w / 2, z0 = -d / 2, z1 = d / 2, fm = std(s.fr);
  // ── столешница: передняя кромка основного крыла F(x) — глубина от задней кромки
  const AL = pz(0.8), AW = pz(0.72), AC = pz(0.8), S = px(0.55), xs1 = x0 + px(0.5), xs2 = x1 - S - px(0.12);
  const ease = (u) => (1 - Math.cos(Math.PI * Math.min(1, Math.max(0, u)))) / 2;
  const a0 = xs1 - px(0.1), a1 = xs1 + px(0.06), b0 = xs2 - px(0.16);
  const F = (x) => x <= a0 ? AL : x < a1 ? AL + (AW - AL) * ease((x - a0) / (a1 - a0)) : x < b0 ? AW : AW + (AC - AW) * ease((x - b0) / (xs2 - b0));
  const r = Math.min(px(0.05), pz(0.05)), ri = Math.min(px(0.08), pz(0.08));
  const arc = (cx, cz, R, f0, f1, n = 8) => Array.from({ length: n + 1 }, (_, i) => { const a = (f0 + (f1 - f0) * i / n) * Math.PI / 180; return [cx + R * Math.cos(a), cz + R * Math.sin(a)]; });
  const edge = (xa, xb, n = 24) => Array.from({ length: n + 1 }, (_, i) => { const x = xb + (xa - xb) * i / n; return [x, z0 + F(x)]; });   // справа налево
  slab(b, mir([[x0, z0], [xs1, z0], ...edge(x0 + r, xs1), ...arc(x0 + r, z0 + AL - r, r, 90, 180)]), uy, t, b.m);
  slab(b, mir([[xs1 + gap, z0], [xs2, z0], ...edge(xs1 + gap, xs2, 40)]), uy, t, b.m);
  slab(b, mir([[xs2 + gap, z0], [x1, z0], ...arc(x1 - r, z1 - r, r, 0, 90), ...arc(x1 - S + r, z1 - r, r, 90, 180),
    ...arc(x1 - S - ri, z0 + AC + ri, ri, 0, -90), [xs2 + gap, z0 + AC]]), uy, t, b.m);
  // ── тумба 1 под левым торцом: чёрный корпус, 3 ящика сонома, над ними открытая ниша
  const tx0 = x0 + px(0.03), tw = px(0.45), tz0 = z0 + pz(0.02), tz1 = z0 + AL - pz(0.06), td = tz1 - tz0, tc = (tz0 + tz1) / 2, txc = tx0 + tw / 2;
  const nh = uy * 0.2, lh = uy - nh;
  box(P, uy, td, tx0 + P / 2, 0, tc, fm);
  box(P, uy, td, tx0 + tw - P / 2, 0, tc, fm);
  box(tw - 2 * P, uy, P, txc, 0, tz0 + P / 2, fm);
  box(tw - 2 * P, lh, td - P, txc, 0, tc + P / 2, fm);
  const fh = (lh - 0.02) / 3;
  for (let j = 0; j < 3; j++) box(tw - 0.03, fh - 0.006, 0.016, txc, 0.02 + j * fh, tz1 + 0.008);
  // ── тумба 2 — корпус возврата во всю длину: в углу ниша под системный блок, дверца, 3 ящика (фасады внутрь Г, к −x)
  const cx0 = x1 - px(0.51), cx1 = x1 - px(0.01), cw = cx1 - cx0, ccx = (cx0 + cx1) / 2;
  const cz0 = z0 + pz(0.02), cz1 = z1 - pz(0.03), n1 = cz0 + pz(0.3), n2 = n1 + pz(0.55);
  const onh = uy * 0.25, onl = pz(0.45), odp = px(0.18);         // открытая ниша сверху снаружи, у свободного конца
  box(P, uy - onh, cz1 - cz0, cx1 - P / 2, 0, (cz0 + cz1) / 2, fm);                       // глухая наружная стенка
  box(P, onh, cz1 - onl - cz0, cx1 - P / 2, uy - onh, (cz0 + cz1 - onl) / 2, fm);
  box(cw, uy, P, ccx, 0, cz0 + P / 2, fm);                                               // торцы
  box(cw, uy, P, ccx, 0, cz1 - P / 2, fm);
  box(cw - P, 0.05, n1 - cz0 - P, ccx - P / 2, 0, (cz0 + P + n1) / 2, fm);              // ниша: цоколь и перегородка
  box(cw, uy, P, ccx, 0, n1, fm);
  box(cw - P, uy, n2 - n1 - P / 2, ccx - P / 2, 0, (n1 + n2 + P / 2) / 2, fm);           // секция за дверцей
  box(0.016, uy - 0.04, n2 - n1 - 0.01, cx0 - 0.008, 0.02, (n1 + n2) / 2);                // дверца
  const dl = cz1 - P - n2, dz = (n2 + cz1 - P) / 2, bw = cw - P - odp;
  box(bw, uy, dl, cx0 + bw / 2, 0, dz, fm);                                               // секция ящиков
  box(odp, uy - onh, dl, cx1 - P - odp / 2, 0, dz, fm);                                   // под открытой нишей
  const gh = (uy - 0.03) / 3;
  for (let j = 0; j < 3; j++) box(0.016, gh - 0.006, dl - 0.01, cx0 - 0.008, 0.02 + j * gh, dz);
  // ── чёрная царга-экран сзади под рабочей зоной, от тумбы до корпуса возврата
  const mx0 = tx0 + tw, mh = uy * 0.45;
  box(cx0 - mx0, mh, P, (mx0 + cx0) / 2, uy - mh, z0 + pz(0.04), fm);
}
// ───── точные болванки АКМ по чертежам и фото (данные ✦Дэна, akm4.md, 05.12.2026) ─────
// Контур столешницы задан в сантиметрах при паспортном размере (s.w × s.d) и растягивается по w и d.
// f: BP — DX BEKANT PERFORMANCE ECO WOOD, MP — DX MEGAPUZZLE SPORT, PZ — DX PUZZLE, AR — DX ARENA INFINITY.
function akmExact(b, w, d, h, s) {
  const sx = s.side || 1, X = (x) => sx * x;
  const box = (W, H, D, x, y, z, m = b.m) => b.box(W, H, D, X(x), y, z, m);
  const t = s.t || 0.022, ty = Math.max(0.1, h * s.top / s.h), uy = ty - t;
  const x0 = -w / 2, x1 = w / 2, z0 = -d / 2, z1 = d / 2, fm = std(s.fr);
  const kx = w / (s.w * 100), kz = d / (s.d * 100), mx = (x) => x0 + x * kx, mz = (z) => z0 + z * kz;
  const top = (pts, m = b.m) => {             // повторяющиеся соседние точки убираем: триангуляция их не любит
    const q = pts.filter((p, i) => { const o = pts[(i + pts.length - 1) % pts.length]; return Math.hypot(p[0] - o[0], p[1] - o[1]) > 1e-6; });
    return slab(b, q.map(([x, z]) => [X(mx(x)), mz(z)]), uy, t, m);
  };
  const ease = (u) => (1 - Math.cos(Math.PI * Math.min(1, Math.max(0, u)))) / 2;
  const arc = (cx, cz, R, f0, f1, n = 6) => Array.from({ length: n + 1 }, (_, i) => { const a = (f0 + (f1 - f0) * i / n) * Math.PI / 180; return [cx + R * Math.cos(a), cz + R * Math.sin(a)]; });
  // плавный переход кромки: координата v от va (при u = ua) к vb (при u = ub), точки по u от ua к ub
  const run = (ua, ub, va, vb, n = 8) => Array.from({ length: n + 1 }, (_, i) => { const u = ua + (ub - ua) * i / n; return [u, va + (vb - va) * ease(i / n)]; });
  // фигурный стык «пазл»: от P к Q, посередине ласточкин хвост глубиной 6 см в сторону нормали n (выступ одной части в соседнюю)
  const dove = (P, Q, n) => {
    const L = Math.hypot(Q[0] - P[0], Q[1] - P[1]), u = [(Q[0] - P[0]) / L, (Q[1] - P[1]) / L], M = [(P[0] + Q[0]) / 2, (P[1] + Q[1]) / 2];
    const at = (a, dp) => [M[0] + u[0] * a + n[0] * dp, M[1] + u[1] * a + n[1] * dp];
    return [P, at(-4, 0), at(-6, 6), at(6, 6), at(4, 0), Q];
  };
  const rev = (a) => a.slice().reverse();
  // опора-рама «О» из трубы (как у ZAMM): along — в плоскости x = xc поперёк стола, иначе в плоскости z = zc
  const oframe = (xc, zc, L, along) => zammLeg(b, 'O', L, uy, along ? (u, y) => [X(xc), y, zc + u] : (u, y) => [X(xc + u), y, zc], fm, !along);
  // ферма-экран между опорами: верхний и нижний пояс, раскосы зигзагом — треугольные вырезы
  const truss = (xa, xb, z, yb, yt, m, P = 0.04, th = 0.02) => {
    const n = Math.max(2, Math.round((xb - xa) / 0.3)), dx = (xb - xa) / n;
    box(xb - xa, P, th, (xa + xb) / 2, yt - P, z, m);
    box(xb - xa, P, th, (xa + xb) / 2, yb, z, m);
    for (let i = 0; i < n; i++) {
      const xa2 = xa + i * dx, xb2 = xa2 + dx, up = i % 2 === 0;
      beam(b, [X(xa2), up ? yb + P / 2 : yt - P / 2, z], [X(xb2), up ? yt - P / 2 : yb + P / 2, z], 0.03, th, m);
    }
  };
  // открытый стеллаж: боковины по x = xa и xb, задняя стенка у za, полки до zb
  const shelves = (xa, xb, za, zb, m) => {
    const T = 0.018;
    box(T, uy, zb - za, xa + T / 2, 0, (za + zb) / 2, m);
    box(T, uy, zb - za, xb - T / 2, 0, (za + zb) / 2, m);
    box(xb - xa - 2 * T, uy, T, (xa + xb) / 2, 0, za + T / 2, m);
    for (const y of [0.04, uy * 0.36, uy * 0.68]) box(xb - xa - 2 * T, 0.016, zb - za - T, (xa + xb) / 2, y, (za + zb + T) / 2, m);
  };
  // тумба: чёрный корпус, n фасадов цвета столешницы вперёд
  const tumba = (xa, xb, za, zb, n) => {
    box(xb - xa, uy, zb - za, (xa + xb) / 2, 0, (za + zb) / 2, fm);
    const fh = (uy - 0.03) / n;
    for (let j = 0; j < n; j++) box(xb - xa - 0.02, fh - 0.006, 0.016, (xa + xb) / 2, 0.02 + j * fh, zb + 0.008);
  };

  if (s.f === 'BP') {
    // ── DX BEKANT PERFORMANCE ECO WOOD правый, 200×110: белое левое крыло со скосом, центр «эко вуд», белый возврат во всю глубину
    const wm = std(s.e || '#f2f2ef');
    top([[0, 0], [47, 0], [49, 66], [12, 68], [0, 57]], wm);
    top([[47, 0], [146, 0], [146, 65], ...run(140, 55, 65, 66, 6), [49, 66]]);
    const inner = Array.from({ length: 13 }, (_, i) => { const u = i / 12, a = 1 - u; return [a * a * 146 + 2 * a * u * 160 + u * u * 150, a * a * 65 + 2 * a * u * 82 + u * u * 110]; });   // вогнутая дуга
    top([[146, 0], [186, 0], [200, 14], ...arc(196, 106, 4, 0, 90), ...rev(inner)], wm);
    // торцевые рамы: две ножки из бруса, нижняя перемычка и верхний брус; сзади ферма с треугольными вырезами
    const P = 0.05, zb = mz(9), lx = x0 + 0.035, rx = mx(189);
    const frame = (xc, za, zf) => {
      for (const z of [za, zf]) box(P, uy, P, xc, 0, z, wm);
      box(P * 0.8, 0.05, zf - za, xc, 0.08, (za + zf) / 2, wm);
      box(P * 0.8, 0.06, zf - za + P, xc, uy - 0.06, (za + zf) / 2, wm);
    };
    frame(lx, zb, Math.min(mz(56), z1 - 0.05));
    frame(rx, zb, z1 - 0.05);
    truss(lx + P / 2, rx - P / 2, zb, Math.max(0.05, uy - 0.24), uy, wm, 0.045, 0.025);
    return;
  }
  if (s.f === 'MP') {
    // ── DX MEGAPUZZLE SPORT правый, 186×150 (чертёж): длинное крыло 101×71, угловая трапеция со скосом 40 под 45°, возврат 71×65
    const seamA = dove([101, 22], [101, 66], [1, 0]), seamB = dove([186, 85], [120, 85], [0, -1]);
    top([[0, 0], [89, 0], [89, 22], ...seamA, ...run(101, 55, 66, 66, 1).slice(1), ...run(55, 40, 66, 71, 6).slice(1), ...arc(3, 68, 3, 90, 180)]);
    top([[115, 22], [115, 0], [161, 0], [186, 25], ...seamB, ...rev(seamA)]);
    top([...rev(seamB), ...arc(183, 147, 3, 0, 90), [115, 150], ...run(140, 125, 115, 129, 6).map(([z, x]) => [x, z]), [129, 94]]);
    // надставка на трапеции: полка ≈70 по фронту, параллельно скосу, поднята на 8 (общая высота h)
    const sh = h - ty;
    if (sh > 0.022) {
      const dir = [Math.SQRT1_2, Math.SQRT1_2], nb = [Math.SQRT1_2, -Math.SQRT1_2], c = [123.5, 71.5];
      const p = (a, q) => [c[0] + dir[0] * a + nb[0] * q, c[1] + dir[1] * a + nb[1] * q];
      slab(b, [p(-35, 0), p(35, 0), p(35, 25), p(-35, 25)].map(([x, z]) => [X(mx(x)), mz(z)]), h - 0.018, 0.018, b.m);
      for (const [a, q] of [[-32, 3], [32, 3], [-32, 22], [32, 22]]) { const [x, z] = p(a, q); box(0.03, sh - 0.018, 0.03, mx(x), ty, mz(z), fm); }
    }
    // тумба 40 × 60 с 5 ящиками под концом длинного крыла, чёрный экран сзади, угловой стеллаж, О-рама под торцом возврата
    tumba(mx(1), mx(41), mz(2), mz(62), 5);
    const sh2 = uy * 0.45;
    box(mx(150) - mx(41), sh2, 0.018, (mx(41) + mx(150)) / 2, uy - sh2, mz(2) + 0.009, fm);
    shelves(mx(149), mx(184), mz(24), mz(84), fm);
    box(0.018, uy, mz(24) - mz(2), mx(149) + 0.009, 0, (mz(2) + mz(24)) / 2, fm);
    const fl = mx(186) - mx(116) - 0.04;
    oframe((mx(116) + mx(186)) / 2, z1 - 0.03, fl, false);
    return;
  }
  if (s.f === 'PZ') {
    // ── DX PUZZLE 150×150: симметричный Г из трёх частей, крылья 71 (у угла 65), скос 40 под 45°, стыки «пазл»
    const seam1 = dove([65, 0], [65, 73.3], [1, 0]), seam2 = dove([150, 85], [76.7, 85], [0, -1]);
    top([[0, 0], ...seam1, [56.7, 65], ...run(50, 35, 65, 71, 6), ...arc(3, 68, 3, 90, 180)]);
    top([[135, 0], [150, 15], ...seam2, ...rev(seam1)]);
    top([...rev(seam2), ...arc(147, 147, 3, 0, 90), ...arc(82, 147, 3, 90, 180), ...run(115, 100, 79, 85, 6).map(([z, x]) => [x, z]), [85, 93.3]]);
    // две чёрные О-рамы под торцами крыльев, угловой стеллаж на линии симметрии, чёрные экраны сзади
    oframe(x0 + 0.03, mz(35.5), mz(68) - mz(3) - 0.03, true);
    oframe((mx(82) + mx(147)) / 2, z1 - 0.03, mx(147) - mx(82) - 0.03, false);
    const T = 0.018;
    box(mx(128) - mx(92), uy, T, (mx(92) + mx(128)) / 2, 0, mz(22) + T / 2, fm);
    box(T, uy, mz(58) - mz(22) - T, mx(128) - T / 2, 0, (mz(22) + T + mz(58)) / 2, fm);
    for (const y of [0.04, uy * 0.36, uy * 0.68]) box(mx(128) - mx(92) - T, 0.016, mz(58) - mz(22) - T, (mx(92) + mx(128) - T) / 2, y, (mz(22) + T + mz(58)) / 2, fm);
    const sh = uy * 0.55;
    box(mx(92) - (x0 + 0.03), sh, T, (x0 + 0.03 + mx(92)) / 2, uy - sh, mz(2) + T / 2, fm);
    box(T, sh, z1 - 0.03 - mz(58), mx(148) - T / 2, uy - sh, (mz(58) + z1 - 0.03) / 2, fm);
    return;
  }
  if (s.f === 'AR') {
    // ── DX ARENA INFINITY 150×83: скруглённые углы, передняя кромка с лёгким радиусом, рамы-«песочные часы», короб и экран сзади
    const W = s.w * 100, D = s.d * 100, r = 4, front = Array.from({ length: 13 }, (_, i) => { const x = W - r - (W - 2 * r) * i / 12; return [x, D - 1.5 * Math.sin(Math.PI * i / 12)]; });
    top([...arc(r, r, r, 180, 270), ...arc(W - r, r, r, 270, 360), ...arc(W - r, D - r, r, 0, 90), ...front, ...arc(r, D - r, r, 90, 180)]);
    const P = 0.04, L = d - 0.1;
    for (const k of [-1, 1]) {
      const xc = k * (w / 2 - 0.05), at = (u, y) => [X(xc), y, u];
      beam(b, at(-L / 2, uy - P / 2), at(L / 2, uy - P / 2), P, P, fm);                // верхний брус
      beam(b, at(-L / 2 - 0.02, P / 2), at(L / 2 + 0.02, P / 2), P, P, fm);            // нижний полоз
      beam(b, at(-L / 2 + 0.03, uy - P), at(L / 2 - 0.03, P), P, P, fm);               // крест «песочные часы»
      beam(b, at(L / 2 - 0.03, uy - P), at(-L / 2 + 0.03, P), P, P, fm);
    }
    const xa = -(w / 2 - 0.05) + P / 2, xb = w / 2 - 0.05 - P / 2, cd = Math.min(0.11, d * 0.2), ch = Math.min(0.1, uy * 0.3);
    box(xb - xa, ch, cd, 0, uy - ch, z0 + 0.04 + cd / 2, fm);                         // короб для проводов
    truss(xa, xb, z0 + 0.04 + cd + 0.01, Math.max(0.05, uy - ch - 0.18), uy - ch + 0.005, fm, 0.035, 0.018);
  }
}
function akmDesk(b, w, d, h, s) {
  if (s.f === 'DP') return akmDirectorPlus(b, w, d, h, s);
  if (['BP', 'MP', 'PZ', 'AR'].includes(s.f)) return akmExact(b, w, d, h, s);
  const sx = s.side || 1, X = (x) => sx * x, mir = (pts) => pts.map(([x, z]) => [X(x), z]);
  const box = (W, H, D, x, y, z, m = b.m) => b.box(W, H, D, X(x), y, z, m);
  const t = s.t || 0.022, ty = Math.max(0.1, h * s.top / s.h), uy = ty - t, gap = 0.004;
  const x0 = -w / 2, x1 = w / 2, z0 = -d / 2, z1 = d / 2, st = s.st || [];
  const fm = std(s.fr), dark = std(new THREE.Color(s.c).multiplyScalar(0.8));
  const along = (xc, zc) => (u, y) => [X(xc), y, zc + u], across = (xc, zc) => (u, y) => [X(xc + u), y, zc];
  const e = 0.06, H = uy;
  // тумба: корпус от пола до столешницы и фасады ящиков; face 'z' — фасад вперёд, 'x' — внутрь Г (к −x)
  const tumba = (xc, zc, tw, td, n, face = 'z') => {
    box(tw, uy, td, xc, 0, zc, dark);
    const fh = (uy - 0.03) / n;
    for (let j = 0; j < n; j++) {
      const y = 0.02 + j * fh;
      if (face === 'z') box(tw - 0.02, fh - 0.006, 0.016, xc, y, zc + td / 2 + 0.008);
      else box(0.016, fh - 0.006, td - 0.02, xc - tw / 2 - 0.008, y, zc);
    }
  };
  const stand = (xc, zb, sw, sd) => {            // надставка под монитор у задней кромки: стенки, полка, при высокой — средняя полка
    const sh = h - ty;
    if (sh < 0.03) return;
    box(sw, 0.018, sd, xc, h - 0.018, zb + sd / 2);
    for (const k of [-1, 1]) box(0.018, sh - 0.018, sd, xc + k * (sw / 2 - 0.009), ty, zb + sd / 2, b.m2);
    if (sh > 0.35) box(sw - 0.036, 0.018, sd, xc, ty + sh * 0.45, zb + sd / 2);
  };
  if (s.f === 'I' || s.f === 'C') {
    // ── столешница
    let pts;
    if (s.f === 'C') {                           // трапеция, перед уже, по центру полукруглый вырез
      const fw = w * 0.32, r = Math.min(0.28, fw * 0.6, d * 0.35), arc = [];
      for (let i = 0; i <= 12; i++) { const a = (i / 12) * Math.PI; arc.push([r * Math.cos(a), z1 - r * Math.sin(a)]); }
      pts = [[x0, z0], [x1, z0], [fw, z1], ...arc, [-fw, z1]];
    } else {
      const nd = Math.min(0.1, d * 0.15), ow = Math.min(0.3, w * 0.25), cut = [];
      if (s.cut === 'trap') cut.push([ow, z1], [ow * 0.6, z1 - nd], [-ow * 0.6, z1 - nd], [-ow, z1]);
      if (s.cut === 'arc') for (let i = 0; i <= 12; i++) { const a = (i / 12) * Math.PI; cut.push([ow * Math.cos(a), z1 - nd * Math.sin(a)]); }
      pts = [[x0, z0], [x1, z0], [x1, z1], ...cut, [x0, z1]];
    }
    slab(b, pts, uy, t, b.m);
    // ── опоры: по краям (у COPTER — под узким передом), справа их заменяет тумба
    const lx = s.f === 'C' ? w * 0.32 - e : w / 2 - e, L = d - 0.1;
    const right = st.includes('tumba'), tw = Math.min(0.42, w * 0.3), td = d - 0.12;
    if (s.legs === 'panel') for (const k of [-1, 1]) box(0.018, uy, d - 0.04, k * (w / 2 - 0.009), 0, 0, b.m2);
    else {
      akmLeg(b, s.legs, L, H, along(-lx, 0), fm);
      if (!right) akmLeg(b, s.legs, L, H, along(lx, 0), fm);
      const xr = right ? x1 - 0.02 - tw : lx;
      box(xr + lx, 0.04, 0.04, (xr - lx) / 2, uy - 0.04, z0 + 0.06, fm);   // задняя царга
    }
    if (right) tumba(x1 - 0.02 - tw / 2, z0 + 0.04 + td / 2, tw, td, s.dn || 3);
    if (st.includes('stand')) stand(0, z0 + 0.02, Math.min(w * 0.8, w - 0.1), Math.min(0.26, d * 0.32));
    if (st.includes('pull')) box(w - 0.036, 0.02, d * 0.85, 0, uy - 0.09, z0 + 0.02 + d * 0.425, b.m3);   // выдвижная столешница между боковинами
    if (st.includes('rack')) {                   // стеллаж-стойка во всю ширину у задней кромки до верха h
      const rh = h - ty, rd = Math.min(0.3, d * 0.4), n = Math.max(1, Math.round(rh / 0.4));
      for (const k of [-1, 1]) box(0.018, rh, rd, k * (w / 2 - 0.009), ty, z0 + rd / 2, b.m2);
      for (let j = 1; j <= n; j++) box(w - 0.036, 0.018, rd, 0, ty + j * (rh - 0.018) / n, z0 + rd / 2);
    }
    return;
  }
  // ── Г и П: основное крыло вдоль задней стороны на всю ширину, боковые вперёд (у П — с обеих сторон)
  const U = s.f === 'U', A = Math.min(s.A, d * 0.8), S = Math.min(s.S, w * (U ? 0.3 : 0.45)), zA = z0 + A;
  if (U) {
    slab(b, [[x0, z0], [x0 + S, z0], [x0 + S, z1], [x0, z1]], uy, t, b.m);
    slab(b, [[x0 + S + gap, z0], [x1 - S - gap, z0], [x1 - S - gap, zA], [x0 + S + gap, zA]], uy, t, b.m);
    slab(b, [[x1 - S, z0], [x1, z0], [x1, z1], [x1 - S, z1]], uy, t, b.m);
  } else if (s.parts === 3) {                    // составная: левая часть, угол, боковое крыло
    slab(b, mir([[x0, z0], [x1 - S - gap, z0], [x1 - S - gap, zA], [x0, zA]]), uy, t, b.m);
    slab(b, mir([[x1 - S, z0], [x1, z0], [x1, zA], [x1 - S, zA]]), uy, t, b.m);
    slab(b, mir([[x1 - S, zA + gap], [x1, zA + gap], [x1, z1], [x1 - S, z1]]), uy, t, b.m);
  } else {
    const c = Math.min(0.3, (d - A) * 0.6, (w - S) * 0.5);
    const inner = s.cut === 'diag' ? [] : s.cut === 'corner' ? [[x1 - S, zA + c], [x1 - S - c, zA]] : [[x1 - S, zA]];
    slab(b, mir([[x0, z0], [x1, z0], [x1, z1], [x1 - S, z1], ...inner, [x0, zA]]), uy, t, b.m);
  }
  const dn = s.dn || 3, tw = Math.max(0.08, Math.min(0.42, (w - 2 * S) * 0.45)), tdA = Math.max(0.1, A - 0.08);
  const left = st.includes('tumba'), front = st.includes('tumbaS'), corner = st.includes('corner') && !U;
  // опоры
  if (U) {
    for (const k of [-1, 1]) {
      akmLeg(b, s.legs, S - 0.1, H, across(k * (w / 2 - S / 2), z1 - e), fm, true);
      beam(b, [k * (w / 2 - e), 0, z0 + e], [k * (w / 2 - e), H, z0 + e], 0.045, 0.045, fm);
      box(0.04, 0.04, d - 2 * e, k * (w / 2 - e), uy - 0.04, 0, fm);
    }
    box(w - 2 * e, 0.04, 0.04, 0, uy - 0.04, z0 + e, fm);
  } else {
    if (left) tumba(x0 + 0.02 + tw / 2, z0 + 0.02 + tdA / 2, tw, tdA, dn);
    else akmLeg(b, s.legs, A - 0.1, H, along(x0 + e, z0 + A / 2), fm);
    const tdS = Math.max(0.1, Math.min(0.6, d - A - 0.06)), twS = Math.max(0.1, S - 0.06);
    if (front) tumba(x1 - S / 2, z1 - 0.02 - tdS / 2, twS, tdS, dn, 'x');
    else akmLeg(b, s.legs, S - 0.1, H, across(x1 - S / 2, z1 - e), fm, true);
    if (corner) {                                // угловой стеллаж: боковины, задняя стенка, полки
      const cw = Math.max(0.1, Math.min(S, A) - 0.04), cx = x1 - 0.02 - cw / 2, cz = z0 + 0.02 + cw / 2;
      for (const k of [-1, 1]) box(0.018, uy, cw, cx + k * (cw / 2 - 0.009), 0, cz, b.m2);
      box(cw - 0.036, uy, 0.012, cx, 0, z0 + 0.026, b.m2);
      for (const y of [0.04, uy * 0.36, uy * 0.68]) box(cw - 0.036, 0.016, cw - 0.012, cx, y, cz + 0.006, s.legs === 'sq' ? fm : b.m2);
    } else if (s.legs === 'tele') {              // угловая колонна с квадратной лапой
      box(0.12, 0.03, 0.12, x1 - e, 0, z0 + e, fm);
      beam(b, [X(x1 - e), 0.03, z0 + e], [X(x1 - e), H * 0.5, z0 + e], 0.08, 0.08, fm);
      beam(b, [X(x1 - e), H * 0.5, z0 + e], [X(x1 - e), H, z0 + e], 0.06, 0.06, fm);
    } else beam(b, [X(x1 - e), 0, z0 + e], [X(x1 - e), H, z0 + e], 0.045, 0.045, fm);
    box(w - 2 * e, 0.04, 0.04, 0, uy - 0.04, z0 + e, fm);                 // царги: вдоль задней стороны и вдоль бокового крыла
    box(0.04, 0.04, d - 2 * e, x1 - e, uy - 0.04, 0, fm);
  }
  const f0 = U ? x0 + S : x0, f1 = x1 - S, fc = (f0 + f1) / 2, fw = f1 - f0;
  if (st.includes('stand')) stand(fc, z0 + 0.02, Math.min(1.0, fw * 0.75), Math.min(0.26, A * 0.4));
  if (st.includes('drawer')) {                   // подвесной ящик под основным крылом у левого края
    const dw = Math.min(0.4, fw * 0.4), dd = Math.max(0.1, A - 0.12), xc = f0 + 0.1 + dw / 2;
    box(dw, 0.12, dd, xc, uy - 0.12, z0 + 0.06 + dd / 2, b.m2);
    box(Math.min(0.14, dw * 0.4), 0.014, 0.016, xc, uy - 0.06, z0 + 0.06 + dd + 0.008, fm);
  }
}
for (const type in AKM) BUILD[type] = (b, w, d, h) => akmDesk(b, w, d, h, AKM[type]);

// Размеры в метрах: w — ширина, d — глубина, h — высота, y — высота от пола.
export const CATALOG = [
  { type: 'stool', name: 'Табурет', w: 0.35, d: 0.35, h: 0.45, color: '#c8a27a' },
  { type: 'chair', name: 'Стул', w: 0.45, d: 0.5, h: 0.9, color: '#c8a27a' },
  { type: 'armchair', name: 'Кресло', w: 0.9, d: 0.85, h: 0.8, color: '#8c9aa8' },
  { type: 'sofa', name: 'Диван', w: 2.1, d: 0.95, h: 0.8, color: '#8c9aa8' },
  { type: 'cornersofa', name: 'Угловой диван', w: 2.6, d: 1.7, h: 0.8, color: '#8c9aa8' },
  { type: 'pouf', name: 'Пуф', w: 0.5, d: 0.5, h: 0.42, color: '#b5553c' },
  { type: 'bench', name: 'Скамья', w: 1.2, d: 0.38, h: 0.45, color: '#c8a27a' },
  { type: 'barstool', name: 'Барный стул', w: 0.38, d: 0.38, h: 0.75, color: '#c8a27a' },
  { type: 'bed', name: 'Кровать двуспальная', w: 1.6, d: 2.1, h: 0.9, color: '#b9a48c' },
  { type: 'table', name: 'Стол', w: 1.4, d: 0.8, h: 0.75, color: '#c8a27a' },
  { type: 'coffeetable', name: 'Журнальный столик', w: 1.0, d: 0.6, h: 0.42, color: '#c8a27a' },
  { type: 'roundtable', name: 'Круглый стол', w: 0.9, d: 0.9, h: 0.75, color: '#c8a27a' },
  { type: 'desk', name: 'Письменный стол', w: 1.2, d: 0.6, h: 0.75, color: '#e9e4da' },
  { type: 'wardrobe', name: 'Шкаф', w: 1.2, d: 0.6, h: 2.1, color: '#e9e4da' },
  { type: 'dresser', name: 'Комод / тумба', w: 0.8, d: 0.45, h: 0.8, color: '#e9e4da' },
  { type: 'nightstand', name: 'Прикроватная тумба', w: 0.45, d: 0.4, h: 0.5, color: '#e9e4da' },
  { type: 'shelf', name: 'Стеллаж', w: 0.8, d: 0.3, h: 1.8, color: '#c8a27a' },
  { type: 'kitchen', name: 'Кухонный модуль', w: 0.6, d: 0.6, h: 0.86, color: '#e9e4da' },
  { type: 'fridge', name: 'Холодильник', w: 0.6, d: 0.65, h: 1.9, color: '#d5d9dc' },
  { type: 'washer', name: 'Стиральная машина', w: 0.6, d: 0.55, h: 0.85, color: '#e3e5e6' },
  { type: 'bathtub', name: 'Ванна', w: 1.7, d: 0.75, h: 0.58, color: '#f1f1ee' },
  { type: 'wallshelf', name: 'Настенная полка', w: 0.9, d: 0.22, h: 0.2, y: 1.4, color: '#c8a27a' },
  { type: 'picture', name: 'Картина', w: 0.7, d: 0.03, h: 0.5, y: 1.3, color: '#3a332b' },
  { type: 'tv', name: 'Телевизор', w: 1.2, d: 0.25, h: 0.78, color: '#2b2f36' },
  { type: 'lamp', name: 'Торшер', w: 0.4, d: 0.4, h: 1.6, color: '#d8c9a0' },
  { type: 'plant', name: 'Растение', w: 0.5, d: 0.5, h: 1.1, color: '#5f8f4e' },
  { type: 'rug', name: 'Ковёр', w: 2.0, d: 1.4, h: 0.012, color: '#b5553c' },
  { type: 'box', name: 'Коробка', w: 0.6, d: 0.6, h: 0.6, color: '#f1eee8' },
  { type: 'wall', name: 'Перегородка', w: 2.0, d: 0.1, h: 2.7, color: '#f2efe9' },
  { type: 'door', name: 'Дверь', w: 0.9, d: 0.1, h: 2.05, color: '#d9c7a8' },
  { type: 'window', name: 'Окно', w: 1.4, d: 0.1, h: 1.4, y: 0.85, color: '#f5f5f2' },
  { type: 'bed1', name: 'Кровать односпальная', w: 0.9, d: 2.05, h: 0.85, color: '#b9a48c' },
  { type: 'bunk', name: 'Двухъярусная кровать', w: 0.95, d: 2.05, h: 1.7, color: '#c8a27a' },
  { type: 'lowshelf', name: 'Низкий стеллаж', w: 1.2, d: 0.32, h: 0.85, color: '#c8a27a' },
  { type: 'lowwall', name: 'Полустенка', w: 1.5, d: 0.1, h: 1.1, color: '#f2efe9' },
  { type: 'column', name: 'Колонна', w: 0.35, d: 0.35, h: 2.7, color: '#f2efe9' },
  { type: 'recliner', name: 'Кресло-реклайнер', w: 0.85, d: 0.95, h: 1.0, color: '#7a6a5a' },
  { type: 'officechair', name: 'Офисное кресло', w: 0.6, d: 0.6, h: 1.1, color: '#3a3f47' },
  { type: 'booktable', name: 'Стол-книжка', w: 0.4, d: 0.8, h: 0.75, color: '#c8a27a' },
  { type: 'exttable', name: 'Раздвижной стол', w: 1.4, d: 0.85, h: 0.75, color: '#c8a27a' },
  { type: 'kranz_adnz004', name: 'Kranz ADNZ-004 Г', w: 1.8, d: 1.2, h: 0.75, color: '#d8c3a0' },
  { type: 'kranz_adnz016', name: 'Kranz ADNZ-016 Г', w: 1.28, d: 1.28, h: 0.75, color: '#d8c3a0' },
  { type: 'kranz_x002', name: 'Kranz X002 Г', w: 1.37, d: 1.02, h: 0.87, color: '#e6d8c0' },
  { type: 'kranz_djz019', name: 'Kranz DJZ-019 Г', w: 2.0, d: 1.2, h: 0.76, color: '#1e1e1e' },
  { type: 'kranz_rack', name: 'Kranz со стеллажом Г', w: 1.336, d: 1.1, h: 1.54, color: '#1e1e1e' },
  { type: 'kranz_adnz005', name: 'Kranz ADNZ-005 П', w: 1.65, d: 1.1, h: 1.1, color: '#8a8a8a' },
  { type: 'zamm_format', name: 'ZAMM Формат Г', w: 1.4, d: 1.4, h: 0.745, color: '#c9a57a' },
  { type: 'zamm_zeta', name: 'ZAMM Зета Г', w: 2.0, d: 1.6, h: 0.745, color: '#c9a57a' },
  { type: 'zamm_iris', name: 'ZAMM Ирис Г', w: 1.4, d: 1.4, h: 0.745, color: '#c9a57a' },
  { type: 'zamm_kontur', name: 'ZAMM Контур PRO Г', w: 1.4, d: 1.2, h: 0.745, color: '#c9a57a' },
  { type: 'zamm_alfa2l', name: 'ZAMM Альфа 2 ЛДСП-экран Г', w: 1.6, d: 1.6, h: 0.745, color: '#c9a57a' },
  { type: 'zamm_alfa2m', name: 'ZAMM Альфа 2 мет. экран Г', w: 1.4, d: 1.4, h: 0.745, color: '#c9a57a' },
  { type: 'chest', name: 'Сундук', w: 0.9, d: 0.45, h: 0.5, color: '#a9825a' },
  { type: 'sideboard', name: 'Буфет', w: 1.6, d: 0.45, h: 0.85, color: '#e9e4da' },
  { type: 'tvstand', name: 'ТВ-тумба', w: 1.6, d: 0.4, h: 0.45, color: '#e9e4da' },
  { type: 'wallcabinet', name: 'Навесной шкаф', w: 0.8, d: 0.32, h: 0.7, y: 1.45, color: '#e9e4da' },
  { type: 'stove', name: 'Плита с духовкой', w: 0.6, d: 0.6, h: 0.86, color: '#e3e5e6' },
  { type: 'toilet', name: 'Унитаз', w: 0.38, d: 0.68, h: 0.8, color: '#f4f4f1' },
  { type: 'sink', name: 'Раковина с тумбой', w: 0.7, d: 0.48, h: 0.85, color: '#e9e4da' },
  { type: 'shower', name: 'Душевая кабина', w: 0.9, d: 0.9, h: 2.0, color: '#d5d9dc' },
  { type: 'window1', name: 'Окно одностворчатое', w: 0.7, d: 0.1, h: 1.4, y: 0.85, color: '#f5f5f2' },
  { type: 'window3', name: 'Окно трёхстворчатое', w: 2.1, d: 0.1, h: 1.4, y: 0.85, color: '#f5f5f2' },
  { type: 'panorama', name: 'Панорамное окно', w: 2.4, d: 0.1, h: 2.2, y: 0.1, color: '#f5f5f2' },
  { type: 'roundwindow', name: 'Круглое окно', w: 0.8, d: 0.1, h: 0.8, y: 1.3, color: '#f5f5f2' },
  { type: 'balcony', name: 'Балконная дверь', w: 0.8, d: 0.1, h: 2.15, color: '#f5f5f2' },
  { type: 'door2', name: 'Двустворчатая дверь', w: 1.4, d: 0.1, h: 2.05, color: '#d9c7a8' },
  { type: 'slidedoor', name: 'Раздвижная дверь', w: 0.9, d: 0.1, h: 2.05, color: '#d9c7a8' },
  { type: 'opening', name: 'Проём', w: 1.0, d: 0.14, h: 2.1, color: '#f2efe9' },
  { type: 'arch', name: 'Арка', w: 1.2, d: 0.14, h: 2.3, color: '#f2efe9' },
  { type: 'ficus', name: 'Фикус', w: 0.8, d: 0.8, h: 1.7, color: '#5f8f4e' },
  { type: 'palm', name: 'Пальма', w: 1.3, d: 1.3, h: 1.9, color: '#4f8a52' },
  { type: 'sansev', name: 'Сансевиерия', w: 0.35, d: 0.35, h: 0.8, color: '#4e7d55' },
  { type: 'cactus', name: 'Кактус', w: 0.3, d: 0.3, h: 0.55, color: '#5f8f4e' },
  { type: 'flowers', name: 'Ваза с цветами', w: 0.3, d: 0.3, h: 0.45, color: '#b5553c' },
  { type: 'roundrug', name: 'Круглый ковёр', w: 1.6, d: 1.6, h: 0.012, color: '#8c9aa8' },
  { type: 'mirror', name: 'Зеркало', w: 0.6, d: 0.03, h: 1.5, y: 0.3, color: '#3a332b' },
  { type: 'human', name: 'Человек', w: 0.5, d: 0.3, h: 1.75, color: '#e6cfa3' },
];
for (const [type, s] of Object.entries(AKM)) CATALOG.push({ type, name: s.n, w: s.w, d: s.d, h: s.h, color: s.c });

export const CATS = [['all', 'Всё'], ['seat', 'Стулья'], ['table', 'Столы'], ['bed', 'Кровати'], ['store', 'Шкафы'], ['shelf', 'Полки'],
  ['tech', 'Техника'], ['plumb', 'Сантехника'], ['wall', 'Перегородки'], ['window', 'Окна'], ['door', 'Двери'], ['decor', 'Декор'],
  ['akm', 'АКМ'], ['kranz', 'Kranz'], ['zamm', 'ZAMM']];
const CAT_OF = {
  seat: ['stool', 'chair', 'barstool', 'officechair', 'bench', 'pouf', 'armchair', 'recliner', 'sofa', 'cornersofa'],
  table: ['table', 'exttable', 'booktable', 'coffeetable', 'roundtable', 'desk'],
  bed: ['bed', 'bed1', 'bunk'],
  store: ['wardrobe', 'dresser', 'nightstand', 'sideboard', 'tvstand', 'chest', 'kitchen', 'wallcabinet', 'box'],
  shelf: ['shelf', 'lowshelf', 'wallshelf'],
  tech: ['fridge', 'stove', 'washer', 'tv', 'lamp'],
  plumb: ['sink', 'bathtub', 'shower', 'toilet'],
  wall: ['wall', 'lowwall', 'column', 'opening', 'arch'],
  window: ['window', 'window1', 'window3', 'panorama', 'roundwindow'],
  door: ['door', 'door2', 'slidedoor', 'balcony'],
  decor: ['plant', 'ficus', 'palm', 'sansev', 'cactus', 'flowers', 'rug', 'roundrug', 'picture', 'mirror', 'human'],
  // компьютерные столы по магазинам и брендам (типы прежних столов Kranz и ZAMM не менялись — старые проекты открываются)
  akm: Object.keys(AKM),
  kranz: Object.keys(DESK).filter((t) => t.startsWith('kranz_')),
  zamm: Object.keys(DESK).filter((t) => t.startsWith('zamm_')),
};
// На эти предметы ничего не ставится; ковры лежат только на полу.
export const NOSUP_T = ['door2', 'slidedoor', 'balcony', 'opening', 'arch', 'window1', 'window3', 'panorama', 'roundwindow',
  'ficus', 'palm', 'sansev', 'cactus', 'flowers', 'mirror', 'shower', 'officechair', 'lowwall', 'column', 'bunk'];
export const RUGS = new Set(['rug', 'roundrug']);
// Окна, двери и проёмы — часть стены: встраиваются в поверхность комнаты и вырезают в ней отверстие.
export const EMBED_T = new Set(['window', 'window1', 'window3', 'panorama', 'roundwindow', 'balcony', 'door', 'door2', 'slidedoor', 'opening', 'arch']);
CATALOG.sort((a, b) => { const o = Object.values(CAT_OF).flat(); return o.indexOf(a.type) - o.indexOf(b.type); });
for (const d of CATALOG) d.cat = Object.keys(CAT_OF).find((k) => CAT_OF[k].includes(d.type)) || 'decor';
// У каждого раздела свой главный оттенок: по цвету сразу видно, к чему относится предмет.
export const CAT_COLOR = { seat: '#7f9bb5', table: '#c8a27a', bed: '#b48a9c', store: '#e9e4da', shelf: '#d9a441', tech: '#8f979e',
  plumb: '#9fd0d6', wall: '#c9c2b6', window: '#a8cbe0', door: '#a9745a', decor: '#5f8f4e', akm: '#9fa79a', kranz: '#7d7468', zamm: '#b9a88f' };
const OWN_COLOR = new Set(['human', 'rug', 'roundrug', 'picture', 'mirror', 'flowers', 'tv', ...Object.keys(DESK), ...Object.keys(AKM)]);   // у этих цвет свой, по смыслу (столы АКМ, Kranz и ZAMM — цвет столешницы из данных)
for (const d of CATALOG) if (!OWN_COLOR.has(d.type)) d.color = CAT_COLOR[d.cat] || d.color;

export function fillBlank(group, type, w, d, h, color, open, pose, p) {
  const b = new Builder(group, color || '#f1eee8');
  (BUILD[type] || BUILD.box)(b, w, d, h, { pose, p });
  cleanSeams(group);
  for (const c of group.children)
    if (c.userData.act) applyAct(c, open && open.includes(c.userData.part) ? 1 : 0);
  return group;
}
