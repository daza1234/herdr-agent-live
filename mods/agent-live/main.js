// Agent Live: what Claude Code, Codex and Antigravity are writing, typed out as it arrives.
// collect.mjs waits for new entries in the agents' own session logs; nothing is stored.
// It shares one column with Files and Changes, so it takes no extra width while they are open.
// Layout block props: lang ("en", the default, or "id"), home (another home folder to read logs from).
import { View, div, image } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { appHome, checking, exec, layout, panes, props, run, settings, shared as shareValue, theme, window as appWindow } from "herdr";
import { layoutRows, rowsShown, tokens } from "./code.js";

const MOD = "agent-live"; // also the id of the layout block
const COLUMN = "agent-live-column"; // the column around Files, Changes and this block
const AGENTS = {
  claude: { name: "Claude", icon: "icons/claude.svg", app: /claude/i },
  codex: { name: "Codex", icon: "icons/codex.svg", app: /codex/i },
  agy: { name: "Antigravity", icon: "icons/antigravity.svg", app: /antigravity|agy/i },
};
const RAIL = 36, STRIP = 32, WIDTH = 360, MIN_OPEN = 240;
const TICK = 100; // ms between redraws, only while something is being typed
const QUIET = 3 * 60e3; // folds after this long without activity
const FORGET = 15 * 60e3; // a session leaves the tabs after this long
const KEEP = 30; // activities remembered per session
const FONT = 12, LINE = 18, CHAR = 0.602; // text size, row height, width of a character in ems

const STRINGS = {
  en: { title: "Live", write: "Writing", edit: "Editing", delete: "Deleting", run: "Running", read: "Reading", search: "Searching", tool: "Using",
    thinking: "Thinking…", empty: "Waiting for an agent to start", hint: "Code shows up here as Claude Code, Codex or Antigravity writes it.",
    secret: "Contents hidden: this file may hold secrets", cut: "Only the first part is shown", fold: "Fold", open: "Open", follow: "Back to live",
    fail: "Can't read the logs. Is Node.js installed?", command: "a command" },
  id: { title: "Langsung", write: "Menulis", edit: "Mengubah", delete: "Menghapus", run: "Menjalankan", read: "Membaca", search: "Mencari", tool: "Memakai",
    thinking: "Sedang berpikir…", empty: "Menunggu agen mulai bekerja", hint: "Kode muncul di sini saat Claude Code, Codex, atau Antigravity menulisnya.",
    secret: "Isi disembunyikan: berkas ini mungkin berisi rahasia", cut: "Hanya bagian awal yang ditampilkan", fold: "Lipat", open: "Buka", follow: "Kembali ke langsung",
    fail: "Log tidak bisa dibaca. Apakah Node.js terpasang?", command: "perintah" },
};
const GLYPH = { write: "+", edit: "~", delete: "−", run: "$", read: "○", search: "?", tool: "◆" };

const own = () => { try { return props() ?? {}; } catch { return {}; } };
const zoom = () => Number(settings()?.zoom) || 1;
const base = (p) => p.split(/[\\/]/).filter(Boolean).pop() ?? p;
const load = (key, or) => { try { return JSON.parse(localStorage.getItem(key)) ?? or; } catch { return or; } };
const save = (key, value) => { try { localStorage.setItem(key, JSON.stringify(value)); } catch { } };
const visible = () => appWindow()?.visible !== false;

const strings = () => STRINGS[own().lang] ?? STRINGS.en;
const find = (n, id) => (n?.id === id ? n : (n?.children ?? []).map((c) => find(c, id)).find(Boolean));

export default class AgentLive extends View {
  init(_props, cx) {
    this.sessions = new Map(); // log file -> { key, agent, name, items, at, last }
    this.pinned = null; // a session picked by hand, else the latest one
    this.size = { width: WIDTH, height: 600 };
    this.openWidth = load("width", WIDTH);
    this.closed = load("closed", false); // folded by hand: stays folded
    this.folded = true; // opens with the first activity
    this.last = 0;
    this.typing = false;
    this.failed = false;
    if (checking()) return;
    cx.timer.every(5000, (cx) => this.tidy(cx));
    cx.timer.every(300, () => this.fit());
    cx.spawn((cx) => this.follow(cx));
  }

