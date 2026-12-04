import * as THREE from 'three';

const floorVertex = `
  varying vec2 local;
  void main() {
    local = position.xy;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;
const floorFragment = `
  varying vec2 local;
  void main() {
    float r = length(local);
    float visibility = exp(-r * .27);
    float sheen = exp(-dot(local * vec2(.62,.29), local * vec2(.62,.29)));
    float contact = .71 * exp(-r*r * .90);
    float reflectedRim = exp(-abs(r - 1.34) * 10.0) * .011;
    vec3 base = vec3(.012,.013,.016) * (1.0 - contact) * (.46 + sheen * .87);
    base += reflectedRim * vec3(.47,.57,.63);
    gl_FragColor = vec4(base, visibility * .98);
  }
`;
const roomFragment = `
  varying vec2 roomUV;
  uniform float intensity;
  void main() {
    vec2 p = roomUV - vec2(.5);
    vec2 wash = (p - vec2(.0,.19)) * vec2(3.9, 2.45);
    vec2 narrow = (p - vec2(-.013,.39)) * vec2(8.2,2.1);
    float pool = exp(-dot(wash,wash));
    float overhead = exp(-dot(narrow,narrow)) * smoothstep(-.56,.45,p.y);
    float horizon = exp(-abs(p.y + .27) * 12.0) * exp(-abs(p.x) * 6.0);
    float grain = (fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(.06711056,.00583715)))) - .5) * .0008;
    vec3 color = vec3(.0032,.0035,.0043) + vec3(.023,.025,.028) * pool
      + vec3(.018,.020,.024) * overhead + vec3(.007,.009,.012) * horizon;
    gl_FragColor = vec4(color * (.82 + intensity * .18) + grain,1.0);
  }
