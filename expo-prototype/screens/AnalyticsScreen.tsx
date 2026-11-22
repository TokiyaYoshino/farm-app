import { useEffect, useState } from "react";
import { View, Text, Pressable, ScrollView } from "react-native";
import { Feather } from "@expo/vector-icons";
import { C, RADIUS, SHADOW } from "../ui/tokens";
import { harvestQty, isCountableHarvest, excludedHarvestCount, workMinutes, toHours, pctDiff } from "../lib/metrics";
import { ComboChart, HBarChart, ScatterPlot, Legend } from "../ui/charts";
import { useStore } from "../lib/store";
import { supabase } from "../lib/supabase";
import { type Report } from "../lib/types";
import { isSprayReport } from "../lib/pesticideUsage";
import { todayMmDd } from "../lib/date";
import { dispName } from "../lib/text";
import Picker from "../ui/Picker";
import SearchAndShelves from "./SearchAndShelves";

// ─── 分析（src/components/AnalyticsView.tsx の移植・実データ）───────────
// 言葉で探す → 年/作物切替 → KPI → 収穫グラフ（今年 vs 前年） → AI出力履歴の棚（ai_outputs）。
// 競合レビュー89件で需要が確認できたのは「振り返り・年次比較（前年同月比）・売上・農薬の使用回数」だけ。
// 散布図・積算温度（GDD）は言及0件、作業時間の内訳も直接の言及が無いため表示から外した
// （規約により削除はせず SHOW_UNEVIDENCED で残す。売上は収支タブ、使用回数は農薬タブが持つ）。

// ── AI出力履歴（Web版 AiOutputRow / KIND_LABEL / summarize と同一） ──
interface DiagnosisJson {
  inconclusive: boolean;
  possibilities: { name: string; confidence: string | number; reason: string }[];
  note: string;
}
interface AiOutputRow {
  id: string;
  // advice（相談）と search_chat（記録に聞く）も ai_outputs に入る。ラベルが無いと
  // 履歴の行が種類なしで表示され、絞り込みの選択肢にも出なかった
  kind: "diagnosis" | "pest_advice" | "daily_report" | "voice_structure" | "advice" | "search_chat";
  created_at: string;
  target_date: string | null;
  field: string | null;
  output_json: (DiagnosisJson & { advice?: { reply?: string } }) | null;
  output_text: string | null;
}
// 今の画面の呼び方に揃える（入口は「写真で調べる」なのに履歴だけ「画像診断」だと同じものに見えない）
const KIND_LABEL: Record<AiOutputRow["kind"], string> = {
  diagnosis: "写真で調べる",
  pest_advice: "次の散布時期",
  daily_report: "日報",
  voice_structure: "話して記録",
  advice: "相談",
  search_chat: "記録に聞く",
};
// 需要の根拠が無いグラフ（作業時間の内訳・散布図・積算温度）。表示はしないがコードは残す
const SHOW_UNEVIDENCED = false;
const summarize = (o: AiOutputRow): string => {
  if (o.kind === "diagnosis" && o.output_json) {
    const j = o.output_json;
    if (j.inconclusive) return "判断できず";
    const names = (j.possibilities ?? []).map(p => `${p.name}(${p.confidence})`).join("、");
    return names || j.note || "—";
  }
  // 相談は回答本文が output_json.advice.reply にある。JSON のまま出さない
  if (o.kind === "advice" && o.output_json?.advice?.reply) return o.output_json.advice.reply;
  // 音声整理は振り分けた結果の要点だけ出す（JSON をそのまま見せても読めない）
  if (o.kind === "voice_structure" && o.output_json) {
    const v = o.output_json as unknown as { note?: string; work_category?: string; field?: string; pesticide_names?: string[] };
    const parts = [
      v.work_category && `作業:${v.work_category}`,
      v.field && `圃場:${v.field}`,
      v.pesticide_names?.length ? `農薬:${v.pesticide_names.map(dispName).join("、")}` : "",
      v.note && `メモ:${v.note}`,
    ].filter(Boolean);
    return parts.join(" / ") || "—";
  }
  if (o.output_text) return o.output_text;
  if (o.output_json) return JSON.stringify(o.output_json);
  return "—";
};
function KpiTile({ label, value, unit, sub, subTone }: {
  label: string;
  value: string;
  unit?: string;
  sub?: string;
  subTone?: "up" | "down" | "flat";
}) {
  const subColor = subTone === "up" ? C.ink : subTone === "down" ? C.danger : C.textMuted;
  return (
    <View style={{ flex: 1, backgroundColor: C.card, borderRadius: RADIUS.row, paddingVertical: 12, paddingHorizontal: 14 }}>
      <Text style={{ fontSize: 11, color: C.textSub, marginBottom: 4 }}>{label}</Text>
      <Text style={{ fontSize: 22, fontWeight: "700", color: C.text, lineHeight: 25 }}>
        {value}
        {unit && <Text style={{ fontSize: 12, fontWeight: "400", color: C.textMuted }}> {unit}</Text>}
      </Text>
      <Text style={{ fontSize: 11, color: subColor, marginTop: 4, minHeight: 14 }}>{sub ?? ""}</Text>
    </View>
  );
}

