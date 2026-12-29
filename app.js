"use strict";
const API = "http://127.0.0.1:8765/api";
const $ = (id) => document.getElementById(id);
const ACTIONS = { keep: ["Keep", "ok"], delete: ["Delete", "bad"], correct: ["Edit · Correct", "warn"], add: ["Edit · Add content", "warn"] };
const VERDICT = { ok: ["المدة مناسبة", "ok"], too_long: ["Too Long", "bad"], too_short: ["Too Short", "warn"] };
let token = sessionStorage.getItem("mt-token") || "";
let sessions = [], key = null, data = null, tab = "slides", timer = null, lang = "ar", style = "pure";
const images = new Map();

async function api(path, body) {
  const options = { headers: { "X-Token": token } };
  if (body !== undefined) {
    options.method = "POST";
    options.headers["Content-Type"] = "application/json";
    options.body = JSON.stringify(body);
  }
  let res;
  try {
    res = await fetch(API + path, options);
  } catch {
    throw new Error("مش قادر أوصل للـ backend. اتأكد إنه شغال، وإنك سمحت للصفحة بالوصول للـ localhost.");
  }
  if (!res.ok) {
    const out = await res.json().catch(() => ({}));
    throw new Error(typeof out.detail === "string" ? out.detail : "خطأ " + res.status);
  }
  return res;
}

function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children.filter((c) => c !== null && c !== undefined && c !== false));
  return node;
}
const button = (text, onclick, cls = "") => el("button", { type: "button", textContent: text, className: cls, onclick });
const pill = (text, cls = "") => el("span", { className: "pill " + cls, textContent: text });

async function guard(work, control) {
  $("error").textContent = "";
  if (control) control.disabled = true;
  try {
    await work();
  } catch (err) {
    $("error").textContent = err.message;
    $("info").textContent = err.message;
  }
  if (control) control.disabled = false;
}

async function connect() {
  const health = await (await api("/health")).json();
  if (!health.v2_found) throw new Error("الـ backend مش لاقي فولدر الأداة القديمة. حط MT_V2_ROOT في ملف .env.");
  sessions = await (await api("/sessions")).json();
  sessionStorage.setItem("mt-token", token);
  $("status").textContent = "متصل";
  $("status").className = "pill ok";
  $("connect-card").hidden = true;
  $("grade").replaceChildren(...[...new Set(sessions.map((s) => s.grade))].map((g) => el("option", { value: g, textContent: "Grade " + g })));
  showList();
}

function showList() {
  clearTimeout(timer);
  key = null;
  $("session").hidden = true;
  $("list").hidden = false;
  const stages = { slides: "Slides Check", questions: "الأسئلة", built: "MT جاهز" };
  $("sessions").replaceChildren(...sessions.filter((s) => s.grade === Number($("grade").value)).map((s) =>
    el("li", {}, el("b", { textContent: "S" + s.number }),
      el("span", { className: "grow", textContent: `${s.ar_title} · ${s.title}` }),
      s.stage ? pill(stages[s.stage] || s.stage) : null,
      button("فتح", () => open(s)))));
}

async function open(session) {
  key = session.key;
  images.clear();
  tab = "slides";
  $("list").hidden = true;
  $("session").hidden = false;
  $("title").textContent = `G${session.grade} · S${session.number} · ${session.ar_title}`;
  $("body").replaceChildren(el("p", { className: "hint", textContent: "بحمّل…" }));
  await guard(refresh);
}

async function refresh() {
  if (!key) return;
  update(await (await api(`/s/${key}`)).json());
}

async function send(path, body, control) {
  await guard(async () => update(await (await api(`/s/${key}${path}`, body)).json()), control);
}

