import {
  CircleGeometry,
  Group,
  InstancedMesh,
  Mesh,
  MeshBasicMaterial,
  Object3D,
  RingGeometry,
} from "three";
import { disposeIsland } from "../island/dispose";
import type { IslandNavigation } from "../island/site";
import type { XY } from "../spatial/types";

export class VillageRoute {
  readonly group = new Group();
  constructor(
    private readonly navigation: IslandNavigation,
    private readonly ground: (point: XY) => number | null = () => null,
  ) {
    this.group.name = "village-route";
  }
  // `width` is the dot radius in metres: small next to people, larger for the small friend.
  // `level` gives the height of a footbridge the way leads over, by metres along the points.
  show(
    points: readonly XY[],
    width = 0.55,
    level: ((progress: number) => number | null) | null = null,
  ): void {
    disposeIsland(this.group);
    const last = points.at(-1);
    if (!last || points.length < 2) return;
    const dots: XY[] = [],
      walked: number[] = [];
    let before = 0;
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1],
        b = points[i];
      if (!a || !b) continue;
      const length = Math.hypot(b[0] - a[0], b[1] - a[1]),
        count = Math.ceil(length / 3);
      for (let j = 0; j < count && dots.length < 600; j++) {
        dots.push([a[0] + ((b[0] - a[0]) * j) / count, a[1] + ((b[1] - a[1]) * j) / count]);
        walked.push(before + (length * j) / count);
      }
      before += length;
    }
    const at = (p: XY): number => this.ground(p) ?? this.navigation.heightAt(p) + 0.6;
    const material = new MeshBasicMaterial({
      color: "#d87857",
      depthTest: false,
      transparent: true,
      opacity: 0.75,
    });
    const mesh = new InstancedMesh(
      new CircleGeometry(width, 16).rotateX(-Math.PI / 2),
      material,
      dots.length,
    );
    const transform = new Object3D();
    dots.forEach((p, i) => {
      transform.position.set(p[0], (level?.(walked[i] ?? 0) ?? at(p)) + 0.04, p[1]);
      transform.updateMatrix();
      mesh.setMatrixAt(i, transform.matrix);
    });
    const goal = new Mesh(new RingGeometry(width * 3, width * 4, 32), material);
    goal.rotation.x = -Math.PI / 2;
    goal.position.set(last[0], at(last) + 0.05, last[1]);
    mesh.renderOrder = 10;
    goal.renderOrder = 11;
    this.group.add(mesh, goal);
  }
  // Close up the dots lie on the ground; from afar they show through buildings.
  onGround(value: boolean): void {
    for (const object of this.group.children)
      if (object instanceof Mesh && object.material instanceof MeshBasicMaterial)
        object.material.depthTest = value;
  }
  dispose(): void {
    disposeIsland(this.group);
  }
}
