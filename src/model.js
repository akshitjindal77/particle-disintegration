import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { addSentinelDetails, gradeSentinel } from './sentinel.js';

export const FLOOR = 0.065;
export const MODEL_SPAN = 3.62;
const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);

function readMap(map) {
  if (!map?.image) return null;
  const { image } = map;
  const width = image.width;
  const height = image.height;
  if (!width || !height) return null;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  try {
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(image, 0, 0);
    return { width, height, pixels: ctx.getImageData(0, 0, width, height).data };
  } catch {
    return null;
  }
}

function disposeAsset(root) {
  const geometries = new Set();
  const materials = new Set();
  const textures = new Set();
  root.traverse(node => {
    if (node.geometry) geometries.add(node.geometry);
    for (const material of (Array.isArray(node.material) ? node.material : [node.material])) {
      if (!material || materials.has(material)) continue;
      materials.add(material);
      for (const value of Object.values(material)) if (value?.isTexture) textures.add(value);
    }
    node.skeleton?.dispose();
  });
  geometries.forEach(geometry => geometry.dispose());
  materials.forEach(material => material.dispose());
  const images = new Set();
  textures.forEach(texture => {
    if (texture.image?.close) images.add(texture.image);
    texture.dispose();
  });
  images.forEach(image => image.close());
}

function bakeMeshes(root) {
  root.updateMatrixWorld(true);
  const meshes = [];
  const bounds = new THREE.Box3();
  const world = new THREE.Matrix4();
  const instance = new THREE.Matrix4();
  const point = new THREE.Vector3();
  root.traverseVisible(node => {
    const source = node.geometry;
    if (!node.isMesh || !source?.attributes.position?.count) return;
    for (let i = 0; i < (node.isInstancedMesh ? node.count : 1); i++) {
      const geometry = source.clone();
      if (node.isSkinnedMesh || node.morphTargetInfluences?.length) {
        for (let j = 0; j < geometry.attributes.position.count; j++) {
          node.getVertexPosition(j, point);
          geometry.attributes.position.setXYZ(j, point.x, point.y, point.z);
        }
        geometry.computeVertexNormals();
      }
      world.copy(node.matrixWorld);
      if (node.isInstancedMesh) {
        node.getMatrixAt(i, instance);
        world.multiply(instance);
      }
      if (world.determinant() < 0) {
        const indices = geometry.index;
        if (!indices) geometry.setIndex(Array.from({ length: geometry.attributes.position.count }, (_, index) => index));
        const order = geometry.index;
        for (let j = 0; j + 2 < order.count; j += 3) {
          const current = order.getX(j + 1);
          order.setX(j + 1, order.getX(j + 2));
          order.setX(j + 2, current);
        }
      }
      geometry.applyMatrix4(world);
      geometry.computeBoundingBox();
      bounds.union(geometry.boundingBox);
      meshes.push(new THREE.Mesh(geometry, node.material));
    }
  });
  if (bounds.isEmpty()) throw new Error('This file has no visible triangle meshes.');
  const scale = MODEL_SPAN / Math.max(...bounds.getSize(point));
  if (!Number.isFinite(scale)) throw new Error('This model has zero-size geometry.');
  const center = bounds.getCenter(new THREE.Vector3());
  for (const mesh of meshes) {
    mesh.geometry.translate(-center.x, -bounds.min.y, -center.z);
    mesh.geometry.scale(scale, scale, scale);
    mesh.geometry.translate(0, FLOOR, 0);
    mesh.geometry.computeBoundingBox();
    mesh.geometry.computeBoundingSphere();
  }
  const size = bounds.getSize(point).multiplyScalar(scale);
  return { meshes, width: size.x, height: size.y, depth: size.z };
}

function disposeBaked(meshes) {
  const detailMaterials = new Set();
  for (const mesh of meshes) {
    mesh.geometry.dispose();
    if (mesh.userData.detail) detailMaterials.add(mesh.material);
  }
  detailMaterials.forEach(material => material.dispose());
}

export async function loadModel(source, sentinel = false) {
  const { scene } = typeof source === 'string' ? await loader.loadAsync(source) : await loader.parseAsync(source, '');
  let baked;
  try {
    baked = bakeMeshes(scene);
    if (sentinel) addSentinelDetails(baked.meshes);
    const model = {
      ...baked,
      sentinel,
      index: indexSurfaces(baked.meshes, sentinel),
      dispose() {
        disposeBaked(baked.meshes);
        disposeAsset(scene);
      },
    };
    return model;
  } catch (error) {
    if (baked) disposeBaked(baked.meshes);
    disposeAsset(scene);
    throw error;
  }
}

