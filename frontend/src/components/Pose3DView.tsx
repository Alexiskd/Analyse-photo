import { useEffect, useRef } from 'react';
import { IconButton, Paper, Typography } from '@mui/material';
import CloseIcon from '@mui/icons-material/Close';
import {
  AmbientLight,
  ArrowHelper,
  BufferGeometry,
  CameraHelper,
  Color,
  GridHelper,
  Line,
  LineBasicMaterial,
  Mesh,
  MeshBasicMaterial,
  PerspectiveCamera,
  PlaneGeometry,
  Scene,
  Vector3,
  WebGLRenderer,
} from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { makePoseCamera } from '../lib/perspective';
import type { Pose } from '../types';

interface Props {
  pose: Pose;
  onClose: () => void;
}

/** Vue 3D (three.js) : la clé dans son plan, ses axes X,Y,Z et la caméra du téléphone à sa position estimée. */
export function Pose3DView({ pose, onClose }: Props) {
  const host = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = host.current!;
    const width = el.clientWidth;
    const height = el.clientHeight;
    const renderer = new WebGLRenderer({ antialias: true, alpha: true });
    renderer.setPixelRatio(window.devicePixelRatio || 1);
    renderer.setSize(width, height);
    el.appendChild(renderer.domElement);

    const scene = new Scene();
    scene.background = new Color('#1b2129');
    scene.add(new AmbientLight(0xffffff, 1));

    const L = pose.corners.model[1][0];
    const W = pose.corners.model[3][1];
    const sy = pose.mirrored ? -1 : 1;
    const span = Math.max(L * 2, pose.distanceMm * 0.8);

    // Plan de la table et lame de la clé (rectangle L × W) dans le repère de la clé (mm).
    const grid = new GridHelper(span * 2, 20, 0x3a4552, 0x2a323c);
    grid.rotation.x = Math.PI / 2;
    scene.add(grid);
    const blade = new Mesh(new PlaneGeometry(L, W), new MeshBasicMaterial({ color: 0xc9ccd1 }));
    blade.position.set(L / 2, (sy * W) / 2, 0.1);
    scene.add(blade);
    const head = new Mesh(new PlaneGeometry(L * 0.6, W * 2.4), new MeshBasicMaterial({ color: 0xa9adb3 }));
    head.position.set(-L * 0.3, (sy * W) / 2, 0.05);
    scene.add(head);

    // Axes X (vers la pointe), Y (vers les entailles), Z (vers la caméra).
    const len = L * 0.6;
    scene.add(new ArrowHelper(new Vector3(1, 0, 0), new Vector3(0, 0, 0.2), len, 0xff5252, len * 0.12, len * 0.06));
    scene.add(new ArrowHelper(new Vector3(0, sy, 0), new Vector3(0, 0, 0.2), len, 0x4caf50, len * 0.12, len * 0.06));
    scene.add(new ArrowHelper(new Vector3(0, 0, 1), new Vector3(0, 0, 0.2), len, 0x00b7ff, len * 0.12, len * 0.06));

    // Caméra du téléphone à la position estimée (pyramide de vision) et ligne de visée vers l'origine.
    const phone = makePoseCamera(pose, pose.distanceMm * 1.05);
    const helper = new CameraHelper(phone);
    scene.add(helper);
    const [cx, cy, cz] = pose.cameraPosition;
    scene.add(new Line(new BufferGeometry().setFromPoints([new Vector3(cx, cy, cz), new Vector3(0, 0, 0)]), new LineBasicMaterial({ color: 0xffb300 })));

    // Caméra d'observation, orbitale autour de la clé.
    const view = new PerspectiveCamera(45, width / height, 0.5, span * 20);
    view.up.set(0, 0, 1);
    view.position.set(cx + span * 0.9, cy - span * 1.2, cz * 0.9 + span * 0.4);
    const controls = new OrbitControls(view, renderer.domElement);
    controls.target.set(L / 3, 0, 0);
    controls.update();

    let frame = 0;
    const loop = () => {
      frame = requestAnimationFrame(loop);
      controls.update();
      renderer.render(scene, view);
    };
    loop();
    return () => {
      cancelAnimationFrame(frame);
      controls.dispose();
      renderer.dispose();
      el.removeChild(renderer.domElement);
    };
  }, [pose]);

  const [x, y, z] = pose.cameraPosition;
  return (
    <Paper
      elevation={6}
      sx={{ position: 'absolute', right: 16, bottom: 16, width: { xs: 220, sm: 300 }, overflow: 'hidden', zIndex: 5, bgcolor: '#1b2129', color: '#fff' }}
    >
      <IconButton size="small" onClick={onClose} sx={{ position: 'absolute', top: 2, right: 2, color: '#fff', zIndex: 1 }} aria-label="Fermer">
        <CloseIcon fontSize="small" />
      </IconButton>
      <div ref={host} style={{ width: '100%', height: 190 }} />
      <Typography variant="caption" component="div" sx={{ px: 1, py: 0.5, lineHeight: 1.4 }}>
        Caméra : {pose.distanceMm} mm, inclinée de {pose.tiltDeg}° — position X {x.toFixed(0)} · Y {(pose.mirrored ? -y : y).toFixed(0)} · Z {z.toFixed(0)} mm
        {pose.mirrored ? ' · clé vue côté verso' : ''}
      </Typography>
    </Paper>
  );
}
