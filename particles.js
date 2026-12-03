/**
 * particles.js — Lluvia de pétalos de cerezo.
 *
 * Un único THREE.Points con todo el movimiento calculado en el vertex shader:
 * cero trabajo por partícula en la CPU y un solo draw call.
 *
 * Cada pétalo tiene su propio tamaño, velocidad de caída, fase de balanceo,
 * amplitud y velocidad de giro, así que no hay dos que se muevan igual.
 * El volumen es un prisma que se repite (wrap) en X e Y; en Z los pétalos
 * ocupan desde el fondo hasta muy cerca de la cámara para dar profundidad.
 */
import * as THREE from 'three';

const PALETTE = [
  { hex: 0xffffff, w: 2.0 },   // blanco
  { hex: 0xffeaf0, w: 3.0 },   // rosa muy pálido
  { hex: 0xffc9d9, w: 4.0 },   // rosa cerezo
  { hex: 0xffa6c0, w: 3.0 },   // rosa medio
  { hex: 0xf0708f, w: 1.2 },   // rosado intenso
  { hex: 0xd94a6a, w: 0.6 },   // ligeramente rojizo
];

function pickColor() {
  const total = PALETTE.reduce((s, p) => s + p.w, 0);
  let r = Math.random() * total;
  for (const p of PALETTE) { r -= p.w; if (r <= 0) return new THREE.Color(p.hex); }
  return new THREE.Color(PALETTE[0].hex);
}

const VERT = /* glsl */`
  attribute vec4 aData;      // x: tamaño, y: velocidad de caída, z: fase, w: amplitud de balanceo
  attribute vec3 aColor;
  attribute float aFlip;     // velocidad de giro/volteo

  uniform float uTime;
  uniform float uScale;      // px por unidad de mundo a distancia 1
  uniform float uWind;
  uniform vec3  uVolume;     // ancho, alto, profundidad del prisma

  varying vec3  vColor;
  varying float vAlpha;
  varying float vAngle;
  varying float vFlip;

  float wrap(float v, float size) { return mod(v + size * 0.5, size) - size * 0.5; }

  void main() {
    float t     = uTime;
    float size  = aData.x;
    float speed = aData.y;
    float phase = aData.z;
    float amp   = aData.w;

    vec3 p = position * uVolume;

    // Caída con repetición vertical
    p.y = wrap(p.y - t * speed, uVolume.y);

    // Viento: deriva constante + ráfaga lenta, distinta para cada pétalo
    float drift = p.x + t * uWind * (0.55 + speed) + sin(t * 0.25 + phase * 0.3) * 1.2;
    p.x = wrap(drift, uVolume.x);

    // Balanceo orgánico
    p.x += sin(t * 0.7 + phase) * amp + sin(t * 1.3 + phase * 2.1) * amp * 0.35;
    p.z += cos(t * 0.45 + phase * 1.7) * amp * 0.8;

    // Desvanecer en los bordes del prisma donde ocurre el wrap
    float ny = p.y / uVolume.y + 0.5;
    float nx = p.x / uVolume.x + 0.5;
    float edge = smoothstep(0.0, 0.10, ny) * (1.0 - smoothstep(0.90, 1.0, ny))
               * smoothstep(0.0, 0.08, nx) * (1.0 - smoothstep(0.92, 1.0, nx));

    vec4 mv = modelViewMatrix * vec4(p, 1.0);
    gl_Position = projectionMatrix * mv;

    float dist = max(-mv.z, 0.001);
    gl_PointSize = clamp(size * uScale / dist, 1.0, 220.0);

    // Se difuminan muy cerca de la cámara y muy lejos
    vAlpha = edge * smoothstep(0.5, 2.0, dist) * (1.0 - smoothstep(14.0, 28.0, dist)) * 0.95;

    vColor = aColor;
    vAngle = t * aFlip * 0.35 + phase * 5.0;
    vFlip  = t * aFlip + phase;
  }
`;

