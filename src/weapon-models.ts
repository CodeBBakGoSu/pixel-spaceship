import { Mesh, type BufferGeometry } from 'three';
import type { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

export type WeaponModelId = 'twin-shroud' | 'aurora-rotary' | 'wing-pod' | 'aegis-halo'
  | 'seeker-missile' | 'swarm-rack' | 'prism-lance' | 'flak-shell' | 'ion-emitter'
  | 'orbit-drone' | 'phoenix-rising' | 'bomb' | 'storm-crown';

export class WeaponModels {
  private readonly geometries = new Map<WeaponModelId, BufferGeometry | undefined>();
  private loader?: Promise<GLTFLoader>;

  get(id: WeaponModelId): BufferGeometry | undefined {
    if (!this.geometries.has(id)) {
      // An empty entry covers loading and failure, so a missing file is requested only once.
      this.geometries.set(id, undefined);
      this.loader ??= import('three/addons/loaders/GLTFLoader.js').then(({ GLTFLoader }) => new GLTFLoader());
      void this.loader.then(loader => loader.loadAsync(`${import.meta.env.BASE_URL}models/weapons/${id}.glb`))
        .then(({ scene }) => {
          // Packaged weapon GLBs contain one centered, unlit, vertex-colored mesh.
          const mesh = scene.children[0];
          if (scene.children.length !== 1 || !(mesh instanceof Mesh)) return;
          const geometry = mesh.geometry as BufferGeometry;
          const position = geometry.getAttribute('position');
          if (!position?.count || geometry.getAttribute('color')?.count !== position.count || !geometry.index?.count) return;
          if (id === 'phoenix-rising' && geometry.morphAttributes.position?.length !== 2) return;
          this.geometries.set(id, geometry);
        })
        .catch(() => { /* Keep rendering the primitive. */ });
    }
    return this.geometries.get(id);
  }
}