  // ---------- Data
  async follow(cx) {
    let cursor = {};
    for (;;) {
      if (!visible()) { await cx.sleep(1500); continue; }
      try {
        const home = own().home;
        const r = await exec("node", [`${appHome()}/mods/${MOD}/collect.mjs`, JSON.stringify(cursor), ...(home ? [home] : [])], { timeout: 60000 });
        if (r.code !== 0) throw new Error(r.stderr);
        const data = JSON.parse(r.stdout);
        cursor = data.cursor;
        const recovered = this.failed;
        this.failed = false;
        if (data.events.length) this.add(data.events, cx);
        else if (recovered) cx.notify();
      } catch (e) {
        console.log(`${MOD}: ${e?.message ?? e}`);
        this.failed = true;
        cx.notify();
        await cx.sleep(5000);
      }
    }
  }

  add(events, cx) {
    let fresh = false;
    for (const e of events) {
      let s = this.sessions.get(e.session);
      if (!s) this.sessions.set(e.session, s = { key: e.session, agent: e.agent, name: "", items: [], at: 0, last: 0 });
      s.name = e.name || s.name;
      s.last = Math.max(s.last, e.t);
      const late = e.old || Date.now() - e.t > 60e3;
      const text = e.text.replace(/\t/g, "  ");
      const live = s.at >= s.items.length - 1;
      s.items.push({ kind: e.kind, path: e.path, diff: e.diff, secret: e.secret, cut: e.cut, text, shown: late ? text.length : 0 });
      if (late && live) s.at = s.items.length - 1;
      if (!late) { fresh = true; this.last = Date.now(); }
      while (s.items.length > KEEP) { s.items.shift(); s.at = Math.max(0, s.at - 1); }
    }
    if (fresh) {
      if (!this.closed) this.fold(false);
      this.type(cx);
    }
    cx.notify();
  }

  // Types what has arrived. Long texts and long queues go faster, so it never falls far behind.
  type(cx) {
    if (this.typing) return;
    this.typing = true;
    cx.spawn(async (cx) => {
      try {
        for (;;) {
          let busy = false;
          for (const s of this.sessions.values()) {
            if (s.back != null) continue; // looking at something older
            const item = s.items[s.at];
            const waiting = s.items.length - 1 - s.at;
            if (!item) continue;
            if (item.shown < item.text.length) {
              const seconds = waiting > 3 ? 0.5 : waiting ? 2 : Math.min(30, 3 + item.text.length / 1500);
              item.speed = Math.max(item.speed ?? 0, 12, Math.ceil((item.text.length - item.shown) / (seconds * 1000 / TICK)));
              item.shown = Math.min(item.text.length, item.shown + item.speed);
              item.rest = 6;
              busy = true;
            } else if (waiting) {
              busy = true;
              if (item.rest > 0 && waiting < 4) item.rest--; // a short pause to read the end
              else { s.at++; s.scroll = 0; }
            }
          }
          if (!busy) break;
          if (visible() && !this.folded) cx.notify();
          await cx.sleep(TICK);
        }
      } finally { this.typing = false; }
      cx.notify();
    });
  }

  tidy(cx) {
    const now = Date.now();
    let changed = false;
    for (const [key, s] of this.sessions) if (now - s.last > FORGET && this.pinned !== key) { this.sessions.delete(key); changed = true; }
    if (!this.folded && !this.typing && !this.closed && !this.pinned && now - this.last > QUIET && ![...this.sessions.values()].some((s) => this.working(s))) { this.fold(true); changed = true; }
    if (changed) cx.notify();
  }

  working(s) {
    return panes().some((p) => p.status === "working" && AGENTS[s.agent].app.test(p.app ?? "") && base(p.cwd ?? "") === s.name);
  }

  // ---------- Size
  isRail() { return this.size.width < MIN_OPEN / 2; }
  fold(on) { this.folded = on; this.fit(); }
  // Folded beside Files or Changes it is a line below them; folded alone, a thin strip at the edge.
  fit() {
    if (checking()) return;
    const root = layout(), column = find(root, COLUMN), panel = find(column, "panel");
    // Android Live, when it is in this column too, says whether it is open.
    const shared = (!!panel && !panel.hidden) || (!!find(column, "android-live") && shareValue("android-live.open") === true);
    const state = `${this.folded} ${shared} ${!!column}`;
    if (state === this.fitted) return;
    this.fitted = state;
    run("layout.resize", { id: column ? COLUMN : MOD, px: this.folded && !shared ? RAIL : this.openWidth });
    if (column) run("layout.resize", this.folded && shared ? { id: MOD, px: STRIP } : { id: MOD, weight: 3 });
  }
  toggle(cx) {
    this.closed = !this.folded;
    save("closed", this.closed);
    if (!this.closed) this.last = Date.now();
    this.fold(this.closed);
    cx.notify();
  }

