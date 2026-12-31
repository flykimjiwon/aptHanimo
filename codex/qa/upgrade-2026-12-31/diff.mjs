// 크기가 같은 두 그림이 얼마나 다른지 잰다. codex 폴더 안에서 돌린다(sharp를 거기서 찾는다).
//   bun qa/upgrade-prep-2026-12-31/diff.mjs a.png b.png
// meanAbs: 색 값(0~255) 차이의 평균. overPct: 어느 한 색이라도 16 넘게 다른 화소의 비율(%).
import sharp from "sharp";

const [first, second] = process.argv.slice(2);
const read = (path) => sharp(path).removeAlpha().raw().toBuffer({ resolveWithObject: true });
const [a, b] = await Promise.all([read(first), read(second)]);
if (a.info.width !== b.info.width || a.info.height !== b.info.height) {
  console.error("두 그림의 크기가 다르다");
  process.exit(1);
}
const pixels = a.info.width * a.info.height;
let sum = 0;
let over = 0;
for (let i = 0; i < pixels; i++) {
  let worst = 0;
  for (let c = 0; c < 3; c++) {
    const gap = Math.abs(a.data[i * 3 + c] - b.data[i * 3 + c]);
    sum += gap;
    if (gap > worst) worst = gap;
  }
  if (worst > 16) over++;
}
console.log(
  JSON.stringify({
    meanAbs: Number((sum / (pixels * 3)).toFixed(2)),
    overPct: Number(((over / pixels) * 100).toFixed(2)),
  }),
);