`;

function ring(radius, y, width, color, arc = Math.PI * 2, angle = 0) {
  const material = new THREE.MeshBasicMaterial({ color: new THREE.Color(color), toneMapped: false, fog: false });
  const mesh = new THREE.Mesh(new THREE.RingGeometry(radius - width, radius, 160, 1, angle, arc), material);
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.y = y;
  return mesh;
}

function cylinder(radius, bottom, depth, material, bottomRadius = radius) {
  const mesh = new THREE.Mesh(new THREE.CylinderGeometry(radius, bottomRadius, depth, 128), material);
  mesh.position.y = bottom + depth / 2;
  return mesh;
}

function dust() {
  const count = 188;
  const position = new Float32Array(count * 3);
  const seeds = new Float32Array(count);
  let state = 48161;
  const random = () => ((state = Math.imul(1664525, state) + 1013904223 | 0) >>> 0) / 4294967296;
  for (let i = 0; i < count; i++) {
    const angle = random() * Math.PI * 2;
    const r = 1 + random() * 7;
    position[i * 3] = Math.cos(angle) * r;
    position[i * 3 + 1] = -.1 + random() * 5.7;
    position[i * 3 + 2] = Math.sin(angle) * r;
    seeds[i] = random();
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(position, 3));
  geometry.setAttribute('seed', new THREE.BufferAttribute(seeds, 1));
  const material = new THREE.ShaderMaterial({
    uniforms: { time: { value: 0 }, pixelRatio: { value: 1 } },
    vertexShader: `
      attribute float seed;
      uniform float time;
      uniform float pixelRatio;
      varying float light;
      void main() {
        vec3 p = position + vec3(sin(seed * 16.0 + time * .18) * .27, sin(seed * 7.0 + time * .16)*.18, cos(time * .15 + seed * 11.0)*.22);
        vec4 view = modelViewMatrix * vec4(p,1.0);
        light = (.11 + seed*.48) * (1.0 - smoothstep(4.0, 14.0, -view.z)) * (.53 + .47*sin(seed*90.0 + time*.6));
        gl_Position = projectionMatrix * view;
        gl_PointSize = clamp(pixelRatio * (1.8 + seed*3.8)/max(1.0,-view.z), 1.1, 3.2);
      }
    `,
    fragmentShader: `
      varying float light;
      void main() {
        float r = length(gl_PointCoord - .5);
        if (r > .5) discard;
        gl_FragColor = vec4(.49,.54,.61,light * .63 * (1.0-smoothstep(.02,.5,r)));
      }
    `,
    transparent: true, depthWrite: false,
  });
  const points = new THREE.Points(geometry, material);
  points.renderOrder = 3;
  return points;
}

export function createEnvironment(scene) {
  const room = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({
    vertexShader: 'varying vec2 roomUV; void main() { roomUV = position.xy * .5 + .5; gl_Position = vec4(position.xy, .9999, 1.0); }',
    fragmentShader: roomFragment, uniforms: { intensity: { value: 1 } }, depthTest: false, depthWrite: false, fog: false,
  }));
  room.renderOrder = -100;
  room.frustumCulled = false;
  scene.add(room);
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(62, 62), new THREE.ShaderMaterial({
    vertexShader: floorVertex, fragmentShader: floorFragment, transparent: true, depthWrite: false,
  }));
  floor.rotation.x = -Math.PI / 2;
  floor.position.y = -.215;
  floor.renderOrder = -4;
  scene.add(floor);

  const platform = new THREE.Group();
  const titanium = new THREE.MeshStandardMaterial({ color: '#34383e', metalness: .57, roughness: .34 });
  const dark = new THREE.MeshStandardMaterial({ color: '#202229', metalness: .45, roughness: .48 });
  const edge = new THREE.MeshStandardMaterial({ color: '#62686f', metalness: .57, roughness: .35 });
  const deck = new THREE.MeshStandardMaterial({ color: '#292e35', metalness: .43, roughness: .46 });
  platform.add(cylinder(1.51, -.213, .042, dark, 1.46));
  platform.add(cylinder(1.48, -.171, .104, titanium, 1.51));
  platform.add(cylinder(1.45, -.067, .033, edge, 1.48));
  platform.add(cylinder(1.447, -.034, .054, deck));
  platform.add(cylinder(1.12, .020, .018, dark));
  platform.add(ring(1.445, .022, .017, '#7c9ca6'));
  platform.add(ring(1.411, .023, .006, '#45545c'));
  platform.add(ring(1.271, .024, .010, '#536c75', Math.PI * 1.67, -.87));
  platform.add(ring(1.223, .025, .007, '#464e59'));
  platform.add(ring(1.075, .040, .005, '#49535c'));
  platform.add(ring(.94, .040, .004, '#383e48', Math.PI * 1.34, 1.1));
  platform.add(cylinder(1.514, -.178, .006, new THREE.MeshBasicMaterial({ color: '#56707b' })));
  for (let i = 0; i < 8; i++) {
    platform.add(ring(1.422, .024, .024, i % 2 ? '#67818a' : '#9ebac0', .083, (i + .2) * Math.PI / 4));
  }

  const ticks = [];
  for (let i = 0; i < 112; i++) {
    const angle = i / 112 * Math.PI * 2;
    const inner = i % 7 === 0 ? 1.321 : 1.353;
    const outer = 1.378;
    ticks.push(Math.cos(angle) * inner, .026, Math.sin(angle) * inner,
      Math.cos(angle) * outer, .026, Math.sin(angle) * outer);
  }
  const tickGeometry = new THREE.BufferGeometry();
  tickGeometry.setAttribute('position', new THREE.Float32BufferAttribute(ticks, 3));
  platform.add(new THREE.LineSegments(tickGeometry, new THREE.LineBasicMaterial({ color: '#596a73' })));
  const scan = new THREE.Group();
  scan.add(ring(1.19, .026, .017, '#7ea5af', .36));
  scan.add(ring(1.19, .026, .009, '#5c727b', .18, Math.PI));
  platform.add(scan);
  scene.add(platform);

  const contact = new THREE.Mesh(new THREE.PlaneGeometry(2.2, 1.6), new THREE.ShaderMaterial({
    vertexShader: floorVertex,
    fragmentShader: `
      varying vec2 local;
      void main() {
        vec2 p = local * vec2(2.15,4.3);
        float falloff = .69 * exp(-dot(p,p));
        gl_FragColor = vec4(.003,.004,.006, falloff);
      }
    `,
    transparent: true, depthWrite: false,
  }));
  contact.rotation.x = -Math.PI / 2;
  contact.position.y = .043;
  contact.renderOrder = -2;
  scene.add(contact);

  const particles = dust();
  scene.add(particles);
  const ambient = new THREE.HemisphereLight('#dadce2', '#242228', 1.7);
  scene.add(ambient);
  const key = new THREE.DirectionalLight('#f4ede3', 2.5);
  key.position.set(-4, 7, 3);
  scene.add(key);
  const back = new THREE.PointLight('#9caebd', 18, 12, 2);
  back.position.set(1, 2, -2.7);
  scene.add(back);

  return {
    fitPlatform(scale) {
      platform.scale.set(.87 * scale, 1, .87 * scale);
      contact.scale.set(scale, scale, 1);
    },
    update(time, settings, ratio) {
      ambient.intensity = settings.lighting * 1.7;
      key.intensity = settings.lighting * 2.5;
      back.intensity = settings.lighting * 18;
      room.material.uniforms.intensity.value = settings.lighting;
      particles.visible = settings.ambient;
      particles.material.uniforms.time.value = time;
      particles.material.uniforms.pixelRatio.value = ratio;
      scan.rotation.y = -time * .31;
    },
  };
}
