// Camera presets: framing of a bounding box and a short transition between viewpoints.
import * as THREE from 'three';

// Direction from the car to the camera. glTF axes: +Y up, +Z car front, +X car left side.
const DIRECTIONS = new Map([
  ['3q', new THREE.Vector3(0.75, 0.4, 0.8).normalize()],
  ['front', new THREE.Vector3(0, 0.16, 1).normalize()],
  ['back', new THREE.Vector3(0, 0.2, -1).normalize()],
  ['side', new THREE.Vector3(1, 0.08, 0).normalize()],
  ['top', new THREE.Vector3(0.01, 1, 0).normalize()],
]);

const DURATION_MS = 350;
const MARGIN = 1.08;
const UP = new THREE.Vector3(0, 1, 0);

export function isView(name) {
  return DIRECTIONS.has(name);
}

export function createCameraRig(camera, controls) {
  const center = new THREE.Vector3();
  const right = new THREE.Vector3();
  const up = new THREE.Vector3();
  const corner = new THREE.Vector3();
  const offset = new THREE.Vector3();
  const fromTarget = new THREE.Vector3();
  const toTarget = new THREE.Vector3();
  const from = new THREE.Spherical();
  const to = new THREE.Spherical();
  const current = new THREE.Spherical();
  let start = null; // timestamp of the running transition; NaN until its first frame

  /** Smallest distance along `dir` at which the eight corners of `box` fit in the frustum. */
  function fitDistance(box, dir) {
    const tanV = Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2);
    const tanH = tanV * camera.aspect;
    right.crossVectors(UP, dir).normalize();
    up.crossVectors(dir, right);
    let distance = 0;
    for (let i = 0; i < 8; i++) {
      corner.set(
        i & 1 ? box.max.x : box.min.x,
        i & 2 ? box.max.y : box.min.y,
        i & 4 ? box.max.z : box.min.z,
      ).sub(center);
      const spread = Math.max(Math.abs(corner.dot(right)) / tanH, Math.abs(corner.dot(up)) / tanV);
      distance = Math.max(distance, corner.dot(dir) + spread * MARGIN);
    }
    return distance;
  }

  function place(spherical, target) {
    camera.position.setFromSpherical(spherical).add(target);
    controls.target.copy(target);
    camera.lookAt(target);
  }

  /** Drops the inertia left in the controls so that it does not move the new viewpoint. */
  function flush() {
    const damping = controls.enableDamping;
    controls.enableDamping = false;
    controls.update();
    controls.enableDamping = damping;
  }

  return {
    get moving() {
      return start !== null;
    },

    go(name, box, animate) {
      const dir = DIRECTIONS.get(name);
      flush();
      box.getCenter(center);
      const distance = fitDistance(box, dir);
      const size = box.getSize(corner).length();
      controls.minDistance = size * 0.15;
      controls.maxDistance = Math.max(size * 3, distance * 1.5);
      to.setFromVector3(offset.copy(dir).multiplyScalar(distance));
      toTarget.copy(center);
      if (!animate) {
        start = null;
        place(to, toTarget);
        controls.update();
        return;
      }
      fromTarget.copy(controls.target);
      from.setFromVector3(offset.copy(camera.position).sub(controls.target));
      // Turn the short way round.
      const turn = to.theta - from.theta;
      if (turn > Math.PI) from.theta += 2 * Math.PI;
      else if (turn < -Math.PI) from.theta -= 2 * Math.PI;
      start = NaN;
    },

    cancel() {
      start = null;
    },

    /** Advances the transition. Call once per frame while `moving`. */
    step(now) {
      if (start === null) return;
      if (Number.isNaN(start)) start = now;
      const t = Math.min(1, (now - start) / DURATION_MS);
      const k = t * t * (3 - 2 * t);
      current.radius = from.radius + (to.radius - from.radius) * k;
      current.phi = from.phi + (to.phi - from.phi) * k;
      current.theta = from.theta + (to.theta - from.theta) * k;
      offset.lerpVectors(fromTarget, toTarget, k);
      place(current, offset);
      if (t >= 1) {
        start = null;
        controls.update();
      }
    },
  };
}
