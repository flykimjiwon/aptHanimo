import { expect, test } from "bun:test";
import {
  BoxGeometry,
  Group,
  Mesh,
  MeshBasicMaterial,
  OrthographicCamera,
  PerspectiveCamera,
  Vector3,
} from "three";
import { BuildingOcclusion } from "./building-occlusion";

function building(root: Group, x: number, z: number) {
  const group = new Group();
  group.userData["fadeWithCamera"] = true;
  const material = new MeshBasicMaterial();
  const mesh = new Mesh(new BoxGeometry(1, 4, 1), material);
  mesh.position.set(x, 0, z);
  group.add(mesh);
  root.add(group);
  return material;
}

test("직교 시점은 캐릭터에 평행한 광선 위의 앞 건물만 흐리게 하고 추적 종료 시 복구한다", () => {
  const root = new Group();
  const front = building(root, 4, 5),
    unrelated = building(root, 2, 5),
    behind = building(root, 4, -3);
  const camera = new OrthographicCamera(-8, 8, 8, -8, 0.1, 40);
  camera.position.z = 10;
  camera.lookAt(0, 0, 0);
  const occlusion = new BuildingOcclusion();
  occlusion.scan(root);
  occlusion.update(camera, new Vector3(4, 0, 0), 1);
  expect(front.opacity).toBeLessThan(1);
  expect(front.depthWrite).toBe(false);
  expect(unrelated.opacity).toBe(1);
  expect(behind.opacity).toBe(1);
  occlusion.update(camera, null, 1);
  expect(front.opacity).toBe(1);
  expect(front.depthWrite).toBe(true);
  expect(front.transparent).toBe(false);
});

test("투시 시점은 카메라 위치에서 캐릭터를 향하는 광선을 유지한다", () => {
  const root = new Group();
  const offAxis = building(root, 4, 5),
    inRay = building(root, 2, 5);
  const camera = new PerspectiveCamera(50, 1, 0.1, 40);
  camera.position.z = 10;
  const occlusion = new BuildingOcclusion();
  occlusion.scan(root);
  occlusion.update(camera, new Vector3(4, 0, 0), 1);
  expect(inRay.opacity).toBeLessThan(1);
  expect(offAxis.opacity).toBe(1);
});
