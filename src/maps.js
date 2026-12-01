import * as THREE from 'three/webgpu';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { sharedBox } from './world.js';

// 地图构建：所有几何体共享单位盒，材质按地图调色板缓存
function builder() {
  const group = new THREE.Group();
  const colliders = [];
  const walls = [];
  const mats = {};

  function mat(color, opts = {}) {
    const key = color + JSON.stringify(opts);
    if (!mats[key]) {
      const m = new THREE.MeshStandardMaterial({
        color, roughness: opts.rough ?? 0.85, metalness: opts.metal ?? 0.05,
        emissive: opts.emissive ?? '#000000', emissiveIntensity: opts.ei ?? 1
      });
      m._mapOwned = true;
      mats[key] = m;
    }
    return mats[key];
  }

  function B(x, z, w, h, d, material, y = 0, opts = {}) {
    const mesh = new THREE.Mesh(sharedBox, material);
    mesh.scale.set(w, h, d);
    mesh.position.set(x, y + h / 2, z);
    mesh.castShadow = opts.cast ?? true;
    mesh.receiveShadow = opts.receive ?? true;
    group.add(mesh);
    if (opts.solid !== false) {
      colliders.push({ x0: x - w / 2, y0: y, z0: z - d / 2, x1: x + w / 2, y1: y + h, z1: z + d / 2 });
    }
    if (opts.map !== false && h > 0.45) walls.push({ x, z, w, d, h });
    return mesh;
  }

  function light(color, intensity, dist, x, y, z) {
    const l = new THREE.PointLight(color, intensity, dist, 1.8);
    l.position.set(x, y, z);
    group.add(l);
  }

  return { group, colliders, walls, mat, B, light };
}

function perimeter(b, half, h, material, gateMat) {
  const t = 1;
  b.B(0, -half, half * 2 + t, h, t, material);
  b.B(0, half, half * 2 + t, h, t, material);
  b.B(-half, 0, t, h, half * 2 + t, material);
  b.B(half, 0, t, h, half * 2 + t, material);
  // 顶部霓虹压条
  if (gateMat) {
    b.B(0, -half, half * 2, 0.12, 0.3, gateMat, h, { solid: false, map: false });
    b.B(0, half, half * 2, 0.12, 0.3, gateMat, h, { solid: false, map: false });
    b.B(-half, 0, 0.3, 0.12, half * 2, gateMat, h, { solid: false, map: false });
    b.B(half, 0, 0.3, 0.12, half * 2, gateMat, h, { solid: false, map: false });
  }
}

function crateCluster(b, x, z, m1, m2) {
  b.B(x, z, 1.2, 1.2, 1.2, m1);
  b.B(x + 1.25, z + 0.2, 1.2, 1.2, 1.2, m2);
  b.B(x + 0.5, z + 0.1, 1.1, 1.1, 1.1, m1, 1.2);
}

function stairs(b, x, z, axis, sign, steps, w, material) {
  for (let i = 0; i < steps; i++) {
    const h = 0.42 * (steps - i);
    const off = sign * i * 0.7;
    if (axis === 'z') b.B(x, z + off, w, h, 0.7, material);
    else b.B(x + off, z, 0.7, h, w, material);
  }
}

