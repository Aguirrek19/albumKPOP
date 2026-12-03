/**
 * main.js — Inicialización de Three.js y lógica principal.
 *
 * Un solo renderer, una sola escena, una sola cámara: la postal (álbum) y la
 * landing (modelo + HDRI + pétalos) conviven en el mismo contexto y la
 * transición es una línea de tiempo de GSAP, no un cambio de página.
 *
 * Para personalizar textos y rutas de archivos edita CONFIG.
 */
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { RGBELoader } from 'three/addons/loaders/RGBELoader.js';
import { EXRLoader } from 'three/addons/loaders/EXRLoader.js';
import gsap from 'gsap';

import { AudioManager } from './audio.js';
import { PetalSystem } from './particles.js';
import { playPostalIntro, createOpenTimeline } from './animations.js';

/* ==========================================================================
   CONFIGURACIÓN
   ========================================================================== */
const CONFIG = {
  title: 'KPOP',
  artist: 'Corea del Sur',
  subtitle: 'Da click en el album.',

  paths: {
    model: ['public/montana.glb', 'public/lightstick.glb'],   // opcional: si no existe se muestra un placeholder
    hdri: ['assets/hdri/escena.hdr', 'assets/hdri/escena.exr'],
    music: 'public/holdme.mp3',
    opening: 'assets/audio/apertura.mp3',   // opcional
    ambient: 'assets/audio/ambiente.mp3',   // opcional
  },

  // Tamaños de referencia (no obligatorios: el layout se adapta al viewport real)
  postal: { width: 720, height: 1280, margin: 24 },
  landing: { width: 1080, height: 1920 },

  modelSize: 2.6,          // dimensión mayor del modelo en unidades de escena
  petalCount: { desktop: 1500, mobile: 750 },
};

/* ==========================================================================
   DOM
   ========================================================================== */
const $ = (sel, root = document) => root.querySelector(sel);
const stage = $('#stage');
const canvas = $('#lienzo');
const muteBtn = $('#mute');

const ui = {
  backdrop: $('#backdrop'),
  veil: $('#veil'),
  postalUI: $('#postal-ui'),
  landingUI: $('#landing-ui'),
  postalItems: [...document.querySelectorAll('.postal-item')],
  landingItems: [...document.querySelectorAll('.landing-item')],
};

document.querySelectorAll('[data-bind]').forEach((el) => {
  el.textContent = CONFIG[el.dataset.bind] ?? '';
});

const coarsePointer = matchMedia('(pointer: coarse)').matches;

/* ==========================================================================
   ESTADO COMPARTIDO (lo animan los timelines de GSAP, lo lee el render loop)
   ========================================================================== */
const state = { mode: 'postal', timeline: null };     // postal | opening | landing | closing
const albumState = { open: 0, hover: 0, tilt: 1, scale: 1, spin: 0, fade: 1 };
const landingState = { reveal: 0, light: 0, auto: 0 };
const rig = { x: 0, y: 0, z: 8, lx: 0, ly: 0, lz: 0, par: 0 };      // posición/objetivo de cámara
const layout = { postalZ: 8, landing: { x: 0, y: 1, z: 8, lx: 0, ly: 1, lz: 0 }, petals: {} };
const stageBox = { w: 0, h: 0, radius: 28 };
const pointer = { x: 0, y: 0, sx: 0, sy: 0 };

/* ==========================================================================
   RENDERER, ESCENA, CÁMARA
   ========================================================================== */
const renderer = new THREE.WebGLRenderer({
  canvas,
  antialias: true,
  alpha: true,                       // la postal usa el fondo CSS; la landing, el HDRI
  powerPreference: 'high-performance',
});
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.0;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;

const scene = new THREE.Scene();
scene.environmentIntensity = 0.55;   // sube a 1 al entrar en la landing

const camera = new THREE.PerspectiveCamera(35, 9 / 16, 0.1, 100);
const maxAniso = Math.min(8, renderer.capabilities.getMaxAnisotropy());
const pmrem = new THREE.PMREMGenerator(renderer);

/* ==========================================================================
   AUDIO
   ========================================================================== */
