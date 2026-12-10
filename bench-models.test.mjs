import test from 'node:test';
import assert from 'node:assert/strict';
import { Box3 } from './vendor/three/three.module.js';
import { CATALOG } from './catalog.mjs';
import { createModule } from './bench-models.mjs';

const moduleMeshes = group => {
  const meshes = [];
  group.traverse(object => { if (object.isMesh) meshes.push(object); });
  return meshes;
};

test('all 26 catalog models have finite solid geometry inside their illustrative envelopes', () => {
  const types = Object.keys(CATALOG);
  assert.equal(types.length, 26);
  for (const type of types) {
    const group = createModule(type);
    const bounds = new Box3().setFromObject(group);
    const epsilon = 1e-6; // Float32 geometry may place a grounded face just below zero.
    assert([...bounds.min.toArray(), ...bounds.max.toArray()].every(Number.isFinite), type);
    assert(bounds.min.x >= -.68 - epsilon && bounds.max.x <= .68 + epsilon, `${type}: x bounds`);
    assert(bounds.min.z >= -.50 - epsilon && bounds.max.z <= .50 + epsilon, `${type}: z bounds`);
    assert(bounds.min.y >= -epsilon && bounds.max.y <= 1.30 + epsilon, `${type}: y bounds`);
    const meshes = moduleMeshes(group);
    assert(meshes.length > 0, `${type}: has meshes`);
    for (const mesh of meshes) {
      assert.equal(mesh.material.transparent, false, `${type}: opaque material`);
      assert.equal(mesh.material.wireframe, false, `${type}: solid material`);
      assert.equal(mesh.material.opacity, 1, `${type}: fully opaque`);
      for (const coordinate of mesh.geometry.attributes.position.array) {
        assert(Number.isFinite(coordinate), `${type}: finite vertex coordinate`);
      }
    }
  }
});

test('unknown and inherited names cannot construct a bench model', () => {
  for (const type of ['unknown', 'toString', '__proto__', '', undefined]) {
    assert.throws(() => createModule(type), /Unknown bench module/);
  }
});

test('repeated model creation owns distinct transforms and shares geometry and materials', () => {
  for (const type of Object.keys(CATALOG)) {
    const first = createModule(type);
    const second = createModule(type);
    assert.notEqual(first, second, `${type}: unique group`);
    const left = moduleMeshes(first), right = moduleMeshes(second);
    assert.equal(left.length, right.length, `${type}: stable component count`);
    for (let index = 0; index < left.length; index++) {
      assert.notEqual(left[index], right[index], `${type}: unique mesh`);
      assert.notEqual(left[index].position, right[index].position, `${type}: unique position`);
      assert.equal(left[index].geometry, right[index].geometry, `${type}: cached geometry`);
      assert.equal(left[index].material, right[index].material, `${type}: cached material`);
    }
    first.position.x = 5;
    left[0].position.y += 1;
    assert.equal(second.position.x, 0, `${type}: independent root transform`);
    assert.notEqual(left[0].position.y, right[0].position.y, `${type}: independent component transform`);
  }
});