  current() {
    const all = [...this.sessions.values()];
    return this.sessions.get(this.pinned) ?? all.reduce((a, b) => (!a || b.last > a.last ? b : a), null);
  }

  // ---------- Drawing
  render() {
    const t = theme(), L = strings();
    const root = v_flex().id(MOD).size_full().min_h(0).overflow_hidden().bg(t.background).text_color(t.foreground).text_size(12)
      .on_size_change((size, cx) => {
        this.size = { width: size.width / zoom(), height: size.height / zoom() };
        if (this.size.width >= MIN_OPEN && Math.abs(this.size.width - this.openWidth) > 1) { this.openWidth = Math.round(this.size.width); save("width", this.openWidth); }
        cx.notify();
      });
    const sessions = [...this.sessions.values()].sort((a, b) => a.key.localeCompare(b.key));
    const dot = (on) => {
      const d = div().size(7).flex_none().rounded(4).bg(on ? t.working : t.dim);
      return on ? d.loop("opacity", { from: 0.35, to: 1, period: 1200 }) : d;
    };
    const active = this.typing || sessions.some((s) => this.working(s));

    if (this.isRail()) {
      return root.child(v_flex().id(`${MOD}-rail`).size_full().items_center().pt(12).gap(12).cursor_pointer().hover((h) => h.bg(t.hover))
        .tooltip(L.open).on_click((_e, cx) => this.toggle(cx))
        .child(dot(active)).children(sessions.slice(0, 8).map((s) => image(AGENTS[s.agent].icon).size(16).flex_none())));
    }

    const s = this.current();
    const head = h_flex().h(32).flex_none().px(12).gap(8).items_center()
      .child(dot(active)).child(div().font_semibold().child(L.title)).child(div().flex_1())
      .child(div().id(`${MOD}-fold`).px(6).py(2).rounded(5).text_color(t.muted).cursor_pointer().hover((h) => h.bg(t.hover)).on_click((_e, cx) => this.toggle(cx)).child(this.folded ? L.open : L.fold));
    if (this.folded) return root.child(head);
    if (!s) {
      return root.child(head).child(v_flex().flex_1().items_center().justify_center().gap(6).px(24)
        .child(div().text_color(t.muted).child(this.failed ? L.fail : L.empty))
        .child(div().text_color(t.dim).text_center().child(L.hint)));
    }

    const tabs = sessions.length > 1 ? [h_flex().flex_none().flex_wrap().px(8).pb(6).gap(4).children(sessions.map((x, i) =>
      h_flex().id(`${MOD}-tab-${i}`).px(7).py(3).gap(6).items_center().rounded(6).cursor_pointer().bg(x === s ? t.selected : t.background).hover((h) => h.bg(t.hover))
        .on_click((_e, cx) => { this.pinned = this.pinned === x.key ? null : x.key; cx.notify(); })
        .child(image(AGENTS[x.agent].icon).size(13).flex_none())
        .child(div().max_w(130).truncate().text_color(x === s ? t.foreground : t.muted).child(x.name || AGENTS[x.agent].name))
        .children(this.pinned === x.key ? [div().text_color(t.accent).child("•")] : [])))] : [];

    const index = s.back ?? s.at;
    const item = s.items[index];
    const typing = item.shown < item.text.length;
    const thinking = !typing && s.back == null && this.working(s);
    const label = (it) => (it.kind === "run" ? it.path || it.text.split("\n")[0] || L.command : it.kind === "tool" || it.kind === "search" ? it.path : base(it.path));
    const tint = (kind) => ({ write: t.ansi2, edit: t.ansi3, delete: t.ansi1, run: t.ansi5, tool: t.ansi6 })[kind] ?? t.dim;

    const now = h_flex().flex_none().px(12).py(7).gap(7).items_center().border_t(1).border_b(1).border_color(t.border)
      .child(image(AGENTS[s.agent].icon).size(14).flex_none())
      .child(div().flex_none().text_color(tint(item.kind)).child(L[item.kind]))
      .child(div().flex_1().min_w(0).truncate().font_medium().child(label(item)))
      .children(s.back == null ? [] : [div().id(`${MOD}-follow`).flex_none().text_color(t.accent).cursor_pointer().on_click((_e, cx) => { s.back = null; s.scroll = 0; this.type(cx); cx.notify(); }).child(L.follow)]);

    // Recent activities, newest first. Click one to read it again.
    const recent = s.items.slice(0, s.at + 1).map((it, i) => ({ it, i })).reverse().slice(0, this.size.height < 420 ? 2 : this.size.height < 560 ? 3 : 6);
    const feed = v_flex().flex_none().py(5).border_t(1).border_color(t.border).children(recent.map(({ it, i }) =>
      h_flex().id(`${MOD}-act-${i}`).px(12).h(21).gap(8).items_center().cursor_pointer().when(i === index, (e) => e.bg(t.selected)).hover((h) => h.bg(t.hover))
        .on_click((_e, cx) => { s.back = i === s.at ? null : i; s.scroll = 0; if (s.back == null) this.type(cx); cx.notify(); })
        .child(div().w(10).flex_none().text_color(tint(it.kind)).child(GLYPH[it.kind]))
        .child(div().flex_1().min_w(0).truncate().text_color(i === index ? t.foreground : t.muted).child(label(it)))));

    return root.child(head).children(tabs).child(now)
      .child(this.code(s, item, typing, t, L, recent.length * 21 + 11 + 32 + 34 + (tabs.length ? 30 : 0) + (thinking ? 24 : 0)))
      .children(thinking ? [div().flex_none().px(12).h(24).text_color(t.dim).loop("opacity", { from: 0.45, to: 1, period: 1600 }).child(L.thinking)] : [])
      .child(feed);
  }