// ============ 地图一：霓虹集市 ============
function buildNeon() {
  const b = builder();
  const half = 21;
  const ground = b.mat('#5c5244', { rough: 0.95 });
  const wall = b.mat('#7c6a58');
  const wallDark = b.mat('#645448');
  const stall = b.mat('#7a4a3a');
  const awning = b.mat('#c9544a', { rough: 0.7 });
  const awning2 = b.mat('#3a8a8a', { rough: 0.7 });
  const crate = b.mat('#8a6a44');
  const crate2 = b.mat('#6a4a34');
  const neonM = b.mat('#1a0a12', { emissive: '#ff2e88', ei: 3.2, rough: 0.4 });
  const neonC = b.mat('#0a1418', { emissive: '#2de2e6', ei: 3.0, rough: 0.4 });
  const neonG = b.mat('#141006', { emissive: '#ffc857', ei: 2.4, rough: 0.4 });
  const stone = b.mat('#7a7268');

  b.B(0, 0, half * 2 + 2, 0.2, half * 2 + 2, ground, -0.2, { map: false });
  perimeter(b, half, 5.5, wall, neonM);

  // 中央喷泉台
  b.B(0, 0, 6.4, 1.0, 6.4, stone);
  b.B(0, 0, 4.6, 0.5, 4.6, stone, 1.0);
  b.B(0, 0, 1.2, 2.6, 1.2, wallDark, 1.0);
  b.B(0, 0, 1.5, 0.14, 1.5, neonC, 3.6, { solid: false, map: false });
  b.light('#2de2e6', 14, 16, 0, 4.2, 0);

  // 两侧集市摊位（带霓虹雨棚）
  for (let i = -2; i <= 2; i++) {
    const z = i * 6;
    for (const sx of [-1, 1]) {
      const x = sx * 11;
      b.B(x, z, 3.2, 2.5, 2.6, stall);
      b.B(x, z, 3.8, 0.16, 3.2, sx < 0 ? awning : awning2, 2.5, { solid: false });
      b.B(x - sx * 1.7, z, 0.1, 0.5, 2.6, sx < 0 ? neonM : neonC, 1.9, { solid: false, map: false });
      b.B(x, z + 1.45, 2.6, 0.1, 0.1, neonG, 2.2, { solid: false, map: false });
    }
  }
  b.light('#ff2e88', 12, 15, -11, 3.4, 0);
  b.light('#2de2e6', 12, 15, 11, 3.4, 0);

  // 南北拱门
  for (const sz of [-1, 1]) {
    const z = sz * 15.5;
    b.B(-3.4, z, 1.4, 4.2, 1.4, wallDark);
    b.B(3.4, z, 1.4, 4.2, 1.4, wallDark);
    b.B(0, z, 8.2, 0.8, 1.4, wall, 4.2);
    b.B(0, z, 8.2, 0.12, 0.2, neonM, 5.0, { solid: false, map: false });
  }

  // 角落高台 + 台阶
  b.B(-16, -16, 6, 1.7, 6, wallDark);
  stairs(b, -16, -12.4, 'z', 1, 4, 3, stone);
  b.B(-16, -16, 6.2, 0.12, 0.2, neonC, 1.7, { solid: false, map: false });
  b.B(16, 16, 6, 1.7, 6, wallDark);
  stairs(b, 12.4, 16, 'x', -1, 4, 3, stone);
  b.B(16, 16, 0.2, 0.12, 6.2, neonM, 1.7, { solid: false, map: false });

  crateCluster(b, 15, -15, crate, crate2);
  crateCluster(b, -15, 14, crate, crate2);
  crateCluster(b, 6, 10, crate, crate2);
  crateCluster(b, -6, -10, crate, crate2);
  b.B(7, -7, 2, 1.0, 2, crate);
  b.B(-7, 7, 2, 1.0, 2, crate2);

  // 悬挂灯笼串（装饰）
  for (let i = -3; i <= 3; i++) {
    b.B(i * 2.6, 8.5, 0.3, 0.4, 0.3, neonG, 3.8 + Math.sin(i) * 0.2, { solid: false, map: false, cast: false });
    b.B(i * 2.6, -8.5, 0.3, 0.4, 0.3, neonM, 3.8 + Math.cos(i) * 0.2, { solid: false, map: false, cast: false });
  }

  return {
    id: 'neon', name: '霓虹集市', en: 'NEON BAZAAR', tag: '黄昏 · 中近距离',
    desc: '暮色下的集市巷道，霓虹掩体与中央喷泉台',
    group: b.group, colliders: b.colliders, walls: b.walls, half,
    theme: {
      horizon: '#ff8a5c', zenith: '#241a45', sunGlow: '#ff6a3c',
      sun: '#ffb070', sunIntensity: 2.5, sunDir: new THREE.Vector3(0.55, 0.42, -0.4),
      fog: '#3a2a4a', fogNear: 42, fogFar: 160,
      hemiSky: '#9a8ac8', hemiGround: '#4a3a2c', hemiIntensity: 0.95
    },
    spawns: [[-18, -8], [-18, 8], [18, -8], [18, 8], [-8, -18], [8, -18], [-8, 18], [8, 18], [0, -18.5], [0, 18.5]],
    waypoints: [[-16, 0], [16, 0], [0, -12], [0, 12], [-8, -8], [8, 8], [-8, 8], [8, -8], [-16, -16], [16, 16], [-13, 13], [13, -13], [0, -6.5], [0, 6.5], [-6, 0], [6, 0]],
    accent: '#ff2e88', accent2: '#2de2e6', groundColor: '#4a4238'
  };
}

