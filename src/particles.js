import * as THREE from 'three';
import { BRUSH_SEGMENTS } from './pointer.js';
import computeVertex from './shaders/simulation.vert?raw';
import computeFragment from './shaders/simulation.frag?raw';
import particleVertex from './shaders/particles.vert?raw';
import particleFragment from './shaders/particles.frag?raw';

function makeTarget(size) {
  return new THREE.WebGLRenderTarget(size, size, {
    count: 2, type: THREE.FloatType, minFilter: THREE.NearestFilter,
    magFilter: THREE.NearestFilter, generateMipmaps: false, depthBuffer: false,
  });
}

export function supportsParticleCompute(renderer) {
  const gl = renderer.getContext();
  if (!gl.getExtension('EXT_color_buffer_float') || gl.getParameter(gl.MAX_DRAW_BUFFERS) < 2) return false;
  const target = makeTarget(2);
  try {
    renderer.setRenderTarget(target);
    return gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
  } finally {
    renderer.setRenderTarget(null);
    target.dispose();
  }
}

class GPUState {
  constructor(renderer, data, centerY) {
    this.renderer = renderer;
    const size = this.size = Math.ceil(Math.sqrt(data.count));
    const home = new Float32Array(size * size * 4).fill(-1);
    for (let i = 0; i < data.count; i++) {
      const point = i * 3, texel = i * 4;
      home[texel] = data.points[point];
      home[texel + 1] = data.points[point + 1];
      home[texel + 2] = data.points[point + 2];
      home[texel + 3] = data.traits[i * 4];
    }
    this.home = new THREE.DataTexture(home, size, size, THREE.RGBAFormat, THREE.FloatType);
    this.home.needsUpdate = true;
    this.targets = [makeTarget(size), makeTarget(size)];
    this.read = 0;
    this.uniforms = {
      homeState: { value: this.home }, positionState: { value: this.home }, velocityState: { value: this.home },
      origins: { value: new Float32Array(BRUSH_SEGMENTS * 4) }, tips: { value: new Float32Array(BRUSH_SEGMENTS * 4) },
      flows: { value: new Float32Array(BRUSH_SEGMENTS * 4) }, normals: { value: new Float32Array(BRUSH_SEGMENTS * 4) },
      segmentCount: { value: 0 }, frameDuration: { value: .016 }, dt: { value: 0 }, clock: { value: 0 },
      radius: { value: 0 }, repulsion: { value: 0 }, directional: { value: 0 }, turbulence: { value: 0 },
      spring: { value: 0 }, damping: { value: 0 },
      burst: { value: 0 }, burstAge: { value: 8 }, centerY: { value: centerY }, initialize: { value: 0 },
    };
    this.material = new THREE.RawShaderMaterial({
      vertexShader: computeVertex, fragmentShader: computeFragment, glslVersion: THREE.GLSL3,
      uniforms: this.uniforms, defines: { BRUSH_SEGMENTS }, depthTest: false, depthWrite: false,
    });
    this.geometry = new THREE.BufferGeometry();
    this.geometry.setAttribute('position', new THREE.Float32BufferAttribute([-1,-1,0, 3,-1,0, -1,3,0], 3));
    this.scene = new THREE.Scene();
    const triangle = new THREE.Mesh(this.geometry, this.material);
    triangle.frustumCulled = false;
    this.scene.add(triangle);
    this.camera = new THREE.Camera();
    this.reset();
  }

  get texture() { return this.targets[this.read].textures[0]; }

  draw(target) {
    this.renderer.setRenderTarget(target);
    this.renderer.render(this.scene, this.camera);
    this.renderer.setRenderTarget(null);
  }

  reset() {
    const u = this.uniforms;
    u.initialize.value = 1;
    u.positionState.value = this.home;
    u.velocityState.value = this.home;
    this.draw(this.targets[0]);
    this.read = 0;
    u.initialize.value = 0;
  }

  step(dt, time, cursor, controls, burst, burstAge, frameDuration) {
    const u = this.uniforms;
    const textures = this.targets[this.read].textures;
    u.positionState.value = textures[0];
    u.velocityState.value = textures[1];
    u.origins.value = cursor.brush.origins;
    u.tips.value = cursor.brush.tips;
    u.flows.value = cursor.brush.flows;
    u.normals.value = cursor.brush.normals;
    u.segmentCount.value = cursor.segmentCount;
    u.frameDuration.value = frameDuration;
    u.dt.value = dt;
    u.clock.value = time;
    u.radius.value = controls.radius;
    u.repulsion.value = controls.repulsion;
    u.directional.value = controls.directional;
    u.turbulence.value = controls.turbulence;
    u.spring.value = controls.spring;
    u.damping.value = controls.damping;
    u.burst.value = Number(burst);
    u.burstAge.value = burstAge;
    this.read = 1 - this.read;
    this.draw(this.targets[this.read]);
  }