const audio = new AudioManager(camera, {
  music: CONFIG.paths.music,
  opening: CONFIG.paths.opening,
  ambient: CONFIG.paths.ambient,
});
audio.onChange = (muted) => {
  muteBtn.classList.toggle('is-muted', muted);
  muteBtn.setAttribute('aria-pressed', String(muted));
  muteBtn.setAttribute('aria-label', muted ? 'Activar audio (M)' : 'Silenciar audio (M)');
  $('.mute-label', muteBtn).textContent = muted ? 'Sonido desactivado' : 'Sonido activado';
  gsap.fromTo(muteBtn, { scale: 1.14 }, { scale: 1, duration: 0.5, ease: 'back.out(3)' });
};

/* ==========================================================================
   ENTORNO (HDRI con respaldo procedural)
   ========================================================================== */
let envTexture = null;       // PMREM para iluminación
let envBackground = null;    // equirectangular para fondo visible

function applyEnvironment(equirect) {
  const prev = envTexture;
  envTexture = pmrem.fromEquirectangular(equirect).texture;
  scene.environment = envTexture;
  if (scene.background) scene.background = equirect;
  envBackground?.dispose?.();
  envBackground = equirect;
  prev?.dispose();
}

/** Cielo rosado de respaldo mientras no exista (o no cargue) escena.hdr */
function makeFallbackSky() {
  const c = document.createElement('canvas');
  c.width = 1024; c.height = 512;
  const g = c.getContext('2d');
  const grd = g.createLinearGradient(0, 0, 0, 512);
  grd.addColorStop(0.0, '#b79ad0');
  grd.addColorStop(0.38, '#f6c5d6');
  grd.addColorStop(0.52, '#fff0e8');
  grd.addColorStop(0.53, '#e9b3c3');
  grd.addColorStop(1.0, '#9a5b78');
  g.fillStyle = grd; g.fillRect(0, 0, 1024, 512);
  const sun = g.createRadialGradient(700, 230, 0, 700, 230, 190);
  sun.addColorStop(0, 'rgba(255,250,240,0.95)');
  sun.addColorStop(1, 'rgba(255,250,240,0)');
  g.fillStyle = sun; g.fillRect(0, 0, 1024, 512);
  const tex = new THREE.CanvasTexture(c);
  tex.mapping = THREE.EquirectangularReflectionMapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

async function loadHDRI(urls) {
  for (const url of urls) {
    try {
      const loader = url.toLowerCase().endsWith('.exr') ? new EXRLoader() : new RGBELoader();
      const tex = await loader.loadAsync(url);
      tex.mapping = THREE.EquirectangularReflectionMapping;
      applyEnvironment(tex);
      return;
    } catch { /* prueba el siguiente */ }
  }
  console.info('[hdri] No se encontró escena.hdr/.exr; se usa un cielo procedural.');
}

function setBackground(on) {
  scene.background = on ? envBackground : null;
}

/* ==========================================================================
   ÁLBUM (postal)
   ========================================================================== */
function mulberry32(seed) {
  return () => {
    seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function canvasTexture(size, draw) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  draw(c.getContext('2d'), size);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxAniso;
  return tex;
}

function drawBlossom(g, x, y, r, rot) {
  g.save(); g.translate(x, y); g.rotate(rot);
  for (let i = 0; i < 5; i++) {
    g.rotate((Math.PI * 2) / 5);
    g.beginPath();
    g.ellipse(0, -r * 0.55, r * 0.38, r * 0.6, 0, 0, Math.PI * 2);
    g.fillStyle = 'rgba(255, 214, 225, 0.96)';
    g.fill();
  }
  g.beginPath(); g.arc(0, 0, r * 0.16, 0, Math.PI * 2);
  g.fillStyle = '#e8627f'; g.fill();
  g.restore();
}

function makeCoverTexture() {
  return canvasTexture(1024, (g, s) => {
    const rnd = mulberry32(7);
    const bg = g.createLinearGradient(0, 0, s, s);
    bg.addColorStop(0, '#3a1630'); bg.addColorStop(1, '#1c0b18');
    g.fillStyle = bg; g.fillRect(0, 0, s, s);

    const glow = g.createRadialGradient(s * 0.5, s * 0.46, 0, s * 0.5, s * 0.46, s * 0.62);
    glow.addColorStop(0, 'rgba(255,170,195,0.34)'); glow.addColorStop(1, 'rgba(255,170,195,0)');
    g.fillStyle = glow; g.fillRect(0, 0, s, s);

    // Rama
    g.strokeStyle = '#6b3b4f'; g.lineWidth = 11; g.lineCap = 'round';
    g.beginPath(); g.moveTo(-30, 250); g.quadraticCurveTo(360, 90, 760, 330); g.quadraticCurveTo(900, 410, 1060, 380); g.stroke();
    g.lineWidth = 6;
    g.beginPath(); g.moveTo(330, 140); g.quadraticCurveTo(420, 230, 470, 330); g.stroke();

    // Flores sobre la rama
    for (let i = 0; i < 16; i++) {
      const t = rnd();
      const x = -20 + t * 1000, y = 250 - Math.sin(t * Math.PI) * 140 + t * 120 + (rnd() - 0.5) * 70;
      drawBlossom(g, x, y, 22 + rnd() * 26, rnd() * 6.28);
    }
    for (let i = 0; i < 12; i++) drawBlossom(g, rnd() * s, 560 + rnd() * 460, 8 + rnd() * 12, rnd() * 6.28);

    // Marco
    g.strokeStyle = 'rgba(255, 220, 228, 0.5)'; g.lineWidth = 3;
    g.strokeRect(44, 44, s - 88, s - 88);

    // Título
    g.fillStyle = '#fff0f3'; g.textAlign = 'center'; g.textBaseline = 'alphabetic';
    let px = 190;
    do { g.font = `italic 600 ${px}px "Cormorant Garamond", Georgia, serif`; px -= 6; }
    while (g.measureText(CONFIG.title).width > s - 200 && px > 60);
    g.fillText(CONFIG.title, s / 2, s * 0.74);
    g.font = 'italic 500 44px "Cormorant Garamond", Georgia, serif';
    g.fillStyle = 'rgba(255, 220, 228, 0.9)';
    g.fillText(CONFIG.artist, s / 2, s * 0.74 + 74);
  });
}

function makeInnerTexture() {
  return canvasTexture(512, (g, s) => {
    const rnd = mulberry32(21);
    g.fillStyle = '#f6dde3'; g.fillRect(0, 0, s, s);
    g.strokeStyle = 'rgba(160, 90, 115, 0.08)';
    for (let i = 0; i < 90; i++) { g.beginPath(); const y = rnd() * s; g.moveTo(0, y); g.lineTo(s, y + (rnd() - 0.5) * 6); g.stroke(); }
    const v = g.createRadialGradient(s / 2, s / 2, s * 0.2, s / 2, s / 2, s * 0.75);
    v.addColorStop(0, 'rgba(255,255,255,0)'); v.addColorStop(1, 'rgba(150,70,100,0.25)');
    g.fillStyle = v; g.fillRect(0, 0, s, s);
  });
}

function makeLabelTexture() {
  return canvasTexture(256, (g, s) => {
    const grd = g.createRadialGradient(s / 2, s / 2, 4, s / 2, s / 2, s / 2);
    grd.addColorStop(0, '#fff'); grd.addColorStop(0.12, '#2a0c1c');
    grd.addColorStop(0.16, '#f4b6c8'); grd.addColorStop(1, '#e8627f');
    g.fillStyle = grd; g.beginPath(); g.arc(s / 2, s / 2, s / 2, 0, Math.PI * 2); g.fill();
    drawBlossom(g, s / 2, s * 0.72, 18, 0.3);
  });
}

function makeShadowTexture() {
  return canvasTexture(256, (g, s) => {
    const grd = g.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
    grd.addColorStop(0, 'rgba(40,6,24,0.75)'); grd.addColorStop(0.55, 'rgba(40,6,24,0.3)'); grd.addColorStop(1, 'rgba(40,6,24,0)');
    g.fillStyle = grd; g.fillRect(0, 0, s, s);
  });
}

function buildAlbum() {
  const group = new THREE.Group();
  const materials = [];
  const pickables = [];
  const reg = (m, base = 1) => { m.transparent = true; m.userData.base = base; materials.push(m); return m; };

  // Sombra proyectada falsa: barata, suave y siempre legible
  const shadow = new THREE.Mesh(
    new THREE.PlaneGeometry(2.9, 2.9),
    reg(new THREE.MeshBasicMaterial({ map: makeShadowTexture(), depthWrite: false }), 0.55),
  );
  shadow.material.opacity = 0.55;
  shadow.position.set(0.14, -0.22, -0.3);
  group.add(shadow);

  // Cuerpo trasero + interior
  const back = new THREE.Mesh(
    new THREE.BoxGeometry(1.6, 1.6, 0.06),
    reg(new THREE.MeshStandardMaterial({ color: 0x2a1420, roughness: 0.7, metalness: 0.05 })),
  );
  group.add(back); pickables.push(back);

  const inner = new THREE.Mesh(
    new THREE.PlaneGeometry(1.52, 1.52),
    reg(new THREE.MeshStandardMaterial({ map: makeInnerTexture(), roughness: 0.9 })),
  );
  inner.position.z = 0.0306;
  group.add(inner);

  // Disco asomando por arriba
  const discGroup = new THREE.Group();
  discGroup.position.set(0, 0.3, 0.07);
  const disc = new THREE.Mesh(
    new THREE.CylinderGeometry(0.72, 0.72, 0.012, 72),
    reg(new THREE.MeshStandardMaterial({ color: 0x0d0709, roughness: 0.32, metalness: 0.55 })),
  );
  disc.rotation.x = Math.PI / 2;
  const label = new THREE.Mesh(
    new THREE.CircleGeometry(0.24, 48),
    reg(new THREE.MeshStandardMaterial({ map: makeLabelTexture(), roughness: 0.6 })),
  );
  label.position.z = 0.0066;
  discGroup.add(disc, label);
  group.add(discGroup); pickables.push(disc);

  // Tapa con bisagra en el lado izquierdo, ligeramente separada del cuerpo
  const coverPivot = new THREE.Group();
  coverPivot.position.set(-0.8, 0, 0.12);
  const edge = reg(new THREE.MeshStandardMaterial({ color: 0x1c0b18, roughness: 0.6 }));
  const front = reg(new THREE.MeshStandardMaterial({ map: makeCoverTexture(), roughness: 0.42, metalness: 0.06 }));
  const rear = reg(new THREE.MeshStandardMaterial({ map: makeInnerTexture(), roughness: 0.9 }));
  const cover = new THREE.Mesh(new THREE.BoxGeometry(1.6, 1.6, 0.05), [edge, edge, edge, edge, front, rear]);
  cover.position.x = 0.8;
  coverPivot.add(cover);
  group.add(coverPivot); pickables.push(cover);

  // Luces propias de la postal
  const key = new THREE.DirectionalLight(0xffe8ee, 2.4);
  key.position.set(-2, 3, 4);
  const rim = new THREE.PointLight(0xff7a9a, 6, 12, 2);
  rim.position.set(2.2, 1.2, -1.8);
  const hemi = new THREE.HemisphereLight(0xffdfe8, 0x3a1630, 0.6);
  group.add(key, rim, hemi);   // giran con el álbum: los reflejos de la portada reaccionan al mouse
  scene.add(key.target);

  return {
    group, coverPivot, disc: discGroup, pickables, lights: { key, rim, hemi },
    setOpacity(v) {
      for (const m of materials) m.opacity = (m.userData.base ?? 1) * v;
      group.visible = v > 0.002;
    },
  };
}

/* ==========================================================================
   LANDING (modelo + luces + suelo de sombra)
   ========================================================================== */
function disposeObject(obj) {
  obj.traverse((o) => {
    if (!o.isMesh) return;
    o.geometry?.dispose();
    const mats = Array.isArray(o.material) ? o.material : [o.material];
    for (const m of mats) {
      if (!m) continue;
      for (const k of Object.keys(m)) if (m[k]?.isTexture) m[k].dispose();
      m.dispose();
    }
  });
}

function fitModel(root, targetSize) {
  root.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(root);
  const size = box.getSize(new THREE.Vector3());
  const maxDim = Math.max(size.x, size.y, size.z) || 3;
  root.scale.multiplyScalar(targetSize / maxDim);
  root.updateMatrixWorld(true);
  box.setFromObject(root);
  const center = box.getCenter(new THREE.Vector3());
  root.position.x -= center.x;      // centrado en X/Z
  root.position.z -= center.z;
  root.position.y -= box.min.y;     // apoyado sobre el suelo (y = 0)
}

function buildPlaceholderModel() {
  const g = new THREE.Group();
  const pink = new THREE.MeshStandardMaterial({ color: 0xf4b6c8, roughness: 0.25, metalness: 0.7 });
  const dark = new THREE.MeshStandardMaterial({ color: 0x2a1420, roughness: 0.5, metalness: 0.2 });
  const pedestal = new THREE.Mesh(new THREE.CylinderGeometry(0.7, 0.85, 0.3, 48), dark);
  const pearl = new THREE.Mesh(new THREE.SphereGeometry(0.75, 64, 48), pink);
  const ring = new THREE.Mesh(new THREE.TorusGeometry(1.05, 0.03, 16, 96), pink);
  pearl.position.y = 1.2; ring.position.y = 1.2; ring.rotation.x = Math.PI / 2.3;
  pedestal.position.y = 0.15;
  g.add(pedestal, pearl, ring);
  return g;
}

function buildLanding() {
  const group = new THREE.Group();          // luces y suelo (sin escalar)
  const modelPivot = new THREE.Group();     // modelo (crece al revelarse, gira lentamente)
  group.add(modelPivot);

  const key = new THREE.DirectionalLight(0xfff1e8, 0);
  key.position.set(3.5, 6, 4);
  key.castShadow = true;
  key.shadow.mapSize.set(1024, 1024);
  Object.assign(key.shadow.camera, { left: -4, right: 4, top: 5, bottom: -3, near: 0.5, far: 18 });
  key.shadow.bias = -0.0005;
  key.shadow.normalBias = 0.02;

  const rim = new THREE.PointLight(0xff9ab8, 0, 14, 2);
  rim.position.set(-3, 2.5, -3);

  const floor = new THREE.Mesh(
    new THREE.PlaneGeometry(14, 14),
    new THREE.ShadowMaterial({ color: 0x3a1226, opacity: 0 }),
  );
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;

  group.add(key, rim, floor);
  group.visible = false;

  const api = {
    group, modelPivot, key, rim, floor,
    current: null,
    setModel(obj) {
      if (api.current) { modelPivot.remove(api.current); disposeObject(api.current); }
      api.current = obj;
      modelPivot.add(obj);
    },
    setVisible(v) { group.visible = v; },
    applyReveal() {
      const r = landingState.reveal;
      modelPivot.scale.setScalar(0.04 + 0.96 * r);
      modelPivot.position.y = (1 - r) * -0.4;
      floor.material.opacity = 0.28 * r;
    },
    applyLight() {
      key.intensity = 2.6 * landingState.light;
      rim.intensity = 10 * landingState.light;
    },
  };
  return api;
}

/* ==========================================================================
   CARGA DEL MODELO
   ========================================================================== */
const gltfLoader = new GLTFLoader();
const draco = new DRACOLoader();
draco.setDecoderPath('https://www.gstatic.com/draco/versioned/decoders/1.5.7/');
gltfLoader.setDRACOLoader(draco);
gltfLoader.setMeshoptDecoder(MeshoptDecoder);

async function loadModel(urls) {
  for (const url of urls) {
    try {
      const gltf = await gltfLoader.loadAsync(url);
      gltf.scene.traverse((o) => {
        if (!o.isMesh) return;
        o.castShadow = true;
        o.receiveShadow = true;
        const mats = Array.isArray(o.material) ? o.material : [o.material];
        for (const m of mats) for (const k of Object.keys(m)) if (m[k]?.isTexture) m[k].anisotropy = maxAniso;
      });
      fitModel(gltf.scene, CONFIG.modelSize);
      landing.setModel(gltf.scene);
      return true;
    } catch { /* prueba el siguiente */ }
  }
  console.info('[modelo] No se encontró modelo.glb/.gltf; se muestra un modelo de ejemplo.');
  return false;
}

/* ==========================================================================
   OBJETOS DE LA ESCENA
   ========================================================================== */
const album = buildAlbum();
const landing = buildLanding();
const petals = new PetalSystem({ count: coarsePointer ? CONFIG.petalCount.mobile : CONFIG.petalCount.desktop });

scene.add(album.group, landing.group, petals.points);
landing.setModel((() => { const p = buildPlaceholderModel(); fitModel(p, CONFIG.modelSize); return p; })());
landing.applyReveal();
landing.applyLight();
applyEnvironment(makeFallbackSky());      // iluminación inmediata; el HDRI real la reemplaza al cargar

/* ==========================================================================
   LAYOUT RESPONSIVE
   ========================================================================== */
function computeLayout(aspect) {
  const tanH = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
  const fit = (w, h) => Math.max(h / (2 * tanH), w / (2 * tanH * aspect));
  const S = CONFIG.modelSize;

  const postalZ = fit(2.5, 3.2);
  const lz = fit(S * 1.35, S * 1.45);

  // Prisma de pétalos dimensionado al frustum para que la densidad visible sea constante
  const depth = 12;
  const far = 0.9 + depth;
  const w = Math.max(6, 2 * tanH * aspect * far * 1.15);
  const h = Math.max(8, 2 * tanH * far * 1.15);

  return {
    postalZ,
    landing: { x: 0, y: S * 0.62, z: lz, lx: 0, ly: S * 0.47, lz: 0 },
    petals: { w, h, d: depth, cy: S * 0.47, cz: lz - 0.9 - depth / 2 },
  };
}

function applyLayoutToRig() {
  if (state.mode === 'postal') {
    Object.assign(rig, { x: 0, y: 0, z: layout.postalZ, lx: 0, ly: 0.12, lz: 0, par: 0 });
  } else if (state.mode === 'landing') {
    Object.assign(rig, layout.landing, { par: 1 });
  }
}

function onResize() {
  const w = stage.clientWidth, h = stage.clientHeight;
  if (!w || !h) return;

  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, coarsePointer ? 1.5 : 2));
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();

  Object.assign(layout, computeLayout(camera.aspect));
  const p = layout.petals;
  petals.setBounds(p.w, p.h, p.d);
  petals.points.position.set(0, p.cy, p.cz);
  petals.setViewport(renderer.domElement.height, camera.fov);

  applyLayoutToRig();
}