// ============ 地图二：沙暴仓库 ============
function buildSand() {
  const b = builder();
  const half = 21;
  const ground = b.mat('#c9a86a', { rough: 1 });
  const wall = b.mat('#b8946a');
  const warehouse = b.mat('#a08058');
  const roof = b.mat('#8a6a48');
  const rust = b.mat('#b04a32', { rough: 0.6, metal: 0.3 });
  const blue = b.mat('#2a6ab0', { rough: 0.6, metal: 0.3 });
  const green = b.mat('#4a7a3a', { rough: 0.6, metal: 0.3 });
  const crate = b.mat('#9a7a4a');
  const tarp = b.mat('#3a6a9a', { rough: 0.7 });
  const metal = b.mat('#7a7a72', { rough: 0.4, metal: 0.6 });
  const stripe = b.mat('#1a1206', { emissive: '#ffc857', ei: 1.6 });

  b.B(0, 0, half * 2 + 2, 0.2, half * 2 + 2, ground, -0.2, { map: false });
  perimeter(b, half, 6, wall);

  // 西侧仓库（留门洞）
  b.B(-14, -8, 10, 5, 0.8, warehouse);
  b.B(-18.6, -2, 0.8, 5, 12, warehouse);
  b.B(-9.4, -5, 0.8, 5, 6, warehouse);
  b.B(-9.4, 3.5, 0.8, 5, 3, warehouse);
  b.B(-14, -2, 10, 0.5, 12.8, roof, 5, { solid: false });
  b.B(-14, 4, 10, 5, 0.8, warehouse);
  b.B(-14, -2, 9, 0.3, 11, crate, 0, { map: false });

  // 东侧仓库
  b.B(14, 8, 10, 5, 0.8, warehouse);
  b.B(18.6, 2, 0.8, 5, 12, warehouse);
  b.B(9.4, 5, 0.8, 5, 6, warehouse);
  b.B(9.4, -3.5, 0.8, 5, 3, warehouse);
  b.B(14, 2, 10, 0.5, 12.8, roof, 5, { solid: false });
  b.B(14, -4, 10, 5, 0.8, warehouse);

  // 中央集装箱长巷
  b.B(-3, -10, 2.5, 2.6, 6, rust);
  b.B(-3, -10, 2.5, 2.6, 6, blue, 2.6);
  b.B(3, 10, 2.5, 2.6, 6, blue);
  b.B(3, 4, 2.5, 2.6, 6, green);
  b.B(-3, 8, 2.5, 2.6, 6, green);
  b.B(3, -6, 2.5, 2.6, 6, rust);
  b.B(0, 0, 3, 1.2, 3, crate);
  b.B(0, 0, 3.2, 0.1, 3.2, stripe, 1.2, { solid: false, map: false });

  // 北侧高台 + 阶梯
  b.B(0, -17, 10, 2.4, 5, metal);
  stairs(b, -5.6, -17, 'x', -1, 6, 3, metal);
  b.B(0, -14.4, 10, 0.12, 0.2, stripe, 2.4, { solid: false, map: false });
  b.B(0, -19.2, 10, 1.1, 0.3, metal, 2.4);

  crateCluster(b, 14, -14, crate, tarp);
  crateCluster(b, -15, 14, crate, tarp);
  b.B(7, 15, 2.2, 1.1, 2.2, crate);
  b.B(-7, -14, 2.2, 1.1, 2.2, crate);
  b.B(15, 15, 3, 2.6, 2.5, blue);
  b.B(-15, -16, 3, 2.6, 2.5, rust);

  // 油桶（装饰柱）
  for (const [x, z] of [[6, -14], [-6, 14], [16, 0], [-16, 6]]) {
    const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.45, 1.1, 12), rust);
    barrel.position.set(x, 0.55, z);
    barrel.castShadow = barrel.receiveShadow = true;
    b.group.add(barrel);
    b.colliders.push({ x0: x - 0.45, y0: 0, z0: z - 0.45, x1: x + 0.45, y1: 1.1, z1: z + 0.45 });
    b.walls.push({ x, z, w: 0.9, d: 0.9, h: 1.1 });
  }

  return {
    id: 'sand', name: '沙暴仓库', en: 'SANDSTORM DEPOT', tag: '正午 · 长枪线',
    desc: '烈日下的货运仓库，集装箱长巷与北侧高台',
    group: b.group, colliders: b.colliders, walls: b.walls, half,
    theme: {
      horizon: '#ffd9a0', zenith: '#3a7ac9', sunGlow: '#fff2c0',
      sun: '#fff4dd', sunIntensity: 2.7, sunDir: new THREE.Vector3(0.4, 0.75, 0.25),
      fog: '#d9b98a', fogNear: 60, fogFar: 200,
      hemiSky: '#bfd9ff', hemiGround: '#8a6a40', hemiIntensity: 0.75
    },
    spawns: [[-18, 18], [18, -18], [-18, -18], [18, 18], [0, 18.5], [0, -12], [-14, 0], [14, 0], [-6, 18], [6, -18]],
    waypoints: [[0, 6], [0, -6], [-7, 0], [7, 0], [-14, 0], [14, 0], [0, 16], [0, -17], [-16, -14], [16, 14], [-8, 12], [8, -12], [-14, -2], [14, 2], [6, 16], [-6, -14]],
    accent: '#ffc857', accent2: '#2a6ab0', groundColor: '#c9a86a'
  };
}

