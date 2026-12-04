import * as THREE from 'three';

export const BRUSH_SEGMENTS = 8;

function brushData() {
  return {
    origins: new Float32Array(BRUSH_SEGMENTS * 4),
    tips: new Float32Array(BRUSH_SEGMENTS * 4),
    flows: new Float32Array(BRUSH_SEGMENTS * 4),
    normals: new Float32Array(BRUSH_SEGMENTS * 4),
  };
}

export class PointerField {
  constructor(canvas, camera, onClick) {
    this.canvas = canvas;
    this.camera = camera;
    this.ray = new THREE.Raycaster();
    this.ndc = new THREE.Vector2();
    this.hitPoint = new THREE.Vector3();
    this.hitNormal = new THREE.Vector3();
    this.lastHit = new THREE.Vector3();
    this.right = new THREE.Vector3();
    this.up = new THREE.Vector3();
    this.flow = new THREE.Vector3();
    this.speed = new THREE.Vector2();
    this.hits = [];
    this.pressed = new Map();
    this.samples = [];
    this.brush = brushData();
    this.segmentCount = 0;
    this.active = false;
    this.blocked = false;
    this.dragged = false;

    const anchor = event => {
      this.anchor = { x: event.clientX, y: event.clientY, time: event.timeStamp };
    };
    canvas.addEventListener('pointerenter', anchor);
    canvas.addEventListener('pointerdown', event => {
      this.pressed.set(event.pointerId, {
        x: event.clientX, y: event.clientY, type: event.pointerType,
        button: event.button, time: event.timeStamp,
      });
      this.dragged = this.pressed.size > 1;
      this.clear();
      anchor(event);
    });
    canvas.addEventListener('pointermove', event => {
      const press = this.pressed.get(event.pointerId);
      if (press && press.type !== 'touch' && Math.hypot(event.clientX - press.x, event.clientY - press.y) > 5) this.dragged = true;
      if (this.blocked || (this.pressed.size && (this.pressed.size !== 1 || press?.type !== 'touch'))) return;
      if (event.pointerType === 'touch' && !press) return;
      for (const sample of event.getCoalescedEvents?.() ?? []) this.enqueue(sample);
      this.enqueue(event);
    });
    const release = (event, cancelled = false) => {
      const press = this.pressed.get(event.pointerId);
      if (!press) return;
      this.pressed.delete(event.pointerId);
      if (!this.blocked && !cancelled && !this.dragged && press.button === 0
        && press.type !== 'touch' && event.timeStamp - press.time < 420) onClick();
      if (cancelled || press.type !== 'touch' || this.dragged) this.clear();
      else this.anchor = null;
      if (!this.pressed.size) this.dragged = false;
    };
    window.addEventListener('pointerup', event => release(event));
    window.addEventListener('pointercancel', event => release(event, true));
    canvas.addEventListener('pointerleave', () => { this.anchor = null; });
    window.addEventListener('blur', () => {
      this.clear();
      this.pressed.clear();
    });
  }

  enqueue(event) {
    const next = { x: event.clientX, y: event.clientY, time: event.timeStamp };
    const previous = this.anchor;
    if (previous && Math.hypot(next.x - previous.x, next.y - previous.y) < .4) return;
    this.anchor = next;
    if (!previous) return;
    if (this.samples.length < BRUSH_SEGMENTS) this.samples.push({ previous, next });
    else this.samples[BRUSH_SEGMENTS - 1].next = next;
  }

  clear() {
    this.anchor = null;
    this.active = false;
    this.segmentCount = 0;
    this.samples.length = 0;
    this.speed.set(0, 0);
    this.lastEventTime = 0;
  }

  setBlocked(blocked) {
    this.blocked = blocked;
    this.clear();
  }

  cast(meshes, x, y, width, height) {
    this.ndc.set(x * 2 / width - 1, 1 - y * 2 / height);
    this.ray.setFromCamera(this.ndc, this.camera);
    this.hits.length = 0;
    this.ray.intersectObjects(meshes, false, this.hits);
    const hit = this.hits[0];
    if (!hit) return false;
    this.hitNormal.copy(hit.normal ?? hit.face.normal).lerp(this.ray.ray.direction, -.20).normalize();
    this.hitPoint.copy(hit.point);
    return true;
  }

  addSegment(start, end, duration, height) {
    // Screen velocity is lifted into the camera plane at the surface depth.
    // A hit jumping across an arm or around an edge cannot reverse the brush.
    const inverse = this.camera.matrixWorldInverse.elements;
    const depth = -(inverse[2]*end.x + inverse[6]*end.y + inverse[10]*end.z + inverse[14]);
    const scale = (2 * depth) / (height * this.camera.projectionMatrix.elements[5]);
    this.flow.copy(this.right).multiplyScalar(this.speed.x * scale)
      .addScaledVector(this.up, -this.speed.y * scale).clampLength(0, 18);
    const speed = this.flow.length();
    if (speed < .025) return;
    const idx = this.segmentCount++ * 4;
    const { origins, tips, flows, normals } = this.brush;
    start.toArray(origins, idx);
    origins[idx + 3] = duration;
    end.toArray(tips, idx);
    this.flow.toArray(flows, idx);
    flows[idx + 3] = speed;
    this.hitNormal.toArray(normals, idx);
  }

  update(meshes) {
    this.segmentCount = 0;
    this.active = false;
    const { samples, camera } = this;
    if (this.blocked || !samples.length) return;
    const width = this.canvas.clientWidth, height = this.canvas.clientHeight;
    this.right.setFromMatrixColumn(camera.matrixWorld, 0);
    this.up.setFromMatrixColumn(camera.matrixWorld, 1);
    for (let i = 0; i < samples.length; i++) {
      const { previous, next } = samples[i];
      const dx = next.x - previous.x, dy = next.y - previous.y;
      const distance = Math.hypot(dx, dy);
      if (distance < .4) continue;
      const seconds = THREE.MathUtils.clamp((next.time - previous.time) / 1000, .005, .054);
      const fresh = !this.lastEventTime || next.time - this.lastEventTime > 110;
      const smoothing = fresh ? 1 : 1 - Math.exp(-seconds * 39);
      this.speed.x += (dx / seconds - this.speed.x) * smoothing;
      this.speed.y += (dy / seconds - this.speed.y) * smoothing;
      this.lastEventTime = next.time;
      const slots = BRUSH_SEGMENTS - this.segmentCount;
      const steps = Math.min(Math.ceil(distance / 30), Math.max(1, slots - (samples.length - i - 1)));
      let hadHit = this.cast(meshes, previous.x, previous.y, width, height);
      this.lastHit.copy(this.hitPoint);
      for (let step = 1; step <= steps && this.segmentCount < BRUSH_SEGMENTS; step++) {
        const t = step / steps;
        const hit = this.cast(meshes, previous.x + dx * t, previous.y + dy * t, width, height);
        if (hit) {
          const continuous = hadHit && this.lastHit.distanceToSquared(this.hitPoint) < .48;
          this.addSegment(continuous ? this.lastHit : this.hitPoint, this.hitPoint, seconds / steps, height);
        } else if (hadHit) {
          this.addSegment(this.lastHit, this.lastHit, seconds / steps, height);
        }
        hadHit = hit;
        this.lastHit.copy(this.hitPoint);
      }
    }
    this.samples.length = 0;
    this.active = this.segmentCount > 0;
  }
}
