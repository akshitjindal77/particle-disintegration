import './style.css';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { FLOOR, loadModel, sampleModel } from './model.js';
import { ParticleField, supportsParticleCompute } from './particles.js';
import { createEnvironment } from './environment.js';
import { PointerField } from './pointer.js';
import { createUI, settings } from './ui.js';

const canvas = document.getElementById('stage');
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
const qualityPresets = {
  high: { cap: 2, scale: 1, bloom: .72 },
  balanced: { cap: 1.35, scale: .90, bloom: .54 },
  low: { cap: 1, scale: .72, bloom: .42 },
};
let app;
const ui = createUI({
  frame: mode => app?.frame(mode, true),
  panel: open => app?.pointer.setBlocked(open),
  quality: () => app?.applyQuality(),
  count: count => app?.rebuild(count),
  burst: () => app?.field?.burst(),
  reset: () => app?.reset(),
  model: file => app?.replace(file),
});

class Exhibit {
  constructor(context) {
    this.canvas = canvas;
    this.renderer = new THREE.WebGLRenderer({ canvas, context, alpha: false, antialias: false });
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.13;
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color('#0c0e10');
    this.scene.fog = new THREE.FogExp2('#15171c', .020);
    this.camera = new THREE.PerspectiveCamera(36, 1, .06, 65);
    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.enablePan = false;
    this.controls.enableDamping = true;
    this.controls.dampingFactor = .09;
    this.controls.rotateSpeed = .70;
    this.controls.zoomSpeed = .64;
    this.controls.minDistance = .72;
    this.controls.maxDistance = 17;
    this.controls.minPolarAngle = .32;
    this.controls.maxPolarAngle = Math.PI * .53;
    this.controls.touches.ONE = null;
    this.controls.touches.TWO = THREE.TOUCH.DOLLY_ROTATE;
    this.pointer = new PointerField(canvas, this.camera, () => this.field?.burst());
    this.controls.addEventListener('start', () => {
      this.transition = null;
      this.pointer.clear();
    });
    this.environment = createEnvironment(this.scene);
    this.gpu = supportsParticleCompute(this.renderer);
    this.bloomSupported = this.gpu;
    const target = new THREE.WebGLRenderTarget(1, 1, {
      type: this.bloomSupported ? THREE.HalfFloatType : THREE.UnsignedByteType,
    });
    this.composer = new EffectComposer(this.renderer, target);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    if (this.bloomSupported) {
      this.bloom = new UnrealBloomPass(new THREE.Vector2(1, 1), settings.bloom, .44, .83);
      this.composer.addPass(this.bloom);
    }
    this.composer.addPass(new OutputPass());
    this.weak = (navigator.hardwareConcurrency && navigator.hardwareConcurrency <= 4) ||
      (navigator.deviceMemory && navigator.deviceMemory <= 4);
    this.ratio = 1;
    this.lastTime = 0;
    this.simTime = 0;
    this.measureStart = 0;
    this.frames = 0;
    this.qualityWindows = 0;
    this.modelVersion = 0;
    this.countVersion = 0;
    const rendererInfo = context.getExtension('WEBGL_debug_renderer_info');
    ui.engine(this.gpu, this.bloomSupported, rendererInfo && context.getParameter(rendererInfo.UNMASKED_RENDERER_WEBGL));
    if (!this.gpu) ui.notify('Low-power mode is active. The CPU runs a 25,000-particle field.');
    window.addEventListener('resize', () => this.resize());
    document.addEventListener('visibilitychange', () => {
      this.lastTime = 0;
      this.frames = 0;
      this.pointer.clear();
    });
    canvas.addEventListener('webglcontextlost', event => {
      event.preventDefault();
      this.lost = true;
      ui.status('Context lost');
    });
    canvas.addEventListener('webglcontextrestored', () => {
      this.lost = false;
      this.field?.reset();
      ui.status('Stable');
    });
    this.applyQuality(false);
    this.resize();
    this.renderer.setAnimationLoop(time => this.render(time));
  }