function update(next) {
  if (next.key !== key) return;
  const wasRunning = data && data.key === key && data.job.running;
  data = next;
  const job = data.job;
  $("job").hidden = !job.running;
  $("job").textContent = job.text + "…";
  if (job.error) $("error").textContent = job.error;
  clearTimeout(timer);
  if (job.running) {
    timer = setTimeout(() => guard(refresh), 2500);
    if (wasRunning && $("body").childElementCount > 1) return; // keep what is being read
  } else if (wasRunning && job.name === "questions" && !job.error) {
    tab = "questions";
  }
  draw();
}

function draw() {
  const state = data.state;
  $("tabs").replaceChildren(...[["slides", "١ · Slides Check"], ["questions", "٢ · الأسئلة والواجب"], ["mt", "٣ · الـ MT"]]
    .map(([id, text]) => button(text, () => { tab = id; draw(); }, tab === id ? "on" : "ghost")));
  const scroll = window.scrollY;
  const body = $("body");
  if (!state) {
    body.replaceChildren(el("div", { className: "card" },
      el("p", { textContent: "Run بيجمع سلايدات الحصص القديمة (من غير أسئلة) وبعدها Claude يقترح قرار لكل سلايد." }),
      button("Run", (e) => send("/run", {}, e.target))));
    return;
  }
  const warnings = (state.warnings || []).map((w) => el("p", { className: "hint", textContent: "⚠ " + w }));
  body.replaceChildren(...warnings, ...(tab === "slides" ? slidesView(state) : tab === "questions" ? questionsView(state) : mtView(state)));
  window.scrollTo(0, scroll);
}

/* Slide pictures are fetched with the token, then shown from memory. */
function picture(slide, version) {
  const box = el("div");
  const id = `${slide.key}/${lang}/${version}/${version === "new" ? (slide.decision?.["new_tex_" + lang] || "").length + slide.thread.length : ""}`;
  if (!images.has(id)) {
    images.set(id, (async () => {
      const names = await (await api(`/s/${key}/png/${slide.key}/${lang}/${version}`)).json();
      return Promise.all(names.map(async (n) => URL.createObjectURL(await (await api(`/s/${key}/page/${n}`)).blob())));
    })());
  }
  images.get(id).then(
    (urls) => box.replaceChildren(...urls.map((src) => el("img", { src, alt: "سلايد " + slide.key }))),
    (err) => box.replaceChildren(el("p", { className: "error", textContent: "ماعرفتش أعرض السلايد: " + err.message.slice(-200) }),
      el("pre", { textContent: (version === "new" && slide.decision?.["new_tex_" + lang]) || slide[lang]?.tex || "" })));
  box.append(el("p", { className: "hint", textContent: "بحمّل السلايد…" }));
  return box;
}

function slideCard(state, slide, number) {
  const d = slide.decision;
  const action = d ? ACTIONS[d.action === "edit" ? d.edit_type : d.action] : null;
  const edited = d && d["new_tex_" + lang];
  const pictures = el("div", {}, slide[lang] ? picture(slide, "old") : el("p", { className: "hint", textContent: "مفيش نسخة باللغة دي" }),
    edited ? el("p", { className: "hint", textContent: "بعد التعديل المقترح:" }) : null,
    edited ? picture(slide, "new") : null);
  const comment = el("textarea", { placeholder: "تعليقك لـ Claude…" });
  const reply = (verdict) => (e) => send("/slide", { slide: slide.key, verdict, comment: comment.value }, e.target);
  const side = el("div", {},
    el("div", { className: "row" }, el("b", { textContent: "سلايد " + number }), action ? pill(...action) : pill("لسه من غير قرار"),
      slide.agreed ? pill("✓ متفق عليه", "ok") : null),
    d ? el("p", { textContent: d.reason_ar }) : null,
    el("div", { className: "thread" }, ...slide.thread.map((m) => el("p", { className: m.role === "you" ? "hint" : "",
      textContent: (m.role === "you" ? (m.verdict === "reject" ? "أنت (رافض): " : "أنت: ") : "Claude: ") + m.text }))),
    d && !slide.agreed ? comment : null,
    d && !slide.agreed ? el("div", { className: "row" }, button("موافق تماماً", reply("agree")),
      button("رافض", reply("reject"), "ghost"), button("موافق بتعليق", reply("comment"), "ghost")) : null);
  return el("div", { className: "card slide" }, pictures, side);
}

