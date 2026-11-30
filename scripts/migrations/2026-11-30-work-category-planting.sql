-- 作業区分マスタ（work_categories）に「植え付け」を1行足す
--
-- 記録の入力画面（Web版 src/App.tsx・Expo版 lib/store.tsx）は、work_categories に行があれば
-- コード内の一覧ではなくこの表の行を選択肢に出す。よってコードを直すだけでは記録入力に出ない。
-- この表は全組織で共有のマスタ（organization_id 列なし。docs/multitenancy-progress.md 2026-10-04）で、
-- クライアントからは読むだけ。追加は SQL Editor で行う。
--
-- unit は数量の単位。植え付けは本数で数えることが多いので「本」。不要なら null に変える。
-- 同じ名前が既にあれば何もしない（2回流しても重複しない）。
--
-- Supabase SQL Editor で実行する。

insert into work_categories (name, unit)
select '植え付け', '本'
where not exists (select 1 from work_categories where name = '植え付け');

-- 確認: 実行前より1行増え、「植え付け」が含まれること
select id, name, unit from work_categories order by id;
