# bmw-apps

BMW iDrive 7 / 8（MGU）向けの自作アプリ集です。[MGU Store](https://github.com/robertnisipeanu/mgu-store) にこのリポジトリを1回登録するだけで、収録アプリのインストールと更新ができます。

*Personal BMW iDrive 7 / 8 (MGU) apps. Register this repository once in the MGU Store to install and update every app in it. English summary at the bottom.*

![ドパガキモード](preview/taxi-dopa.png)

## 収録アプリ / Apps

| アプリ | 説明 | バージョン |
|---|---|---|
| **Taxi Meter**（`taxi_meter`） | iDrive画面のタクシーメーター。東京・Paris・NYCの3都市運賃、矢崎風／ドパガキ／共産主義の3画面 | 0.7.1 |
| **CarTV 日本語版**（`av_cartv`） | CarTVに日本語字形を追加し、Jellyfin等の日本語タイトルを表示 | 0.3.5 |
| **RideTube 日本語版**（`jap_ridetube`） | RideTubeに日本語字形を追加し、日本語の動画タイトルを表示 | 0.7.5 |

## インストール / Installing

登録は1回だけです。新しいアプリや更新は、Storeの一覧に自動で出てきます。

1. 前提として、`cauliflowermossgrape/idrive7-apps` のsourceが登録済みで、`idrive7-renderd` と `mgu-inputgate` がインストール済みであること（Taxi Meterの前提）。CarTV／RideTubeはStore標準sourceの `mgu-render` も使います。
2. MGU Store → Sources → Add source で `PierreEmma/bmw-apps` を入力し、**main** ブランチを選びます。
3. 一覧から入れたいアプリ（例: **Taxi Meter**）をインストールします。

> ⚠️ **公式sourceは完全に削除してください。**
> 公式の `adivro-hub/cartv` / `JustAnotherPU/ridetube` がSources一覧に残っていると（無効化だけでも）、インストール済み部品の由来が公式側に固定され、このリポジトリの版がインストール・更新できなくなります。一覧から削除してください。
> 旧い `PierreEmma/cartv-ja` / `PierreEmma/ridetube-ja` も、このリポジトリを登録したら不要です（リポジトリ自体は予備として残してあります）。

実行時にインターネットは不要です。BMWの `oap-sdk` はStoreが車側から供給するので、このリポジトリには含まれていません。

---

## Taxi Meter

車速信号（`Vehicle2.statusCarSpeed2`、読み取り専用）を積分して走行距離を出し、タクシー運賃を表示するアプリです。実物の矢崎TD II-66系メーターを模した画面、派手な「ドパガキモード」、深紅と金の「共産主義モード」の3画面を設定で切り替えられます。

### 画面 / Screens

| 矢崎モード | ドパガキモード |
|---|---|
| ![矢崎モード](preview/taxi-tokyo.png) | ![ドパガキモード](preview/taxi-dopa.png) |
| 実物合わせ。左上は「賃走」 | 虹色背景・コンボ表示。左上は「珍走」 |

| 共産主義モード | 配給抽選 |
|---|---|
| ![共産主義モード](preview/taxi-communist.png) | ![配給抽選](preview/taxi-communist-slot.png) |
| 深紅と金。左上は「同志」、運賃は「平等運賃」 | スロットは「配給抽選」、当たれば「配給決定!!」 |

| スロット（リーチ） | 精算リザルト |
|---|---|
| ![スロット](preview/taxi-slot-reach.png) | ![精算リザルト](preview/taxi-result.png) |
| タイミングイベント | タイミング成功 |
| ![タイミング](preview/taxi-timing.png) | ![成功](preview/taxi-timing-success.png) |

Paris / NYC表示:

| Paris | NYC |
|---|---|
| ![Paris](preview/taxi-paris.png) | ![NYC](preview/taxi-nyc.png) |

### 運賃計算 / Fares

3都市のメーターが同じ走行で同時に回り、タブで表示を切り替えます。時間帯の判定は各都市の現地時刻（夏時間込み）で行います。

| 都市 | 運賃の要点 |
|---|---|
| **東京**（23区、2026-04-20改定） | 初乗り1.0km 500円、232mごとに100円、時速10km以下は85秒ごとに100円、22:00–05:00は2割増。€/$換算も表示 |
| **Paris**（2026年料金） | 乗車3,00€、最低8,00€、Tarif A/B/Cを現地の曜日・時刻で自動選択。距離と時間のうち高い方で課金 |
| **NYC**（イエローキャブ） | 初乗り$3.00、1/5マイルまたは低速60秒ごとに$0.70、各種割増込み |

ボタンの働き:

- **空車 / 実車 / 支払** — 乗車開始と精算。支払で精算リザルトを表示し、空車を押すまで保持します
- **高速** — ONの間は低速時の時間加算を止め、距離のみで計算します
- **迎車 / 予約** — 迎車料金（設定可、既定500円）を加算
- **障割** — 運賃を1割引
- **早朝 / 高割 / 経由地** — 表示のみ（深夜割増は時刻で自動判定）

画面上部にはゲージが2本あります。上段「距離」は次の232m加算まで、下段「時間」は次の85秒加算までで、残りm／秒も表示します。高速ON時は時間側が止まります。

### ドパガキモード / Dopamine mode

設定 **Meter style** で切り替えます（既定はドパガキ）。矢崎モードでは以下の演出は一切出ません。

- **珍走ランプ** — 左上の表示が「賃走」から「珍走」になります
- **カットイン** — 運賃が1,000 / 2,500 / 5,000 / 7,500 / 10,000円を跨ぐと帯が横切ります（初乗り突破!! / FEVER突入!! / 大台突破!! / 限界突破!! / 万超え LEGEND!!）
- **スロット** — 500円ごとに3リールが左から一つずつ止まります（画面の約7割を占める大きさ）。当選確率1/6で777が揃うと、その時点の運賃10%引きが積み上がります（累積上限は運賃の20%、空車でリセット）。77が揃うとリーチ演出で3リール目を引っ張ります。2,500円の倍数ではスロットは休み、下のタイミングイベントに替わります
- **ハイパーチャンス** — 7-7-と来て3リール目が外れると「ハイパーチャンス!!」カットインで3リール目だけもう1回回ります（当選確率1/3、当たれば777として割引）
- **タイミングイベント** — 2,500円の倍数（2,500 / 5,000 / 7,500 / 10,000円…）ではスロットの代わりに、カットインの後で「押せ!!」「右に回せ!!」「左に回せ!!」「上に倒せ!!」「下に倒せ!!」「右に倒せ!!」のどれかがランダムに出ます（左に倒す操作は車両側の「戻る」になるため出しません）。制限時間（4秒）のゲージが尽きる前にセンターコンソールのコントローラーで指示どおり操作できると100円引きが積み上がります（回転は指示方向へ2クリック以上）。指示と違う操作をすると即失敗です（例: 「右に回せ!!」で左に回す・押し込む、「押せ!!」で回す、「上に倒せ!!」で別の方向へ倒す）。失敗してもペナルティはなく、「復活チャンス!!」でもう1回だけ別の指示に挑戦できます（3秒、復活側も同じルール）。イベント中はコントローラーの押し込みがメーターボタンに誤爆しないよう吸収します。設定 **Timing event every 2,500 yen** でOFFにすると、2,500円節目は従来のスロット＋復活再抽選に戻ります
- **実車ボイス** — 実車ボタンを押すとランダムなセリフが流れます（タクシー運転手風・フランス語・パチンコ風、レアセリフあり）。精算時は航空会社の到着アナウンス風ジングル（ブラス風ファンファーレ＋英国風英語アナウンス＋締めのフレーズ、約15秒）が流れます。設定でOFFにすると従来の精算ファンファーレ＋お礼セリフに戻ります
- **画面フラッシュ** — 運賃が上がるたびに画面が光り、カットインでは節目の色で点滅します
- **車内LED連動** — アンビエントライトの色が周期的に変わり、カットインでフラッシュします。車両メニューと同じ経路で色を変えるので診断書き込みはしません。モードを切ると元の色に戻ります
- **音** — 運賃加算でコイン音、カットインでファンファーレ、スロット回転音・リーチ／ハイパーチャンス煽り音・当選音、タイミングイベントの合図音・成功音・失敗音、精算ファンファーレ、実車／精算ボイス。効果音は自前合成、ボイスはTTS生成です

### 共産主義モード / Communist mode

設定 **Meter style** の **Communist** で切り替えます。ドパガキモードの仕組み（カットイン・スロット・タイミングイベント・フラッシュ・LED・音）はそのままに、見た目と文言だけが深紅と金基調に変わります。

- **同志ランプ** — 左上は「同志」、運賃表示は「平等運賃」。ボタンは 待機中／運行中／配給、下段は 深夜／計画／平等／申請／中継地／配車 になります（操作は同じ）
- **カットイン** — 計画開始!!（1,000円）/ 五カ年計画 順調!!（2,500円）/ 生産目標 達成!!（5,000円）/ 同志、限界突破!!（7,500円）/ 大躍進!!（10,000円）
- **配給抽選** — スロットは「配給抽選」、当選は「配給決定!!」で割引は「平等割引」。ハイパーチャンスは「特別配給!!」、復活は「再申請!!」
- **指令イベント** — タイミングイベントの指示は「押せ、同志!!」風になり、成功は「任務完了!!」、失敗は「任務失敗…」
- **運行開始ファンファーレ** — 運行中ボタンを押すと、ソ連国歌（アレクサンドロフ作曲、旋律は著作権切れ・歌詞なし）の冒頭の楽句（約9.6秒、オーケストラ風合成：トランペット＋ホルン＋低音ブラス＋ティンパニ、ホール残響）を流し、続いて「同志、ご乗車ありがとうございます。平等に参りましょう」等のセリフが流れます
- **配給明細** — 精算リザルトは「配給明細」になり、最終額は「配給総額」です
- **車内LED** — 虹色巡回ではなく2色の交互点滅になります（実際の色は車両のパレット次第）

#### CarPlay音楽中でも音を出すには

CarPlayが音を送っている間、車はアプリ用音声チャンネルをミュートします。そのため既定の **Sound channel: Auto** では、CarPlay音楽中は音楽そのものに効果音を混ぜ込む経路に切り替わります。これには車側で一度だけ準備が必要です。

1. Storeに `namelsmissing/mgu-apps` sourceを追加し、**Equalizer DSP**（0.4.0以降）をインストール
2. EqualizerアプリのCarPlayタブでスイッチをON（EQはフラットのままで可）
3. MGUを一度再起動

準備が無い間は従来経路で鳴り、CarPlay音楽中だけ無音になります。Siri・通話・ナビ案内には影響しません。

### 設定 / Settings

アプリ設定画面の項目です（設定名は英語表示）。

| 設定名 | 説明 | 既定 |
|---|---|---|
| City | 表示する都市（Tokyo / Paris / New York） | Tokyo |
| Meter style | 矢崎／ドパガキ／共産主義モード | Dopamine |
| Cabin LED follows dopamine / communist mode | 車内LED連動のON/OFF | ON |
| Screen flash (dopamine / communist mode) | 画面フラッシュ（Off / On / Strong） | On |
| Sound (dopamine / communist mode) | 効果音（Off / Soft / On） | On |
| Sound channel (dopamine / communist mode) | 音の経路（Auto / CarPlay mix / Overlay / Interrupt） | Auto |
| Slot machine every 500 yen (dopamine / communist mode) | スロットのON/OFF | ON |
| Timing event every 2,500 yen (dopamine / communist mode) | タイミングイベントのON/OFF（OFFで2,500円節目はスロットに戻る） | ON |
| Voice lines (dopamine / communist mode) | 実車／精算ボイスのON/OFF | ON |
| Settlement jingle (dopamine / communist mode) | 精算時の到着アナウンス風ジングルのON/OFF | ON |
| Yen per euro / Yen per dollar | €/$換算レート | 173.7 / 161.9 |
| Pickup fee (Tokyo) | 迎車・予約料金 | 500円 |
| Colour theme / Screen layout / Renderer | 配色・レイアウト・描画方式 | — |
| Demo data / Demo drive profile | 停車中にデモ走行で確認する用 | Auto / ON |

---

## CarTV 日本語版 / CarTV with Japanese titles

[CarTV](https://github.com/adivro-hub/cartv)（0.3.2ベース、GPL-3.0-or-later）に日本語字形（かな＋JIS第1水準漢字、Noto Sans CJK JP）を追加し、Jellyfin等の日本語タイトルが欠けずに表示される版です。

- 再生前に選べる **Video quality** 設定（360p = 450kbps等、トンネル経由のJellyfin向け）
- TS録画の音ずれ補正（音声先頭の切り捨てで映像と同期、録画ファイル自体は変更しません）
- 自分のM3U/HLS、Xtream Codes、Jellyfinの再生は本家どおり

2026-12-27に実車（BMW F44、iDrive 7）で日本語表示と再生を確認済みです。

## RideTube 日本語版 / RideTube with Japanese titles

[RideTube](https://github.com/JustAnotherPU/ridetube)（0.7.4ベース、GPL-3.0-or-later、非公式YouTubeクライアント）に同じ日本語字形を追加し、日本語の動画タイトルが表示される版です。

2026-12-27に実車（BMW F44、iDrive 7）で日本語表示と再生を確認済みです。

両アプリのサービス部品と `jap-node22`（Node.js実行環境）もこのリポジトリに含まれています。

---

## 注意事項 / Notes

- 実車確認はBMW F44（iDrive 7）で行っています。iDrive 8での見え方は未確認です。
- Taxi Meterの距離は車速の積分なので、トリップメーターと多少の誤差が出ます。
- 高速代（ETC料金）の自動取得は未対応です。純正のETC利用履歴表示があるため、車両信号から実額を取れるか今後検討します。
- 運賃は遊び用です。正式なタクシーメーターではありません。BMW AGおよび矢崎とは無関係です。

## 開発者向け / Development

- `apps/taxi_meter/` — Taxi Meter本体（`main.js` 描画、`logic.js` 状態管理、`fare.js` 運賃計算）
- `kit/` — 上流 [cauliflowermossgrape/idrive7-apps](https://github.com/cauliflowermossgrape/idrive7-apps)（MIT）のkitを同梱。出典と範囲は `kit/VENDORED.md`
- 日本語ラベルは字形アトラス方式です。kit標準の漢字が不足し、ピクセル画像はStoreレンダラーで描画されないため、必要な文字だけを `tools/make_japanese_atlas.py` で焼いて同梱しています
- テスト: `node test/logic.test.js` ほか `test/` 配下。プレビュー生成: `node tools/preview.js`
- ローカルビルド確認: `python3 kit/tools/build.py taxi_meter --preview-only`
- アプリ追加は `apps/<app_id>/` を作り、`mgu-repo.json` の `components` に登録して `main` へpushするだけです。車側の再登録は不要です

## Contributors

- **PierreEmma** — repository owner; direction, requirements, and in-car testing.
- **Muse (Meta's personal AI agent)** — designed and implemented Taxi Meter (fare engines for Tokyo / Paris / NYC, Yazaki-style screen, tests, and packaging) under PierreEmma's direction; also the Japanese glyph atlas, CarTV quality preset and TS audio-sync trim, and this consolidation.
- **adivro-hub** — CarTV and `av-cartv-d` (GPL-3.0-or-later), the base of the Japanese-titles CarTV here.
- **JustAnotherPU** — RideTube and `jap-ridetube-d` (GPL-3.0-or-later), the base of the Japanese-titles RideTube here.
- **pinguinooo** — the `jap-node22` repo-tree packaging (`native/jap-node22/`), from pinguinooo/idrive7-apps.
- **cauliflowermossgrape** — the app kit (MIT) Taxi Meter builds on.
- **robertnisipeanu** — the MGU Store itself.

Commits made together with Muse carry the trailer `Co-authored-by: Muse <noreply@meta.com>`.

## ライセンス / License

Taxi Meterと同梱kitはMIT（`LICENSE.MIT`）。CarTV／RideTubeは各本家のGPL-3.0-or-laterに従います。日本語字形はNoto Sans CJK JP（OFL-1.1）由来です。

---

## English summary

A personal collection of BMW iDrive 7 / 8 (MGU) apps for the [MGU Store](https://github.com/robertnisipeanu/mgu-store), published as a single repo-tree source: register `PierreEmma/bmw-apps` (branch **main**) once, and every app and update appears in the Store list automatically.

| App | What it is | Version |
|---|---|---|
| **Taxi Meter** (`taxi_meter`) | A Japanese taxi meter on the iDrive screen, with Tokyo / Paris / NYC fare engines and three faces: a Yazaki TD II-66 replica, a rainbow "dopamine" mode and a deep-red-and-gold "communist" mode (ration lottery, plan-flavoured cut-ins, a solemn brass anthem phrase when hired) | 0.7.1 |
| **CarTV — Japanese titles** (`av_cartv`) | CarTV with a Japanese glyph atlas so Japanese Jellyfin titles draw whole | 0.3.5 |
| **RideTube — Japanese titles** (`jap_ridetube`) | RideTube with the same atlas for Japanese video titles | 0.7.5 |

**Taxi Meter** integrates distance from the vehicle speed signal (read-only) and runs three city meters on the same drive: Tokyo (¥500 first km, +¥100 per 232 m, low-speed time charge, night surcharge, €/$ conversion), Paris (2026 tarifs A/B/C by Paris local time, horokilometric), and NYC yellow cab ($3.00 initial, $0.70 units, surcharges by NYC local time). Separate distance and low-speed-time gauges show progress to the next fare step. Pressing pay holds a settlement result panel until vacant.

The dopamine face (default) adds cut-in bands at fare milestones, a three-reel slot machine every 500 yen (777 wins 10% off, capped at 20%, a hyper-chance third-reel respin on a 77x miss), a controller timing event at every 2,500-yen mark instead of the slot spin there (press / turn right / turn left / tilt up / down / right the iDrive knob within 4 seconds for 100 yen off; a wrong input fails the try at once, one revival try on a miss), random voice lines when hired and when paying, screen flashes, synthesized coin/fanfare sounds, and cabin ambient-light cycling through the car's own menu fields. During CarPlay audio the car mutes app audio channels, so sounds are mixed into the CarPlay music itself via the Equalizer DSP service when it is installed. The top-left lamp reads 珍走 instead of 賃走 in this mode. The communist face keeps the same machinery in deep red and gold: 同志 lamp, 平等運賃 fare window, 配給抽選 slot, 指令イベント timing commands, 配給明細 settlement, and a synthesized orchestral anthem opening phrase, about 9.6 seconds (Alexandrov melody, out of copyright, no lyrics), when hired.

**Installing:** make sure the `cauliflowermossgrape/idrive7-apps` source is registered with `idrive7-renderd` + `mgu-inputgate` installed, delete the official `adivro-hub/cartv` / `JustAnotherPU/ridetube` sources from the Sources list entirely (leaving them, even disabled, pins component origin and blocks these versions), then add `PierreEmma/bmw-apps` on branch **main** and install. No internet is needed at runtime; BMW's `oap-sdk` is supplied by the Store on the car and is never committed.

Verified on a real car (BMW F44, iDrive 7): CarTV/RideTube Japanese titles and playback (2026-12-27), Taxi Meter running with Japanese labels and fare counting (2026-12-28). Fares are for fun; this is not a certified taximeter. Not affiliated with BMW AG or Yazaki.
