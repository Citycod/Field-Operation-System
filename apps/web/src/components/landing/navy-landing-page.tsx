'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import Script from 'next/script';
import { Montserrat } from 'next/font/google';
import { useAuth } from '@/lib/auth/auth-context';
import './navy-landing.css';

const montserrat = Montserrat({
  subsets: ['latin'],
  weight: ['400', '500', '600', '700'],
  display: 'swap',
  variable: '--lp-font',
});

const SKIN_TONES = ['#f1c6a5', '#c68b63', '#8d5a3b', '#e3ad86', '#6b4128'];

type PersonTuple = [number, number, number, number, string, string, string?];

const SCENE_DEFS: Array<[string, string, PersonTuple[]]> = [
  ['#0a2a7a', '#3a74ff', [[300, 330, 1.5, 0, '#1d2c5e', '#2b1a10'], [520, 350, 1.4, 1, '#e8eefc', '#111']]],
  ['#ff9a4d', '#1d4fbf', [[220, 350, 1.2, 3, '#2c3a6e', '#222', 'v'], [420, 330, 1.35, 1, '#2c3a6e', '#111', 'v'], [600, 360, 1.2, 0, '#2c3a6e', '#5a3a1a', 'v']]],
  ['#0b1f66', '#5a8dff', [[410, 320, 1.9, 2, '#e9f0ff', '#111']]],
  ['#12307f', '#7fb0ff', [[200, 370, 1.2, 0, '#ffffff', '#a0522d'], [400, 330, 1.4, 4, '#1d2c5e', '#111'], [600, 365, 1.2, 3, '#b7c9ff', '#2b1a10']]],
  ['#0c2370', '#4a86ff', [[300, 340, 1.6, 3, '#f4d6e0', '#d9d9d9'], [540, 360, 1.3, 1, '#243a85', '#111']]],
  ['#071a55', '#2f6bff', [[280, 350, 1.3, 1, '#9db8ff', '#111'], [470, 330, 1.5, 0, '#fff', '#4a2a10'], [640, 370, 1.1, 2, '#1d2c5e', '#111']]],
];

function renderScenePerson([x, y, s, k, c, hr, o]: PersonTuple): string {
  let g = `<g transform="translate(${x} ${y}) scale(${s})"><path d="M-72 140C-72 80-40 54 0 54S72 80 72 140Z" fill="${c}"/>`;
  if (o === 'v') {
    g += '<path d="M-40 66L-18 140H18L40 66C20 78-20 78-40 66Z" fill="#ff7a1a"/><path d="M-26 90L-14 140M26 90L14 140" stroke="#eef6a0" stroke-width="5"/>';
  }
  g += `<rect x="-11" y="28" width="22" height="30" fill="${SKIN_TONES[k]}"/><circle cy="6" r="33" fill="${SKIN_TONES[k]}"/>`;
  g +=
    o === 'v'
      ? '<path d="M-40 4a40 40 0 0180 0z" fill="#ffc21a"/><rect x="-46" y="1" width="92" height="9" rx="4" fill="#e3a200"/>'
      : `<path d="M-35 4a35 35 0 0170 0q-35-16-70 0z" fill="${hr}"/>`;
  return `${g}</g>`;
}

