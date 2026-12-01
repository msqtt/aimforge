import * as THREE from 'three/webgpu';
import { pass, mix, smoothstep, pow, max, min, select, vec4, positionWorld, uniform } from 'three/tsl';
import { bloom } from 'three/addons/tsl/display/BloomNode.js';

export const world = {
  renderer: null, scene: null, camera: null, sun: null, hemi: null,
  post: null, scenePass: null, bloomNode: null,
  sky: null, skyUniforms: null,
  mapGroup: null, mapData: null,
  isWebGPU: false, quality: 'med', backendReason: '',
  _pixelRatio: 1, _perfTier: 0, _bloomOn: true, _bloomBroken: false
};

const sharedBox = new THREE.BoxGeometry(1, 1, 1);
export { sharedBox };

// 主动以“最小特性集”请求 WebGPU device 再交给渲染器：
// three 默认会请求适配器支持的全部特性，部分驱动会因此 requestDevice 失败而静默回退 WebGL2。
// 同时记录回退原因，便于在 UI 中向用户说明（安全上下文 / 浏览器 / 驱动）。
async function acquireRenderer(canvas) {
  const base = { canvas, antialias: true, powerPreference: 'high-performance' };
  world.backendReason = '';
  if (!window.isSecureContext) {
    world.backendReason = '当前不是安全上下文（file:// 直接打开，或非 localhost 的 http 地址）。WebGPU 仅在 HTTPS 或 localhost 下可用——请运行 npm start 后访问 http://localhost:8080。';
  } else if (!navigator.gpu) {
    world.backendReason = '浏览器未提供 WebGPU（navigator.gpu 不存在）。请使用 Chrome / Edge 113+，或在 chrome://flags 中启用 WebGPU 后重启浏览器。';
  } else {
    try {
      const adapter = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' });
      if (!adapter) {
        world.backendReason = '未找到兼容的 GPU 适配器。请更新显卡驱动；Linux 需启用 Vulkan，也可在 chrome://flags 开启 #enable-unsafe-webgpu 后重启。';
      } else {
        const device = await adapter.requestDevice();
        device.lost.then(info => {
          if (info.reason !== 'destroyed') console.warn('[aimforge] WebGPU 设备丢失：', info.message);
        });
        const r = new THREE.WebGPURenderer({ ...base, device });
        await r.init();
        if (r.backend.isWebGPUBackend) return r;
        world.backendReason = 'WebGPU 设备初始化失败，已回退到 WebGL2。';
        return r;
      }
    } catch (err) {
      world.backendReason = 'WebGPU 初始化异常：' + String(err && err.message || err) + '，已回退到 WebGL2。';
    }
  }
  const r = new THREE.WebGPURenderer(base);
  await r.init();
  return r;
}

export async function initWorld(canvas, quality) {
  const renderer = await acquireRenderer(canvas);
  world.renderer = renderer;
  world.isWebGPU = !!renderer.backend.isWebGPUBackend;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.18;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;

  const scene = new THREE.Scene();
  world.scene = scene;
  const camera = new THREE.PerspectiveCamera(74, innerWidth / innerHeight, 0.05, 400);
  world.camera = camera;

  const hemi = new THREE.HemisphereLight(0xbfd4e0, 0x3a3226, 0.55);
  scene.add(hemi);
  world.hemi = hemi;

  const sun = new THREE.DirectionalLight(0xfff2dd, 2.2);
  sun.position.set(24, 38, 14);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.camera.left = -34; sun.shadow.camera.right = 34;
  sun.shadow.camera.top = 34; sun.shadow.camera.bottom = -34;
  sun.shadow.camera.near = 1; sun.shadow.camera.far = 130;
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.03;
  sun.shadow.autoUpdate = false;
  scene.add(sun);
  scene.add(sun.target);
  world.sun = sun;

  // 渐变天穹（TSL 节点材质，双后端通用）
  const skyU = {
    horizon: uniform(new THREE.Color('#2a3547')),
    zenith: uniform(new THREE.Color('#0d1420')),
    sunDir: uniform(new THREE.Vector3(0.5, 0.6, 0.3).normalize()),
    sunCol: uniform(new THREE.Color('#ff9a5c'))
  };
  const skyMat = new THREE.MeshBasicNodeMaterial({ side: THREE.BackSide, fog: false, depthWrite: false });
  const skyDir = positionWorld.normalize();
  const hMix = mix(skyU.horizon, skyU.zenith, smoothstep(-0.06, 0.55, skyDir.y));
  const glow = pow(max(skyDir.dot(skyU.sunDir), 0), 42).mul(skyU.sunCol).mul(0.9);
  skyMat.colorNode = hMix.add(glow);
  const sky = new THREE.Mesh(new THREE.SphereGeometry(260, 28, 18), skyMat);
  sky.frustumCulled = false;
  scene.add(sky);
  world.sky = sky;
  world.skyUniforms = skyU;

  // 后期：泛光
  const post = new THREE.PostProcessing(renderer);
  const scenePass = pass(scene, camera);
  const sceneRaw = scenePass.getTextureNode('output');
  // 全自动武器持续开火时，枪口焰（叠加混合）与近距枪口点光会产生 HDR 溢出像素（Inf/NaN）。
  // 泛光的高斯模糊会把单个异常采样逐级扩散到整张纹理，sceneColor+bloom 随之整屏变 NaN，
  // 输出退化为纯背景色块——即“画面被盖住”。这里把 NaN 归零、亮度钳制到有限值，
  // 并对泛光结果再做一次 NaN 兜底，保证任何情况下画面都恒等于场景本色，绝不整屏糊死。
  const sceneColor = min(select(sceneRaw.equal(sceneRaw), sceneRaw, vec4(0)), vec4(40));
  const bloomNode = bloom(sceneColor, 0.5, 0.42, 0.82);
  const bloomSafe = select(bloomNode.equal(bloomNode), bloomNode, vec4(0));
  post.outputNode = sceneColor.add(bloomSafe);
  world.post = post;
  world.scenePass = scenePass;
  world.bloomNode = bloomNode;
  world.sceneColor = sceneColor;

  setQuality(quality);
  window.addEventListener('resize', resize);
  resize();
  return world;
}