function slidesView(state) {
  const toggle = el("div", { className: "row" }, ...["ar", "en"].map((l) => button(l.toUpperCase(), () => { lang = l; draw(); }, lang === l ? "on" : "ghost")));
  const out = [toggle];
  const undecided = state.slides.some((s) => !s.decision);
  if (undecided && !data.job.running) out.push(button("اطلب قرارات Claude للسلايدات", (e) => send("/run", {}, e.target)));
  state.sections.forEach((section, index) => {
    out.push(el("h3", { textContent: section[lang] }));
    state.slides.forEach((s, n) => { if (s.section === index) out.push(slideCard(state, s, n + 1)); });
  });
  const open = state.slides.filter((s) => !s.agreed).length;
  const next = button(open ? `فاضل ${open} سلايد من غير موافقة` : (state.items ? "إعادة توزيع الأسئلة من الأول" : "التالي: الأسئلة والواجب"),
    (e) => { if (!state.items || confirm("قراراتك على الأسئلة هتتمسح. تكمل؟")) send("/questions", {}, e.target); });
  next.disabled = open > 0 || data.job.running;
  out.push(next);
  return out;
}

function questionText(q, id) {
  if (!id) return el("p", { className: "hint", textContent: "لسه مفيش سؤال" });
  const lines = [];
  for (const part of q?.parts?.length ? q.parts : [q || {}]) {
    lines.push(el("p", { className: "stem", textContent: part.stem || q?.stem || q?.error || "مقدرتش أقرا السؤال" }));
    for (const c of part.choices || []) lines.push(el("div", { textContent: "• " + (c.text || "[صورة]") }));
  }
  return el("div", { dir: "auto" }, ...lines);
}

function questionCard(state, item) {
  const note = el("textarea", { placeholder: "توضيح يختار على أساسه (اختياري)…" });
  const id = el("input", { placeholder: "أو id السؤال البديل", inputMode: "numeric", dir: "ltr" });
  const act = (action) => (e) => send("/question", { uid: item.uid, action, note: note.value,
    question_id: action === "replace" ? id.value : "", style }, e.target);
  const role = item.kind === "homework" ? "واجب" : item.role === "example" ? "مثال" : "مثال تفاعلي";
  return el("div", { className: "card q" + (item.status === "ok" ? " done" : "") },
    el("div", { className: "row" }, pill(role), el("span", { className: "hint", dir: "ltr", textContent: (lang === "ar" ? item.ar_id : item.en_id) || "" }),
      item[lang]?.question_type ? pill(item[lang].question_type) : null, item.status === "ok" ? pill("✓ تمام", "ok") : null),
    questionText(item[lang], lang === "ar" ? item.ar_id : item.en_id),
    item.reply ? el("p", { textContent: "Claude: " + item.reply }) : null,
    item.new_source ? el("div", {}, el("p", { className: "hint", textContent: "سؤال جديد: انشره في Questions Authoring Tool، وبعدين حط الـ id هنا واضغط استبدل." }),
      el("pre", { textContent: item.new_source }), button("نسخ", () => navigator.clipboard.writeText(item.new_source), "ghost")) : null,
    el("div", { className: "row" }, button("تمام", act("ok")), button("احذف", act("delete"), "ghost")),
    el("details", {}, el("summary", { textContent: "استبدل" }), note,
      el("div", { className: "row" }, id, button("استبدل", act("replace")), button("اكتب سؤال جديد", act("write"), "ghost"))));
}

