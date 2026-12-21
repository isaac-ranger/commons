import * as THREE from './vendor/three.module.min.js';

// Godot expands MultiMesh into glTF nodes. Rejoin identical static draws while
// keeping their actual world matrices, never reconstructing their placements.
//
// A batch is one draw for one shape. The house's small repeated things (a book, a
// baluster, a pane's bar) are hundreds of shapes sharing a few materials: a batch each
// is still hundreds of draws, where joined by material (merge.js) they are a handful.
// So a shape is batched only when it is heavy enough to be worth holding once, at
// HEAVY corners or more; the small ones are left for the merge. Anything marked `keep`
// is batched whatever its size: a plant has to know where it stands to bend (sway.js).
const HEAVY=500;
export function instanceRepeatedMeshes(root) {
  root.updateMatrixWorld(true);
  const buckets=new Map(),inverse=root.matrixWorld.clone().invert();
  root.traverse(mesh=>{
    if(!mesh.isMesh||mesh.isSkinnedMesh||mesh.isInstancedMesh||mesh.children.length||mesh.morphTargetInfluences?.length)return;
    for(let p=mesh;p;p=p.parent)if(!p.visible)return;
    // Mirrored instances are not supported by InstancedMesh. Keep those draws.
    if(mesh.matrixWorld.determinant()<=0)return;
    const materials=Array.isArray(mesh.material)?mesh.material:[mesh.material];
    if(materials.some(m=>!m||m.transparent))return;
    const key=[mesh.geometry.uuid,...materials.map(m=>m.uuid),mesh.castShadow,mesh.receiveShadow,mesh.renderOrder,mesh.layers.mask].join(':');
    if(!buckets.has(key))buckets.set(key,[]);
    buckets.get(key).push(mesh);
  });
  let batches=0,instances=0;
  for(const meshes of buckets.values()){
    if(meshes.length<3)continue;
    if(meshes[0].geometry.attributes.position.count<HEAVY&&!meshes[0].userData.keep)continue;
    const first=meshes[0],batch=new THREE.InstancedMesh(first.geometry,first.material,meshes.length);
    batch.name='instances:'+first.name;batch.castShadow=first.castShadow;batch.receiveShadow=first.receiveShadow;
    batch.renderOrder=first.renderOrder;batch.layers.mask=first.layers.mask;Object.assign(batch.userData,first.userData);
    for(let i=0;i<meshes.length;i++)batch.setMatrixAt(i,new THREE.Matrix4().multiplyMatrices(inverse,meshes[i].matrixWorld));
    batch.instanceMatrix.needsUpdate=true;batch.computeBoundingBox();batch.computeBoundingSphere();
    for(const mesh of meshes)mesh.removeFromParent();
    root.add(batch);batches++;instances+=meshes.length;
  }
  return {batches,instances,drawsSaved:instances-batches};
}
