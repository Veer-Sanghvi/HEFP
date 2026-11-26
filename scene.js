// HEFP 3D scene loader. The engine, manifold, shaders and three.js itself live
// in scene-3d.js and only load once the viewer card is near the viewport, so
// the 1D solver, charts and first paint never wait on them. Until the module is
// up, setTemps and setEngineRunning are queued and replayed, so app.js can call
// them from its very first render exactly as before.
export function createManifoldScene(host) {
  let api = null, pendingTemps = null, pendingRunning = true, booting = false;
  const proxy = {
    setTemps(v) { if (api) api.setTemps(v); else pendingTemps = v; },
    setEngineRunning(v) { if (api) api.setEngineRunning(v); else pendingRunning = v; },
    get scene() { return api; },
  };
  const boot = () => {
    if (booting) return;
    booting = true;
    import("./scene-3d.js").then((m) => {
      api = m.buildScene(host);
      if (pendingTemps) api.setTemps(pendingTemps);
      api.setEngineRunning(pendingRunning);
    }).catch((err) => { host.dataset.scene = "failed"; console.error("HEFP: 3D scene failed to load", err); });
  };
  const io = new IntersectionObserver(([e]) => { if (e.isIntersecting) { io.disconnect(); boot(); } }, { rootMargin: "320px 0px" });
  io.observe(host);
  return proxy;
}
