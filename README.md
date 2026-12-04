# SENTINEL

SENTINEL is a full-screen Three.js exhibit that turns a humanoid robot into a movable field of 150,000 surface particles. Brush across the centered specimen to carry its particles in the direction of the stroke. The unobstructed stage fills the viewport and the settings drawer opens from the top-right icon.

## Run locally

Use Node.js 20.19+ on the Node 20 line, or Node.js 22.12+ on newer supported LTS lines.

```sh
npm ci
npm run dev
```

Open the URL printed by Vite. Run the production build with the following commands.

```sh
npm run build
npm run preview
```

The production output is in `dist/` and can be served by a static HTTP host. The default GLB ships with the build. File picker and drag-and-drop uploads are processed in the browser.

## Controls

| Input | Behavior |
| --- | --- |
| Move the pointer over the surface | Brush particles along the surface. Faster sweeps drive longer trails, and stopping the pointer lets them settle. |
| Mouse click or **Disperse** | Send a full-body impulse through the field. Reconstruction starts automatically. |
| Mouse drag or scroll | Orbit or zoom. A mouse drag suppresses the click impulse and hover force. |
| Touch and move one finger | Disturb the surface. Lift the finger to reconstruct. |
| Two fingers | Orbit and pinch to zoom. |
| **Body** and **Head** | Switch between the full model and the upper section. |
| **Reset** | Return every particle and the camera to the default body framing. Control values are preserved. |
| **Load GLB** or drop a GLB | Replace the specimen with a binary glTF file. |
| Settings icon | Open the simulation drawer. Close it with Escape, the close button, or a click outside the drawer. |
| Fullscreen icon | Enter or exit browser fullscreen when supported. |

The drawer contains these controls.

- **Particles** adjusts count from 25,000 to 300,000, point size, base tint, and disturbed color. The count rebuilds the field when the slider is released.
- **Physics** adjusts radius, repulsion, directional force, turbulence, reconstruction speed, and damping.
- **Rendering** adjusts bloom, light intensity, ambient dust, and quality. Auto adapts to sustained load. High, Balanced, and Low set fixed pixel and bloom-buffer scales.
- **Camera** adjusts rotation, rotation speed, and view. Reset camera restores the current view without disturbing the particles.
- **Simulation** shows the active model, particle count, measured FPS, state, and renderer. It also accepts local GLB uploads.

## Architecture

| File | Responsibility |
| --- | --- |
| `src/main.js` | Scene lifecycle, camera, frame loop, post-processing, model replacement, and resolution adaptation |
| `src/model.js` | GLTFLoader, world-space mesh baking, normalization, triangle indexing, UV sampling, and disposal |
| `src/sentinel.js` | Surface color grading and geometry for the stock model’s visor and panel inlays |
| `src/pointer.js` | Pointer sample queue, swept surface raycasts, world-space brush velocity, and gesture arbitration |
| `src/particles.js` | Ping-pong GPU targets, reduced CPU implementation, and point buffers |
| `src/shaders/` | GLSL compute and point-rendering shaders |
| `src/environment.js` | Pedestal, studio lighting, scanning rings, soft floor sheen, contact shadow, and dust |
| `src/ui.js` and `src/style.css` | Controls, telemetry, loading, upload feedback, and responsive layout |

### From triangles to particles

The loader bakes the GLB’s current pose and world transforms, expands mesh instances, and flips winding for mirrored transforms. A shared bounding box scales the longest dimension to 3.62 scene units and sets the base of the geometry just above the pedestal. Sampling spans every indexed triangle across the loaded meshes and their material groups.

Each triangle contributes its area to a cumulative distribution. For every point, a random draw locates a triangle by binary search and the square-root barycentric method distributes it uniformly on that face. The same barycentric weights interpolate normals, vertex colors, and UVs for base-color texture lookup. Seeded randomness keeps sampling reproducible. The stock model’s small inlays receive extra sampling weight so lines and visor details stay legible without rendering solid accessory meshes.

### Simulation and rendering

