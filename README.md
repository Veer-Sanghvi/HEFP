<p align="center"><img src="assets/readme/banner.png" alt="HEFP: a cast-iron 4-into-1 exhaust manifold rendered from the live model, with a Section A-A detail of the runner wall and its thermal-barrier coating" width="100%"></p>

# HEFP: Hot Engines and Fire Prevention

[![Playwright tests](https://github.com/Veer-Sanghvi/HEFP/actions/workflows/tests.yml/badge.svg)](https://github.com/Veer-Sanghvi/HEFP/actions/workflows/tests.yml)
[![Live demo](https://img.shields.io/badge/live_demo-veer--sanghvi.github.io%2FHEFP-C6F432?labelColor=0B0B0C)](https://veer-sanghvi.github.io/HEFP/)
[![Paper](https://img.shields.io/badge/paper-accepted%2C_ASTFE_TFEC_2027-C6F432?labelColor=0B0B0C)](TFEC-2027-66635_HEFP.pdf)

A hot exhaust manifold does not need a spark to start a fire. Oil or fuel that lands on it ignites on contact once the wall is past the autoignition temperature. HEFP is a live thermal model of that wall, running in the browser, that answers one question for a running engine and for the minutes after shutdown: whether the surface sits inside the danger band, and for how long.

**[Live demo](https://veer-sanghvi.github.io/HEFP/)**, no install, every number computed in the page.

## What the model does

The solver follows the heat path out of the engine in one dimension: gas-side convection into the runner, conduction through an optional thermal-barrier coating (TBC) and the cast-iron wall, then convection and radiation off the outer surface to underhood air. The page covers three things.

1. **Steady-state surface temperature** while the engine runs, bare wall against a coated one. At the paper's defaults the bare wall settles at 484.1 °C and the coated wall at 477.5 °C, both above the 311 to 450 °C autoignition band used in the study.
2. **Post-shutdown heat soak**: a fourth-order Runge-Kutta integration of the full radiative cooling curve, checked against a linearized analytical shortcut, with the time to drop out of the band read off live.
3. **Sensitivity, uncertainty and numerical accuracy**: a Monte Carlo sweep on coating tolerance and a grid-convergence study that confirms the RK4 solver converges at the order it should.

Move a slider and the solver re-converges at once. The 3D viewer is driven by the same numbers: the runner wall reads the solved surface temperature, the port glow follows it, and Section A-A shows the wall at true thickness with the coating drawn ten times thicker so it is visible. Heat shielding is shown for context only; it is not modeled in this study.

## Paper

Accepted, ASTFE 12th Thermal and Fluids Engineering Conference (TFEC 2027), article TFEC-2027-66635, to be presented at Southern Methodist University, Dallas, TX, March 14-17, 2027.

Co-authored with Shuaib Ibraheem, Jack McGonagle, and Syed Irtiza Ali Shah at Wentworth Institute of Technology.

Final manuscript: [`TFEC-2027-66635_HEFP.pdf`](TFEC-2027-66635_HEFP.pdf). Earlier submission: [`HEFP.pdf`](HEFP.pdf).

## Run it locally

The page uses ES module import maps and loads a vendored three.js, so it has to be served rather than opened as a file.

```sh
python3 -m http.server
# then open http://localhost:8000/
```

## Tests

Thirteen Playwright tests cover the solver defaults, the live sliders, the soak integrator and the 3D scene (labels, bare/TBC toggle, exploded view). They run on every push through [`.github/workflows/tests.yml`](.github/workflows/tests.yml).

```sh
npm install
npx playwright install --with-deps chromium
npm test
```

## Repo structure

```
index.html                    Page markup and styling
thermal.js                    Client-side solver (steady state, RK4 soak, convergence sweep, Monte Carlo)
scene.js / scene-3d.js        Lazy-loaded 3D viewer: procedural engine and manifold driven by the model
app.js                        UI wiring and charts
thermal_model.py              Python reference implementation of the same equations
simscape_thermal_model/       Simulink/Simscape cross-check model and scripts
vendor/three/                 three.js 0.160.0, pinned and hash-verified (see VENDOR-NOTE.md)
assets/readme/                README banner and the scene that renders it
tests/hefp.spec.js            Playwright tests
TFEC-2027-66635_HEFP.pdf      Final conference paper
```

## Related research

- The JavaScript solver in [`thermal.js`](thermal.js) is a line-for-line reimplementation of [`thermal_model.py`](thermal_model.py); the tests pin the two to the paper's figures.
- [`simscape_thermal_model/`](simscape_thermal_model/) is an independent Simulink/Simscape build of the same heat path, used as a physical cross-check of the 1D results.
- The banner above is rendered headless from the live scene by [`assets/readme/scene/render.js`](assets/readme/scene/render.js); regenerate it with `node assets/readme/scene/render.js` after `npm install`.

## Cite

```bibtex
@inproceedings{sanghvi2027hefp,
  title     = {Hot Engines and Fire Prevention},
  author    = {Sanghvi, Veer and Ibraheem, Shuaib and McGonagle, Jack and Shah, Syed Irtiza Ali},
  booktitle = {Proceedings of the 12th Thermal and Fluids Engineering Conference (TFEC 2027)},
  publisher = {ASTFE},
  address   = {Dallas, TX},
  year      = {2027},
  note      = {Article TFEC-2027-66635}
}
```

## Contact

Veer Sanghvi · [veer-sanghvi.github.io](https://veer-sanghvi.github.io/)