  dispose() {
    this.targets.forEach(target => target.dispose());
    this.home.dispose();
    this.geometry.dispose();
    this.material.dispose();
  }
}

// A capped typed-array simulation for WebGL2 devices with no float color buffers.
class CPUState {
  constructor(data, centerY) {
    this.data = data;
    this.centerY = centerY;
    this.position = data.points.slice();
    this.velocity = new Float32Array(data.points.length);
    this.energy = new Float32Array(data.count);
    this.attributes = [
      new THREE.BufferAttribute(this.position, 3).setUsage(THREE.DynamicDrawUsage),
      new THREE.BufferAttribute(this.energy, 1).setUsage(THREE.DynamicDrawUsage),
    ];
  }

  reset() {
    this.position.set(this.data.points);
    this.velocity.fill(0);
    this.energy.fill(0);
    this.attributes.forEach(attribute => { attribute.needsUpdate = true; });
  }

  step(dt, time, cursor, controls, burst, burstAge, frameDuration) {
    const { position, velocity, energy, data } = this;
    const { points, traits, count } = data;
    const { radius, repulsion, turbulence, damping, spring } = controls;
    const loosen = 1 - THREE.MathUtils.smoothstep(burstAge, .06, .68);
    const damp = Math.exp(-dt * damping * (1 - loosen * .60));
    const restore = spring * (1 - loosen * .75);
    const fade = Math.exp(-dt * 3.15);
    const { origins, tips, flows, normals } = cursor.brush;
    const radius2 = radius * radius;
    for (let i = 0; i < count; i++) {
      const j = i * 3;
      const x = position[j], y = position[j+1], z = position[j+2];
      const hx = points[j], hy = points[j+1], hz = points[j+2];
      const seed = traits[i * 4];
      let e = energy[i] * fade;
      let fx = (hx - x) * restore, fy = (hy - y) * restore, fz = (hz - z) * restore;
      if (burst) {
        const ry = hy - this.centerY;
        const force = (3.9 + seed * 6) / Math.max(.07, Math.hypot(hx, ry, hz));
        velocity[j] += hx * force + Math.sin(seed * 83)*1.6;
        velocity[j+1] += ry * force + Math.sin(seed * 57)*1.6;
        velocity[j+2] += hz * force + Math.sin(seed * 41)*1.6;
        e = .60 + .4 * seed;
      }
      let contact = 0;
      let brushX = 0, brushY = 0, brushZ = 0;
      const offset2 = (x-hx)**2 + (y-hy)**2 + (z-hz)**2;
      const attachment = 1 - THREE.MathUtils.smoothstep(offset2, .015, radius2 + .05);
      for (let k = 0; k < cursor.segmentCount * 4 && attachment > 0; k += 4) {
        const sx = tips[k] - origins[k], sy = tips[k+1] - origins[k+1], sz = tips[k+2] - origins[k+2];
        const dx = hx - origins[k], dy = hy - origins[k+1], dz = hz - origins[k+2];
        const t = THREE.MathUtils.clamp((dx*sx + dy*sy + dz*sz) / Math.max(.00001, sx*sx+sy*sy+sz*sz), 0, 1);
        const ax = dx - sx*t, ay = dy - sy*t, az = dz - sz*t;
        const depth = ax*normals[k] + ay*normals[k+1] + az*normals[k+2];
        const metric = ax*ax + ay*ay + az*az + depth*depth*1.75;
        if (metric >= radius2) continue;
        const speed = flows[k+3], motion = speed/(speed + 2.6);
        const pace = THREE.MathUtils.smoothstep(speed, .5, 12.5);
        const weight = (1 - THREE.MathUtils.smoothstep(metric/radius2, .02, 1)) *
          THREE.MathUtils.clamp(origins[k+3]/frameDuration, .25, 1.2) * motion * (.3 + .7*pace) * attachment;
        const drive = repulsion * controls.directional * (.40 + seed*1.15) * (.40 + pace*1.88 + speed*.11) / speed;
        const lift = repulsion * (.12 + .13 * seed);
        brushX += (flows[k]*drive + normals[k]*lift) * weight;
        brushY += (flows[k+1]*drive + normals[k+1]*lift) * weight;
        brushZ += (flows[k+2]*drive + normals[k+2]*lift) * weight;
        contact += weight;
      }
      const blend = 1 / Math.max(1, contact * 1.18);
      fx += brushX * blend;
      fy += brushY * blend;
      fz += brushZ * blend;
      e = Math.max(e, Math.min(.94, contact*.72 + Math.sqrt(offset2)*.18));
      if (e > .004) {
        fx += Math.sin(y*7 + z*3.5 + time*2.5 + seed*4)*turbulence*e;
        fy += Math.sin(z*8 - x*4 - time*2 + seed*5)*turbulence*e;
        fz += Math.sin(x*6 + y*5 + time*1.7 - seed*6)*turbulence*e;
      }
      energy[i] = e;
      position[j] += (velocity[j] = (velocity[j] + fx * dt) * damp) * dt;
      position[j+1] += (velocity[j+1] = (velocity[j+1] + fy * dt) * damp) * dt;
      position[j+2] += (velocity[j+2] = (velocity[j+2] + fz * dt) * damp) * dt;
    }
    this.attributes.forEach(attribute => { attribute.needsUpdate = true; });
  }