  applyQuality(resize = true) {
    this.qualityWindows = 0;
    const chosen = settings.quality === 'auto'
      ? (this.weak ? qualityPresets.balanced : { cap: 1.55, scale: 1, bloom: .60 })
      : qualityPresets[settings.quality];
    this.ratio = Math.min(window.devicePixelRatio || 1, chosen.cap) * chosen.scale;
    this.bloomScale = chosen.bloom;
    if (resize) this.resize(false);
  }

  resize(fit = true) {
    const width = window.innerWidth, height = window.innerHeight;
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.renderer.setPixelRatio(this.ratio);
    this.renderer.setSize(width, height, false);
    this.composer.setPixelRatio(this.ratio);
    this.composer.setSize(width, height);
    this.bloom?.setSize(Math.max(1, width * this.ratio * this.bloomScale), Math.max(1, height * this.ratio * this.bloomScale));
    const stageScale = THREE.MathUtils.clamp(this.camera.aspect / .60, .70, 1);
    this.environment.fitPlatform(stageScale);
    if (fit && this.model) this.frame(settings.mode, false);
  }

  frame(mode, animate) {
    if (!this.model) return;
    const { height, width, depth } = this.model;
    const head = mode === 'head';
    const tangent = Math.tan(THREE.MathUtils.degToRad(this.camera.fov * .5));
    const orbitRadius = Math.hypot(width, depth) * .5;
    const target = new THREE.Vector3(0, FLOOR + height * (head ? .885 : .425), 0);
    const bodyDistance = Math.max(height / (2 * tangent * .80), orbitRadius / (tangent * this.camera.aspect * .92)) + depth * .18;
    const distance = head
      ? Math.max(1.62, height * .47, this.model.sentinel ? .72 / this.camera.aspect : bodyDistance * .62)
      : bodyDistance;
    const direction = new THREE.Vector3(head ? .10 : .13, head ? .04 : .064, 1).normalize();
    const position = target.clone().addScaledVector(direction, distance);
    if (animate && !reducedMotion.matches) {
      this.transition = { from: this.camera.position.clone(), fromTarget: this.controls.target.clone(), target, position, elapsed: 0 };
    } else {
      this.transition = null;
      this.camera.position.copy(position);
      this.controls.target.copy(target);
      this.controls.update(0);
    }
  }

  reset() {
    this.pointer.clear();
    this.field?.reset();
    this.frame('body', true);
  }

  createField(model, desiredCount) {
    const count = !this.gpu ? 25000 : desiredCount;
    return new ParticleField(this.renderer, sampleModel(model, count), this.gpu, FLOOR + model.height * .53);
  }

  setField(field) {
    this.field?.dispose();
    this.field = field;
    this.scene.add(field.points);
    ui.count(field.count);
  }

  async rebuild(count) {
    if (!this.model) return;
    const current = this.model;
    const token = ++this.countVersion;
    if (this.field?.count === (this.gpu ? count : 25000)) return;
    ui.status('Rebuilding');
    await nextPaint();
    if (token !== this.countVersion || current !== this.model) return;
    try {
      const field = this.createField(current, count);
      this.setField(field);
    } catch (error) {
      ui.notify('Could not rebuild the particle field.');
      console.error(error);
    }
  }

