/**
 * audio.js — Música y efectos con THREE.AudioListener / THREE.Audio.
 *
 * - La música se precarga al inicio, pero SOLO suena tras start(), que debe
 *   llamarse dentro del gestor del clic de entrada (política de autoplay).
 * - La canción nunca se reinicia: es el mismo THREE.Audio durante toda la visita.
 * - Mute = volumen maestro con fade suave. Para cambiar archivos, edita CONFIG.paths en main.js.
 */
import * as THREE from 'three';
import gsap from 'gsap';

export class AudioManager {
  /**
   * @param {THREE.Camera} camera  cámara a la que se une el listener
   * @param {{music:string, opening?:string, ambient?:string}} paths
   * @param {{music?:number, opening?:number, ambient?:number}} volumes
   */
  constructor(camera, paths, volumes = {}) {
    this.paths = paths;
    this.volumes = { music: 0.75, opening: 0.9, ambient: 0.25, ...volumes };

    this.listener = new THREE.AudioListener();
    camera.add(this.listener);

    this.music = new THREE.Audio(this.listener);
    this.opening = new THREE.Audio(this.listener);
    this.ambient = new THREE.Audio(this.listener);

    this.muted = false;
    this.wantStart = false;
    this.onChange = null;          // (muted:boolean) => void

    this._master = { v: 1 };
    this._tweens = new Map();
    this._loader = new THREE.AudioLoader();
  }

  /** Precarga los MP3. Los que no existan se ignoran sin romper la experiencia. */
  async load() {
    const jobs = [
      ['music', this.music, this.paths.music],
      ['opening', this.opening, this.paths.opening],
      ['ambient', this.ambient, this.paths.ambient],
    ].filter(([, , url]) => !!url);

    await Promise.all(jobs.map(async ([key, audio, url]) => {
      try {
        audio.setBuffer(await this._loader.loadAsync(url));
      } catch (err) {
        console.info(`[audio] No se pudo cargar "${url}" (${key}). Se omite.`);
      }
    }));

    this._tryStartMusic();         // por si el clic llegó antes de terminar la carga
  }

  /** Llamar sincrónicamente dentro del evento de usuario que abre el álbum. */
  start() {
    const ctx = this.listener.context;
    if (ctx.state === 'suspended') ctx.resume();
    this.wantStart = true;
    this._tryStartMusic();
  }

  /** Sonido opcional de apertura. */
  playOpening() {
    if (!this.opening.buffer) return;
    if (this.opening.isPlaying) this.opening.stop();
    this.opening.setLoop(false);
    this.opening.setVolume(this.volumes.opening);
    this.opening.play();
  }

  setMuted(muted) {
    this.muted = muted;
    gsap.killTweensOf(this._master);
    gsap.to(this._master, {
      v: muted ? 0 : 1,
      duration: 0.6,
      ease: 'power2.out',
      onUpdate: () => this.listener.setMasterVolume(this._master.v),
    });
    this.onChange?.(muted);
  }

  toggle() { this.setMuted(!this.muted); }

  /** Atenúa o recupera la música (p. ej. un pequeño "duck" al abrir). */
  duckMusic(factor = 0.6, duration = 1.2) {
    this._fade(this.music, this.volumes.music * factor, duration);
  }
  restoreMusic(duration = 1.6) {
    this._fade(this.music, this.volumes.music, duration);
  }

  dispose() {
    [this.music, this.opening, this.ambient].forEach((a) => {
      if (a.isPlaying) a.stop();
      a.disconnect?.();
    });
    this._tweens.forEach((t) => t.kill());
  }

  // ---- internos ---------------------------------------------------------

  _tryStartMusic() {
    if (!this.wantStart) return;

    if (this.music.buffer && !this.music.isPlaying) {
      this.music.setLoop(true);
      this.music.setVolume(0);
      this.music.play();
      this._fade(this.music, this.volumes.music, 3);   // entrada suave
    }
    if (this.ambient.buffer && !this.ambient.isPlaying) {
      this.ambient.setLoop(true);
      this.ambient.setVolume(0);
      this.ambient.play();
      this._fade(this.ambient, this.volumes.ambient, 4);
    }
  }

  _fade(audio, target, duration) {
    this._tweens.get(audio)?.kill();
    const proxy = { v: audio.getVolume() };
    this._tweens.set(audio, gsap.to(proxy, {
      v: target,
      duration,
      ease: 'power2.inOut',
      onUpdate: () => audio.setVolume(proxy.v),
    }));
  }
}