// ============ 地图三：极地前哨 ============
function buildPolar() {
  const b = builder();
  const half = 21;
  const snow = b.mat('#dfe8f0', { rough: 0.95 });
  const wall = b.mat('#8a9ab0', { rough: 0.7, metal: 0.2 });
  const dark = b.mat('#4a5a70', { rough: 0.6, metal: 0.3 });
  const container = b.mat('#c96a2a', { rough: 0.6, metal: 0.3 });
  const container2 = b.mat('#3a6a8a', { rough: 0.6, metal: 0.3 });
  const ice = b.mat('#a8d8e8', { rough: 0.25, metal: 0.1 });
  const flood = b.mat('#1a1006', { emissive: '#ff8a3c', ei: 3.4, rough: 0.4 });
  const cyan = b.mat('#06141a', { emissive: '#2de2e6', ei: 2.6, rough: 0.4 });
  const pipe = b.mat('#6a7a8a', { rough: 0.35, metal: 0.7 });

  b.B(0, 0, half * 2 + 2, 0.2, half * 2 + 2, snow, -0.2, { map: false });
  perimeter(b, half, 5, wall, cyan);

  // 中央研究舱（ raised platform + 阶梯）
  b.B(0, 0, 8, 1.4, 8, dark);
  b.B(0, 0, 5, 2.6, 5, wall, 1.4);
  b.B(0, 0, 5.2, 0.14, 5.2, cyan, 4.0, { solid: false, map: false });
  stairs(b, 0, 4.7, 'z', 1, 4, 3, dark);
  stairs(b, 0, -4.7, 'z', -1, 4, 3, dark);
  b.light('#2de2e6', 16, 18, 0, 5, 0);

  // 通讯塔
  b.B(-15, -15, 2, 7, 2, dark);
  b.B(-15, -15, 3, 0.4, 3, wall, 7, { solid: false });
  b.B(-15, -15, 0.4, 2.4, 0.4, pipe, 7.4, { solid: false, map: false });
  b.B(-15, -15, 0.5, 0.3, 0.5, flood, 9.8, { solid: false, map: false });
  b.light('#ff8a3c', 10, 14, -15, 9, -15);

  // 集装箱阵列
  b.B(12, -12, 6, 2.6, 2.5, container);
  b.B(12, -8.5, 6, 2.6, 2.5, container2);
  b.B(12, -12, 6, 2.6, 2.5, container2, 2.6);
  b.B(-12, 12, 6, 2.6, 2.5, container2);
  b.B(-12, 8.5, 6, 2.6, 2.5, container);
  b.B(-12, 12, 6, 2.6, 2.5, container, 2.6);
  b.B(14, 10, 2.5, 2.6, 6, container);
  b.B(-14, -10, 2.5, 2.6, 6, container2);

  // 冰墙掩体
  b.B(6, 8, 3, 1.3, 0.8, ice);
  b.B(-6, -8, 3, 1.3, 0.8, ice);
  b.B(8, -4, 0.8, 1.3, 3, ice);
  b.B(-8, 4, 0.8, 1.3, 3, ice);

  // 管道廊
  for (let i = 0; i < 3; i++) {
    const p = new THREE.Mesh(new THREE.CylinderGeometry(0.35, 0.35, 12, 10), pipe);
    p.rotation.z = Math.PI / 2;
    p.position.set(0, 3.4 + i * 0.8, -17 + i * 0.4);
    p.castShadow = true;
    b.group.add(p);
  }
  b.B(-6, -17, 0.6, 4.6, 0.6, dark);
  b.B(6, -17, 0.6, 4.6, 0.6, dark);

  // 泛光灯杆
  for (const [x, z] of [[16, 16], [-16, 16], [16, -16]]) {
    b.B(x, z, 0.3, 5.4, 0.3, pipe);
    b.B(x, z, 1, 0.4, 0.6, flood, 5.4, { solid: false, map: false });
    b.light('#ff8a3c', 18, 20, x, 5.2, z);
  }

  crateCluster(b, 5, 15, dark, wall);
  crateCluster(b, -5, -15, dark, wall);

  return {
    id: 'polar', name: '极地前哨', en: 'POLAR OUTPOST', tag: '极夜 · 立体攻防',
    desc: '冰原上的研究前哨，中央高舱与泛光灯阵地',
    group: b.group, colliders: b.colliders, walls: b.walls, half,
    theme: {
      horizon: '#5a8ab8', zenith: '#0a1428', sunGlow: '#ff9a4c',
      sun: '#a8c8ff', sunIntensity: 1.15, sunDir: new THREE.Vector3(-0.4, 0.55, 0.3),
      fog: '#16243a', fogNear: 26, fogFar: 115,
      hemiSky: '#6a8aaa', hemiGround: '#2a3a4a', hemiIntensity: 0.8
    },
    spawns: [[-18, 0], [18, 0], [0, 18.5], [0, -18.5], [-18, 18], [18, -18], [-18, -18], [18, 18], [-8, 18], [8, -18]],
    waypoints: [[-8, 0], [8, 0], [0, 8], [0, -8], [-16, -6], [16, 6], [-16, 6], [16, -6], [0, 16], [0, -14], [-10, -14], [10, 14], [-14, 14], [14, -14], [6, 6], [-6, -6]],
    accent: '#ff8a3c', accent2: '#2de2e6', groundColor: '#dfe8f0'
  };
}