/* Tamaño del escenario: postal 720×1280 (reducida si no cabe) → viewport completo */
function postalSize() {
  const m = CONFIG.postal.margin;
  const maxW = Math.min(CONFIG.postal.width, window.innerWidth - m * 2);
  const maxH = Math.min(CONFIG.postal.height, window.innerHeight - m * 2);
  const w = Math.max(220, Math.min(maxW, (maxH * 9) / 16));
  return { w, h: (w * 16) / 9 };
}
const landingSize = () => ({ w: window.innerWidth, h: window.innerHeight });

function applyStage() {
  stage.style.width = `${stageBox.w}px`;
  stage.style.height = `${stageBox.h}px`;
  stage.style.borderRadius = `${stageBox.radius}px`;
}

function syncStageToMode() {
  if (state.mode === 'postal') {
    const s = postalSize();
    Object.assign(stageBox, { w: s.w, h: s.h, radius: 28 });
  } else if (state.mode === 'landing') {
    const s = landingSize();
    Object.assign(stageBox, { w: s.w, h: s.h, radius: 0 });
  } else return;                       // durante la transición manda el timeline
  applyStage();
}

new ResizeObserver(onResize).observe(stage);
window.addEventListener('resize', syncStageToMode);
syncStageToMode();
onResize();

/* ==========================================================================
   INTERACCIÓN
   ========================================================================== */
