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
    outline.position.copy(m.position);
    outline.quaternion.copy(m.quaternion);
    outline.scale.copy(m.scale).multiplyScalar(thickness);
    outline.castShadow = false;
    outline.receiveShadow = false;
    outline.renderOrder = -1;
    outline.userData.noOutline = true;
    outline.userData.isInk = true;
    if (m.parent) m.parent.add(outline);
  }
  return mat;
}