function SecTitle({ icon, children }: { icon: keyof typeof Feather.glyphMap; children: string }) {
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 6, marginTop: 16, marginBottom: 10 }}>
      <Feather name={icon} size={14} color={C.textSub} />
      <Text style={{ fontSize: 13, fontWeight: "700", color: C.textSub, letterSpacing: 0.5 }}>{children}</Text>
    </View>
  );
}

const cardStyle = {
  backgroundColor: C.card,
  borderRadius: RADIUS.card,
  padding: 16,
  marginBottom: 12,
  ...SHADOW.card,
};

const chip = (active: boolean) => ({
  paddingVertical: 8, paddingHorizontal: 14, borderRadius: 999,
  backgroundColor: active ? C.inkSoft : C.well,
  marginRight: 8,
});
const chipText = (active: boolean) => ({
  fontSize: 13, fontWeight: "600" as const, color: active ? C.ink : C.textSub,
});

export default function AnalyticsScreen() {
  const { reports, crops, userName, currentUser } = useStore();

  const currentYear = new Date().getFullYear();
  const [year, setYear] = useState(currentYear);
  const [showYearPicker, setShowYearPicker] = useState(false);
  const [cropId, setCropId] = useState<number | "all">("all");
  const [showDeep, setShowDeep] = useState(false);
  const [d2Axis, setD2Axis] = useState<"temp" | "rain">("temp");

  // ── AI出力履歴（Web版と同一: organization_id 基準で ai_outputs を取得） ──
  // 取得に失敗したときは「0件」と見せずに読み込めなかったと出す（2日放置後に空の棚が出た。2026-10-16 の実機確認）
  const [aiOutputs, setAiOutputs] = useState<AiOutputRow[]>([]);
  const [aiStatus, setAiStatus] = useState<"loading" | "ok" | "error">("loading");
  const [aiReload, setAiReload] = useState(0);
  const organizationId = currentUser?.organization_id ?? null;
  useEffect(() => {
    if (!organizationId) return;
    let cancelled = false;
    setAiStatus("loading");
    (async () => {
      const { data, error } = await supabase.from("ai_outputs")
        .select("id,kind,created_at,target_date,field,output_json,output_text")
        .eq("organization_id", organizationId)
        .order("created_at", { ascending: false })
        .limit(500);
      if (cancelled) return;
      if (error) { setAiStatus("error"); return; }
      setAiOutputs((data ?? []) as AiOutputRow[]);
      setAiStatus("ok");
    })();
    return () => { cancelled = true; };
  }, [organizationId, aiReload]);

  const dataYears = Array.from(new Set(reports.map(r => Number(r.date.slice(0, 4)))))
    .filter(y => Number.isFinite(y))
    .sort((a, b) => b - a);
  const yearOptions = dataYears.includes(currentYear) ? dataYears : [currentYear, ...dataYears];
  const safeYear = yearOptions.includes(year) ? year : yearOptions[0];

  const todayMmdd = todayMmDd();
  const truncate = safeYear === currentYear;
  const inCrop = (r: Report) => cropId === "all" || r.crop_id === cropId;
  const inYear = (r: Report, y: number) =>
    r.date.startsWith(String(y)) && (!truncate || r.date.slice(5) <= todayMmdd);

  const cur = reports.filter(r => inCrop(r) && inYear(r, safeYear));
  const prev = reports.filter(r => inCrop(r) && inYear(r, safeYear - 1));

  // ── KPI ──
  const sum = (rs: Report[]) => rs.reduce((s, r) => s + harvestQty(r), 0);
  const curHarvest = sum(cur);
  const prevHarvest = sum(prev);
  const skipped = excludedHarvestCount(cur);

  const targetCrops = crops.filter(c => cropId === "all" || c.id === cropId);
  const targetYield = targetCrops.reduce((s, c) => s + (c.target_yield ?? 0), 0);
  const achieved = targetYield > 0 ? Math.round((curHarvest / targetYield) * 100) : null;

  const curHours = toHours(cur.reduce((s, r) => s + workMinutes(r), 0));
  const prevHours = toHours(prev.reduce((s, r) => s + workMinutes(r), 0));

  // 散布の記録は「防除」と「農薬散布」の2系統で入っている（画面のテンプレートと
  // work_categories マスタで言葉が違うため）。片方だけ数えると実態より少なく出る
  // 農薬の使用回数（pesticideUsage.ts）は作業の種類を問わず「農薬を選んだ記録」を数える。
  // こちらが作業の種類だけで数えると、同じ作物で「使用4回・散布3回」のように食い違うので、同じ判定に揃える
  const curSpray = cur.filter(isSprayReport).length;
  const prevSpray = prev.filter(isSprayReport).length;

  const pctLabel = (v: number | null) =>
    v === null ? "前年データなし" : `前年${truncate ? "同時期" : ""}比 ${v >= 0 ? "+" : ""}${v}%`;
  const tone = (v: number | null): "up" | "down" | "flat" =>
    v === null ? "flat" : v > 0 ? "up" : v < 0 ? "down" : "flat";

  // ── 収穫量: 月別 今年 vs 前年 vs 目標 ──
  const monthlySum = (y: number) => {
    const m = Array<number>(12).fill(0);
    reports
      .filter(r => inCrop(r) && r.date.startsWith(String(y)))
      .forEach(r => { m[Number(r.date.slice(5, 7)) - 1] += harvestQty(r); });
    return m;
  };
  const curMonths = monthlySum(safeYear);
  const prevMonths = monthlySum(safeYear - 1);
  const monthTarget = targetYield > 0 ? Math.round((targetYield / 12) * 10) / 10 : null;
  const hasHarvestData = curMonths.some(v => v > 0) || prevMonths.some(v => v > 0);
  const monthLabels = Array.from({ length: 12 }, (_, i) => `${i + 1}月`);

  // ── 作業時間の内訳 ──
  const groupHours = (rs: Report[], key: (r: Report) => string) => {
    const m: Record<string, number> = {};
    rs.forEach(r => {
      const min = workMinutes(r);
      if (min <= 0) return;
      const k = key(r);
      m[k] = (m[k] ?? 0) + min;
    });
    return m;
  };
  const buildBars = (key: (r: Report) => string) => {
    const c = groupHours(cur, key);
    const p = groupHours(prev, key);
    return Object.keys(c)
      .sort((a, b) => c[b] - c[a])
      .slice(0, 8)
      .map(name => ({ name, cy: toHours(c[name]), py: toHours(p[name] ?? 0) }));
  };
  const hoursByType = buildBars(r => r.work_type || "未設定");
  const hoursByUser = buildBars(r => userName(r.user_id));

  // ── さらに掘る（散布図） ──
  const harvestRows = reports.filter(isCountableHarvest);
  const d2Points = harvestRows.flatMap(r => {
    const q = harvestQty(r);
    const x = parseFloat((d2Axis === "temp" ? r.temp : r.rain) ?? "");
    if (q <= 0 || isNaN(x)) return [];
    return [{ x, y: q }];
  });
  const d3Points = reports.flatMap(r => {
    const min = workMinutes(r);
    const q = harvestQty(r);
    if (min <= 0 || q <= 0) return [];
    return [{ x: toHours(min), y: q }];
  });

  const emptyBox = (icon: keyof typeof Feather.glyphMap, msg: string) => (
    <View style={{ alignItems: "center", paddingVertical: 24, gap: 8 }}>
      <Feather name={icon} size={28} color={C.textMuted} />
      <Text style={{ color: C.textMuted, fontSize: 13 }}>{msg}</Text>
    </View>
  );

  return (
    <ScrollView style={{ flex: 1, backgroundColor: C.bg }} contentContainerStyle={{ paddingHorizontal: 16, paddingTop: 4, paddingBottom: 150 }} keyboardShouldPersistTaps="handled">
      {/* ── 言葉で探す（一番上） ── */}
      <SearchAndShelves part="search" aiOutputs={aiOutputs} aiStatus={aiStatus} onRetryAi={() => setAiReload(n => n + 1)} kindLabel={KIND_LABEL} summarize={summarize} />
      {/* ── 対象年・作物の切り替え ──
          年はプルダウン（年が増えるとチップが横に伸び、作物のチップと見分けにくかった。オーナー 2026-10-04）。
          作物はチップのまま。年は白地＋▼で「選ぶもの」に見せ、作物の淡緑の選択チップと区別する */}
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginBottom: 4 }} contentContainerStyle={{ paddingBottom: 8, alignItems: "center" }}>
        <Pressable onPress={() => setShowYearPicker(true)} accessibilityLabel="対象年を選ぶ"
          style={{ flexDirection: "row", alignItems: "center", gap: 6, backgroundColor: C.card, borderWidth: 1, borderColor: C.hairline, borderRadius: RADIUS.pill, paddingVertical: 7, paddingHorizontal: 14, marginRight: 8 }}>
          <Text style={{ fontSize: 13, fontWeight: "700", color: C.text }}>{safeYear}年</Text>
          <Feather name="chevron-down" size={14} color={C.textSub} />
        </Pressable>
        <View style={{ width: 1, height: 20, backgroundColor: C.hairline, marginRight: 8 }} />
        <Pressable onPress={() => setCropId("all")} style={chip(cropId === "all")}>
          <Text style={chipText(cropId === "all")}>すべての作物</Text>
        </Pressable>
        {crops.map(c => (
          <Pressable key={c.id} onPress={() => setCropId(c.id)} style={chip(cropId === c.id)}>
            <Text style={chipText(cropId === c.id)}>{c.name}</Text>
          </Pressable>
        ))}
      </ScrollView>

      <Picker
        open={showYearPicker}
        title="対象年"
        options={yearOptions.map(y => ({ key: String(y), label: `${y}年` }))}
        value={String(safeYear)}
        onSelect={v => setYear(Number(v))}
        onClose={() => setShowYearPicker(false)}
      />

      {/* ── KPI ── */}
      <View style={{ backgroundColor: C.well, borderRadius: RADIUS.well, padding: 8, marginBottom: 12 }}>
        <View style={{ flexDirection: "row", gap: 8, marginBottom: 8 }}>
          <KpiTile
            label={`${safeYear}年の収穫量`}
            value={curHarvest > 0 ? String(Math.round(curHarvest * 10) / 10) : "—"}
            unit={curHarvest > 0 ? "kg" : undefined}
            sub={pctLabel(pctDiff(curHarvest, prevHarvest))}
            subTone={tone(pctDiff(curHarvest, prevHarvest))}
          />
          <KpiTile
            label="目標達成率"
            value={achieved != null ? String(achieved) : "—"}
            unit={achieved != null ? "%" : undefined}
            sub={targetYield > 0 ? `年間目標 ${targetYield}kg` : "目標は管理＞作物で設定"}
          />
        </View>
        <View style={{ flexDirection: "row", gap: 8 }}>
          <KpiTile
            label="総作業時間"
            value={curHours > 0 ? String(curHours) : "—"}
            unit={curHours > 0 ? "時間" : undefined}
            // 作業時間は増えても減っても良し悪しを言えない（収穫量と違う）ので、色を付けない
            sub={pctLabel(pctDiff(curHours, prevHours))}
          />
          <KpiTile
            label="防除回数"
            value={String(curSpray)}
            unit="回"
            sub={prevSpray > 0 ? `前年${truncate ? "同時期" : ""} ${prevSpray}回` : "前年データなし"}
          />
        </View>
        {skipped > 0 && (
          <Text style={{ fontSize: 11, color: C.textMuted, marginTop: 6, paddingHorizontal: 6 }}>
            単位がkg以外の収穫記録{skipped}件を収穫量から除外しています
          </Text>
        )}
      </View>

      {/* ── 収穫量: 今年 vs 前年 vs 目標 ── */}
      <SecTitle icon="target">{`収穫量 ${safeYear}年と${safeYear - 1}年`}</SecTitle>
      <View style={cardStyle}>
        {!hasHarvestData ? emptyBox("feather", "収穫の記録がまだありません") : (
          <>
            <ComboChart
              labels={monthLabels}
              bars={curMonths}
              line={prevMonths}
              dashed={monthTarget != null ? Array(12).fill(monthTarget) : undefined}
              height={210}
            />
            <Legend items={[
              { label: `${safeYear}年`, color: C.ink },
              { label: `${safeYear - 1}年`, color: C.info, line: true },
              ...(monthTarget != null ? [{ label: "月別目標", color: C.textMuted, line: true, dashed: true }] : []),
            ]} />
          </>
        )}
      </View>

      {SHOW_UNEVIDENCED && <>
      {/* ── 作業時間の内訳 ── */}
      <SecTitle icon="clock">作業時間の内訳</SecTitle>
      <View style={cardStyle}>
        {hoursByType.length === 0 ? emptyBox("clock", "作業時間の記録がまだありません") : (
          <>
            <Text style={{ fontSize: 12, fontWeight: "600", color: C.textSub, marginBottom: 6 }}>作業種別ごと</Text>
            <HBarChart rows={hoursByType} unit="時間" />
            {hoursByUser.length > 1 && (
              <>
                <Text style={{ fontSize: 12, fontWeight: "600", color: C.textSub, marginTop: 14, marginBottom: 6 }}>担当者ごと</Text>
                <HBarChart rows={hoursByUser} unit="時間" />
              </>
            )}
            <Legend items={[
              { label: `${safeYear}年`, color: C.ink },
              { label: `${safeYear - 1}年`, color: C.inkSoft },
            ]} />
            <Text style={{ fontSize: 11, color: C.textMuted, marginTop: 6 }}>
              作業時間は、記録した開始・終了時刻（無い場合は手入力の作業時間）から算出しています。
            </Text>
          </>
        )}
      </View>

      {/* ── さらに掘る ── */}
      <SecTitle icon="bar-chart-2">詳しい分析</SecTitle>
      <View style={[cardStyle, !showDeep && { paddingVertical: 4 }]}>
        <Pressable
          onPress={() => setShowDeep(v => !v)}
          style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingVertical: 12 }}
        >
          <Text style={{ fontSize: 13, fontWeight: "600", color: C.textSub }}>相関を探す（気象・作業時間）</Text>
          <Feather name={showDeep ? "chevron-up" : "chevron-down"} size={16} color={C.textSub} />
        </Pressable>
        {showDeep && (
          <View style={{ borderTopWidth: 1, borderTopColor: C.hairline, paddingTop: 4 }}>
            <Text style={{ fontSize: 12, fontWeight: "600", color: C.textSub, marginTop: 16, marginBottom: 8 }}>気象条件と収穫量の相関</Text>
            <View style={{ flexDirection: "row", gap: 8, marginBottom: 12 }}>
              <Pressable onPress={() => setD2Axis("temp")} style={chip(d2Axis === "temp")}>
                <Text style={chipText(d2Axis === "temp")}>気温</Text>
              </Pressable>
              <Pressable onPress={() => setD2Axis("rain")} style={chip(d2Axis === "rain")}>
                <Text style={chipText(d2Axis === "rain")}>雨量</Text>
              </Pressable>
            </View>
            {d2Points.length === 0 ? emptyBox("cloud-rain", "データがまだありません") : (
              <ScatterPlot points={d2Points} color={C.ink} xUnit={d2Axis === "temp" ? "°C" : "mm"} yUnit="" />
            )}

            <Text style={{ fontSize: 12, fontWeight: "600", color: C.textSub, marginTop: 16, marginBottom: 8 }}>作業時間と収穫量の関係</Text>
            {d3Points.length === 0 ? emptyBox("clock", "データがまだありません") : (
              <ScatterPlot points={d3Points} color={C.info} xUnit="時間" yUnit="" />
            )}
          </View>
        )}
      </View>

      </>}

      {/* ── 言葉で探す（記録・相談・AIの出力）＋ AIの出力履歴の棚（docs/decisions/20261012-solo-learning-loop.md） ── */}
      <SearchAndShelves part="shelves" aiOutputs={aiOutputs} aiStatus={aiStatus} onRetryAi={() => setAiReload(n => n + 1)} kindLabel={KIND_LABEL} summarize={summarize} />

      {/* ── GDDはフェーズ2で接続（需要の根拠が無いため非表示） ── */}
      {SHOW_UNEVIDENCED && <>
      <SecTitle icon="thermometer">積算温度の年次比較</SecTitle>
      <View style={[cardStyle, { marginBottom: 32 }]}>
        {emptyBox("thermometer", "気象データ連携は次フェーズで対応予定です")}
      </View>
      </>}
    </ScrollView>
  );
}
