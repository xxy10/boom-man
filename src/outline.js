// Cheap inverted-hull ink outlines for characters and props.
import * as THREE from 'three';

export function addInkOutline(root, color = 0x0a0a12, thickness = 1.05) {
  const targets = [];
  root.traverse((o) => {
    if (o.isMesh && !o.userData.noOutline) targets.push(o);
  });
  const mat = new THREE.MeshBasicMaterial({
    color, side: THREE.BackSide, fog: false, toneMapped: false
  });
  for (const m of targets) {
    const outline = new THREE.Mesh(m.geometry, mat);
    outline.position.set(0, 0, 0);
    outline.quaternion.identity();
    outline.scale.setScalar(thickness);
    outline.castShadow = false;
    outline.receiveShadow = false;
    outline.renderOrder = -1;
    outline.userData.noOutline = true;
    outline.userData.isInk = true;
    m.add(outline);
  }
  return mat;
}
