import {
  ACESFilmicToneMapping,
  CanvasTexture,
  Color,
  DirectionalLight,
  EquirectangularReflectionMapping,
  Fog,
  HemisphereLight,
  PCFSoftShadowMap,
  PMREMGenerator,
  PerspectiveCamera,
  Scene,
  SRGBColorSpace,
  Vector3,
  WebGLRenderer,
} from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';

/**
 * Everything the world is looked at through.
 *
 * Two deliberate choices here. The sky is a generated gradient used both as
 * background *and* as the environment map, so metal and glass have something
 * real to reflect — without it every material collapses into flat plastic no
 * matter how good its physical parameters are. And the sun is a single tight
 * shadow-casting light: contact shadows are what tell you a block is resting
 * on the floor rather than hovering above it, which in a physics sandbox is
 * information, not decoration.
 */
export class Viewport {
  readonly renderer: WebGLRenderer;
  readonly scene = new Scene();
  readonly camera: PerspectiveCamera;
  readonly controls: OrbitControls;
  readonly sun: DirectionalLight;

  /** Additive camera shake, driven by events like earthquakes and blasts. */
  private shake = 0;
  private shakeSeed = Math.random() * 100;

  private readonly move = new Vector3();
  private readonly keys = new Set<string>();
  /** Metres per second of free-flight movement. */
  flySpeed = 14;

  constructor(readonly canvas: HTMLCanvasElement) {
    this.renderer = new WebGLRenderer({
      canvas,
      antialias: true,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    this.renderer.outputColorSpace = SRGBColorSpace;
    this.renderer.toneMapping = ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.14;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = PCFSoftShadowMap;

    this.camera = new PerspectiveCamera(55, 1, 0.1, 2000);
    this.camera.position.set(18, 12, 22);

    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.target.set(0, 2, 0);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.09;
    this.controls.maxPolarAngle = Math.PI * 0.495;
    this.controls.minDistance = 1.5;
    this.controls.maxDistance = 300;
    // The left button belongs to the tools. Orbiting moves to the right
    // button, panning to the middle — the convention every 3D editor uses.
    this.controls.mouseButtons = { LEFT: null, MIDDLE: 2, RIGHT: 0 };

    this.buildEnvironment();

    this.sun = new DirectionalLight(0xfff2e0, 2.6);
    this.sun.position.set(38, 52, 20);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    this.sun.shadow.camera.near = 1;
    this.sun.shadow.camera.far = 220;
    const extent = 60;
    this.sun.shadow.camera.left = -extent;
    this.sun.shadow.camera.right = extent;
    this.sun.shadow.camera.top = extent;
    this.sun.shadow.camera.bottom = -extent;
    this.sun.shadow.bias = -0.0006;
    this.sun.shadow.normalBias = 0.022;
    this.scene.add(this.sun, this.sun.target);

        // Sky and bounced ground light. Without a generous fill, everything not
    // facing the sun goes to near black and the shape of a collapsing building
    // becomes unreadable exactly when it matters most.
    this.scene.add(new HemisphereLight(0xc6dcf5, 0x7a6d5c, 1.15));

    addEventListener('keydown', this.onKeyDown);
    addEventListener('keyup', this.onKeyUp);
    addEventListener('blur', () => this.keys.clear());
  }

  private buildEnvironment(): void {
    const texture = new CanvasTexture(gradientSky());
    texture.mapping = EquirectangularReflectionMapping;
    texture.colorSpace = SRGBColorSpace;
    this.scene.background = texture;

    const pmrem = new PMREMGenerator(this.renderer);
    this.scene.environment = pmrem.fromEquirectangular(texture).texture;
    this.scene.environmentIntensity = 0.85;
    pmrem.dispose();

    this.scene.fog = new Fog(new Color(0x8fa4b8).getHex(), 120, 620);
  }

  private readonly onKeyDown = (event: KeyboardEvent): void => {
    if (event.target instanceof HTMLInputElement) return;
    this.keys.add(event.code);
  };

  private readonly onKeyUp = (event: KeyboardEvent): void => {
    this.keys.delete(event.code);
  };

  addShake(amount: number): void {
    this.shake = Math.min(1.6, this.shake + amount);
  }

  resize(): void {
    const width = this.canvas.clientWidth;
    const height = this.canvas.clientHeight;
    if (width === 0 || height === 0) return;
    this.renderer.setSize(width, height, false);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
  }

  /**
   * Free flight layered on top of orbiting: WASD translates the orbit target
   * and the camera together, so you can fly through a scene and still orbit
   * whatever you land in front of.
   */
  private fly(dt: number): void {
    this.move.set(0, 0, 0);
    const forward = new Vector3();
    this.camera.getWorldDirection(forward);
    const right = new Vector3().crossVectors(forward, UP).normalize();

    if (this.keys.has('KeyW')) this.move.add(forward);
    if (this.keys.has('KeyS')) this.move.sub(forward);
    if (this.keys.has('KeyD')) this.move.add(right);
    if (this.keys.has('KeyA')) this.move.sub(right);
    if (this.keys.has('KeyE')) this.move.add(UP);
    if (this.keys.has('KeyQ')) this.move.sub(UP);

    if (this.move.lengthSq() === 0) return;
    const boost = this.keys.has('ShiftLeft') || this.keys.has('ShiftRight') ? 3.4 : 1;
    this.move.normalize().multiplyScalar(this.flySpeed * boost * dt);
    this.camera.position.add(this.move);
    this.controls.target.add(this.move);
  }

  update(dt: number): void {
    this.fly(dt);
    this.controls.update();

    if (this.shake > 0.001) {
      const t = performance.now() * 0.001 + this.shakeSeed;
      const amount = this.shake * 0.16;
      this.camera.position.x += Math.sin(t * 37) * amount;
      this.camera.position.y += Math.sin(t * 29.3 + 1.7) * amount;
      this.camera.position.z += Math.sin(t * 41.7 + 3.1) * amount;
      this.shake *= Math.pow(0.14, dt);
    }

    // Keep the shadow frustum around the camera instead of the origin, so a
    // scene built far from the centre is still lit correctly.
    const focus = this.controls.target;
    this.sun.target.position.copy(focus);
    this.sun.position.set(focus.x + 38, focus.y + 52, focus.z + 20);
  }

  render(): void {
    this.renderer.render(this.scene, this.camera);
  }
}

const UP = new Vector3(0, 1, 0);

/**
 * A vertical sky gradient: cool zenith, pale warm horizon, darker ground half.
 * Cheap, and it gives reflective materials somewhere to get their highlights.
 */
function gradientSky(): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = 8;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;
  const gradient = ctx.createLinearGradient(0, 0, 0, 256);
  gradient.addColorStop(0.0, '#2e4a6b');
  gradient.addColorStop(0.35, '#7ea3c4');
  gradient.addColorStop(0.5, '#d8dfe4');
  gradient.addColorStop(0.52, '#a5a49d');
  gradient.addColorStop(1.0, '#3a3833');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, 8, 256);
  return canvas;
}
