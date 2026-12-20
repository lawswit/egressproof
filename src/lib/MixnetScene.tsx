import { useEffect, useRef } from 'react';
import * as THREE from 'three';

/**
 * Procedural 3D mixnet: layered node field, packet flow, scroll-driven camera.
 * Built from code alone, no model files. DPR capped, reduced motion respected.
 */
export default function MixnetScene({ live }: { live: boolean }) {
  const mountRef = useRef<HTMLDivElement>(null);
  const liveRef = useRef(live);
  liveRef.current = live;

  useEffect(() => {
    const mount = mountRef.current;
    if (!mount) return;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.05;
    mount.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    scene.fog = new THREE.FogExp2(0x0a0a0b, 0.045);
    const camera = new THREE.PerspectiveCamera(38, 1, 0.1, 100);
    camera.position.set(0, 2.4, 13);

    scene.add(new THREE.AmbientLight(0x8a8a96, 0.7));
    const sun = new THREE.DirectionalLight(0xffe2a8, 2.2);
    sun.position.set(-6, 8, 4);
    scene.add(sun);
    const rim = new THREE.PointLight(0xd9a404, 30, 30, 2);
    rim.position.set(5, -2, 3);
    scene.add(rim);

    // Layered node field: agent -> entry -> mix layers -> exit -> rpc
    const layers = [
      { x: -6, count: 1, color: 0xededeb, size: 0.34 },
      { x: -3.6, count: 3, color: 0xc9a227, size: 0.26 },
      { x: -1.2, count: 5, color: 0x8a8a96, size: 0.22 },
      { x: 1.2, count: 5, color: 0x8a8a96, size: 0.22 },
      { x: 3.6, count: 3, color: 0xd9a404, size: 0.28 },
      { x: 6, count: 3, color: 0xededeb, size: 0.26 },
    ];
    const nodes: THREE.Vector3[][] = [];
    const group = new THREE.Group();
    scene.add(group);

    for (const layer of layers) {
      const pts: THREE.Vector3[] = [];
      const geo = new THREE.SphereGeometry(layer.size, 24, 18);
      const mat = new THREE.MeshStandardMaterial({ color: layer.color, roughness: 0.32, metalness: 0.55, emissive: layer.color, emissiveIntensity: 0.12 });
      const inst = new THREE.InstancedMesh(geo, mat, layer.count);
      const m = new THREE.Matrix4();
      for (let i = 0; i < layer.count; i += 1) {
        const y = layer.count === 1 ? 0 : (i / (layer.count - 1) - 0.5) * 4.4;
        const z = Math.sin(i * 2.1 + layer.x) * 1.1;
        const p = new THREE.Vector3(layer.x, y, z);
        pts.push(p);
        m.setPosition(p);
        inst.setMatrixAt(i, m);
      }
      group.add(inst);
      nodes.push(pts);
    }

    // Links between adjacent layers
    const linkMat = new THREE.LineBasicMaterial({ color: 0x4a4a54, transparent: true, opacity: 0.55 });
    const linkPts: THREE.Vector3[] = [];
    for (let l = 0; l < nodes.length - 1; l += 1) {
      for (const a of nodes[l]) for (const b of nodes[l + 1]) linkPts.push(a, b);
    }
    group.add(new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(linkPts), linkMat));

    // Packets travelling layer to layer
    const packetCount = 42;
    const packetGeo = new THREE.SphereGeometry(0.07, 10, 8);
    const packetMat = new THREE.MeshBasicMaterial({ color: 0xd9a404 });
    const packets = new THREE.InstancedMesh(packetGeo, packetMat, packetCount);
    group.add(packets);
    const routes = Array.from({ length: packetCount }, (_, i) => ({
      path: nodes.map((layer) => layer[(i * 7 + layer.length) % layer.length]),
      offset: (i % 14) / 14,
      speed: 0.05 + (i % 5) * 0.012,
    }));

    // Ground grid
    const grid = new THREE.GridHelper(26, 26, 0x2a2a32, 0x1a1a20);
    grid.position.y = -3.4;
    group.add(grid);

    const resize = () => {
      const w = mount.clientWidth || 1;
      const h = mount.clientHeight || 1;
      renderer.setSize(w, h);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(mount);

    let raf = 0;
    const clock = new THREE.Clock();
    const m4 = new THREE.Matrix4();
    const pos = new THREE.Vector3();
    const animate = () => {
      raf = requestAnimationFrame(animate);
      const t = clock.getElapsedTime();
      const scroll = Math.min(window.scrollY / Math.max(document.body.scrollHeight - innerHeight, 1), 1);
      group.rotation.y = reduced ? 0.25 : Math.sin(t * 0.12) * 0.22 + scroll * 0.9;
      group.rotation.x = reduced ? 0 : Math.sin(t * 0.09) * 0.05;
      camera.position.y = 2.4 - scroll * 1.6;
      camera.lookAt(0, 0, 0);
      const speedMul = liveRef.current ? 2.4 : 1;
      routes.forEach((route, i) => {
        const u = reduced ? route.offset : (route.offset + t * route.speed * speedMul) % 1;
        const seg = Math.min(Math.floor(u * (route.path.length - 1)), route.path.length - 2);
        const local = u * (route.path.length - 1) - seg;
        pos.lerpVectors(route.path[seg], route.path[seg + 1], local);
        m4.setPosition(pos);
        packets.setMatrixAt(i, m4);
      });
      packets.instanceMatrix.needsUpdate = true;
      linkMat.opacity = liveRef.current ? 0.85 : 0.45;
      renderer.render(scene, camera);
    };
    animate();

    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      renderer.dispose();
      mount.removeChild(renderer.domElement);
      scene.traverse((obj) => {
        if (obj instanceof THREE.Mesh || obj instanceof THREE.LineSegments) {
          obj.geometry.dispose();
          (obj.material as THREE.Material).dispose();
        }
      });
    };
  }, []);

  return <div ref={mountRef} className="mixnet3d" aria-label="3D mixnet routing visualization" role="img" />;
}