// ============ 训练专用：练枪靶场（独立小地图） ============
function buildRange() {
  const b = builder();
  const half = 12;
  const floor = b.mat('#241d33', { rough: 0.9 });
  const lane = b.mat('#2e2542', { rough: 0.85 });
  const wall = b.mat('#3a2f52', { rough: 0.7, metal: 0.15 });
  const wallDark = b.mat('#2a2140');
  const pad = b.mat('#4a3a6a', { rough: 0.6 });
  const neon = b.mat('#120a1e', { emissive: '#a855f7', ei: 3.0, rough: 0.4 });
  const neonC = b.mat('#0a1418', { emissive: '#2de2e6', ei: 2.4, rough: 0.4 });
  const stripe = b.mat('#1a1030', { emissive: '#c084fc', ei: 1.8 });
  const metal = b.mat('#6a6a7a', { rough: 0.4, metal: 0.6 });

  b.B(0, 0, half * 2 + 2, 0.2, half * 2 + 2, floor, -0.2, { map: false });
  perimeter(b, half, 4.5, wall, neon);

  // 射击线 + 泳道分隔（纯装饰，无碰撞）
  b.B(0, 8.5, 16, 0.06, 0.3, stripe, 0, { solid: false, map: false });
  for (const x of [-6, -2, 2, 6]) b.B(x, 0, 0.25, 0.05, 16, lane, 0, { solid: false, map: false });

  // 吸弹靶墙
  b.B(0, -10.6, 18, 3.6, 0.6, wallDark);
  b.B(0, -10.6, 18.2, 0.12, 0.7, neonC, 3.6, { solid: false, map: false });
  b.B(0, -10.2, 16, 0.08, 0.2, neon, 1.7, { solid: false, map: false });

  // 两侧矮掩体（避开中央靶区视线）
  for (const sx of [-1, 1]) {
    b.B(sx * 9.5, 2, 2.2, 1.1, 3, pad);
    b.B(sx * 9.5, -4, 2.2, 1.1, 3, pad);
    b.B(sx * 9.5, 2, 2.3, 0.1, 3.1, neon, 1.1, { solid: false, map: false });
  }

  // 顶部灯带
  for (const z of [-6, 0, 6]) {
    b.B(0, z, 14, 0.15, 0.4, neon, 4.3, { solid: false, map: false, cast: false });
    b.light('#a855f7', 10, 16, 0, 4.0, z);
  }

  // 角落立柱
  for (const [x, z] of [[-10, -10], [10, -10], [-10, 10], [10, 10]]) b.B(x, z, 0.8, 4.5, 0.8, metal);

  return {
    id: 'range', name: '练枪靶场', en: 'FIRING RANGE', tag: '室内 · 专项训练',
    desc: '独立小型靶场，开阔射击线与吸弹靶墙',
    group: b.group, colliders: b.colliders, walls: b.walls, half,
    theme: {
      horizon: '#3a2a5a', zenith: '#120a20', sunGlow: '#a855f7',
      sun: '#c9b8ff', sunIntensity: 1.4, sunDir: new THREE.Vector3(0.2, 0.8, 0.3),
      fog: '#1a1230', fogNear: 30, fogFar: 90,
      hemiSky: '#8a7ac8', hemiGround: '#2a2038', hemiIntensity: 0.9
    },
    spawns: [[0, 8], [-4, 8], [4, 8], [0, 9], [-6, 9], [6, 9]],
    waypoints: [[0, 6], [-6, 0], [6, 0], [0, -6]],
    accent: '#a855f7', accent2: '#2de2e6', groundColor: '#241d33'
  };
}

