import { useEffect, useRef } from 'react';
import * as THREE from 'three';
import { prefersReducedMotion } from './motion.js';

const ORIGIN = [33.79, -84.6];
const VIEW = [36.5, -90];
const CITIES = [[40.71, -74.0], [41.88, -87.63], [29.76, -95.37], [34.05, -118.24], [47.61, -122.33], [39.74, -104.99], [25.76, -80.19], [42.36, -71.06], [36.17, -115.14], [44.98, -93.27], [32.78, -96.8], [35.15, -90.05], [38.91, -77.04], [33.45, -112.07], [45.52, -122.68], [39.1, -84.51]];

const toVec = ([lat, lon], r = 1) => {
  const phi = (90 - lat) * (Math.PI / 180); const theta = (lon + 180) * (Math.PI / 180);
  return new THREE.Vector3(-r * Math.sin(phi) * Math.cos(theta), r * Math.cos(phi), r * Math.sin(phi) * Math.sin(theta));
};

const dotTexture = () => {
  const c = document.createElement('canvas'); c.width = c.height = 64;
  const g = c.getContext('2d'); g.fillStyle = '#fff'; g.beginPath(); g.arc(32, 32, 28, 0, Math.PI * 2); g.fill();
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
};

let landCache = null;
const loadLand = () => { landCache = landCache || fetch('/data/globe-land.json').then((r) => r.json()); return landCache; };

export function ShipGlobe({ className = '', distance = 3.1 }) {
  const ref = useRef(null);
  useEffect(() => {
    const el = ref.current; if (!el) return undefined;
    let disposed = false;
    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    el.appendChild(renderer.domElement);
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(30, 1, 0.1, 100);
    camera.position.copy(toVec(VIEW, distance)); camera.up.set(0, 1, 0); camera.lookAt(0, 0, 0);
    const globe = new THREE.Group(); scene.add(globe);
    globe.add(new THREE.Mesh(new THREE.SphereGeometry(0.995, 64, 64), new THREE.MeshBasicMaterial({ color: 0x0d2a22 })));
    const halo = new THREE.Mesh(new THREE.SphereGeometry(1.06, 64, 64), new THREE.MeshBasicMaterial({ color: 0x2fb67c, transparent: true, opacity: 0.06, side: THREE.BackSide }));
    scene.add(halo);
    const sprite = dotTexture();

    const start = toVec(ORIGIN, 1.003);
    const hub = new THREE.Mesh(new THREE.SphereGeometry(0.018, 16, 16), new THREE.MeshBasicMaterial({ color: 0x34d399 }));
    hub.position.copy(start); globe.add(hub);
    const ring = new THREE.Mesh(new THREE.RingGeometry(0.02, 0.026, 48), new THREE.MeshBasicMaterial({ color: 0x34d399, transparent: true, side: THREE.DoubleSide }));
    ring.position.copy(start); ring.lookAt(start.clone().multiplyScalar(2)); globe.add(ring);

    const arcs = CITIES.map((city, i) => {
      const end = toVec(city, 1.003);
      const mid = start.clone().add(end).multiplyScalar(0.5).normalize().multiplyScalar(1 + start.distanceTo(end) * 0.55);
      const geo = new THREE.TubeGeometry(new THREE.QuadraticBezierCurve3(start, mid, end), 64, 0.0035, 6, false);
      const count = geo.index.count; geo.setDrawRange(0, 0);
      globe.add(new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: 0xbff0d8, transparent: true, opacity: 0.9 })));
      const pin = new THREE.Mesh(new THREE.SphereGeometry(0.009, 12, 12), new THREE.MeshBasicMaterial({ color: 0xbff0d8, transparent: true, opacity: 0 }));
      pin.position.copy(end); globe.add(pin);
      return { geo, count, pin, offset: i * 0.45 };
    });

    loadLand().then((data) => {
      if (disposed) return;
      const pos = []; const col = []; const us = new THREE.Color(0xbff0d8); const world = new THREE.Color(0x4f9a7d);
      for (let i = 0; i < data.length; i += 3) {
        const v = toVec([data[i], data[i + 1]], 1.0); pos.push(v.x, v.y, v.z);
        const c = data[i + 2] ? us : world; col.push(c.r, c.g, c.b);
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
      globe.add(new THREE.Points(geo, new THREE.PointsMaterial({ size: 0.017, map: sprite, vertexColors: true, transparent: true, alphaTest: 0.4 })));
      el.classList.add('is-ready');
    }).catch(() => el.classList.add('is-ready'));

    const resize = () => { const { width, height } = el.getBoundingClientRect(); renderer.setSize(width, height, false); camera.aspect = width / Math.max(height, 1); camera.updateProjectionMatrix(); };
    resize(); const ro = new ResizeObserver(resize); ro.observe(el);
    const still = prefersReducedMotion();
    let visible = true; const io = new IntersectionObserver(([e]) => { visible = e.isIntersecting; }); io.observe(el);
    let raf = 0; const t0 = performance.now(); const period = CITIES.length * 0.45;
    const draw = (now) => {
      raf = requestAnimationFrame(draw); if (!visible) return;
      const t = (now - t0) / 1000;
      if (!still) globe.rotation.y = Math.sin(t * 0.15) * 0.06;
      const k = still ? 0.5 : (t % 2) / 2; ring.scale.setScalar(1 + k * 2.2); ring.material.opacity = 0.8 * (1 - k);
      arcs.forEach((a) => {
        const tri = (x) => Math.floor((a.count * x) / 3) * 3;
        if (still) { a.geo.setDrawRange(0, a.count); a.pin.material.opacity = 1; return; }
        const ph = t < a.offset ? -1 : (t - a.offset) % period;
        const head = ph < 0 ? 0 : Math.min(1, ph / 1.4);
        const tail = ph < 4.2 ? 0 : Math.min(1, (ph - 4.2) / 1.4);
        a.geo.setDrawRange(tri(tail), tri(head) - tri(tail));
        a.pin.material.opacity = head >= 1 && tail < 1 ? 1 - tail : 0;
      });
      renderer.render(scene, camera);
    };
    raf = requestAnimationFrame(draw);
    return () => { disposed = true; cancelAnimationFrame(raf); ro.disconnect(); io.disconnect(); renderer.dispose(); sprite.dispose(); scene.traverse((o) => { o.geometry?.dispose?.(); o.material?.dispose?.(); }); el.removeChild(renderer.domElement); };
  }, [distance]);
  return <div ref={ref} className={`ship-globe ${className}`} role="img" aria-label="Orders shipping from Lithia Springs, Georgia to cities across the United States" />;
}
