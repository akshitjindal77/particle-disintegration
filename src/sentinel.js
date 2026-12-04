import * as THREE from 'three';

const graphite = new THREE.Color('#747e89');
const hardware = {
  crown: new THREE.MeshStandardMaterial({ color: '#626871', metalness: .75, roughness: .34, vertexColors: true }),
  plate: new THREE.MeshStandardMaterial({ color: '#525a64', metalness: .72, roughness: .35, vertexColors: true }),
  titanium: new THREE.MeshStandardMaterial({ color: '#89929a', metalness: .83, roughness: .33, vertexColors: true }),
  seal: new THREE.MeshStandardMaterial({ color: '#202631', metalness: .28, roughness: .54, vertexColors: true }),
  light: new THREE.MeshStandardMaterial({ color: '#75d4de', metalness: .32, roughness: .29, vertexColors: true }),
};

export function addSentinelDetails(meshes) {
  const shell = meshes.slice();
  const materials = new Map();
  const ray = new THREE.Raycaster();
  const toward = new THREE.Vector3();
  const project = (x, y, lift, side) => {
    ray.ray.origin.set(x, y, 2 * side);
    ray.ray.direction.set(0, 0, -side);
    const hit = ray.intersectObjects(shell, false)[0];
    if (!hit) return null;
    toward.copy(hit.normal ?? hit.face.normal).multiplyScalar(.64);
    toward.z += side * .36;
    return hit.point.addScaledVector(toward.normalize(), lift);
  };

  function add(geometry, surface, weight, emission) {
    if (!materials.has(surface)) materials.set(surface, hardware[surface].clone());
    const mesh = new THREE.Mesh(geometry, materials.get(surface));
    mesh.userData.detail = { weight, emission };
    meshes.push(mesh);
  }

  // Build raised facets from concentric polygon rings on the actual shell.
  // Dark bevels meet the donor surface, and reinforce the panel separation.
  function plate(outline, surface, height, weight, side = 1) {
    const center = outline.reduce((point, [x, y]) => point.add(new THREE.Vector2(x, y)), new THREE.Vector2())
      .divideScalar(outline.length);
    const middle = project(center.x, center.y, height * 1.12, side);
    if (!middle) return;
    const boundary = [];
    for (let i = 0; i < outline.length; i++) {
      const [x, y] = outline[i];
      const [nextX, nextY] = outline[(i + 1) % outline.length];
      const samples = Math.max(1, Math.ceil(Math.hypot(nextX - x, nextY - y) / .037));
      for (let j = 0; j < samples; j++) boundary.push(new THREE.Vector2(
        THREE.MathUtils.lerp(x, nextX, j / samples), THREE.MathUtils.lerp(y, nextY, j / samples)));
    }
    const lengths = boundary.length;
    const positions = middle.toArray();
    const colors = [1.05, 1.05, 1.05];
    for (const [scale, lift, value] of [[.56, height, 1], [.91, height*.80, .90], [.96, height*.52, 1.28], [1, .0018, .20]]) {
      for (const point of boundary) {
        const x = THREE.MathUtils.lerp(center.x, point.x, scale);
        const y = THREE.MathUtils.lerp(center.y, point.y, scale);
        const position = project(x, y, lift, side);
        if (!position) return;
        positions.push(...position);
        colors.push(value, value, value);
      }
    }
    const order = [];
    let area = 0;
    for (let i = 0; i < lengths; i++) area += boundary[i].cross(boundary[(i + 1) % lengths]);
    const reverse = area * side < 0;
    const triangle = (a, b, c) => order.push(a, reverse ? c : b, reverse ? b : c);
    for (let i = 0; i < lengths; i++) {
      const next = (i + 1) % lengths;
      triangle(0, i + 1, next + 1);
      for (let ring = 0; ring < 3; ring++) {
        const a = 1 + ring * lengths;
        triangle(a + i, a + i + lengths, a + next);
        triangle(a + next, a + i + lengths, a + next + lengths);
      }
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    geometry.setIndex(order);
    geometry.computeVertexNormals();
    add(geometry, surface, weight, 0);
  }

  function trace(coordinates, radius, lift, weight, surface, emission = 0, side = 1) {
    const path = new THREE.SplineCurve(coordinates.map(point => new THREE.Vector2(...point)));
    const nodes = path.getPoints(17).map(point => project(point.x, point.y, lift, side));
    if (nodes.some(node => !node)) return;
    const geometry = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(nodes), 24, radius, 5, false);
    add(geometry, surface, weight, emission);
  }

  plate([[-.151,3.459],[-.125,3.506],[0,3.491],[.125,3.506],[.151,3.459],[.105,3.413],[0,3.429],[-.105,3.413]], 'seal', .022, 2.9);
  plate([[-.108,3.527],[-.078,3.625],[0,3.646],[.078,3.625],[.108,3.527],[0,3.510]], 'crown', .018, 1.7);
  plate([[-.086,3.329],[0,3.366],[.086,3.329],[.059,3.274],[0,3.259],[-.059,3.274]], 'seal', .018, 1.7);

  for (const side of [-1, 1]) {
    const reflect = points => points.map(([x, y]) => [x * side, y]);
    const pairedPlate = (outline, surface, height, weight, back = 1) => plate(reflect(outline), surface, height, weight, back);
    const channel = (path, radius, lift, weight, surface, emission = 0, back = 1) =>
      trace(reflect(path), radius, lift, weight, surface, emission, back);
    pairedPlate([[.128,3.474],[.154,3.499],[.164,3.458],[.142,3.396],[.111,3.379]], 'titanium', .014, 1.9);
    pairedPlate([[.070,3.346],[.126,3.388],[.131,3.347],[.091,3.281],[.063,3.282]], 'plate', .019, 1.8);
    channel([[.023,3.454],[.067,3.456],[.113,3.473],[.133,3.478]], .0042, .026, 6.0, 'light', 3.6);
    channel([[.065,3.202],[.068,3.177],[.085,3.145]], .009, .008, 2.2, 'seal');
    channel([[.084,3.220],[.106,3.185],[.119,3.154]], .005, .007, 2.3, 'titanium');

    pairedPlate([[.407,3.097],[.487,3.127],[.555,3.080],[.591,3.017],[.546,2.956],[.422,2.986]], 'plate', .029, 1.75);
    pairedPlate([[.427,2.972],[.533,2.953],[.581,2.99],[.593,2.903],[.555,2.870],[.438,2.908]], 'seal', .018, 1.4);
    pairedPlate([[.053,3.007],[.184,3.064],[.325,3.004],[.368,2.913],[.305,2.842],[.172,2.804],[.073,2.834]], 'plate', .024, 1.4);
    channel([[.109,2.855],[.183,2.830],[.252,2.846],[.295,2.869]], .0033, .026, 4.8, 'light', 1.50);

    pairedPlate([[.567,2.442],[.657,2.490],[.710,2.411],[.751,2.217],[.719,2.142],[.661,2.204],[.610,2.326]], 'plate', .021, 1.6);
    channel([[.665,2.391],[.685,2.321],[.714,2.238]], .0040, .024, 3.7, 'light', 1.25);
    channel([[.588,2.520],[.633,2.534],[.668,2.550]], .007, .008, 2, 'titanium');

    pairedPlate([[.208,1.406],[.259,1.460],[.326,1.463],[.379,1.400],[.342,1.300],[.246,1.283],[.212,1.322]], 'titanium', .021, 1.45);
    pairedPlate([[.275,1.108],[.361,1.160],[.430,1.085],[.421,.934],[.372,.729],[.325,.698],[.284,.821]], 'plate', .016, 1.38);
    channel([[.364,1.081],[.371,.978],[.359,.884]], .0033, .020, 3.5, 'light', .88);

    pairedPlate([[.087,3.036],[.227,3.095],[.357,2.993],[.343,2.850],[.245,2.711],[.107,2.754]], 'plate', .031, 1.50, -1);
    channel([[.117,2.930],[.112,2.836],[.130,2.782]], .004, .033, 3.4, 'light', 1.44, -1);
    pairedPlate([[.432,3.092],[.510,3.103],[.577,3.023],[.559,2.949],[.443,2.972]], 'plate', .022, 1.6, -1);
  }

  for (let i = 0; i < 6; i++) {
    const y = 3.09 - .098 * i;
    const width = .059 + i * .003;
    plate([[-width,y],[0,y+.032],[width,y],[width*.83,y-.043],[0,y-.065],[-width*.83,y-.043]],
      i % 2 ? 'seal' : 'titanium', .022, 1.75, -1);
  }
  trace([[-.046,2.730],[0,2.710],[.046,2.730]], .0042, .010, 4.5, 'light', 1.8);
}

export function gradeSentinel(color, point, detail) {
  if (detail) return detail.emission;
  const sourceTone = Math.max(0, color.r * .24 + color.g * .68 + color.b * .08);
  const sourceAccent = color.g > color.r * 1.75 && color.b > color.r * 1.55 && sourceTone > .13;
  // Keep the texture's original panel separation, particularly its dark seals.
  const tint = THREE.MathUtils.smoothstep(sourceTone, .025, .44);
  color.lerp(graphite, tint * .13).multiplyScalar(.31 + tint * .42);
  if (point.y < .55) color.multiplyScalar(.83);
  return sourceAccent ? .46 : 0;
}
