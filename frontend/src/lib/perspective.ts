/**
 * Perspective de la clé avec three.js : caméra virtuelle placée à la position estimée par le serveur
 * (rotation, translation, focale), pour projeter le repère X,Y (mm) sur la photo.
 */
import { Matrix4, PerspectiveCamera, Vector3 } from 'three';
import type { Mat3, Point, Pose } from '../types';

export function applyH(h: Mat3, [x, y]: Point): Point {
  const w = h[6] * x + h[7] * y + h[8];
  return [(h[0] * x + h[1] * y + h[2]) / w, (h[3] * x + h[4] * y + h[5]) / w];
}

export function invertH(h: Mat3): Mat3 | null {
  const [a, b, c, d, e, f, g, i, j] = h;
  const A = e * j - f * i;
  const B = -(d * j - f * g);
  const C = d * i - e * g;
  const det = a * A + b * B + c * C;
  if (Math.abs(det) < 1e-15) return null;
  return [A, -(b * j - c * i), b * f - c * e, B, a * j - c * g, -(a * f - c * d), C, -(a * i - b * g), a * e - b * d].map((v) => v / det) as Mat3;
}

/** Photo (px) → plan de la clé (mm), par l'homographie inverse. */
export function makeImageToModel(pose: Pose): ((p: Point) => Point) | null {
  const inv = invertH(pose.homography);
  return inv ? (p: Point) => applyH(inv, p) : null;
}

/**
 * Caméra three.js équivalente à la caméra du téléphone : repère monde = repère de la clé (mm,
 * Z vers la caméra). Convention vision (x droite, y bas, z avant) convertie vers three.js (y haut, −z avant).
 */
export function makePoseCamera(pose: Pose, far = 10000): PerspectiveCamera {
  const { f, width, height } = pose.intrinsics;
  const fov = (2 * Math.atan(height / 2 / f) * 180) / Math.PI;
  const cam = new PerspectiveCamera(fov, width / height, 1, far);
  const R = pose.rotation;
  // Axes de la caméra exprimés dans le repère de la clé = lignes de R (clé → caméra).
  const x = new Vector3(R[0], R[1], R[2]);
  const y = new Vector3(-R[3], -R[4], -R[5]);
  const z = new Vector3(-R[6], -R[7], -R[8]);
  const [cx, cy, cz] = pose.cameraPosition;
  const m = new Matrix4().makeBasis(x, y, z).setPosition(cx, cy, cz);
  cam.matrixAutoUpdate = false;
  cam.matrix.copy(m);
  cam.matrixWorld.copy(m);
  cam.matrixWorldInverse.copy(m).invert();
  cam.updateProjectionMatrix();
  return cam;
}

/** Projette un point du plan de la clé (X, Y en mm, Y vers les entailles) sur la photo (px). */
export function makeProjector(pose: Pose): (xMm: number, yMm: number, zMm?: number) => Point {
  const cam = makePoseCamera(pose);
  const { width, height } = pose.intrinsics;
  const sy = pose.mirrored ? -1 : 1;
  const v = new Vector3();
  return (xMm, yMm, zMm = 0) => {
    v.set(xMm, sy * yMm, zMm).project(cam);
    return [((v.x + 1) / 2) * width, ((1 - v.y) / 2) * height];
  };
}
