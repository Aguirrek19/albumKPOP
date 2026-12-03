/**
 * animations.js — Toda la coreografía GSAP.
 *
 * Las animaciones no tocan objetos de Three.js directamente cuando es posible:
 * mueven "proxies" de estado (albumState, landingState, rig) que main.js lee en
 * cada frame. Así GSAP y el render loop conviven sin pelearse.
 */
import gsap from 'gsap';

/** Entrada de la postal al cargar la página (un único momento orquestado). */
export function playPostalIntro({ stage, albumState, ui }) {
  return gsap.timeline({ defaults: { ease: 'power3.out' } })
    .from(stage, { opacity: 0, scale: 0.92, duration: 1.3 }, 0)
    .fromTo(albumState, { spin: -0.9, scale: 0.82 }, { spin: 0, scale: 1, duration: 1.9, ease: 'expo.out' }, 0.1)
    .from(ui.postalItems, { opacity: 0, y: 18, duration: 1, stagger: 0.14 }, 0.7);
}

/**
 * Transición postal → landing. Es reversible: tl.reverse() devuelve a la postal.
 * Los callbacks .call() se ejecutan también al revertir, por eso consultan tl.reversed().
 *
 *  0.00  UI de la postal se retira · el álbum se endereza
 *  0.15  la tapa gira sobre su bisagra (3D)
 *  0.70  el interior revela el espacio 3D (modelo crece desde dentro)
 *  0.90  la cámara se adentra en el álbum
 *  1.20  el álbum se acerca y se desvanece
 *  1.50  la postal 720×1280 se expande hasta ocupar la pantalla
 *  2.55  destello → cambio de fondo a HDRI → destello se disipa
 *  2.60  la cámara se asienta en el plano de la landing
 *  3.00  empiezan a caer los pétalos
 *  3.30  entra la UI de la landing
 */
export function createOpenTimeline(ctx) {
  const { albumState, landingState, album, landing, rig, ui, petals, scene, stageBox } = ctx;

  const finalSize = ctx.getLandingStageSize();
  const L = ctx.computeLayout(finalSize.w / finalSize.h).landing;
  const postalZ = ctx.layout.postalZ;

  const tl = gsap.timeline({
    paused: true,
    defaults: { ease: 'power3.inOut' },
    onComplete: ctx.onOpened,
    onReverseComplete: ctx.onClosed,
  });

  // 1 · La postal se retira y el álbum se endereza
  tl.to(ui.postalItems, { opacity: 0, y: -14, duration: 0.5, stagger: 0.06, ease: 'power2.in' }, 0)
    .to(albumState, { tilt: 0, hover: 0, duration: 0.9, ease: 'power2.out' }, 0)

  // 2 · Apertura de la tapa
    .to(albumState, { open: Math.PI * 0.96, duration: 1.7, ease: 'power3.inOut' }, 0.15)

  // 3 · El interior revela el espacio 3D
    .call(() => landing.setVisible(!tl.reversed()), null, 0.2)
    .to(landingState, { reveal: 1, duration: 1.9, ease: 'expo.out', onUpdate: () => landing.applyReveal() }, 0.7)
    .to(landingState, { light: 1, duration: 1.8, ease: 'power2.out', onUpdate: () => landing.applyLight() }, 0.9)

  // 4 · La cámara entra en el álbum
    .to(rig, { z: postalZ * 0.42, y: 0.1, duration: 1.4, ease: 'power2.in' }, 0.9)
    .to(albumState, { scale: 1.5, duration: 1.2, ease: 'power2.in' }, 1.2)
    .to(albumState, { fade: 0, duration: 0.9, ease: 'power1.in', onUpdate: () => album.setOpacity(albumState.fade) }, 1.7)

  // 5 · La composición se expande a pantalla completa
    .to(stageBox, { w: finalSize.w, h: finalSize.h, radius: 0, duration: 1.7, ease: 'power3.inOut', onUpdate: ctx.applyStage }, 1.5)
    .to(ctx.stage, { boxShadow: '0px 0px 0px 0px rgba(8, 2, 6, 0)', duration: 1.2, ease: 'power2.out' }, 1.8)

  // 6 · Destello que esconde el cambio a HDRI
    .to(ui.veil, { opacity: 1, duration: 0.45, ease: 'power1.in' }, 2.55)
    .call(() => ctx.setBackground(!tl.reversed()), null, 3.0)
    .to(ui.veil, { opacity: 0, duration: 1.1, ease: 'power2.out' }, 3.0)
    .to(scene, { environmentIntensity: 1, duration: 1.6, ease: 'power2.out' }, 2.8)

  // 7 · La cámara se asienta en la vista de landing
    .to(rig, { x: L.x, y: L.y, z: L.z, lx: L.lx, ly: L.ly, lz: L.lz, duration: 1.9, ease: 'power3.out' }, 2.6)
    .to(rig, { par: 1, duration: 1.5, ease: 'power2.out' }, 3.2)
    .to(landingState, { auto: 1, duration: 2, ease: 'power1.in' }, 3.0)

  // 8 · Pétalos
    .to(petals.uniforms.uOpacity, { value: 1, duration: 2.6, ease: 'power1.inOut' }, 3.0)

  // 9 · UI de la landing
    .set(ui.landingUI, { autoAlpha: 1 }, 3.2)
    .fromTo(ui.landingItems, { opacity: 0, y: 34 }, { opacity: 1, y: 0, duration: 1.1, stagger: 0.14, ease: 'power3.out' }, 3.3);

  tl.play();
  return tl;
}
