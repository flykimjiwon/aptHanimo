import { type Group, InstancedMesh } from "three";
import { disposeGroup } from "../scene/materials";
import { levelGeometries } from "./levels";

export function disposeIsland(group: Group): void {
  group.traverse((object) => {
    if (object instanceof InstancedMesh) object.dispose();
  });
  for (const geometry of levelGeometries(group)) geometry.dispose();
  disposeGroup(group);
}