  async replace(file) {
    const token = ++this.modelVersion;
    const first = !file;
    const name = first ? 'SENTINEL' : file.name.replace(/\.glb$/i, '');
    let candidate;
    this.loadingModel = true;
    try {
      if (first) ui.loading('Reading model', 37);
      const source = first ? import.meta.env.BASE_URL + 'models/humanoid-robot.glb' : await file.arrayBuffer();
      candidate = await loadModel(source, first);
      if (token !== this.modelVersion) return;
      if (first && this.gpu && this.weak && settings.count === 150000) {
        settings.count = 90000;
        ui.suggestedCount(settings.count);
      }
      if (first) ui.loading('Building particle field', 76);
      await nextPaint();
      if (token !== this.modelVersion) return;
      const field = this.createField(candidate, settings.count);
      this.setField(field);
      this.model?.dispose();
      this.model = candidate;
      candidate = null;
      this.pointer.clear();
      this.frame('body', !first);
      ui.mode('body');
      ui.modelName(first ? 'Sentinel' : name);
      if (first) {
        ui.loading('Ready', 100);
        await nextPaint();
        if (token === this.modelVersion) ui.ready();
      } else ui.notify(name + ' loaded.');
    } catch (error) {
      if (token !== this.modelVersion) return;
      if (first) {
        console.error(error);
        ui.failed('The prototype could not load. Reload to retry.');
      } else ui.notify('Unable to load ' + name + '. Use a self-contained GLB with visible triangle geometry.');
    } finally {
      candidate?.dispose();
      if (token === this.modelVersion) this.loadingModel = false;
    }
  }

  render(time) {
    if (this.lost) return;
    const dt = this.lastTime ? Math.min(.104, Math.max(.001, (time - this.lastTime) / 1000)) : 1 / 60;
    this.lastTime = time;
    this.simTime += dt;
    if (this.transition) {
      const t = this.transition;
      t.elapsed += dt;
      const progress = Math.min(1, t.elapsed / .72);
      const weight = progress * progress * (3 - 2 * progress);
      this.camera.position.lerpVectors(t.from, t.position, weight);
      this.controls.target.lerpVectors(t.fromTarget, t.target, weight);
      if (progress === 1) this.transition = null;
    }
    this.controls.autoRotate = settings.rotation && !this.pointer.blocked && !this.pointer.active
      && !this.pointer.samples.length && !this.transition && !this.pointer.pressed.size;
    this.controls.autoRotateSpeed = settings.rotationSpeed;
    this.controls.update(dt);
    this.camera.updateMatrixWorld();
    if (this.field) {
      this.pointer.update(this.model.meshes);
      const worldToPixels = this.canvas.height * this.camera.projectionMatrix.elements[5] / 2;
      this.field.update(dt, this.simTime, this.pointer, settings, worldToPixels);
      const state = this.loadingModel ? 'Loading model' : this.field.burstAge < .95 ? 'Dispersal'
        : this.pointer.active ? 'Interacting' : this.field.idle < this.field.settleTime ? 'Reconstructing' : 'Stable';
      ui.status(state);
    }
    this.environment.update(reducedMotion.matches ? 0 : this.simTime, settings, this.ratio);
    if (this.bloom) {
      this.bloom.enabled = settings.bloom > 0;
      this.bloom.strength = settings.bloom;
    }
    this.composer.render(dt);
    this.measurePerformance(time);
  }

  measurePerformance(time) {
    if (!this.frames++) this.measureStart = time;
    const elapsed = time - this.measureStart;
    if (elapsed < 950) return;
    const fps = Math.round((this.frames - 1) * 1000 / elapsed);
    ui.fps(fps);
    this.frames = 0;
    if (settings.quality !== 'auto' || !this.field || this.loadingModel) return;
    this.qualityWindows = fps < 40 ? this.qualityWindows + 1 : 0;
    if (this.qualityWindows >= 3 && this.ratio > .72) {
      this.qualityWindows = 0;
      this.ratio = Math.max(.72, this.ratio * .84);
      this.resize(false);
    }
  }
}

function nextPaint() {
  return new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
}

try {
  const context = canvas.getContext('webgl2', { antialias: false, alpha: false, powerPreference: 'high-performance' });
  if (!context) throw new Error('WebGL 2 is unavailable');
  app = new Exhibit(context);
  app.replace();
} catch (error) {
  console.error(error);
  ui.status('Unavailable');
  ui.engine(false, false);
  ui.failed('WebGL 2 is unavailable. Enable hardware acceleration or open the exhibit in a WebGL 2 browser.');
}