function buildSceneUrls(): string[] {
  return SCENE_DEFS.map((d, i) => {
    let b = '';
    for (let j = 0; j < 6; j += 1) {
      b += `<circle cx="${90 + j * 140 + i * 20}" cy="${70 + ((j * 53 + i * 40) % 200)}" r="${30 + j * 9}" fill="#fff" opacity=".12" filter="url(#b)"/>`;
    }
    const p = d[2].map(renderScenePerson).join('');
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 600"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${d[0]}"/><stop offset="1" stop-color="${d[1]}"/></linearGradient><filter id="b"><feGaussianBlur stdDeviation="14"/></filter></defs><rect width="800" height="600" fill="url(#g)"/><rect x="470" y="40" width="300" height="240" rx="8" fill="#fff" opacity=".1"/>${b}<rect y="470" width="800" height="130" fill="#020a3c" opacity=".55"/>${p}<rect x="330" y="455" width="140" height="10" rx="4" fill="#cfd8ff" opacity=".85"/></svg>`;
    return `url("data:image/svg+xml,${encodeURIComponent(svg)}")`;
  });
}

const CAPABILITIES = [
  {
    title: 'Workforce Management',
    description:
      'Support better coordination and management of employees and operational teams across the organization.',
    sceneIndex: 1,
  },
  {
    title: 'Operational Management',
    description:
      'Organize business activities, operational requests, and internal processes within a centralized platform.',
    sceneIndex: 3,
  },
  {
    title: 'Digital Form Builder',
    description:
      'Create customized digital forms for business processes such as requisitions, requests, and information collection without requiring programming knowledge.',
    sceneIndex: 2,
  },
  {
    title: 'Workflow & Approval Management',
    description:
      'Configure approval processes, assign responsible reviewers, and establish structured review and decision-making procedures.',
    sceneIndex: 4,
  },
  {
    title: 'Business Rules & Automation',
    description:
      'Configure rules that control form behavior, field requirements, visibility, and other operational processes.',
    sceneIndex: 0,
  },
  {
    title: 'Centralized Information Management',
    description:
      'Keep operational information, submissions, and business records organized and accessible within the platform.',
    sceneIndex: 5,
  },
  {
    title: 'Reporting & Visibility',
    description:
      'Support better operational oversight by making business information and process records easier to access and review.',
    sceneIndex: 1,
  },
] as const;

const EXAMPLE_PROCESSES = [
  {
    badge: 'Procurement',
    title: 'Purchase and material requisitions',
    description: 'Collect requisitions through digital forms and route them to the right reviewers.',
    sceneIndex: 3,
  },
  {
    badge: 'Administration',
    title: 'Internal service requests',
    description: 'Give teams one place to raise and follow internal requests.',
    sceneIndex: 2,
  },
  {
    badge: 'Operations',
    title: 'Equipment and resource requests',
    description: 'Request equipment and resources with clear approval responsibilities.',
    sceneIndex: 1,
  },
  {
    badge: 'Project Management',
    title: 'Operational information collection',
    description: 'Capture operational information in structured, configurable forms.',
    sceneIndex: 4,
  },
  {
    badge: 'Finance',
    title: 'Departmental requests',
    description: 'Let each department use forms and workflows suited to its own processes.',
    sceneIndex: 5,
  },
  {
    badge: 'Management',
    title: 'Multi-level review and approval',
    description: 'Set up multi-level reviews so every decision has an accountable owner.',
    sceneIndex: 0,
  },
  {
    badge: 'Field Operations',
    title: 'Field workforce-related processes',
    description: 'Support operational processes that involve your field workforce.',
    sceneIndex: 2,
  },
] as const;

const AURA_COLORS = [
  'rgba(79,134,255,.55)',
  'rgba(56,189,248,.55)',
  'rgba(129,140,248,.55)',
  'rgba(52,211,153,.52)',
  'rgba(96,165,250,.55)',
  'rgba(167,139,250,.55)',
  'rgba(45,212,191,.55)',
];

const THREE_PALETTE = [0x4f86ff, 0x38bdf8, 0x818cf8, 0x34d399, 0x60a5fa, 0xa78bfa, 0x2dd4bf];

export function NavyLandingPage() {
  const { user } = useAuth();
  const sceneUrls = useMemo(() => buildSceneUrls(), []);

  const [headerSolid, setHeaderSolid] = useState(false);
  const [showUp, setShowUp] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [heroSlide, setHeroSlide] = useState(0);
  const [activeTab, setActiveTab] = useState(0);
  const [panelTab, setPanelTab] = useState(0);
  const [panelTransitioning, setPanelTransitioning] = useState(false);
  const [processIndex, setProcessIndex] = useState(0);

  const rootRef = useRef<HTMLDivElement>(null);
  const hamRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLElement>(null);
  const closeBtnRef = useRef<HTMLButtonElement>(null);

  const cpTrackRef = useRef<HTMLDivElement>(null);
  const cpStickyRef = useRef<HTMLDivElement>(null);
  const cpProgRef = useRef<HTMLElement>(null);
  const pnRef = useRef<HTMLDivElement>(null);
  const pnAuraRef = useRef<HTMLDivElement>(null);
  const pnBarRef = useRef<HTMLElement>(null);
  const tabButtonRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const c1Ref = useRef<HTMLCanvasElement>(null);
  const c2Ref = useRef<HTMLCanvasElement>(null);
  const c3Ref = useRef<HTMLCanvasElement>(null);

  const activeTabRef = useRef(0);
  const scrollPhaseRef = useRef(0);
  const scrollVelRef = useRef(0);
  const lastScrollPhaseRef = useRef(0);
  const tabSwapTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const threeCleanupRef = useRef<(() => void) | null>(null);

  const primaryHref = user ? '/dashboard' : '/business/signup';
  const primaryLabel = user ? 'Open Dashboard' : 'Get Started';
  const secondaryAuthHref = user ? '/dashboard' : '/login';
  const secondaryAuthLabel = user ? 'Dashboard' : 'Sign In';

  const activateCapability = useCallback((idx: number) => {
    if (idx === activeTabRef.current) return;
    activeTabRef.current = idx;
    setActiveTab(idx);
    setPanelTransitioning(true);
    if (tabSwapTimerRef.current) {
      clearTimeout(tabSwapTimerRef.current);
    }
    tabSwapTimerRef.current = setTimeout(() => {
      setPanelTab(idx);
      setPanelTransitioning(false);
    }, 150);
  }, []);

  const updateCapabilityScroll = useCallback(() => {
    const cpTrack = cpTrackRef.current;
    if (!cpTrack || window.innerWidth <= 860) return;
    const rect = cpTrack.getBoundingClientRect();
    const stickyH = cpStickyRef.current
      ? cpStickyRef.current.offsetHeight
      : Math.max(300, window.innerHeight - 84);
    const scrollable = Math.max(1, cpTrack.offsetHeight - stickyH);
    const p = Math.min(1, Math.max(0, (84 - rect.top) / scrollable));
    const nextPhase = p * (CAPABILITIES.length - 1);
    scrollVelRef.current = Math.min(
      1.6,
      Math.max(-1.6, (nextPhase - lastScrollPhaseRef.current) * 6),
    );
    lastScrollPhaseRef.current = nextPhase;
    scrollPhaseRef.current = nextPhase;
    if (cpProgRef.current) {
      cpProgRef.current.style.width = `${(p * 86 + 14).toFixed(1)}%`;
    }
    const idx = Math.min(CAPABILITIES.length - 1, Math.round(nextPhase));
    activateCapability(idx);
  }, [activateCapability]);

  const handleCapabilityClick = (idx: number) => {
    activateCapability(idx);
    const cpTrack = cpTrackRef.current;
    if (cpTrack && window.innerWidth > 860) {
      const rect = cpTrack.getBoundingClientRect();
      const trackStart = window.scrollY + rect.top - 84;
      const stickyH = cpStickyRef.current
        ? cpStickyRef.current.offsetHeight
        : Math.max(300, window.innerHeight - 84);
      const scrollable = Math.max(1, cpTrack.offsetHeight - stickyH);
      const targetP = CAPABILITIES.length > 1 ? idx / (CAPABILITIES.length - 1) : 0;
      window.scrollTo({ top: trackStart + targetP * scrollable, behavior: 'smooth' });
    } else {
      scrollPhaseRef.current = idx;
    }
  };

  // Document scroll-behavior & sticky scroll listeners
  useEffect(() => {
    const html = document.documentElement;
    const prevBehavior = html.style.scrollBehavior;
    const prevPadding = html.style.scrollPaddingTop;
    html.style.scrollBehavior = 'smooth';
    html.style.scrollPaddingTop = '90px';

    const onScroll = () => {
      setHeaderSolid(window.scrollY > 60);
      setShowUp(window.scrollY > 600);
      updateCapabilityScroll();
    };

    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', updateCapabilityScroll);

    return () => {
      html.style.scrollBehavior = prevBehavior;
      html.style.scrollPaddingTop = prevPadding;
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', updateCapabilityScroll);
      if (tabSwapTimerRef.current) {
        clearTimeout(tabSwapTimerRef.current);
      }
    };
  }, [updateCapabilityScroll]);

  // Menu close handlers (Escape + outside click)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && menuOpen) {
        setMenuOpen(false);
        hamRef.current?.focus();
      }
    };
    const onDocClick = (e: MouseEvent) => {
      const target = e.target as Node | null;
      if (
        menuOpen &&
        target &&
        menuRef.current &&
        hamRef.current &&
        !menuRef.current.contains(target) &&
        !hamRef.current.contains(target)
      ) {
        setMenuOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    document.addEventListener('click', onDocClick);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('click', onDocClick);
    };
  }, [menuOpen]);

  // Reveal animation observer
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const elements = Array.from(root.querySelectorAll('.rv'));
    if (!('IntersectionObserver' in window)) {
      elements.forEach((el) => el.classList.add('in'));
      return;
    }
    const io = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) {
            entry.target.classList.add('in');
            io.unobserve(entry.target);
          }
        });
      },
      { threshold: 0.15, rootMargin: '0px 0px -5% 0px' },
    );
    elements.forEach((el) => io.observe(el));
    return () => io.disconnect();
  }, []);

  // Hero slideshow interval
  useEffect(() => {
    const id = setInterval(() => {
      setHeroSlide((prev) => (prev + 1) % 3);
    }, 6500);
    return () => clearInterval(id);
  }, []);

  const initThreeScenes = useCallback(() => {
    const THREE = (window as unknown as { THREE?: any }).THREE;
    if (!THREE) return;
    if (threeCleanupRef.current) {
      threeCleanupRef.current();
      threeCleanupRef.current = null;
    }

    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const cleanups: Array<() => void> = [];

    const startNetwork = (cv: HTMLCanvasElement | null, big: boolean) => {
      if (!cv || !cv.parentElement) return;
      const host = cv.parentElement;
      const renderer = new THREE.WebGLRenderer({ canvas: cv, alpha: true, antialias: true });
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      const scene = new THREE.Scene();
      const cam = new THREE.PerspectiveCamera(50, 1, 0.1, 100);
      cam.position.z = 14;

      const count = big ? 80 : 55;
      const pts: any[] = [];
      const vel: any[] = [];
      const H = 6.5;
      let W = H;

      for (let i = 0; i < count; i += 1) {
        pts.push(
          new THREE.Vector3(
            (Math.random() - 0.5) * 2 * W,
            (Math.random() - 0.5) * 2 * H,
            (Math.random() - 0.5) * 6,
          ),
        );
        vel.push(
          new THREE.Vector3(
            (Math.random() - 0.5) * 0.012,
            (Math.random() - 0.5) * 0.012,
            0,
          ),
        );
      }

      const pg = new THREE.BufferGeometry().setFromPoints(pts);
      const pm = new THREE.Points(
        pg,
        new THREE.PointsMaterial({ color: 0x9dbbff, size: 0.14 }),
      );
      scene.add(pm);

      const lp = new Float32Array(count * count * 3);
      const lg = new THREE.BufferGeometry();
      lg.setAttribute('position', new THREE.BufferAttribute(lp, 3));
      const ls = new THREE.LineSegments(
        lg,
        new THREE.LineBasicMaterial({ color: 0x4f86ff, transparent: true, opacity: 0.45 }),
      );
      ls.frustumCulled = false;
      scene.add(ls);

      let ico: any = null;
      let in2: any = null;
      if (big) {
        ico = new THREE.Mesh(
          new THREE.IcosahedronGeometry(2.6, 1),
          new THREE.MeshBasicMaterial({
            color: 0x6c9bff,
            wireframe: true,
            transparent: true,
            opacity: 0.5,
          }),
        );
        ico.position.set(5.2, 0, 0);
        scene.add(ico);
        in2 = new THREE.Mesh(
          new THREE.OctahedronGeometry(1.3),
          new THREE.MeshBasicMaterial({
            color: 0xffffff,
            wireframe: true,
            transparent: true,
            opacity: 0.7,
          }),
        );
        in2.position.copy(ico.position);
        scene.add(in2);
      }

      const resize = () => {
        const w = host.clientWidth || 1;
        const h = host.clientHeight || 1;
        renderer.setSize(w, h, false);
        cam.aspect = w / h;
        cam.updateProjectionMatrix();
        W = H * cam.aspect;
        if (ico) ico.position.x = w < 800 ? 0 : W * 0.62;
      };
      resize();
      window.addEventListener('resize', resize);

      let vis = true;
      const io = new IntersectionObserver((entries) => {
        vis = entries[0]?.isIntersecting ?? true;
      });
      io.observe(host);

      let mx = 0;
      const onMove = (e: PointerEvent) => {
        mx = e.clientX / window.innerWidth - 0.5;
      };
      window.addEventListener('pointermove', onMove, { passive: true });

      const drawFrame = () => {
        let k = 0;
        const pa = pg.attributes.position;
        for (let i = 0; i < count; i += 1) {
          const p = pts[i];
          if (!reduce) {
            p.add(vel[i]);
            if (Math.abs(p.x) > W) vel[i].x *= -1;
            if (Math.abs(p.y) > H) vel[i].y *= -1;
          }
          pa.setXYZ(i, p.x, p.y, p.z);
        }
        for (let i = 0; i < count; i += 1) {
          for (let j = i + 1; j < count; j += 1) {
            if (pts[i].distanceToSquared(pts[j]) < 7) {
              lp[k++] = pts[i].x;
              lp[k++] = pts[i].y;
              lp[k++] = pts[i].z;
              lp[k++] = pts[j].x;
              lp[k++] = pts[j].y;
              lp[k++] = pts[j].z;
            }
          }
        }
        lg.setDrawRange(0, k / 3);
        lg.attributes.position.needsUpdate = true;
        pa.needsUpdate = true;
        if (ico && in2 && !reduce) {
          ico.rotation.x += 0.004;
          ico.rotation.y += 0.006;
          in2.rotation.y -= 0.01;
          in2.rotation.x -= 0.005;
        }
        cam.position.x += (mx * 2 - cam.position.x) * 0.04;
        cam.lookAt(0, 0, 0);
        renderer.render(scene, cam);
      };

      let rafId = 0;
      let active = true;
      const loop = () => {
        if (!active) return;
        if (vis) drawFrame();
        if (!reduce) rafId = requestAnimationFrame(loop);
      };
      if (reduce) {
        drawFrame();
      } else {
        loop();
      }

      cleanups.push(() => {
        active = false;
        if (rafId) cancelAnimationFrame(rafId);
        io.disconnect();
        window.removeEventListener('resize', resize);
        window.removeEventListener('pointermove', onMove);
        renderer.dispose();
      });
    };

    startNetwork(c1Ref.current, false);
    startNetwork(c2Ref.current, true);

    // 3D scroll-morphing capability stage (#c3)
    const cv3 = c3Ref.current;
    if (cv3 && cv3.parentElement) {
      const host = cv3.parentElement;
      const renderer = new THREE.WebGLRenderer({ canvas: cv3, alpha: true, antialias: true });
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      const scene = new THREE.Scene();
      const cam = new THREE.PerspectiveCamera(44, 1, 0.1, 100);
      cam.position.set(0, 0.3, 10.6);

      const COUNT = 128;
      const targets: number[][] = [];
      for (let s = 0; s < 7; s += 1) {
        const arr: number[] = [];
        for (let i = 0; i < COUNT; i += 1) {
          const t = (i / COUNT) * Math.PI * 2;
          const phi = Math.acos(1 - (2 * (i + 0.5)) / COUNT);
          const theta = Math.PI * (1 + Math.sqrt(5)) * i;
          let x = 0;
          let y = 0;
          let z = 0;
          if (s === 0) {
            const ring = i % 2 === 0 ? 2.9 : 1.7;
            x = Math.cos(t * 2) * ring;
            y = Math.sin(t * 2) * ring * 0.68 + ((i % 2) - 0.5) * 0.7;
            z = Math.sin(t * 3) * 1.2;
          } else if (s === 1) {
            const gx = (i % 6) - 2.5;
            const gy = (Math.floor(i / 6) % 4) - 1.5;
            const gz = Math.floor(i / 24) - 2;
            x = gx * 0.92;
            y = gy * 0.98;
            z = gz * 0.9;
          } else if (s === 2) {
            const layer = i % 4;
            const col = (i % 16) - 7.5;
            x = col * 0.42;
            y = (layer - 1.5) * 1.0;
            z = Math.cos(i) * 0.85;
          } else if (s === 3) {
            const p = (i / COUNT - 0.5) * 6.8;
            x = p;
            y = Math.sin(p * 1.5) * 1.85;
            z = Math.cos(p * 1.5) * 1.55;
          } else if (s === 4) {
            const r = 2.9;
            x = Math.sin(phi) * Math.cos(theta) * r;
            y = Math.cos(phi) * r;
            z = Math.sin(phi) * Math.sin(theta) * r;
            const norm = Math.abs(x) + Math.abs(y) + Math.abs(z) || 1;
            x = (x / norm) * 4.0;
            y = (y / norm) * 4.0;
            z = (z / norm) * 4.0;
          } else if (s === 5) {
            const rad = i < 42 ? 1.25 : 2.65;
            x = Math.sin(phi) * Math.cos(theta) * rad;
            y = Math.cos(phi) * rad;
            z = Math.sin(phi) * Math.sin(theta) * rad;
          } else {
            const bx = (i % 16) - 7.5;
            const by = ((i % 8) / 7) * 3.1 - 1.35 + Math.sin(bx * 0.6) * 0.75;
            x = bx * 0.44;
            y = by;
            z = (Math.floor(i / 32) - 1.5) * 0.85;
          }
          arr.push(x, y, z);
        }
        targets.push(arr);
      }

      const cur = targets[0].slice();
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(cur), 3));
      const pMat = new THREE.PointsMaterial({
        color: 0xb8d0ff,
        size: 0.2,
        transparent: true,
        opacity: 0.98,
      });
      const cloud = new THREE.Points(geo, pMat);
      scene.add(cloud);

      const linePos = new Float32Array(COUNT * 8 * 6);
      const lineGeo = new THREE.BufferGeometry();
      lineGeo.setAttribute('position', new THREE.BufferAttribute(linePos, 3));
      const lineMat = new THREE.LineBasicMaterial({
        color: THREE_PALETTE[0],
        transparent: true,
        opacity: 0.5,
      });
      const links = new THREE.LineSegments(lineGeo, lineMat);
      links.frustumCulled = false;
      scene.add(links);

      const core = new THREE.Mesh(
        new THREE.IcosahedronGeometry(1.3, 1),
        new THREE.MeshBasicMaterial({
          color: 0xffffff,
          wireframe: true,
          transparent: true,
          opacity: 0.34,
        }),
      );
      const outerRing = new THREE.Mesh(
        new THREE.TorusGeometry(2.45, 0.025, 8, 64),
        new THREE.MeshBasicMaterial({
          color: 0x7fa4ff,
          transparent: true,
          opacity: 0.35,
        }),
      );
      core.position.set(1.2, 0.35, 0);
      outerRing.position.set(1.2, 0.35, 0);
      cloud.position.set(1.2, 0.35, 0);
      links.position.set(1.2, 0.35, 0);
      scene.add(core);
      scene.add(outerRing);

      const resizeCap = () => {
        const w = host.clientWidth || 500;
        const h = host.clientHeight || 360;
        renderer.setSize(w, h, false);
        cam.aspect = w / h;
        cam.updateProjectionMatrix();
        const ox = w < 520 ? 0 : 1.05;
        core.position.x = outerRing.position.x = cloud.position.x = links.position.x = ox;
      };
      resizeCap();
      window.addEventListener('resize', resizeCap);

      let vis = true;
      let smoothPhase = 0;
      const tmpColor = new THREE.Color();
      const nextColor = new THREE.Color();
      const io = new IntersectionObserver((entries) => {
        vis = entries[0]?.isIntersecting ?? true;
      });
      io.observe(host);

      const renderCap = () => {
        updateCapabilityScroll();
        smoothPhase += (scrollPhaseRef.current - smoothPhase) * 0.12;
        scrollVelRef.current *= 0.88;
        const a = Math.min(6, Math.max(0, Math.floor(smoothPhase)));
        const b = Math.min(6, a + 1);
        const frac = smoothPhase - a;
        const transitionPulse = Math.sin(frac * Math.PI);
        const srcA = targets[a];
        const srcB = targets[b];
        const posAttr = geo.attributes.position;
        const swirl = transitionPulse * 0.48 + Math.abs(scrollVelRef.current) * 0.35;

        for (let i = 0; i < COUNT; i += 1) {
          const idx3 = i * 3;
          let gx = srcA[idx3] * (1 - frac) + srcB[idx3] * frac;
          let gy = srcA[idx3 + 1] * (1 - frac) + srcB[idx3 + 1] * frac;
          let gz = srcA[idx3 + 2] * (1 - frac) + srcB[idx3 + 2] * frac;
          if (!reduce && swirl > 0.01) {
            gx += Math.sin(i * 0.9 + smoothPhase * 6) * swirl;
            gy += Math.cos(i * 0.7 + smoothPhase * 5) * swirl * 0.65;
            gz += Math.sin(i * 1.1 + smoothPhase * 7) * swirl;
          }
          cur[idx3] += (gx - cur[idx3]) * 0.16;
          cur[idx3 + 1] += (gy - cur[idx3 + 1]) * 0.16;
          cur[idx3 + 2] += (gz - cur[idx3 + 2]) * 0.16;
        }
        posAttr.array.set(cur);
        posAttr.needsUpdate = true;

        let k = 0;
        const maxSegs = linePos.length / 6;
        for (let i = 0; i < COUNT && k < maxSegs; i += 1) {
          const ix = cur[i * 3];
          const iy = cur[i * 3 + 1];
          const iz = cur[i * 3 + 2];
          for (let j = i + 1; j < COUNT && k < maxSegs; j += 1) {
            const dx = ix - cur[j * 3];
            const dy = iy - cur[j * 3 + 1];
            const dz = iz - cur[j * 3 + 2];
            if (dx * dx + dy * dy + dz * dz < 2.25) {
              const o = k * 6;
              linePos[o] = ix;
              linePos[o + 1] = iy;
              linePos[o + 2] = iz;
              linePos[o + 3] = cur[j * 3];
              linePos[o + 4] = cur[j * 3 + 1];
              linePos[o + 5] = cur[j * 3 + 2];
              k += 1;
            }
          }
        }
        lineGeo.setDrawRange(0, k * 2);
        lineGeo.attributes.position.needsUpdate = true;

        tmpColor.setHex(THREE_PALETTE[a]);
        nextColor.setHex(THREE_PALETTE[b]);
        tmpColor.lerp(nextColor, frac);
        lineMat.color.copy(tmpColor);
        outerRing.material.color.copy(tmpColor);
        pMat.size = 0.19 + transitionPulse * 0.07;

        const tNow = reduce ? 0 : performance.now() * 0.00035;
        const rotY = smoothPhase * 0.95 + tNow;
        const rotX = Math.sin(smoothPhase * 1.1) * 0.42 + tNow * 0.25;
        cloud.rotation.set(rotX, rotY, transitionPulse * 0.2);
        links.rotation.set(rotX, rotY, transitionPulse * 0.2);
        core.rotation.set(-rotX * 1.1, -rotY * 1.35, smoothPhase * 0.5);
        outerRing.rotation.set(
          Math.PI / 2.6 + smoothPhase * 0.45,
          Math.sin(smoothPhase) * 0.6,
          rotY * 0.5,
        );

        const pulse = 1 + transitionPulse * 0.28;
        core.scale.setScalar(pulse);
        outerRing.scale.setScalar(1 + transitionPulse * 0.15);

        cam.position.x = Math.sin(smoothPhase * 0.85) * 1.1;
        cam.position.y = 0.25 + Math.cos(smoothPhase * 0.65) * 0.45;
        cam.position.z =
          10.6 - transitionPulse * 1.15 - Math.min(0.9, Math.abs(scrollVelRef.current) * 0.6);
        cam.lookAt(core.position.x * 0.45, 0.15, 0);

        if (!reduce && window.innerWidth > 860 && pnRef.current) {
          const tiltY = Math.sin(smoothPhase * 1.4) * 3.2;
          const tiltX = (transitionPulse - 0.3) * -2.6;
          const cardScale = 1 + transitionPulse * 0.018;
          pnRef.current.style.transform = `perspective(1100px) rotateY(${tiltY.toFixed(2)}deg) rotateX(${tiltX.toFixed(2)}deg) scale(${cardScale.toFixed(4)})`;
          if (pnAuraRef.current) {
            const ax = Math.sin(smoothPhase * 1.1) * 48;
            const ay = Math.cos(smoothPhase * 0.9) * 32;
            pnAuraRef.current.style.transform = `translate(${ax.toFixed(1)}px,${ay.toFixed(1)}px) scale(${(1 + transitionPulse * 0.28).toFixed(3)})`;
            pnAuraRef.current.style.background = `radial-gradient(circle, ${AURA_COLORS[a]}, transparent 72%)`;
          }
          if (pnBarRef.current) {
            const stepFill = 0.12 + frac * 0.88;
            pnBarRef.current.style.transform = `scaleX(${(activeTabRef.current === CAPABILITIES.length - 1 ? 1 : stepFill).toFixed(3)})`;
          }
          tabButtonRefs.current.forEach((btn, idx) => {
            if (!btn) return;
            const dist = Math.abs(idx - smoothPhase);
            const proximity = Math.max(0, 1 - dist);
            const slide = proximity * 12;
            const scBtn = 0.975 + proximity * 0.035;
            btn.style.transform = `translateX(${slide.toFixed(1)}px) scale(${scBtn.toFixed(3)})`;
            btn.style.opacity = (0.58 + proximity * 0.42).toFixed(2);
            btn.style.setProperty(
              '--fill',
              idx === activeTabRef.current
                ? Math.max(0.2, 1 - Math.abs(idx - smoothPhase)).toFixed(3)
                : '0',
            );
          });
        }

        renderer.render(scene, cam);
      };

      let capRafId = 0;
      let active = true;
      const capLoop = () => {
        if (!active) return;
        if (vis) renderCap();
        if (!reduce) capRafId = requestAnimationFrame(capLoop);
      };

      if (reduce) {
        window.addEventListener('scroll', renderCap, { passive: true });
        renderCap();
      } else {
        capLoop();
      }

      cleanups.push(() => {
        active = false;
        if (capRafId) cancelAnimationFrame(capRafId);
        io.disconnect();
        window.removeEventListener('resize', resizeCap);
        window.removeEventListener('scroll', renderCap);
        renderer.dispose();
      });
    }

    threeCleanupRef.current = () => {
      cleanups.forEach((fn) => fn());
    };
  }, [updateCapabilityScroll]);

  useEffect(() => {
    if ((window as unknown as { THREE?: unknown }).THREE) {
      initThreeScenes();
    }
    return () => {
      if (threeCleanupRef.current) {
        threeCleanupRef.current();
        threeCleanupRef.current = null;
      }
    };
  }, [initThreeScenes]);

  const currentCapability = CAPABILITIES[panelTab] ?? CAPABILITIES[0];
  const stepText = `${String(activeTab + 1).padStart(2, '0')} / ${String(CAPABILITIES.length).padStart(2, '0')}`;

  return (
    <div ref={rootRef} className={`lp-navy ${montserrat.variable}`} id="top">
      <Script
        src="https://cdnjs.cloudflare.com/ajax/libs/three.js/r128/three.min.js"
        strategy="afterInteractive"
        onLoad={initThreeScenes}
      />

      <div className="top">
        <div className="w">
          <span>Centralized workforce &amp; operations management</span>
          <span>
            <Link href={secondaryAuthHref}>{secondaryAuthLabel}</Link> &nbsp;·&nbsp;{' '}
            <a href="#contact">Contact Us</a> &nbsp;·&nbsp; English
          </span>
        </div>
      </div>

      <header className={`hd${headerSolid ? ' s' : ''}`} id="hd">
        <div className="w">
          <a className="lg" href="#top">
            <svg width="38" height="38" viewBox="0 0 40 40" fill="none" stroke="#4f86ff" strokeWidth="3">
              <circle cx="20" cy="20" r="16" />
              <circle cx="20" cy="20" r="8" stroke="#fff" />
              <path d="M20 4a16 16 0 0116 16" stroke="#fff" />
            </svg>
            <span>
              FieldOps<small>Management Platform</small>
            </span>
          </a>
          <div className="hr">
            <nav aria-label="Primary">
              <a href="#about">Platform</a>
              <a href="#capabilities">Capabilities</a>
              <a href="#how">How it works</a>
              <a href="#teams">Departments</a>
            </nav>
            <Link className="btn d" href={primaryHref}>
              {primaryLabel} <i>↗</i>
            </Link>
            <button
              ref={hamRef}
              className="ham"
              id="ham"
              type="button"
              aria-label="Open menu"
              aria-expanded={menuOpen}
              aria-controls="mn"
              onClick={() => {
                const next = !menuOpen;
                setMenuOpen(next);
                if (next) {
                  requestAnimationFrame(() => closeBtnRef.current?.focus());
                }
              }}
            >
              <span />
              <span />
              <span />
            </button>
          </div>
        </div>
      </header>

      <aside
        ref={menuRef}
        className={`mn${menuOpen ? ' o' : ''}`}
        id="mn"
        aria-label="Navigation menu"
      >
        <button
          ref={closeBtnRef}
          className="mn-x"
          id="mnx"
          type="button"
          aria-label="Close menu"
          onClick={() => setMenuOpen(false)}
        >
          <svg
            width="20"
            height="20"
            viewBox="0 0 20 20"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
          >
            <path d="M5 5l10 10M15 5L5 15" />
          </svg>
        </button>
        <a href="#about" onClick={() => setMenuOpen(false)}>
          Platform
        </a>
        <a href="#capabilities" onClick={() => setMenuOpen(false)}>
          Capabilities
        </a>
        <a href="#how" onClick={() => setMenuOpen(false)}>
          How it works
        </a>
        <a href="#teams" onClick={() => setMenuOpen(false)}>
          Departments
        </a>
        <Link href={secondaryAuthHref} onClick={() => setMenuOpen(false)}>
          {secondaryAuthLabel}
        </Link>
        <Link href={primaryHref} onClick={() => setMenuOpen(false)}>
          {primaryLabel}
        </Link>
      </aside>

      <section className="hero">
        {[1, 2, 0].map((sceneIdx, idx) => (
          <div
            key={sceneIdx}
            className={`sl${heroSlide === idx ? ' on' : ''}`}
            data-sc={sceneIdx}
            style={{ backgroundImage: sceneUrls[sceneIdx] }}
          />
        ))}
        <canvas ref={c1Ref} id="c1" aria-hidden="true" />
        <div className="w">
          <div className="hc rise">
            <span className="bdg">Workforce, Operations, Approvals</span>
            <h1>Manage Your Workforce. Streamline Operations. Get More Done.</h1>
            <p>
              A centralized platform designed to help organizations manage field workforce activities,
              streamline operational processes, automate approvals, and improve visibility across
              their business operations.
            </p>
            <div className="hb">
              <Link className="btn" href={primaryHref}>
                {primaryLabel} <i>↗</i>
              </Link>
              <a className="btn o" href="#about">
                Explore the Platform <i>↓</i>
              </a>
            </div>
          </div>
        </div>
      </section>

      <section id="about">
        <div className="w ab">
          <div className="ai rv l">
            <div className="m" data-sc="3" style={{ backgroundImage: sceneUrls[3] }} />
            <div className="sm" data-sc="4" style={{ backgroundImage: sceneUrls[4] }} />
            <div className="rb">
              <svg viewBox="0 0 200 200" aria-hidden="true">
                <defs>
                  <path
                    id="cp"
                    d="M100,100 m-80,0 a80,80 0 1,1 160,0 a80,80 0 1,1 -160,0"
                  />
                </defs>
                <text
                  fill="#fff"
                  fontSize="16"
                  fontWeight="600"
                  letterSpacing="2.4"
                  fontFamily="Montserrat,sans-serif"
                >
                  <textPath href="#cp">One platform • Better operations • Take control • </textPath>
                </text>
              </svg>
              <b>↗</b>
            </div>
          </div>
          <div className="rv r">
            <span className="bdg">About the Platform</span>
            <h2>One Platform. Better Workforce and Operations Management.</h2>
            <p>
              The Field Workforce &amp; Operations Management Platform is an integrated business
              management solution designed to simplify how organizations coordinate their workforce
              and manage day-to-day operations.
            </p>
            <p>
              From managing operational requests and approval processes to organizing information and
              monitoring activities, the platform provides a centralized environment where teams can
              work more efficiently, collaborate effectively, and maintain better control over
              business processes.
            </p>
            <p>
              It helps reduce manual administrative work, improve accountability, and create more
              structured operational workflows.
            </p>
            <a className="btn" href="#capabilities" style={{ marginTop: 10 }}>
              Core Capabilities <i>↗</i>
            </a>
          </div>
        </div>
      </section>

      <section className="sky">
        <div className="w ctr">
          <span className="bdg rv">Why Choose the Platform?</span>
          <h2 className="rv">Built for clearer, more accountable operations</h2>
          <div className="fg">
            <div className="fi rv">
              <h3>Centralized Operations</h3>
              <p>Bring workforce and operational processes together in one management environment.</p>
            </div>
            <div className="fi rv" style={{ '--d': '.1s' } as React.CSSProperties}>
              <h3>Improved Efficiency</h3>
              <p>Reduce repetitive administrative tasks and simplify everyday business processes.</p>
            </div>
            <div className="fi rv" style={{ '--d': '.2s' } as React.CSSProperties}>
              <h3>Structured Approvals</h3>
              <p>Establish clear approval responsibilities and improve accountability.</p>
            </div>
            <div className="fi rv">
              <h3>Flexible Configuration</h3>
              <p>Adapt forms, fields, and workflows to suit different organizational requirements.</p>
            </div>
            <div className="fi rv" style={{ '--d': '.1s' } as React.CSSProperties}>
              <h3>Better Visibility</h3>
              <p>
                Make it easier to follow requests, review submissions, and understand operational
                activities.
              </p>
            </div>
            <div className="fi rv" style={{ '--d': '.2s' } as React.CSSProperties}>
              <h3>Scalable Business Processes</h3>
              <p>
                Support different departments and operational requirements through configurable
                processes.
              </p>
            </div>
          </div>
          <Link className="btn rv" href={primaryHref}>
            {primaryLabel} <i>↗</i>
          </Link>
        </div>
      </section>

      <section className="cp" id="capabilities">
        <div className="bg" data-sc="5" style={{ backgroundImage: sceneUrls[5] }} />
        <div ref={cpTrackRef} className="cp-track" id="cpTrack">
          <div ref={cpStickyRef} className="cp-sticky">
            <div className="w">
              <div className="cp-head">
                <div>
                  <span className="bdg">Core Capabilities</span>
                  <h2 style={{ maxWidth: '20ch' }}>Everything your teams need to run operations</h2>
                </div>
                <div className="cp-meta">
                  <span id="cpStep">{stepText}</span>
                  <div className="cp-prog" aria-hidden="true">
                    <i ref={cpProgRef} id="cpProg" />
                  </div>
                </div>
              </div>
              <div className="cg">
                <div className="tl" role="tablist">
                  {CAPABILITIES.map((cap, idx) => (
                    <button
                      key={cap.title}
                      ref={(el) => {
                        tabButtonRefs.current[idx] = el;
                      }}
                      type="button"
                      role="tab"
                      aria-selected={activeTab === idx}
                      onClick={() => handleCapabilityClick(idx)}
                    >
                      <span>{cap.title}</span>
                    </button>
                  ))}
                </div>
                <div
                  ref={pnRef}
                  className="pn"
                  id="pn"
                  data-sc={currentCapability.sceneIndex}
                  style={{ backgroundImage: sceneUrls[currentCapability.sceneIndex] }}
                >
                  <div ref={pnAuraRef} className="pn-aura" id="pnAura" aria-hidden="true" />
                  <canvas ref={c3Ref} id="c3" aria-hidden="true" />
                  <div className={`t${panelTransitioning ? ' x' : ''}`} id="pt">
                    <span className="pn-pill" id="pnPill">
                      Capability {String(activeTab + 1).padStart(2, '0')} · Scroll Stage
                    </span>
                    <h3 id="ph">{currentCapability.title}</h3>
                    <p id="pd">{currentCapability.description}</p>
                    <div className="pn-step-bar" aria-hidden="true">
                      <i ref={pnBarRef} id="pnBar" />
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      <section className="hw" id="how">
        <canvas ref={c2Ref} id="c2" aria-hidden="true" />
        <div className="w">
          <span className="bdg rv">How It Works</span>
          <h2 className="rv" style={{ maxWidth: '18ch' }}>
            A Simpler Way to Manage Operations
          </h2>
          <div className="st">
            <div className="sc rv">
              <b>1</b>
              <h3>Configure</h3>
              <p>Set up your organization’s forms, operational processes, and approval workflows.</p>
            </div>
            <div className="sc rv" style={{ '--d': '.12s' } as React.CSSProperties}>
              <b>2</b>
              <h3>Submit</h3>
              <p>
                Employees and authorized users submit requests and operational information through
                digital forms.
              </p>
            </div>
            <div className="sc rv" style={{ '--d': '.24s' } as React.CSSProperties}>
              <b>3</b>
              <h3>Review</h3>
              <p>Assigned personnel review submissions and take the required approval actions.</p>
            </div>
            <div className="sc rv" style={{ '--d': '.36s' } as React.CSSProperties}>
              <b>4</b>
              <h3>Manage</h3>
              <p>Keep operational records organized and monitor the progress of business processes.</p>
            </div>
          </div>
        </div>
      </section>

      <section id="teams">
        <div className="w ctr">
          <span className="bdg rv">Designed for Different Departments</span>
          <h2 className="rv">One platform for every team</h2>
          <div className="ch rv">
            <span>Administration</span>
            <span>Human Resources</span>
            <span>Procurement</span>
            <span>Finance</span>
            <span>Operations</span>
            <span>Project Management</span>
            <span>Field Operations</span>
            <span>Management</span>
          </div>
          <p className="ld rv">
            The platform can support different departments and operational teams. Each department
            can use configurable forms and workflows that support its business processes.
          </p>
          <h3 className="rv" style={{ marginTop: 70, fontSize: '1.6rem' }}>
            Example Business Processes
          </h3>
          <div className="sd rv">
            <button
              id="pv"
              type="button"
              onClick={() =>
                setProcessIndex(
                  (prev) => (prev - 1 + EXAMPLE_PROCESSES.length) % EXAMPLE_PROCESSES.length,
                )
              }
            >
              Previous Process
            </button>
            <div className="sv" id="sv">
              {EXAMPLE_PROCESSES.map((proc, idx) => (
                <article
                  key={proc.badge}
                  className={processIndex === idx ? 'on' : undefined}
                  data-sc={proc.sceneIndex}
                  style={{ backgroundImage: sceneUrls[proc.sceneIndex] }}
                >
                  <div>
                    <span className="bdg">{proc.badge}</span>
                    <h3>{proc.title}</h3>
                    <p>{proc.description}</p>
                    <Link href={primaryHref}>GET STARTED ↗</Link>
                  </div>
                </article>
              ))}
            </div>
            <button
              id="nx"
              type="button"
              onClick={() => setProcessIndex((prev) => (prev + 1) % EXAMPLE_PROCESSES.length)}
            >
              Next Process
            </button>
          </div>
        </div>
      </section>

      <section className="fin" id="contact">
        <div className="w">
          <h2 className="rv">Take Control of Your Workforce and Operations.</h2>
          <p className="rv">
            Bring your people, processes, and operational activities into a more organized
            management environment.
          </p>
          <p className="rv">
            Simplify workflows, improve accountability, and build a more efficient way of working.
          </p>
          <div className="hb rv">
            <Link className="btn" href={primaryHref}>
              {primaryLabel} <i>↗</i>
            </Link>
            <Link className="btn o" href={secondaryAuthHref}>
              {user ? 'Go to Workspace' : 'Sign In'} <i>↗</i>
            </Link>
          </div>
        </div>
      </section>

      <footer>
        <div className="w fgd">
          <div>
            <a className="lg" href="#top">
              <svg width="38" height="38" viewBox="0 0 40 40" fill="none" stroke="#4f86ff" strokeWidth="3">
                <circle cx="20" cy="20" r="16" />
                <circle cx="20" cy="20" r="8" stroke="#fff" />
              </svg>
              <span>
                FieldOps<small>Management Platform</small>
              </span>
            </a>
            <p>
              Field Workforce &amp; Operations Management Platform is a centralized solution designed
              to simplify workforce coordination, streamline business processes, and improve
              operational management.
            </p>
          </div>
          <div>
            <h4>Platform</h4>
            <ul>
              <li>
                <a href="#about">About</a>
              </li>
              <li>
                <a href="#capabilities">Core Capabilities</a>
              </li>
              <li>
                <a href="#how">How It Works</a>
              </li>
              <li>
                <Link href="/login">Sign In</Link>
              </li>
              <li>
                <Link href="/business/signup">Create Workspace</Link>
              </li>
            </ul>
          </div>
          <div>
            <h4>Departments</h4>
            <ul>
              <li>Administration</li>
              <li>Human Resources</li>
              <li>Procurement</li>
              <li>Finance</li>
              <li>Operations</li>
              <li>Field Operations</li>
            </ul>
          </div>
        </div>
      </footer>

      <a className={`up${showUp ? ' v' : ''}`} id="up" href="#top" aria-label="Back to top">
        ↑
      </a>
    </div>
  );
}
