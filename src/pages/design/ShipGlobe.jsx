import { useEffect, useRef } from 'react';
import * as THREE from 'three';
import { prefersReducedMotion } from './motion.js';

const ORIGIN = [33.79, -84.6];
const CITIES = [[40.71, -74.0], [41.88, -87.63], [29.76, -95.37], [34.05, -118.24], [47.61, -122.33], [39.74, -104.99], [25.76, -80.19], [42.36, -71.06], [36.17, -115.14], [44.98, -93.27], [32.78, -96.8], [61.22, -149.9], [21.31, -157.86], [35.15, -90.05], [38.91, -77.04]];

const toVec = ([lat, lon], r = 1) => {
  const phi = (90 - lat) * (Math.PI / 180); const theta = (lon + 180) * (Math.PI / 180);
  return new THREE.Vector3(-r * Math.sin(phi) * Math.cos(theta), r * Math.cos(phi), r * Math.sin(phi) * Math.sin(theta));
};

export function ShipGlobe({ className = '', distance = 3.3 }) {
  const ref = useRef(null);
  useEffect(() => {
    const el = ref.current; if (!el) return undefined;
    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    el.appendChild(renderer.domElement);
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(32, 1, 0.1, 100); camera.position.set(0, 0, distance);
    const globe = new THREE.Group(); scene.add(globe);
    const dots = []; const N = 2600;
    for (let i = 0; i < N; i += 1) {
      const y = 1 - (i / (N - 1)) * 2; const rad = Math.sqrt(1 - y * y); const t = Math.PI * (3 - Math.sqrt(5)) * i;
      dots.push(Math.cos(t) * rad, y, Math.sin(t) * rad);
    }
    const dotGeo = new THREE.BufferGeometry(); dotGeo.setAttribute('position', new THREE.Float32BufferAttribute(dots, 3));
    globe.add(new THREE.Points(dotGeo, new THREE.PointsMaterial({ color: 0x9dd8bd, size: 0.02, transparent: true, opacity: 0.85 })));
    globe.add(new THREE.Mesh(new THREE.SphereGeometry(0.985, 48, 48), new THREE.MeshBasicMaterial({ color: 0x0b211b, transparent: true, opacity: 0.9 })));
    const start = toVec(ORIGIN, 1.0);
    const hub = new THREE.Mesh(new THREE.SphereGeometry(0.025, 16, 16), new THREE.MeshBasicMaterial({ color: 0x2fb67c })); hub.position.copy(start); globe.add(hub);
    const arcs = CITIES.map((city, i) => {
      const end = toVec(city, 1.0);
      const mid = start.clone().add(end).multiplyScalar(0.5).normalize().multiplyScalar(1 + start.distanceTo(end) * 0.35);
      const curve = new THREE.QuadraticBezierCurve3(start, mid, end);
      const geo = new THREE.TubeGeometry(curve, 48, 0.007, 6, false);
      const count = geo.index.count;
      const mesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: 0xe6f4ec, transparent: true, opacity: 0.85 }));
      geo.setDrawRange(0, 0); globe.add(mesh);
      const pin = new THREE.Mesh(new THREE.SphereGeometry(0.014, 12, 12), new THREE.MeshBasicMaterial({ color: 0x9dd8bd })); pin.position.copy(end); globe.add(pin);
      return { geo, count, offset: i * 0.45 };
    });
    globe.rotation.set(0.5, 1.9, 0);
    const resize = () => { const { width, height } = el.getBoundingClientRect(); renderer.setSize(width, height, false); camera.aspect = width / Math.max(height, 1); camera.updateProjectionMatrix(); };
    resize(); const ro = new ResizeObserver(resize); ro.observe(el);
    const still = prefersReducedMotion();
    let visible = true; const io = new IntersectionObserver(([e]) => { visible = e.isIntersecting; }); io.observe(el);
    let raf = 0; const t0 = performance.now();
    const draw = (now) => {
      raf = requestAnimationFrame(draw); if (!visible) return;
      const t = (now - t0) / 1000;
      if (!still) globe.rotation.y = 1.9 + Math.sin(t * 0.12) * 0.35;
      arcs.forEach((a) => { const p = still ? 1 : Math.min(1, Math.max(0, ((t - a.offset) % 7) / 1.8)); a.geo.setDrawRange(0, Math.floor(a.count * p / 3) * 3); });
      renderer.render(scene, camera);
      if (!el.classList.contains('is-ready')) el.classList.add('is-ready');
    };
    raf = requestAnimationFrame(draw);
    return () => { cancelAnimationFrame(raf); ro.disconnect(); io.disconnect(); renderer.dispose(); scene.traverse((o) => { o.geometry?.dispose?.(); o.material?.dispose?.(); }); el.removeChild(renderer.domElement); };
  }, [distance]);
  return <div ref={ref} className={`ship-globe ${className}`} role="img" aria-label="Orders shipping from Lithia Springs, Georgia to cities across all 50 states" />;
}