const raycaster = new THREE.Raycaster();
const ndc = new THREE.Vector2();
let hovering = false;

function setHover(on) {
  if (on === hovering) return;
  hovering = on;
  stage.classList.toggle('is-hover', on);
  gsap.to(albumState, { hover: on ? 1 : 0, duration: 0.6, ease: 'power2.out', overwrite: 'auto' });
}

window.addEventListener('pointermove', (e) => {
  const r = stage.getBoundingClientRect();
  ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
  pointer.x = THREE.MathUtils.clamp(ndc.x, -1, 1);
  pointer.y = THREE.MathUtils.clamp(ndc.y, -1, 1);

  if (state.mode === 'postal') {
    raycaster.setFromCamera(ndc, camera);
    setHover(raycaster.intersectObjects(album.pickables, false).length > 0);
  }
});
stage.addEventListener('pointerleave', () => { if (state.mode === 'postal') setHover(false); });

function enter() {
  if (state.mode !== 'postal') return;
  state.mode = 'opening';

  // Debe ocurrir dentro del gesto del usuario para desbloquear el audio
  audio.start();
  audio.playOpening();

  setHover(false);
  stage.classList.add('is-landing');
  stage.setAttribute('aria-label', 'Landing del álbum');
  stage.removeAttribute('role');

  state.timeline?.kill();
  state.timeline = createOpenTimeline({
    state, albumState, landingState, album, landing, rig, layout, ui, petals, scene,
    stage, stageBox, applyStage, setBackground, computeLayout,
    getLandingStageSize: landingSize,
    onOpened: () => { state.mode = 'landing'; syncStageToMode(); applyLayoutToRig(); },
    onClosed: () => {
      state.mode = 'postal';
      stage.classList.remove('is-landing');
      stage.setAttribute('role', 'button');
      stage.setAttribute('aria-label', 'Abrir el álbum. Pulsa Enter o Espacio, o haz clic');
      syncStageToMode(); applyLayoutToRig();
    },
  });
}