function summary(report) {
  const lines = report.sections.map((s, i) => el("div", { className: "row" },
    el("b", { textContent: "سكشن " + (i + 1) }),
    el("span", { textContent: `${s.slides} شرح · ${s.examples} مثال · ${s.interactive} تفاعلي = ${s.minutes} / ${s.target} دقيقة` }),
    pill(...VERDICT[s.verdict]),
    pill(`واجب ${s.homework} (${report.section_homework_range.join("–")})`, s.homework_ok ? "ok" : "warn")));
  return el("div", { className: "card" }, ...lines,
    el("div", { className: "row" }, el("b", { textContent: `الحصة: ${report.minutes} / ${report.planned} دقيقة` }), pill(...VERDICT[report.verdict]),
      pill(`إجمالي الواجب ${report.homework} (${report.homework_range.join("–")})`)));
}

function questionsView(state) {
  if (!state.items) return [el("p", { className: "hint", textContent: "خلّص Slides Check الأول ووافق على كل السلايدات." })];
  const choose = el("select", { onchange: (e) => { style = e.target.value; } },
    el("option", { value: "pure", textContent: "العربي: Pure" }), el("option", { value: "mixed", textContent: "العربي: Mixed" }));
  choose.value = style;
  const out = [summary(data.report), state.note ? el("p", { className: "note", textContent: state.note }) : null,
    el("div", { className: "row" }, ...["ar", "en"].map((l) => button(l.toUpperCase(), () => { lang = l; draw(); }, lang === l ? "on" : "ghost")), choose)];
  const slides = state.slides.filter((s) => s.decision?.action !== "delete");
  state.sections.forEach((section, index) => {
    const live = state.items.filter((i) => i.section === index && i.kind === "live");
    const own = slides.filter((s) => s.section === index);
    const keys = own.map((s) => s.key);
    out.push(el("h3", { textContent: section[lang] }));
    live.filter((i) => !keys.includes(i.after)).forEach((i) => out.push(questionCard(state, i)));
    for (const slide of own) {
      out.push(el("div", { className: "card slide" }, slide[lang] ? picture(slide, slide.decision?.["new_tex_" + lang] ? "new" : "old") : el("div"),
        el("div", {}, el("b", { textContent: "سلايد شرح" }))));
      live.filter((i) => i.after === slide.key).forEach((i) => out.push(questionCard(state, i)));
    }
    out.push(el("h3", { textContent: "الواجب" }));
    state.items.filter((i) => i.section === index && i.kind === "homework").forEach((i) => out.push(questionCard(state, i)));
  });
  out.push(el("div", { className: "card" }, el("b", { textContent: "سلايد الملخص" }),
    el("pre", { textContent: state.recap?.[lang] || "" })));
  return out;
}

async function download(which, name) {
  const blob = await (await api(`/s/${key}/mt/${which}`)).blob();
  const link = el("a", { href: URL.createObjectURL(blob), download: name });
  link.click();
}

function mtView(state) {
  const open = (state.items || []).filter((i) => i.status !== "ok").length;
  const make = button("ابني الـ MT", (e) => send("/build", {}, e.target));
  make.disabled = !state.items || open > 0 || data.job.running;
  const out = [el("div", { className: "card" }, el("p", { textContent: !state.items ? "خلّص الأسئلة الأول." : open ? `فاضل ${open} سؤال من غير قرار.` : "كله متراجع." }), make)];
  if (state.mt) {
    out.push(el("div", { className: "card" },
      ...Object.entries(state.mt.files).map(([which, name]) => button(`نزّل ${which.toUpperCase()} · ${name}`, (e) => guard(() => download(which, name), e.target))),
      ...state.mt.warnings.map((w) => el("p", { className: "hint", textContent: "⚠ " + w })),
      el("p", { className: "hint", textContent: "ارفعه من Upload package في Session Authoring Tool. جرّبه الأول على حصة تجريبية." })));
  }
  return out;
}

$("connect").onsubmit = (event) => {
  event.preventDefault();
  token = $("token").value.trim();
  guard(connect);
};
$("grade").onchange = showList;
$("back").onclick = () => guard(async () => { sessions = await (await api("/sessions")).json(); showList(); });
if (token) { $("token").value = token; guard(connect); }