function indexSurfaces(meshes, sentinel) {
  const faces = [];
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  const maps = new Map();
  const materials = new Map();
  let total = 0;
  const pixels = texture => {
    if (!texture) return null;
    if (!maps.has(texture.image)) maps.set(texture.image, readMap(texture));
    texture.updateMatrix();
    const image = maps.get(texture.image);
    return image && { texture, ...image };
  };
  for (const { geometry, material, userData } of meshes) {
    const { position } = geometry.attributes;
    const index = geometry.index;
    const draw = geometry.drawRange;
    const end = Math.min(index?.count ?? position.count, draw.start + draw.count);
    const groups = Array.isArray(material) ? geometry.groups : [{ start: 0, count: end, materialIndex: 0 }];
    for (const group of groups) {
      const mat = Array.isArray(material) ? material[group.materialIndex] : material;
      if (!mat?.visible) continue;
      if (!materials.has(mat)) {
        materials.set(mat, {
          base: pixels(mat.map), rough: pixels(mat.roughnessMap), metal: pixels(mat.metalnessMap),
          occlusion: pixels(mat.aoMap ?? (sentinel ? mat.metalnessMap : null)),
          normal: pixels(mat.normalMap), mat,
        });
      }
      const surface = materials.get(mat);
      for (let i = Math.max(group.start, draw.start); i + 2 < Math.min(end, group.start + group.count); i += 3) {
        const ia = index ? index.getX(i) : i;
        const ib = index ? index.getX(i + 1) : i + 1;
        const ic = index ? index.getX(i + 2) : i + 2;
        a.fromBufferAttribute(position, ia);
        b.fromBufferAttribute(position, ib).sub(a);
        c.fromBufferAttribute(position, ic).sub(a);
        const tangent = surface.normal ? faceTangent(surface.normal.texture, geometry.attributes, ia, ib, ic, b, c) : null;
        const area = b.cross(c).length() * 0.5;
        if (!(area > 1e-12)) continue;
        total += area * (userData.detail?.weight ?? 1);
        faces.push({ attrs: geometry.attributes, surface, ia, ib, ic, tangent, end: total, detail: userData.detail });
      }
    }
  }
  if (!faces.length) throw new Error('This model has no non-degenerate surface triangles.');
  return { faces, total };
}

const WHITE = new THREE.Color(0xffffff);
const texel = new THREE.Color();

function uvAttribute(attrs, texture) {
  return texture.channel ? attrs['uv' + texture.channel] : attrs.uv;
}

function faceTangent(texture, attrs, a, b, c, edgeB, edgeC) {
  const uv = uvAttribute(attrs, texture);
  if (!uv) return null;
  const m = texture.matrix.elements;
  const ax = uv.getX(b) - uv.getX(a), ay = uv.getY(b) - uv.getY(a);
  const bx = uv.getX(c) - uv.getX(a), by = uv.getY(c) - uv.getY(a);
  const u1 = m[0]*ax + m[3]*ay, v1 = m[1]*ax + m[4]*ay;
  const u2 = m[0]*bx + m[3]*by, v2 = m[1]*bx + m[4]*by;
  const determinant = u1*v2 - v1*u2;
  if (Math.abs(determinant) < .000000001) return null;
  return {
    direction: edgeB.clone().multiplyScalar(v2 / determinant).addScaledVector(edgeC, -v1 / determinant).normalize(),
    sign: Math.sign(determinant),
  };
}

function pixelIndex(map, face, a, b, c, uv) {
  if (!map) return -1;
  const attr = uvAttribute(face.attrs, map.texture);
  if (!attr) return -1;
  const { texture, width, height } = map;
  uv.set(attr.getX(face.ia)*a + attr.getX(face.ib)*b + attr.getX(face.ic)*c,
    attr.getY(face.ia)*a + attr.getY(face.ib)*b + attr.getY(face.ic)*c);
  texture.transformUv(uv);
  const x = Math.min(width - 1, Math.max(0, Math.floor(uv.x * width)));
  const y = Math.min(height - 1, Math.max(0, Math.floor(uv.y * height)));
  return (y * width + x) * 4;
}