The raycaster tests the baked triangles along queued pointer-event paths. The input timestamps determine the brush speed. The camera?s right and up vectors map screen-space motion to world-space velocity at the hit depth, so direction follows the gesture through orbit and zoom. The stroke between adjacent hits acts as a swept capsule with a tighter depth falloff. The draw loop supplies up to eight segments per frame, each with a contact normal, velocity, and duration. The shader recruits particles near the stroke and lets released grains carry momentum on their own. Real input movement supplies the force, so a stationary cursor can remain over an orbiting model during reconstruction.

The previous brush applied its largest force away from the nearest point on the stroke. A stationary cursor kept renewing that radial push. The current brush primarily accelerates particles along the gesture and transfers a fraction of its velocity to them. Weak outward forces separate the grains from the surface and stable per-particle variation gives the wake different speeds and damping. Three transverse waves model a divergence-free airflow that bends the wake. Recent motion and displacement control the transition to a brighter silver-cyan tint.

Every particle has a fixed home position. Its acceleration includes a spring proportional to the displacement back toward home. Semi-implicit Euler steps update velocity before position, and exponential damping removes velocity over time. An explosion applies an outward impulse and temporarily relaxes the spring and damping. As the disturbance fades, the spring restores the silhouette. A near-rest threshold removes subpixel numerical residue, and a conservative idle timeout restores exact home coordinates and stops unnecessary simulation passes.

One full-screen triangle computes the next positions and velocities on the GPU. A WebGL2 framebuffer with two floating-point attachments writes both in one pass. The two framebuffers alternate between read and write roles, so no image is sampled while being written. The vertex shader reads particle positions directly from the active texture. Ordinary frames keep particle state on the GPU and submit the entire sculpture as one Three.js points draw.

The particle shader uses texture-derived normals and material values for diffuse overhead lighting, roughness-controlled specular highlights, grazing Fresnel rims, occlusion, and selective emissive lines. Sprites have perspective-correct sizes, circular falloff, and depth testing. The EffectComposer applies restrained UnrealBloomPass highlights and an OutputPass for tone mapping and color conversion.

### Performance and compatibility

The exhibit starts at 150,000 points on typical desktops and 90,000 on hardware that reports low memory or core counts. Auto quality reduces the render pixel ratio under sustained load. Bloom runs in smaller internal buffers. The compute shader returns early for untouched particles, and the GPU stops stepping once the field settles. Coalesced pointer events feed a bounded set of surface probes. The particle slider lets you tune load for the device and display.

WebGL2 is required. A framebuffer capability check selects a 25,000-particle typed-array simulation if floating-point color attachments are unavailable. Particle count and bloom controls are disabled in that mode. A browser without WebGL2 receives a startup message. Reduced-motion preferences disable automatic rotation by default and shorten camera and interface transitions.

Use self-contained `.glb` files with triangle meshes and embedded assets. Static geometry, the initial posed surface of skinned or morph meshes, multiple materials, and Meshopt geometry are supported. GLB animation playback, Draco-compressed meshes, and KTX2 textures require additional loaders or decoders. For arbitrary models, Head mode frames the upper part of the bounds.

## Troubleshooting

- If the default specimen fails to load, serve the project with Vite or another HTTP server and check that the GLB is under `public/models/` or `dist/models/` in the build.
- If startup reports that WebGL2 is unavailable, enable hardware acceleration in your browser and restart it. The engine readout indicates whether the exhibit selected GPU or CPU simulation.
- If motion feels slow, lower particle count and bloom. High device pixel ratios and large particles increase fragment work, and high point counts increase both raster and compute cost.
- If an import fails, export a self-contained GLB with ordinary triangle meshes and embedded PNG or JPEG textures. A failed import preserves the currently displayed model.

## Credits and licensing

The repository’s [MIT license](LICENSE) credits Akshit Jindal. The default model is the supplied `humanoid-robot.glb`, containing 13,619 vertices, 19,100 triangles, and three embedded textures. Its glTF metadata names the export tool (`pygltflib@v1.16.5`) and provides no author, copyright, or asset license. The asset’s author and redistribution rights remain unverified.

The supplied `reference.mp4` was used to study localized plumes, reconstruction, and the circular display platform. The brief also cites [Cyberpunk Zoi Robot](https://sketchfab.com/3d-models/cyberpunk-zoi-robot-ade8b79dc6c34a98a6f4910468edcfda) as visual inspiration. The exhibit renders the supplied humanoid and procedural inlays.