  dispose() {}
}

export class ParticleField {
  constructor(renderer, data, gpu, centerY) {
    this.simulation = gpu ? new GPUState(renderer, data, centerY) : new CPUState(data, centerY);
    this.gpu = gpu;
    this.count = data.count;
    this.geometry = new THREE.BufferGeometry();
    const geometry = this.geometry;
    geometry.setAttribute('position', new THREE.BufferAttribute(data.points, 3));
    geometry.setAttribute('particleNormal', new THREE.BufferAttribute(data.normals, 3));
    geometry.setAttribute('particleColor', new THREE.BufferAttribute(data.colors, 4));
    geometry.setAttribute('traits', new THREE.BufferAttribute(data.traits, 4));
    if (gpu) {
      const uv = new Float32Array(data.count * 2);
      const { size } = this.simulation;
      for (let i = 0; i < data.count; i++) {
        uv[i*2] = (i % size + .5) / size;
        uv[i*2+1] = (Math.floor(i / size) + .5) / size;
      }
      geometry.setAttribute('particleUV', new THREE.BufferAttribute(uv, 2));
    } else {
      geometry.setAttribute('position', this.simulation.attributes[0]);
      geometry.setAttribute('aEnergy', this.simulation.attributes[1]);
    }

    this.uniforms = {
      pointScale: { value: 0 }, lighting: { value: 1 }, renderDensity: { value: Math.min(2, Math.sqrt(150000 / data.count)) },
      baseColor: { value: new THREE.Color() }, disturbedColor: { value: new THREE.Color() },
      useState: { value: false }, positionState: { value: this.simulation.texture ?? null },
    };
    this.material = new THREE.ShaderMaterial({
      uniforms: this.uniforms, vertexShader: particleVertex, fragmentShader: particleFragment,
      glslVersion: THREE.GLSL3, defines: gpu ? { GPU_STATE: 1 } : {},
      transparent: true, depthTest: true, depthWrite: true,
    });
    this.points = new THREE.Points(geometry, this.material);
    this.points.frustumCulled = false;
    this.points.renderOrder = 2;
    this.colorKeys = {};
    this.reset(false);
  }

  reset(resetSimulation = true) {
    this.burstAge = 8;
    this.pendingBurst = false;
    this.idle = Infinity;
    this.settleTime = 0;
    if (resetSimulation) this.simulation.reset();
    this.uniforms.useState.value = false;
  }

  burst() { this.pendingBurst = true; }

  update(dt, time, cursor, controls, surfaceScale) {
    const u = this.uniforms;
    u.pointScale.value = surfaceScale * controls.size;
    u.lighting.value = controls.lighting;
    for (const key of ['baseColor', 'disturbedColor']) {
      if (this.colorKeys[key] !== controls[key]) {
        u[key].value.set(controls[key]);
        this.colorKeys[key] = controls[key];
      }
    }
    if (this.pendingBurst) this.burstAge = 0;
    this.burstAge += dt;
    this.idle = cursor.active || this.pendingBurst ? 0 : this.idle + dt;
    const settleTime = this.settleTime = Math.max(3.15, 17 / controls.damping, controls.damping * 9 / controls.spring);
    if (this.idle > settleTime) {
      if (this.idle !== Infinity) this.reset();
      return;
    }
    const steps = Math.max(1, Math.ceil(dt / .026));
    for (let i = 0; i < steps; i++) {
      this.simulation.step(dt / steps, time - dt + dt * (i + 1) / steps, cursor, controls, this.pendingBurst, this.burstAge, dt);
      this.pendingBurst = false;
    }
    if (this.gpu) {
      u.useState.value = true;
      u.positionState.value = this.simulation.texture;
    }
  }

  dispose() {
    this.points.removeFromParent();
    this.simulation.dispose();
    this.geometry.dispose();
    this.material.dispose();
  }
}