export function resize() {
  if (!world.renderer) return;
  world.renderer.setSize(innerWidth, innerHeight);
  world.camera.aspect = innerWidth / innerHeight;
  world.camera.updateProjectionMatrix();
}

export function setQuality(q) {
  world.quality = q;
  world._perfTier = 0;
  const dpr = window.devicePixelRatio || 1;
  if (q === 'low') {
    world._pixelRatio = Math.min(dpr, 1);
    world.renderer.shadowMap.enabled = false;
  } else if (q === 'high') {
    world._pixelRatio = Math.min(dpr, 2);
    world.renderer.shadowMap.enabled = true;
    world.bloomNode.strength.value = 0.62;
  } else {
    world._pixelRatio = Math.min(dpr, 1.25);
    world.renderer.shadowMap.enabled = true;
    world.bloomNode.strength.value = 0.48;
  }
  applyPerf();
  if (world.mapData) bakeShadows();
}

// 自适应画质阶梯：0 完整 → 1 关泛光 → 2 降分辨率 → 3 进一步降分辨率
export function applyPerfTier(t) {
  world._perfTier = t;
  applyPerf();
}

function applyPerf() {
  const t = world._perfTier;
  const r = world.renderer;
  const scale = t >= 3 ? 0.5 : t >= 2 ? 0.72 : 1;
  world._bloomOn = world.quality !== 'low' && t < 1 && !world._bloomBroken;
  r.setPixelRatio(world._pixelRatio * scale);
  resize();
}

export function bakeShadows() {
  if (world.renderer.shadowMap.enabled) world.sun.shadow.needsUpdate = true;
}

export function applyTheme(theme) {
  const u = world.skyUniforms;
  u.horizon.value.set(theme.horizon);
  u.zenith.value.set(theme.zenith);
  u.sunCol.value.set(theme.sunGlow);
  u.sunDir.value.copy(theme.sunDir).normalize();
  world.scene.fog = new THREE.Fog(theme.fog, theme.fogNear ?? 34, theme.fogFar ?? 150);
  world.scene.background = new THREE.Color(theme.zenith);
  world.sun.color.set(theme.sun);
  world.sun.intensity = theme.sunIntensity ?? 2.2;
  world.sun.position.copy(theme.sunDir).multiplyScalar(60);
  world.hemi.color.set(theme.hemiSky);
  world.hemi.groundColor.set(theme.hemiGround);
  world.hemi.intensity = theme.hemiIntensity ?? 0.55;
}

export function setMap(mapData) {
  if (world.mapGroup) {
    world.scene.remove(world.mapGroup);
    world.mapGroup.traverse((o) => {
      if (o.isMesh) {
        if (o.material && o.material._mapOwned) o.material.dispose();
        if (o.geometry && o.geometry !== sharedBox) o.geometry.dispose();
      }
    });
  }
  world.mapGroup = mapData.group;
  world.mapData = mapData;
  world.scene.add(mapData.group);
  applyTheme(mapData.theme);
  bakeShadows();
}

export function renderFrame() {
  const r = world.renderer;
  if (!r) return;
  try {
    if (world._bloomOn) world.post.render();
    else r.render(world.scene, world.camera);
  } catch (err) {
    // 泛光后期链路在部分 WebGPU 驱动上会偶发校验错误：永久降级为直接渲染，
    // 避免“画面黑屏但模拟仍在运行”（主循环 rAF 在顶部，渲染抛错不会中断模拟）
    if (world._bloomOn) {
      world._bloomOn = false;
      world._bloomBroken = true;
      console.warn('[aimforge] 后期渲染异常，已降级为直接渲染：', err && err.message);
    }
    try { r.render(world.scene, world.camera); } catch (e) { /* 设备彻底丢失，等待下一帧 */ }
  }
}

// 实体脚下的软阴影贴片
let blobTex = null;
export function makeBlobShadow() {
  if (!blobTex) {
    const c = document.createElement('canvas');
    c.width = c.height = 64;
    const g = c.getContext('2d');
    const grad = g.createRadialGradient(32, 32, 4, 32, 32, 30);
    grad.addColorStop(0, 'rgba(0,0,0,0.5)');
    grad.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = grad;
    g.fillRect(0, 0, 64, 64);
    blobTex = new THREE.CanvasTexture(c);
  }
  const m = new THREE.Mesh(
    new THREE.PlaneGeometry(1.15, 1.15),
    new THREE.MeshBasicMaterial({ map: blobTex, transparent: true, depthWrite: false, opacity: 0.85 })
  );
  m.rotation.x = -Math.PI / 2;
  m.position.y = 0.02;
  m.renderOrder = 1;
  return m;
}