import * as THREE from 'three/webgpu';
import { pass, mix, smoothstep, pow, max, min, select, vec4, positionWorld, uniform } from 'three/tsl';
import { bloom } from 'three/addons/tsl/display/BloomNode.js';
import { fxaa } from 'three/addons/tsl/display/FXAANode.js';

export const world = {
  renderer: null, scene: null, camera: null, sun: null, hemi: null,
  post: null, scenePass: null, bloomNode: null,
  sky: null, skyUniforms: null,
  mapGroup: null, mapData: null,
  isWebGPU: false, quality: 'med', backendReason: '',
  _pixelRatio: 1, _perfTier: 0, _bloomOn: true, _bloomBroken: false, _directRender: false
};

const sharedBox = new THREE.BoxGeometry(1, 1, 1);
export { sharedBox };

// 主动以“最小特性集”请求 WebGPU device 再交给渲染器：
// three 默认会请求适配器支持的全部特性，部分驱动会因此 requestDevice 失败而静默回退 WebGL2。
// 同时记录回退原因，便于在 UI 中向用户说明（安全上下文 / 浏览器 / 驱动）。
async function acquireRenderer(canvas) {
  // 关键：antialias 必须为 false 且 samples=0。renderer.samples 会作为「输出帧缓冲」
  // （_getFrameBufferTarget，做色调映射/色彩空间转换的那一步）的默认采样数；antialias:true
  // 时它=4，导致每帧最终输出都渲到 4x MSAA 纹理再 resolve 到屏幕。部分真实 GPU 驱动在高负载
  // （开火特效增多、相机快速转向）下该 resolve 偶发失败，使输出停留在清屏色＝整屏被纯色盖住。
  // 之前只关了场景 pass 的 MSAA，漏了这条输出 resolve。此处彻底关闭全链路 MSAA，
  // 边缘抗锯齿由末端 FXAA 承担（无 resolve，稳定）。
  const base = { canvas, antialias: false, samples: 0, powerPreference: 'high-performance' };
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
  // WebGPU 后端直接渲染到画布（单 pass、无渲染目标、无 pass 间纹理屏障）。
  // 多 pass 后期链路（场景→RT→泛光 mip 链→FXAA→输出帧缓冲）依赖 pass 间纹理屏障，
  // 部分真实 GPU 驱动在高负载（开火特效增多、相机快速转向、掠射地板/角落）下屏障偶发失败，
  // 使场景 pass 输出停在清屏色＝整屏被纯色盖住；且 WebGPU 校验错误是异步的，renderFrame 的
  // try/catch 抓不到，无法自动降级。这是历次修复中唯一从未改动的组件，故从结构上移除它。
  // WebGL2 后端 API 稳定、错误同步可捕获，保留完整泛光后期。
  world._directRender = world.isWebGPU;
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
  // 关键：场景 pass 必须单采样（samples:0）。渲染器默认 MSAA=4，场景先渲到多重采样纹理、
  // 再在 pass 结束时 resolve 到单采样纹理供泛光采样。部分真实 GPU 驱动在高负载（开火特效增多、
  // 相机快速转向）下 resolve 会偶发失败，使单采样纹理停留在清屏色（=scene.background），
  // 整屏被纯色盖住——即用户反馈的“打墙糊屏”。单采样无 resolve 步骤，从根本上杜绝该竞态。
  // 边缘抗锯齿改由末端 FXAA 承担（无 MSAA resolve，稳定）。
  const scenePass = pass(scene, camera, { samples: 0 });
  const sceneRaw = scenePass.getTextureNode('output');
  // 非有限像素防护：用「与有限阈值比较」判定（NaN/Inf 与任何数比较都为 false，编译器无法折叠），
  // 再把场景亮度与泛光贡献分别钳制到有限上限，杜绝任何高亮源经泛光扩散后把整屏糊成一片。
  const sceneColor = max(min(select(sceneRaw.lessThan(vec4(1e4)), sceneRaw, vec4(0)), vec4(24)), vec4(0));
  const bloomNode = bloom(sceneColor, 0.5, 0.42, 0.82);
  const bloomSafe = max(min(select(bloomNode.lessThan(vec4(1e4)), bloomNode, vec4(0)), vec4(3)), vec4(0));
  post.outputNode = fxaa(sceneColor.add(bloomSafe));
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
  world._bloomOn = world.quality !== 'low' && t < 1 && !world._bloomBroken && !world._directRender;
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