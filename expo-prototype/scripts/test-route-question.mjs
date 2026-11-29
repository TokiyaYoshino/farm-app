// lib/routeQuestion.ts の isRecordQuestion の検証（相談の入口で、記録検索へ回す質問かを決める）。
//
//   cd ~/Projects/farm-app/expo-prototype && node scripts/test-route-question.mjs
//
// 入口を相談1つにまとめた（2026-11-29）。AI を2回呼ばないよう、送る前にコードで行き先を決める。
// 外れても困らない側に倒す: 記録の質問を相談へ回しても、相談の回答に「記録を調べる」ボタンが出る。
// 逆に、助言を求める質問を記録検索へ回すと助言が返らないので、迷う質問は相談に回す。
import { pathToFileURL } from "node:url";

const { isRecordQuestion } = await import(pathToFileURL(new URL("../lib/routeQuestion.ts", import.meta.url).pathname).href);

let pass = 0, fail = 0;
const t = (name, cond) => { cond ? (pass++, console.log("  ✓", name)) : (fail++, console.log("  ✗", name)); };

console.log("\n記録検索へ回す（記録を数える・探す質問）:");
for (const q of [
  "前回C圃場に防除したのはいつ？",
  "キャベツに最後に撒いた農薬は？",
  "今月の収穫量は何kg？",
  "今年ほうれん草に防除したのは何回？",
  "去年の今ごろ何をしていた？",
  "先週の作業を教えて",
  "石灰硫黄合剤を使った日",
  "収穫量の合計",
]) t(q, isRecordQuestion(q) === true);

console.log("\n相談に回す（これからどうするかの質問）:");
for (const q of [
  "次の防除はいつがいい？",
  "今週やることは？",
  "葉が黄色くなってきた。どうすればいい？",
  "農薬を最低限にして作るには",
  "雨の後にやることは？",
  "そろそろ何をすればいい？",
  "この時期、気をつけることは？",
  "",
]) t(q || "（空）", isRecordQuestion(q) === false);

console.log(`\n${pass} 通過 / ${fail} 失敗`);
if (fail > 0) process.exit(1);