const FRAG = /* glsl */`
  uniform float uOpacity;
  varying vec3  vColor;
  varying float vAlpha;
  varying float vAngle;
  varying float vFlip;

  void main() {
    vec2 uv = gl_PointCoord - 0.5;
    uv.y = -uv.y;

    // Giro en el plano
    float c = cos(vAngle), s = sin(vAngle);
    uv = mat2(c, -s, s, c) * uv;

    // Volteo 3D falso: el pétalo se estrecha al girar sobre su eje
    float f = max(0.28, abs(cos(vFlip)));
    uv.x /= f;

    // Forma de pétalo: elipse alargada con la muesca típica del cerezo en la punta
    float d = length(vec2(uv.x / 0.30, uv.y / 0.46));
    float alpha = 1.0 - smoothstep(0.82, 1.0, d);
    alpha *= 1.0 - smoothstep(0.07, 0.0, abs(uv.x)) * smoothstep(0.24, 0.42, uv.y);

    if (alpha < 0.01) discard;

    // Base más clara, punta más saturada
    vec3 col = mix(vColor, vec3(1.0), smoothstep(0.25, -0.4, uv.y) * 0.55);
    col *= 0.92 + 0.08 * f;   // leve sombreado al voltearse

    gl_FragColor = vec4(col, alpha * vAlpha * uOpacity);
  }
`;

export class PetalSystem {
  /**
   * @param {{count?:number}} opts
   */
  constructor({ count = 1400 } = {}) {
    this.count = count;

    const position = new Float32Array(count * 3);
    const aData = new Float32Array(count * 4);
    const aColor = new Float32Array(count * 3);
    const aFlip = new Float32Array(count);

    for (let i = 0; i < count; i++) {
      // Posición normalizada en [-0.5, 0.5]; el shader la escala al volumen real
      position[i * 3 + 0] = Math.random() - 0.5;
      position[i * 3 + 1] = Math.random() - 0.5;
      position[i * 3 + 2] = Math.random() - 0.5;

      aData[i * 4 + 0] = 0.09 + Math.pow(Math.random(), 1.8) * 0.2;   // tamaño (sesgado a pequeños)
      aData[i * 4 + 1] = 0.22 + Math.random() * 0.5;                  // velocidad de caída
      aData[i * 4 + 2] = Math.random() * Math.PI * 2;                 // fase
      aData[i * 4 + 3] = 0.25 + Math.random() * 0.65;                 // amplitud de balanceo

      const col = pickColor();
      aColor.set([col.r, col.g, col.b], i * 3);

      aFlip[i] = 0.8 + Math.random() * 1.6;
    }

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(position, 3));
    geometry.setAttribute('aData', new THREE.BufferAttribute(aData, 4));
    geometry.setAttribute('aColor', new THREE.BufferAttribute(aColor, 3));
    geometry.setAttribute('aFlip', new THREE.BufferAttribute(aFlip, 1));

    this.uniforms = {
      uTime: { value: 0 },
      uOpacity: { value: 0 },
      uScale: { value: 600 },
      uWind: { value: 0.45 },
      uVolume: { value: new THREE.Vector3(16, 10, 12) },
    };

    this.material = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      vertexShader: VERT,
      fragmentShader: FRAG,
      transparent: true,
      depthWrite: false,
    });

    this.points = new THREE.Points(geometry, this.material);
    this.points.frustumCulled = false;   // el volumen se calcula en GPU
    this.points.renderOrder = 10;
    this.points.visible = false;
  }

  /** Dimensiones del prisma de caída (unidades de mundo). */
  setBounds(width, height, depth) {
    this.uniforms.uVolume.value.set(width, height, depth);
  }

  /** Convierte tamaño de mundo a píxeles: usar el alto del drawing buffer y el fov vertical. */
  setViewport(drawingBufferHeight, fovDeg) {
    this.uniforms.uScale.value = drawingBufferHeight / (2 * Math.tan(THREE.MathUtils.degToRad(fovDeg) / 2));
  }

  update(elapsed) {
    this.uniforms.uTime.value = elapsed;
    this.points.visible = this.uniforms.uOpacity.value > 0.005;
  }

  dispose() {
    this.points.geometry.dispose();
    this.material.dispose();
  }
}