export function sampleModel(model, count) {
  const points = new Float32Array(count * 3);
  const normals = new Float32Array(count * 3);
  const colors = new Float32Array(count * 4);
  const traits = new Float32Array(count * 4);
  const { faces, total } = model.index;
  const point = new THREE.Vector3(), normal = new THREE.Vector3();
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  const uv = new THREE.Vector2(), color = new THREE.Color(), vertexColor = new THREE.Color();
  const tangent = new THREE.Vector3(), bitangent = new THREE.Vector3();
  let state = 123456789;
  const random = () => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return (state >>> 0) / 4294967296;
  };
  for (let i = 0; i < count; i++) {
    const ticket = random() * total;
    let low = 0, high = faces.length - 1;
    while (low < high) {
      const mid = (low + high) >>> 1;
      if (faces[mid].end > ticket) high = mid;
      else low = mid + 1;
    }
    const face = faces[low];
    const { attrs, surface, ia, ib, ic, detail } = face;
    const { mat, base, rough, metal, normal: normalMap, occlusion } = surface;
    const root = Math.sqrt(random());
    const weightC = root * random(), weightB = root - weightC, weightA = 1 - root;
    a.fromBufferAttribute(attrs.position, ia);
    b.fromBufferAttribute(attrs.position, ib);
    c.fromBufferAttribute(attrs.position, ic);
    point.copy(a).multiplyScalar(weightA).addScaledVector(b, weightB).addScaledVector(c, weightC);
    if (attrs.normal) {
      normal.fromBufferAttribute(attrs.normal, ia).multiplyScalar(weightA)
        .addScaledVector(a.fromBufferAttribute(attrs.normal, ib), weightB)
        .addScaledVector(b.fromBufferAttribute(attrs.normal, ic), weightC).normalize();
    } else {
      normal.copy(c).sub(a).cross(b.sub(a)).negate().normalize();
    }
    const baseAt = pixelIndex(base, face, weightA, weightB, weightC, uv);
    color.copy(mat.color ?? WHITE);
    if (baseAt >= 0) {
      const { pixels, texture } = base;
      texel.setRGB(pixels[baseAt]/255, pixels[baseAt+1]/255, pixels[baseAt+2]/255,
        texture.colorSpace || THREE.LinearSRGBColorSpace);
      color.multiply(texel);
    }
    const normalAt = face.tangent ? pixelIndex(normalMap, face, weightA, weightB, weightC, uv) : -1;
    if (normalAt >= 0) {
      const scale = model.sentinel ? .62 : 1;
      tangent.copy(face.tangent.direction).addScaledVector(normal, -normal.dot(face.tangent.direction)).normalize();
      bitangent.crossVectors(normal, tangent).multiplyScalar(face.tangent.sign);
      const { pixels } = normalMap;
      normal.multiplyScalar(Math.max(.15, pixels[normalAt+2]/127.5 - 1))
        .addScaledVector(tangent, (pixels[normalAt]/127.5 - 1) * mat.normalScale.x * scale)
        .addScaledVector(bitangent, (pixels[normalAt+1]/127.5 - 1) * mat.normalScale.y * scale).normalize();
    }
    if (attrs.color) {
      const v = attrs.color;
      vertexColor.setRGB(v.getX(ia)*weightA + v.getX(ib)*weightB + v.getX(ic)*weightC,
        v.getY(ia)*weightA + v.getY(ib)*weightB + v.getY(ic)*weightC,
        v.getZ(ia)*weightA + v.getZ(ib)*weightB + v.getZ(ic)*weightC);
      color.multiply(vertexColor);
    }
    const seed = random();
    const emission = model.sentinel ? gradeSentinel(color, point, detail) : 0;
    const roughAt = pixelIndex(rough, face, weightA, weightB, weightC, uv);
    const metalAt = metal?.texture === rough?.texture ? roughAt : pixelIndex(metal, face, weightA, weightB, weightC, uv);
    const aoAt = occlusion?.texture === metal?.texture ? metalAt : pixelIndex(occlusion, face, weightA, weightB, weightC, uv);
    point.toArray(points, i * 3);
    normal.toArray(normals, i * 3);
    color.toArray(colors, i * 4);
    colors[i * 4 + 3] = aoAt < 0 ? 1 : 1 + (occlusion.pixels[aoAt]/255 - 1) * (mat.aoMapIntensity ?? 1);
    traits[i * 4] = seed;
    traits[i * 4 + 1] = emission;
    traits[i * 4 + 2] = (mat.roughness ?? .58) * (roughAt < 0 ? 1 : rough.pixels[roughAt+1]/255);
    traits[i * 4 + 3] = (mat.metalness ?? .15) * (metalAt < 0 ? 1 : metal.pixels[metalAt+2]/255);
  }
  return { points, normals, colors, traits, count };
}
