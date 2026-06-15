/* @license
 * Copyright 2025 Google LLC. All Rights Reserved.
 * Licensed under the Apache License, Version 2.0 (the 'License');
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an 'AS IS' BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

import {AmbientLight, Color, DirectionalLight, HemisphereLight, Light, Mesh, Object3D, PCFShadowMap, PointLight, SpotLight} from 'three';

import ModelViewerElementBase, {$needsRender, $renderer, $scene} from '../model-viewer-base.js';
import {Constructor} from '../utilities.js';

export type ExtraLightType =
    'point'|'directional'|'spot'|'ambient'|'hemisphere';

/**
 * Configuration for an extra light. Mirrors the shape used by A-Frame's light
 * component so existing scene definitions can be reused:
 *
 * {
 *   "light": "intensity: 10; type: point; castShadow: true; decay: 2; \
 *             color: #ffffff",
 *   "visible": "false",
 *   "position": "0 1.95 0.2"
 * }
 *
 * `light`, `position` and `rotation` accept either the A-Frame style string
 * form or already-parsed values.
 */
export interface ExtraLightConfig {
  light?: string|{[key: string]: unknown};
  position?: string|[number, number, number];
  rotation?: string|[number, number, number];
  visible?: string|boolean;
}

const $extraLights = Symbol('extraLights');
const $applyReceiveShadow = Symbol('applyReceiveShadow');

export declare interface ExtraLightsInterface {
  /**
   * Creates an additional Three.js light from the given config, adds it to the
   * scene (in model space, so it tracks the model) and returns it. Call this
   * once the model has loaded (e.g. on the `load` event) so that shadow
   * receiving can be applied to the model meshes.
   */
  addLight(config: ExtraLightConfig): Light;
  /** Removes a previously added light from the scene. */
  removeLight(light: Light): void;
  /** Sets the visibility of a light and re-renders. */
  setLightVisible(light: Light, visible: boolean): void;
  /** Toggles the visibility of a light and re-renders. Returns the new state. */
  toggleLight(light: Light): boolean;
  /** All lights added through addLight(). */
  readonly extraLights: ReadonlyArray<Light>;
}

const parseBoolean = (value: unknown): boolean => {
  if (typeof value === 'boolean') {
    return value;
  }
  return String(value).trim().toLowerCase() === 'true';
};

const parseVector =
    (value: string|[number, number, number]|undefined):
        [number, number, number]|null => {
          if (value == null) {
            return null;
          }
          const parts = Array.isArray(value) ?
              value :
              value.trim().split(/\s+/).map(Number);
          if (parts.length !== 3 || parts.some((n) => Number.isNaN(n))) {
            return null;
          }
          return [parts[0], parts[1], parts[2]];
        };

/**
 * Parses an A-Frame style `key: value; key: value` string into a plain object.
 */
const parseStyleMap = (value: string): {[key: string]: string} => {
  const map: {[key: string]: string} = {};
  for (const declaration of value.split(';')) {
    const colon = declaration.indexOf(':');
    if (colon === -1) {
      continue;
    }
    const key = declaration.slice(0, colon).trim();
    const val = declaration.slice(colon + 1).trim();
    if (key) {
      map[key] = val;
    }
  }
  return map;
};

