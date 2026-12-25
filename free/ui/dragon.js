'use strict';
/* Край-дракон. Модель, развёртка текстуры, освещение и анимация повторяют
   EnderDragonModel + EnderDragonRenderer из Minecraft Java Edition.
   Текстуру лаунчер берёт из client.jar игры (assets/minecraft/textures/entity/enderdragon). */
const EnderDragon = (() => {
  const TEX = 256, R = Math.PI / 180, TAU = Math.PI * 2;
  const wrap = d => { d %= 360; if (d >= 180) d -= 360; if (d < -180) d += 360; return d; };
  const cube = (u, v, x, y, z, w, h, d, mirror = false) => ({ u, v, x, y, z, w, h, d, mirror });

  /* ---------- части модели (координаты в пикселях модели, как в игре) */
  const PARTS = {
    head: [cube(176, 44, -6, -1, -24, 12, 5, 16), cube(112, 30, -8, -8, -10, 16, 16, 16),
      cube(0, 0, -5, -12, -4, 2, 4, 6, true), cube(112, 0, -5, -3, -22, 2, 2, 4, true),
      cube(0, 0, 3, -12, -4, 2, 4, 6), cube(112, 0, 3, -3, -22, 2, 2, 4)],
    jaw: [cube(176, 65, -6, 0, -16, 12, 4, 16)],
    neck: [cube(192, 104, -5, -5, -5, 10, 10, 10), cube(48, 0, -1, -9, -3, 2, 4, 6)],
    body: [cube(0, 0, -12, 0, -16, 24, 24, 64), cube(220, 53, -1, -6, -10, 2, 6, 12),
      cube(220, 53, -1, -6, 10, 2, 6, 12), cube(220, 53, -1, -6, 30, 2, 6, 12)],
    lWing: [cube(112, 88, 0, -4, -4, 56, 8, 8, true), cube(-56, 88, 0, 0, 2, 56, 0, 56, true)],
    lWingTip: [cube(112, 136, 0, -2, -2, 56, 4, 4, true), cube(-56, 144, 0, 0, 2, 56, 0, 56, true)],
    rWing: [cube(112, 88, -56, -4, -4, 56, 8, 8), cube(-56, 88, -56, 0, 2, 56, 0, 56)],
    rWingTip: [cube(112, 136, -56, -2, -2, 56, 4, 4), cube(-56, 144, -56, 0, 2, 56, 0, 56)],
    lFrontLeg: [cube(112, 104, -4, -4, -4, 8, 24, 8, true)], rFrontLeg: [cube(112, 104, -4, -4, -4, 8, 24, 8)],
    lFrontLegTip: [cube(226, 138, -3, -1, -3, 6, 24, 6, true)], rFrontLegTip: [cube(226, 138, -3, -1, -3, 6, 24, 6)],
    lFrontFoot: [cube(144, 104, -4, 0, -12, 8, 4, 16, true)], rFrontFoot: [cube(144, 104, -4, 0, -12, 8, 4, 16)],
    lRearLeg: [cube(0, 0, -8, -4, -8, 16, 32, 16, true)], rRearLeg: [cube(0, 0, -8, -4, -8, 16, 32, 16)],
    lRearLegTip: [cube(196, 0, -6, -2, 0, 12, 32, 12, true)], rRearLegTip: [cube(196, 0, -6, -2, 0, 12, 32, 12)],
    lRearFoot: [cube(112, 0, -9, 0, -20, 18, 6, 24, true)], rRearFoot: [cube(112, 0, -9, 0, -20, 18, 6, 24)],
  };

  /* ---------- геометрия коробок с UV-развёрткой как в ModelPart.Cube */
  function geometry(cubes) {
    const pos = [], uv = [], nrm = [], idx = [];
    for (const c of cubes) {
      let x0 = c.x, x1 = c.x + c.w;
      const y0 = c.y, y1 = c.y + c.h, z0 = c.z, z1 = c.z + c.d;
      if (c.mirror) [x0, x1] = [x1, x0];
      const V = [[x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0], [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]];
      const { u, v, w, h, d } = c;
      const f4 = u, f5 = u + d, f6 = u + d + w, f7 = u + d + w + w, f8 = u + d + w + d, f9 = u + d + w + d + w;
      const f10 = v, f11 = v + d, f12 = v + d + h;
      const faces = [
        [[5, 4, 0, 1], f5, f10, f6, f11, [0, -1, 0]],  // DOWN
        [[2, 3, 7, 6], f6, f11, f7, f10, [0, 1, 0]],   // UP
        [[0, 4, 7, 3], f4, f11, f5, f12, [-1, 0, 0]],  // WEST
        [[1, 0, 3, 2], f5, f11, f6, f12, [0, 0, -1]],  // NORTH
        [[5, 1, 2, 6], f6, f11, f8, f12, [1, 0, 0]],   // EAST
        [[4, 5, 6, 7], f8, f11, f9, f12, [0, 0, 1]],   // SOUTH
      ];
      for (const [vi, u1, v1, u2, v2, n] of faces) {
        const q = [[V[vi[0]], u2, v1], [V[vi[1]], u1, v1], [V[vi[2]], u1, v2], [V[vi[3]], u2, v2]];
        if (c.mirror) q.reverse();
        const nn = c.mirror ? [-n[0], n[1], n[2]] : n;
        const base = pos.length / 3;
        for (const [p, uu, vv] of q) {
          pos.push(p[0] / 16, p[1] / 16, p[2] / 16);
          uv.push(uu / TEX, 1 - vv / TEX);
          nrm.push(nn[0], nn[1], nn[2]);
        }
        idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
    g.setIndex(idx);
    return g;
  }

  /* ---------- освещение сущностей как в шейдере Minecraft (2 направленных света + 0.4 окружающего) */
  const VERT = `varying vec2 vUv; varying vec3 vN;
    void main(){ vUv = uv; vN = normalize(mat3(modelMatrix) * normal);
      gl_Position = projectionMatrix * viewMatrix * modelMatrix * vec4(position, 1.0); }`;
  const FRAG = `uniform sampler2D map; uniform vec3 L0; uniform vec3 L1; varying vec2 vUv; varying vec3 vN;
    void main(){ vec4 c = texture2D(map, vUv); if (c.a < 0.1) discard;
      float l = min(1.0, (max(0.0, dot(L0, vN)) + max(0.0, dot(L1, vN))) * 0.6 + 0.4);
      gl_FragColor = vec4(c.rgb * l, 1.0); }`;
  const EYES = `uniform sampler2D map; varying vec2 vUv; varying vec3 vN;
    void main(){ vec4 c = texture2D(map, vUv); if (c.a < 0.02) discard; gl_FragColor = vec4(c.rgb * c.a, 1.0); }`;

  function loadTex(url) {
    return new Promise((ok, fail) => new THREE.TextureLoader().load(url, t => {
      t.magFilter = THREE.NearestFilter; t.minFilter = THREE.NearestFilter; t.generateMipmaps = false;
      t.flipY = true; ok(t);
    }, undefined, fail));
  }

  async function create(canvas, textures, opts = {}) {
    const [skin, eyes] = await Promise.all([loadTex(textures['dragon.png']), loadTex(textures['dragon_eyes.png'])]);
    const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
    renderer.setPixelRatio(Math.min(2, devicePixelRatio || 1));
    renderer.setClearColor(0x000000, 0);
    const gl = renderer.getContext();
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(33, 1, 0.5, 200);
    const look = new THREE.Vector3(0, 2.8, 3);
    camera.position.set(-28, 5, -13);
    camera.lookAt(look);

    const L0 = new THREE.Vector3(0.2, 1, -0.7).normalize(), L1 = new THREE.Vector3(-0.2, 1, 0.7).normalize();
    const matSkin = new THREE.ShaderMaterial({ uniforms: { map: { value: skin }, L0: { value: L0 }, L1: { value: L1 } },
      vertexShader: VERT, fragmentShader: FRAG, side: THREE.DoubleSide });
    const matEyes = new THREE.ShaderMaterial({ uniforms: { map: { value: eyes } }, vertexShader: VERT, fragmentShader: EYES,
      side: THREE.DoubleSide, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, depthFunc: THREE.LessEqualDepth });

    const geo = Object.fromEntries(Object.entries(PARTS).map(([k, c]) => [k, geometry(c)]));
    const mk = (g, m = matSkin) => { const o = new THREE.Mesh(g, m); o.matrixAutoUpdate = false; o.frustumCulled = false; scene.add(o); return o; };
    const mesh = {};
    for (const k of Object.keys(PARTS)) if (k !== 'neck') mesh[k] = mk(geo[k]);
    mesh.eyes = mk(geo.head, matEyes);
    mesh.eyes.renderOrder = 2;
    const segs = Array.from({ length: 17 }, () => mk(geo.neck));  // 5 шея + 12 хвост

    /* ---------- положение как у Entity: история [yaw, y] на 64 тика */
    const hist = Array.from({ length: 64 }, () => [0, 0]);
    let ptr = -1, flap = 0, oflap = 0, tick = 0, acc = 0, last = performance.now();
    let yaw = 0, y = 0, mouseX = 0, mouseY = 0, stopped = false;
    const onMouse = e => {
      // при сворачивании/перетаскивании окна ширина бывает 0 — без проверки получался NaN и дракон пропадал навсегда
      if (innerWidth > 0 && innerHeight > 0) {
        mouseX = Math.max(-.5, Math.min(.5, e.clientX / innerWidth - .5)) || 0;
        mouseY = Math.max(-.5, Math.min(.5, e.clientY / innerHeight - .5)) || 0;
      }
    };
    addEventListener('mousemove', onMouse);
    const lat = (i, pt) => {
      pt = 1 - pt;
      const j = (ptr - i) & 63, k = (ptr - i - 1) & 63;
      const a = hist[j], b = hist[k];
      return [a[0] + wrap(b[0] - a[0]) * pt, a[1] + (b[1] - a[1]) * pt];
    };
    function doTick() {
      tick++;
      const t = tick / 20;
      const targetYaw = 28 * Math.sin(t * .37) + 12 * Math.sin(t * 1.1 + 1) - mouseX * 50;
      yaw += wrap(targetYaw - yaw) * .12;
      y = .9 * Math.sin(t * .55) + .35 * Math.sin(t * 1.7) - mouseY * 1.2;
      oflap = flap;
      const speed = .3, f = .2 / (speed * 10 + 1) * Math.pow(2, (y - (hist[ptr & 63] || [0, y])[1]) * 4);
      flap += Number.isFinite(f) ? f : .02;
      if (!Number.isFinite(yaw) || !Number.isFinite(y) || !Number.isFinite(flap)) {  // страховка от сломанных чисел
        yaw = 0; y = 0; flap = oflap = 0;
        for (const h of hist) { h[0] = 0; h[1] = 0; }
      }
      flap %= 1000; oflap = Math.min(oflap, flap);
      ptr = (ptr + 1) & 63;
      hist[ptr] = [yaw, y];
    }
    for (let i = 0; i < 64; i++) doTick();

    const rootMatrix = new THREE.Matrix4(), bodyMatrix = new THREE.Matrix4(), scratch = new THREE.Matrix4();
    const angles = new THREE.Euler(0, 0, 0, 'ZYX');
    const T = (x, y, z) => scratch.makeTranslation(x, y, z);
    const place = (o, parent, x, y, z, zr = 0, yr = 0, xr = 0) => {
      o.matrix.copy(parent).multiply(T(x / 16, y / 16, z / 16));
      if (zr || yr || xr) o.matrix.multiply(scratch.makeRotationFromEuler(angles.set(xr, yr, zr)));
      o.matrixWorldNeedsUpdate = true;
      return o.matrix;
    };

    function pose(pt) {
      const f = oflap + (flap - oflap) * pt;
      const jawX = (Math.sin(f * TAU) + 1) * .2;
      let f1 = Math.sin(f * TAU - 1) + 1;
      f1 = (f1 * f1 + f1 * 2) * .05;

      // EnderDragonRenderer.render
      const yaw7 = lat(7, pt)[0], pitch = lat(5, pt)[1] - lat(10, pt)[1];
      const M = rootMatrix.makeTranslation(0, lat(0, pt)[1], 0)
        .multiply(scratch.makeRotationY((-yaw7 + (opts.baseYaw || 0)) * R))
        .multiply(scratch.makeRotationX(pitch * 10 * R))
        .multiply(T(0, 0, 1))
        .multiply(scratch.makeScale(-1, -1, 1))
        .multiply(T(0, -1.501, 0))
        // EnderDragonModel.renderToBuffer
        .multiply(T(0, f1 - 2, -3))
        .multiply(scratch.makeRotationX(f1 * 2 * R));

      const a6 = lat(6, pt), l5 = lat(5, pt)[0], l10 = lat(10, pt)[0];
      const f6 = wrap(l5 - l10), f7 = wrap(l5 + f6 / 2), f8 = f * TAU;
      let x = 0, yy = 20, z = -12;
      for (let i = 0; i < 5; i++) {
        const b = lat(5 - i, pt);
        const ny = wrap(b[0] - a6[0]) * R * 1.5;
        const nx = Math.cos(i * .45 + f8) * .15 + (b[1] - a6[1]) * R * 1.5 * 5;
        const nz = -wrap(b[0] - f7) * R * 1.5;
        place(segs[i], M, x, yy, z, nz, ny, nx);
        yy += Math.sin(nx) * 10; z -= Math.cos(ny) * Math.cos(nx) * 10; x -= Math.sin(ny) * Math.cos(nx) * 10;
      }
      const h = lat(0, pt);
      const Mh = place(mesh.head, M, x, yy, z, -wrap(h[0] - f7) * R, wrap(h[0] - a6[0]) * R, 0);
      mesh.eyes.matrix.copy(Mh); mesh.eyes.matrixWorldNeedsUpdate = true;
      place(mesh.jaw, Mh, 0, 4, -8, 0, 0, jawX);

      const M2 = bodyMatrix.copy(M).multiply(T(0, 1, 0))
        .multiply(scratch.makeRotationZ(-f6 * 1.5 * R)).multiply(T(0, -1, 0));
      place(mesh.body, M2, 0, 4, 8);
      const f10 = f * TAU;
      const wx = .125 - Math.cos(f10) * .2, wy = -.25, wz = -(Math.sin(f10) + .125) * .8, tz = (Math.sin(f10 + 2) + .5) * .75;
      place(mesh.lWingTip, place(mesh.lWing, M2, 12, 5, 2, wz, wy, wx), 56, 0, 0, tz, 0, 0);
      place(mesh.rWingTip, place(mesh.rWing, M2, -12, 5, 2, -wz, -wy, wx), -56, 0, 0, -tz, 0, 0);
      for (const [s, p] of [[1, 'l'], [-1, 'r']]) {
        const fl = place(mesh[p + 'FrontLeg'], M2, 12 * s, 20, 2, 0, 0, 1.3 + f1 * .1);
        place(mesh[p + 'FrontFoot'], place(mesh[p + 'FrontLegTip'], fl, 0, 20, -1, 0, 0, -.5 - f1 * .1), 0, 23, 0, 0, 0, .75 + f1 * .1);
        const rl = place(mesh[p + 'RearLeg'], M2, 16 * s, 16, 42, 0, 0, 1 + f1 * .1);
        place(mesh[p + 'RearFoot'], place(mesh[p + 'RearLegTip'], rl, 0, 32, -4, 0, 0, .5 + f1 * .1), 0, 31, 4, 0, 0, .75 + f1 * .1);
      }

      let f11 = 0; x = 0; yy = 10; z = 60;
      const a11 = lat(11, pt);
      for (let k = 0; k < 12; k++) {
        const b = lat(12 + k, pt);
        f11 += Math.sin(k * .45 + f8) * .05;
        const ny = (wrap(b[0] - a11[0]) * 1.5 + 180) * R;
        const nx = f11 + (b[1] - a11[1]) * R * 1.5 * 5;
        const nz = wrap(b[0] - f7) * R * 1.5;
        place(segs[5 + k], M, x, yy, z, nz, ny, nx);
        yy += Math.sin(nx) * 10; z -= Math.cos(ny) * Math.cos(nx) * 10; x -= Math.sin(ny) * Math.cos(nx) * 10;
      }
    }

    let dpr = 0;
    function resize() {
      const w = canvas.clientWidth, h = canvas.clientHeight;
      if (!w || !h) return;
      const d = Math.min(2, devicePixelRatio || 1);
      if (d !== dpr) { dpr = d; renderer.setPixelRatio(d); }  // окно перенесли на монитор с другим масштабом
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
    }
    const ro = new ResizeObserver(resize);
    ro.observe(canvas);
    resize();

    // Windows может отобрать у страницы видеоконтекст (сворачивание, перенос окна, смена видеорежима)
    function fail(reason) {
      if (stopped) return;
      stop();
      if (opts.onLost) opts.onLost(reason);
    }
    const onContextLost = e => { e.preventDefault(); fail('context lost'); };
    canvas.addEventListener('webglcontextlost', onContextLost);

    let raf = 0;
    function stop() {
      if (stopped) return;
      stopped = true;
      cancelAnimationFrame(raf);
      ro.disconnect();
      removeEventListener('mousemove', onMouse);
      canvas.removeEventListener('webglcontextlost', onContextLost);
      for (const geometry of Object.values(geo)) geometry.dispose();
      matSkin.dispose();
      matEyes.dispose();
      skin.dispose();
      eyes.dispose();
      try {
        renderer.dispose();
        if (!gl.isContextLost()) renderer.forceContextLoss();
      } catch { /* контекст уже потерян */ }
    }

    const self = { lastFrame: performance.now(), stopped: () => stopped };
    let lastPausedDraw = 0;
    (function frame(now) {
      if (stopped) return;
      raf = requestAnimationFrame(frame);
      self.lastFrame = performance.now();  // «пульс» для сторожа в app.js
      if (opts.paused && opts.paused()) {
        last = now;
        // на паузе дракон стоит, но раз в секунду перерисовываем тот же кадр: после сворачивания окна
        // Windows может выбросить нарисованную картинку, и без этого дракон «исчезал»
        if (now - lastPausedDraw < 1000 || gl.isContextLost()) return;
        lastPausedDraw = now;
        try { renderer.render(scene, camera); } catch (e) { fail(e); }
        return;
      }
      if (gl.isContextLost()) return fail('context lost (silent)');
      // One pose per WebView frame, independent of the 20 Hz simulation clock.
      const dt = Math.max(0, Math.min(250, now - last)); last = now;
      if (dpr !== Math.min(2, devicePixelRatio || 1)) resize();
      acc += dt;
      while (acc >= 50) { doTick(); acc -= 50; }
      try {
        pose(acc / 50);
        renderer.render(scene, camera);
      } catch (e) { fail(e); }
    })(performance.now());
    return Object.assign(self, { renderer, camera, look, stop, setView(px, py, pz, lx, ly, lz, fov) {
      camera.position.set(px, py, pz); look.set(lx, ly, lz); camera.fov = fov || camera.fov;
      camera.updateProjectionMatrix(); camera.lookAt(look);
    } });
  }

  return { create };
})();