export const MAP_BUILDERS = { neon: buildNeon, sand: buildSand, polar: buildPolar, range: buildRange };
export const MAP_IDS = ['neon', 'sand', 'polar'];
export const MAP_META = {
  neon: { name: '霓虹集市', en: 'NEON BAZAAR', tag: '黄昏 · 中近距离', desc: '暮色下的集市巷道，霓虹掩体与中央喷泉台', accent: '#ff2e88', accent2: '#2de2e6', ground: '#4a4238', sky: ['#ff8a5c', '#241a45'] },
  sand: { name: '沙暴仓库', en: 'SANDSTORM DEPOT', tag: '正午 · 长枪线', desc: '烈日下的货运仓库，集装箱长巷与北侧高台', accent: '#ffc857', accent2: '#2a6ab0', ground: '#c9a86a', sky: ['#ffd9a0', '#3a7ac9'] },
  polar: { name: '极地前哨', en: 'POLAR OUTPOST', tag: '极夜 · 立体攻防', desc: '冰原上的研究前哨，中央高舱与泛光灯阵地', accent: '#ff8a3c', accent2: '#2de2e6', ground: '#dfe8f0', sky: ['#5a8ab8', '#0a1428'] },
  range: { name: '练枪靶场', en: 'FIRING RANGE', tag: '室内 · 专项训练', desc: '独立小型靶场，开阔射击线与吸弹靶墙', accent: '#a855f7', accent2: '#2de2e6', ground: '#241d33', sky: ['#3a2a5a', '#120a20'] }
};

// 静态合批：同材质+同阴影属性的盒体合并为单一几何，draw call 从上百降到十几
function mergeStatics(group) {
  const buckets = new Map();
  for (const o of group.children) {
    if (!o.isMesh) { o.matrixAutoUpdate = false; o.updateMatrix(); continue; }
    const key = o.material.uuid + '|' + o.castShadow + '|' + o.receiveShadow;
    if (!buckets.has(key)) buckets.set(key, []);
    buckets.get(key).push(o);
  }
  for (const list of buckets.values()) {
    if (list.length === 1) {
      const m = list[0];
      m.matrixAutoUpdate = false;
      m.updateMatrix();
      continue;
    }
    const geos = list.map(m => { m.updateMatrix(); return sharedBox.clone().applyMatrix4(m.matrix); });
    const merged = mergeGeometries(geos, false);
    for (const g of geos) g.dispose();
    const mesh = new THREE.Mesh(merged, list[0].material);
    mesh.castShadow = list[0].castShadow;
    mesh.receiveShadow = list[0].receiveShadow;
    mesh.matrixAutoUpdate = false;
    for (const m of list) group.remove(m);
    group.add(mesh);
  }
}

export function buildMap(id) {
  const data = (MAP_BUILDERS[id] || buildNeon)();
  mergeStatics(data.group);
  return data;
}