const createLightFromMap = (map: {[key: string]: unknown}): Light => {
  const type = ((map.type as string) ?? 'point').toLowerCase() as ExtraLightType;
  const intensity = map.intensity != null ? Number(map.intensity) : 1;
  // Color.set() converts an sRGB hex string to the renderer's working
  // (linear-sRGB) color space, matching how authored colors are interpreted.
  const color = new Color((map.color as string) ?? '#ffffff');

  let light: Light;
  switch (type) {
    case 'directional': {
      light = new DirectionalLight(color, intensity);
      break;
    }
    case 'spot': {
      const spot = new SpotLight(color, intensity);
      if (map.distance != null)
        spot.distance = Number(map.distance);
      if (map.decay != null)
        spot.decay = Number(map.decay);
      if (map.angle != null)
        spot.angle = Number(map.angle);
      if (map.penumbra != null)
        spot.penumbra = Number(map.penumbra);
      light = spot;
      break;
    }
    case 'ambient': {
      light = new AmbientLight(color, intensity);
      break;
    }
    case 'hemisphere': {
      const ground = new Color((map.groundColor as string) ?? '#ffffff');
      light = new HemisphereLight(color, ground, intensity);
      break;
    }
    case 'point':
    default: {
      const point = new PointLight(color, intensity);
      if (map.distance != null)
        point.distance = Number(map.distance);
      if (map.decay != null)
        point.decay = Number(map.decay);
      light = point;
      break;
    }
  }

  // Only DirectionalLight, SpotLight and PointLight support shadow casting.
  const shadowLight = light as PointLight;
  if (parseBoolean(map.castShadow) && shadowLight.shadow != null) {
    shadowLight.castShadow = true;
    if (map.shadowBias != null)
      shadowLight.shadow.bias = Number(map.shadowBias);
    if (map.shadowRadius != null)
      shadowLight.shadow.radius = Number(map.shadowRadius);
    if (map.shadowMapSize != null) {
      const size = Number(map.shadowMapSize);
      shadowLight.shadow.mapSize.set(size, size);
    }
  }

  return light;
};

export const ExtraLightsMixin = <T extends Constructor<ModelViewerElementBase>>(
    ModelViewerElement: T): Constructor<ExtraLightsInterface>&T => {
  class ExtraLightsModelViewerElement extends ModelViewerElement {
    private[$extraLights]: Light[] = [];

    get extraLights(): ReadonlyArray<Light> {
      return this[$extraLights];
    }

    addLight(config: ExtraLightConfig): Light {
      const map = typeof config.light === 'string' ?
          parseStyleMap(config.light) :
          (config.light ?? {});

      const light = createLightFromMap(map);

      const position = parseVector(config.position);
      if (position != null) {
        light.position.set(position[0], position[1], position[2]);
      }

      const rotation = parseVector(config.rotation);
      if (rotation != null) {
        light.rotation.set(rotation[0], rotation[1], rotation[2]);
      }

      if (config.visible != null) {
        light.visible = parseBoolean(config.visible);
      }

      const scene = this[$scene];
      // Add the light in model space so it tracks the model's position.
      scene.target.add(light);
      // A SpotLight/DirectionalLight needs its target in the scene graph too.
      if (light instanceof DirectionalLight || light instanceof SpotLight) {
        scene.target.add(light.target);
      }

      if ((light as any).castShadow === true) {
        const {threeRenderer} = this[$renderer];
        threeRenderer.shadowMap.enabled = true;
        threeRenderer.shadowMap.type = PCFShadowMap;
        this[$applyReceiveShadow]();
      }

      this[$extraLights].push(light);
      this[$needsRender]();
      return light;
    }

    removeLight(light: Light): void {
      const index = this[$extraLights].indexOf(light);
      if (index === -1) {
        return;
      }
      this[$extraLights].splice(index, 1);
      if ((light instanceof DirectionalLight || light instanceof SpotLight) &&
          light.target.parent != null) {
        light.target.parent.remove(light.target);
      }
      if (light.parent != null) {
        light.parent.remove(light);
      }
      light.dispose?.();
      this[$needsRender]();
    }

    setLightVisible(light: Light, visible: boolean): void {
      light.visible = visible;
      this[$needsRender]();
    }

    toggleLight(light: Light): boolean {
      this.setLightVisible(light, !light.visible);
      return light.visible;
    }

    [$applyReceiveShadow](): void {
      // Allow the model meshes to receive the shadows cast by extra lights.
      // (They already cast shadows by default.)
      this[$scene].target.traverse((object: Object3D) => {
        const mesh = object as Mesh;
        if (mesh.isMesh) {
          mesh.receiveShadow = true;
        }
      });
    }
  }

  return ExtraLightsModelViewerElement as
      Constructor<ExtraLightsInterface>& T;
};