  code(s, item, typing, t, L, used) {
    const box = v_flex().id(`${MOD}-code`).flex_1().min_h(0).overflow_hidden().py(8);
    const note = item.secret ? L.secret : item.text ? "" : item.path;
    if (note) return box.child(div().px(12).text_color(t.dim).child(note));

    const gutter = item.kind === "run" ? 0 : 34;
    const cols = Math.max(20, Math.floor((this.size.width - 24 - gutter - 12) / (FONT * CHAR)));
    if (item.cols !== cols) { item.rows = layoutRows(item.text, cols, item.diff); item.cols = cols; }
    const count = rowsShown(item.rows, item.shown);
    const fit = Math.max(4, Math.floor((this.size.height - used - 16) / LINE));
    const most = Math.max(0, count - fit);
    const up = Math.min(most, s.scroll ?? 0); // rows scrolled up from the newest
    const colors = { comment: t.dim, string: t.ansi2, number: t.ansi3, keyword: t.ansi5, call: t.ansi4 };
    const slice = item.rows.slice(Math.max(0, count - fit - up), count - up);
    return box.font_family(settings()?.font_family ?? "JetBrains Mono").text_size(FONT)
      .on_scroll_wheel((e, cx) => {
        const lines = e.delta.y / (LINE * zoom());
        s.scroll = Math.max(0, Math.min(most, (s.scroll ?? 0) + (Math.round(lines) || Math.sign(lines))));
        cx.notify();
      })
      .children(slice.map((r) => {
        const tone = r.sign === "+" ? t.ansi2 : r.sign === "-" ? t.ansi1 : null;
        const last = typing && r === item.rows[count - 1];
        const row = h_flex().h(LINE).flex_none().px(12).items_center().whitespace_nowrap().when(r.sign === "-", (e) => e.opacity(0.6));
        if (gutter) row.child(div().w(gutter).flex_none().text_color(tone ?? t.dim).child(item.diff ? r.sign : r.n ? String(r.n) : ""));
        for (const [kind, text] of tokens(item.text.slice(r.from, Math.min(r.to, item.shown)), item.path, item.kind === "run")) {
          if (text) row.child(div().flex_none().text_color(r.sign === "-" ? t.ansi1 : colors[kind] ?? t.foreground).child(text));
        }
        return last ? row.child(div().w(7).h(14).flex_none().bg(t.accent)) : row;
      }))
      .children(item.cut && !typing ? [div().px(12).text_color(t.dim).child(L.cut)] : []);
  }
}
