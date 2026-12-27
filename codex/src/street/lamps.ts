import { Color, Group, InstancedMesh, type Matrix4, MeshBasicMaterial } from "three";
import type { VillageKit } from "../island/kit";

type Lens = "red" | "amber" | "arrow" | "green";
const LIT: Readonly<Record<Lens, Color>> = {
  red: new Color("#ff3a26"),
  amber: new Color("#ffb020"),
  arrow: new Color("#1fd58c"),
  green: new Color("#1fd58c"),
};
const DARK: Readonly<Record<Lens, Color>> = {
  red: new Color("#35110d"),
  amber: new Color("#37260c"),
  arrow: new Color("#0f2a1c"),
  green: new Color("#0f2a1c"),
};
// A post says which of its lenses is lit; none is in the dark half of a flashing green.
export type Post = {
  readonly matrix: Matrix4;
  readonly lit: (blink: boolean) => Lens | null;
};

// The glowing lenses of all signals. Their housings are ordinary scenery; only the colours of
// these few meshes change when a light does.
export class SignalLamps {
  readonly group = new Group();
  private readonly sets: {
    readonly posts: readonly Post[];
    readonly lenses: readonly { readonly lens: Lens; readonly mesh: InstancedMesh }[];
    shown: string;
  }[] = [];
  constructor(private readonly kit: VillageKit) {
    this.group.name = "signal-lamps";
  }
  add(name: string, posts: readonly Post[]): void {
    if (posts.length === 0) return;
    const lenses = (["red", "amber", "arrow", "green"] as const).flatMap((lens) => {
      const geometry = this.kit.shape(name, `lens_${lens}`);
      if (!geometry) return [];
      const mesh = new InstancedMesh(
        geometry.clone(),
        new MeshBasicMaterial({ toneMapped: false }),
        posts.length,
      );
      posts.forEach(({ matrix }, i) => {
        mesh.setMatrixAt(i, matrix);
        mesh.setColorAt(i, DARK[lens]);
      });
      this.group.add(mesh);
      return [{ lens, mesh }];
    });
    this.sets.push({ posts, lenses, shown: "" });
  }
  // `blink` is false during the dark half of a flashing green.
  update(blink: boolean): void {
    for (const set of this.sets) {
      const now = set.posts.map((post) => post.lit(blink)),
        key = now.join();
      if (key === set.shown) continue;
      set.shown = key;
      for (const { lens, mesh } of set.lenses) {
        now.forEach((lit, i) => {
          mesh.setColorAt(i, lit === lens ? LIT[lens] : DARK[lens]);
        });
        if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      }
    }
  }
}