function exit() {
  if (state.mode !== 'landing') return;
  state.mode = 'closing';
  state.timeline.timeScale(1.5).reverse();
}

stage.addEventListener('click', (e) => {
  if (e.target.closest('.landing-ui')) return;
  enter();
});
$('#btn-back').addEventListener('click', exit);
muteBtn.addEventListener('click', () => audio.toggle());

window.addEventListener('keydown', (e) => {
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  const onButton = e.target.closest?.('button');

  if ((e.key === 'Enter' || e.key === ' ') && !onButton && state.mode === 'postal') {
    e.preventDefault();
    enter();
  } else if (e.key === 'm' || e.key === 'M') {
    audio.toggle();
  } else if (e.key === 'Escape') {
    exit();
  }
});

/* ==========================================================================
   BUCLE DE RENDER
   ========================================================================== */
const clock = new THREE.Clock();

renderer.setAnimationLoop(() => {
  const dt = Math.min(clock.getDelta(), 0.05);
  const t = clock.elapsedTime;

  // Suavizado del puntero
  const k = Math.min(1, dt * 4);
  pointer.sx += (pointer.x - pointer.sx) * k;
  pointer.sy += (pointer.y - pointer.sy) * k;

  // Álbum: inclinación 3D con el mouse, flotación, hover y apertura
  if (album.group.visible) {
    const tilt = albumState.tilt;
    album.group.rotation.y = pointer.sx * 0.45 * tilt + Math.sin(t * 0.6) * 0.04 * tilt + albumState.spin;
    album.group.rotation.x = -pointer.sy * 0.3 * tilt + Math.cos(t * 0.5) * 0.025 * tilt;
    album.group.position.y = Math.sin(t * 0.9) * 0.035 * tilt;
    album.group.scale.setScalar(albumState.scale * (1 + albumState.hover * 0.045 * tilt));
    album.coverPivot.rotation.y = -(0.07 + albumState.open + albumState.hover * 0.2 * tilt);
    album.disc.rotation.z -= dt * (0.3 + albumState.hover * 1.5);
  }

  // Landing: giro lento del modelo
  if (landing.group.visible) {
    landing.modelPivot.rotation.y = t * 0.1 * landingState.auto;
  }

  // Cámara con parallax suave en la landing
  const par = rig.par * rig.z * 0.1;
  camera.position.set(rig.x + pointer.sx * par, rig.y + pointer.sy * par * 0.55, rig.z);
  camera.lookAt(rig.lx, rig.ly, rig.lz);

  petals.update(t);
  renderer.render(scene, camera);
});

/* ==========================================================================
   ARRANQUE (carga asíncrona sin bloquear la postal)
   ========================================================================== */
(async function init() {
  // Esperar un instante a las tipografías para que la portada dibuje bien el título
  await Promise.race([document.fonts?.ready, new Promise((r) => setTimeout(r, 1200))]);

  playPostalIntro({ stage, albumState, ui });

  audio.load();
  await Promise.all([loadHDRI(CONFIG.paths.hdri), loadModel(CONFIG.paths.model)]);

  // Precompilar shaders de la landing para evitar tirones al revelarla
  landing.setVisible(true);
  renderer.compile(scene, camera);
  landing.setVisible(false);
})();

/* Liberar recursos (útil si se integra en una SPA) */
export function dispose() {
  renderer.setAnimationLoop(null);
  state.timeline?.kill();
  petals.dispose();
  disposeObject(album.group);
  disposeObject(landing.group);
  envTexture?.dispose();
  envBackground?.dispose?.();
  pmrem.dispose();
  draco.dispose();
  audio.dispose();
  renderer.dispose();
}
window.addEventListener('pagehide', dispose, { once: true });
