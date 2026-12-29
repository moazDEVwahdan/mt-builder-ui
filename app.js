"use strict";
const API = "http://127.0.0.1:8765/api";
const $ = (id) => document.getElementById(id);
const ACTIONS = { keep: ["Keep", "ok"], delete: ["Delete", "bad"], correct: ["Edit · Correct", "warn"], add: ["Edit · Add content", "warn"] };
const VERDICT = { ok: ["المدة مناسبة", "ok"], too_long: ["Too Long", "bad"], too_short: ["Too Short", "warn"] };
let token = sessionStorage.getItem("mt-token") || "";
let sessions = [], key = null, data = null, tab = "slides", timer = null, lang = "ar", style = "pure";
const images = new Map(), ready = new Map(), cards = new Map(), drafts = new Map(), selected = new Set();
let bulk = null, waiting = [], active = 0;
const questionsById = new Map(), loaded = new Map(), picked = new Set();
MathLive.MathfieldElement.fontsDirectory = new URL("vendor/fonts", location.href).href;
MathLive.MathfieldElement.soundsDirectory = null;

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
  for (const cache of [images, ready, cards, drafts, selected, questionsById, loaded, picked]) cache.clear();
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

/* Slide pictures are fetched with the token, a few at a time, then shown from memory. */
function queue(work) {
  return new Promise((resolve, reject) => {
    waiting.push(() => work().then(resolve, reject).finally(() => { active--; pump(); }));
    pump();
  });
}
function pump() {
  while (active < 3 && waiting.length) { active++; waiting.shift()(); }
}

function zoom(src) {
  const view = el("div", { className: "zoom", onclick: () => view.remove() }, el("img", { src, alt: "" }));
  document.body.append(view);
}

function picture(slide, version, l = lang) {
  const box = el("div", { className: "pic" });
  const tex = (version === "new" && slide.decision?.["new_tex_" + l]) || slide[l]?.tex || "";
  const id = `${key}/${slide.key}/${l}/${version}/${version === "new" ? tex : ""}`;
  const show = (urls) => box.replaceChildren(...urls.map((src) => el("img", { src, alt: "سلايد " + slide.key, onclick: () => zoom(src) })));
  if (ready.has(id)) { show(ready.get(id)); return box; }
  if (!images.has(id)) {
    const session = key;
    images.set(id, queue(async () => {
      const names = await (await api(`/s/${session}/png/${slide.key}/${l}/${version}`)).json();
      const urls = await Promise.all(names.map(async (n) => URL.createObjectURL(await (await api(`/s/${session}/page/${n}`)).blob())));
      ready.set(id, urls);
      return urls;
    }));
  }
  box.append(el("div", { className: "skeleton", textContent: "بحمّل السلايد…" }));
  images.get(id).then(show, (err) => box.replaceChildren(
    el("p", { className: "error", textContent: "ماعرفتش أعرض السلايد: " + err.message.slice(-200) }),
    el("pre", { textContent: tex })));
  return box;
}

const isOpen = (slide) => Boolean(slide.decision) && !slide.agreed;

/* One language: original, then Claude's decision, then the result when there is an edit. */
function slideRow(slide, l, action) {
  const d = slide.decision;
  const column = (title, ...content) => el("div", { className: "col" }, el("span", { className: "label", textContent: title }), ...content);
  const edited = d?.action === "edit" && d["new_tex_" + l];
  const name = l === "en" ? "English" : "عربي";
  return el("div", { className: "lane" + (edited ? "" : " two") },
    column("الأصل · " + name, slide[l] ? picture(slide, "old", l) : el("p", { className: "hint", textContent: "مفيش نسخة باللغة دي" })),
    el("div", { className: "verdict " + (action?.[1] || "") }, action ? pill(...action) : pill("لسه من غير قرار"),
      d ? el("p", { textContent: d.reason_ar }) : null),
    edited ? column("بعد التعديل · " + name, picture(slide, "new", l)) : null);
}

function slideCard(slide, number) {
  const d = slide.decision;
  const action = d ? ACTIONS[d.action === "edit" ? d.edit_type : d.action] : null;
  const comment = el("textarea", { placeholder: "تعليقك على السلايد دي لـ Claude…", value: drafts.get(slide.key) || "",
    oninput: (e) => drafts.set(slide.key, e.target.value) });
  const reply = (verdict) => (e) => guard(async () => {
    if (bulk) throw new Error("استنى القرار الجماعي يخلص.");
    update(await (await api(`/s/${key}/slide`, { slide: slide.key, verdict, comment: comment.value })).json());
    drafts.delete(slide.key);
  }, e.target);
  const check = el("input", { type: "checkbox", className: "pick", checked: selected.has(slide.key),
    onchange: (e) => { if (e.target.checked) selected.add(slide.key); else selected.delete(slide.key); draw(); } });
  return el("article", { className: "card slide-card enter " + (slide.agreed ? "agreed" : ""), onanimationend: (e) => e.currentTarget.classList.remove("enter") },
    el("header", { className: "row" }, isOpen(slide) ? el("label", { className: "row" }, check, el("b", { textContent: "سلايد " + number })) : el("b", { textContent: "سلايد " + number }),
      slide.agreed ? pill("✓ متفق عليه", "ok") : null),
    slideRow(slide, "en", action),
    slideRow(slide, "ar", action),
    slide.thread.length ? el("div", { className: "thread" }, ...slide.thread.map((m) => el("p", { className: "bubble " + (m.role === "you" ? "mine" : ""),
      textContent: (m.role === "you" ? (m.verdict === "reject" ? "أنت (رافض): " : "أنت: ") : "Claude: ") + m.text }))) : null,
    isOpen(slide) ? el("div", { className: "actions" }, comment, el("div", { className: "row" },
      button("✓ موافق تماماً", reply("agree"), "yes"), button("✕ رافض", reply("reject"), "no"), button("موافق بتعليق", reply("comment"), "ghost"))) : null);
}

/* Agree or reject every ticked slide, one after the other. */
async function decideMany(verdict) {
  const session = key, keys = [...selected];
  bulk = { done: 0, total: keys.length };
  draw();
  await guard(async () => {
    for (const slide of keys) {
      if (key !== session) break;
      update(await (await api(`/s/${session}/slide`, { slide, verdict, comment: "" })).json());
      selected.delete(slide);
      bulk.done++;
      draw();
    }
  });
  bulk = null;
  if (key === session) draw();
}

function bulkBar(state) {
  const open = state.slides.filter(isOpen);
  for (const k of [...selected]) if (!open.some((s) => s.key === k)) selected.delete(k);
  if (!open.length) return null;
  const all = el("input", { type: "checkbox", className: "pick", checked: selected.size === open.length, disabled: Boolean(bulk),
    onchange: (e) => { selected.clear(); if (e.target.checked) open.forEach((s) => selected.add(s.key)); cards.clear(); draw(); } });
  const yes = button("✓ موافق على المحدد", () => decideMany("agree"), "yes");
  const no = button("✕ ارفض المحدد", () => decideMany("reject"), "no");
  yes.disabled = no.disabled = !selected.size || Boolean(bulk);
  return el("div", { className: "bulk" }, el("label", { className: "row" }, all, el("span", { textContent: "اختار الكل" })),
    el("span", { className: "hint", textContent: bulk ? `بنفّذ ${Math.min(bulk.done + 1, bulk.total)} من ${bulk.total}…` : `محدد ${selected.size} من ${open.length}` }),
    yes, no);
}

/* Unchanged cards keep their node, so pictures, typing and scroll stay put. */
function cached(slide, number) {
  const sig = JSON.stringify([slide, number, selected.has(slide.key)]);
  if (cards.get(slide.key)?.sig !== sig) cards.set(slide.key, { sig, node: slideCard(slide, number) });
  return cards.get(slide.key).node;
}

function slidesView(state) {
  const out = [];
  const undecided = state.slides.some((s) => !s.decision);
  if (undecided && !data.job.running) out.push(button("اطلب قرارات Claude للسلايدات", (e) => send("/run", {}, e.target)));
  const agreed = state.slides.filter((s) => s.agreed).length;
  const progress = el("progress", { max: state.slides.length || 1, value: agreed });
  out.push(el("div", { className: "row" }, progress, el("span", { className: "hint", textContent: `${agreed} / ${state.slides.length} متفق عليها` })));
  const bar = bulkBar(state);
  state.sections.forEach((section, index) => {
    out.push(sectionBlock(sectionTitle(state, index), ...state.slides.map((s, n) => (s.section === index ? cached(s, n + 1) : null)).filter(Boolean)));
  });
  const open = state.slides.length - agreed;
  const next = button(open ? `فاضل ${open} سلايد من غير موافقة` : (state.items ? "إعادة توزيع الأسئلة من الأول" : "التالي: الأسئلة والواجب"),
    (e) => { if (!state.items || confirm("قراراتك على الأسئلة هتتمسح. تكمل؟")) send("/questions", { style }, e.target); });
  next.disabled = open > 0 || data.job.running;
  out.push(next, bar);
  return out.filter(Boolean);
}

/* Questions look as they do in QMS: the same HTML, drawn with Nagwa's own math library. */
function rich(html, language) {
  const box = el("span", { className: "rich" });
  box.append(DOMPurify.sanitize(String(html ?? ""), {
    RETURN_DOM_FRAGMENT: true, ADD_TAGS: ["math-field"], FORBID_TAGS: ["style", "form", "input", "button", "textarea", "select"],
    ADD_ATTR: ["value", "locale", "read-only", "default-mode", "data-node-type", "data-node-variation"],
  }));
  for (const field of box.querySelectorAll("math-field")) {
    field.setAttribute("locale", field.getAttribute("locale") || language);
    field.setAttribute("read-only", "true");
    field.setAttribute("math-virtual-keyboard-policy", "manual");
  }
  return box;
}

const TYPES = { mcq: "MCQ", mrq: "MRQ", frq: "FRQ", input: "Input", gap: "Gap", matching: "Matching", ordering: "Ordering" };
const letter = (label, language) => (language === "ar" ? { A: "أ", B: "ب", C: "ج", D: "د", E: "هـ", F: "و" }[label] || label : label);

function answerBox(language, ...content) {
  return el("div", { className: "answer" }, el("b", { textContent: language === "ar" ? "✔ الإجابة:" : "✔ Answer:" }), ...content.filter(Boolean));
}

function partView(part, language) {
  const out = [el("div", { className: "stem" }, rich(part.stem, language))];
  const line = (entry) => el("div", {}, rich(entry?.value ?? entry?.text ?? entry, language));
  if (part.choices?.length) {
    out.push(...part.choices.map((c) => el("div", { className: "choice" + (c.is_correct ? " right" : "") },
      el("span", { className: "letter", textContent: letter(c.label, language) }), rich(c.value, language))));
  } else {
    const items = Array.isArray(part.items) ? part.items : [...(part.items?.A || []), ...(part.items?.B || [])];
    out.push(...items.map(line));
    const value = part.correct_answer?.value;
    const shown = [value !== undefined && typeof value !== "object" ? line({ value: String(value) }) : null,
      ...(part.gap_keys || part.gaps || []).map(line),
      part.explanation ? el("div", {}, rich(part.explanation, language)) : null].filter(Boolean);
    if (shown.length) out.push(answerBox(language, ...shown));
  }
  return el("div", {}, ...out);
}

function questionSide(id, language, number, draft) {
  const body = el("div", {}, el("div", { className: "skeleton short", textContent: "بحمّل السؤال…" }));
  const type = el("b", { textContent: "Question " + number });
  const side = el("div", { className: "qms", dir: language === "ar" ? "rtl" : "ltr", lang: language },
    el("div", { className: "qhead" }, el("div", {}, type, el("div", { className: "hint", dir: "ltr", textContent: id || (draft ? "new" : "") })),
      pill(language === "ar" ? "ترجمة" : "English", "ok")),
    body);
  const show = (q) => {
    type.textContent = `Question ${number} · ${q.parts.length > 1 ? "Multipart" : TYPES[q.parts[0]?.type] || q.parts[0]?.type || ""}`;
    body.replaceChildren(q.intro ? el("div", { className: "stem" }, rich(q.intro, language)) : "", ...q.parts.map((p) => partView(p, language)));
  };
  if (draft && !id) { show(draft); return side; }
  if (!id) { body.replaceChildren(el("p", { className: "hint", textContent: "لسه مفيش سؤال" })); return side; }
  if (loaded.has(id)) { show(loaded.get(id)); return side; }
  if (!questionsById.has(id)) questionsById.set(id, queue(async () => (await api(`/question/${id}`)).json()));
  questionsById.get(id).then((q) => { loaded.set(id, q); show(q); }, (err) => {
    questionsById.delete(id);
    body.replaceChildren(el("p", { className: "error", textContent: "ماعرفتش أقرا السؤال من QMS: " + err.message.slice(-200) }));
  });
  return side;
}

function questionCard(state, item) {
  const note = el("textarea", { placeholder: "توضيح يختار على أساسه (اختياري)…" });
  const id = el("input", { placeholder: "أو id السؤال البديل", inputMode: "numeric", dir: "ltr" });
  const act = (action) => (e) => send("/question", { uid: item.uid, action, note: note.value,
    question_id: action === "replace" ? id.value : "", style }, e.target);
  const role = item.kind === "homework" ? "واجب" : item.role === "example" ? "مثال" : "مثال تفاعلي";
  const kept = state.items.filter((i) => i.kind === "live").concat(state.items.filter((i) => i.kind === "homework"));
  const number = kept.indexOf(item) + 1;
  return el("div", { className: "card q" + (item.status === "ok" ? " done" : ""), id: "q-" + item.uid },
    el("div", { className: "row" },
      el("input", { type: "checkbox", className: "pick", checked: picked.has(item.uid), ariaLabel: "اختار السؤال",
        onchange: (e) => { if (e.target.checked) picked.add(item.uid); else picked.delete(item.uid); questionBar(state); } }),
      pill(role), item.kind === "homework" ? pill(`سكشن ${item.section + 1}`) : null,
      item.status === "ok" ? pill("✓ تمام", "ok") : null),
    el("div", { className: "pair" }, questionSide(item.en_id, "en", number, item.draft?.en), questionSide(item.ar_id, "ar", number, item.draft?.ar)),
    item.reply ? el("p", { textContent: "Claude: " + item.reply }) : null,
    item.new_source ? el("details", {}, el("summary", { textContent: "سؤال جديد (مسودة): علشان يدخل الـ MT انشره في Questions Authoring Tool وحط الـ id في «استبدل»" }),
      el("pre", { textContent: item.new_source }), button("نسخ", () => navigator.clipboard.writeText(item.new_source), "ghost")) : null,
    el("div", { className: "row" }, button("✓ تمام", act("ok"), "yes"), button("احذف", act("delete"), "no")),
    el("details", {}, el("summary", { textContent: "استبدل" }), note,
      el("div", { className: "row" }, id, button("استبدل", act("replace")), button("اكتب سؤال جديد", act("write"), "ghost"))));
}

/* Apply one decision to every ticked question, one after the other. */
async function decideQuestions(action) {
  const session = key, state = data.state;
  const items = state.items.filter((i) => picked.has(i.uid) && (action !== "ok" || i.en_id || i.draft));
  if (action === "delete" && !confirm(`تحذف ${items.length} سؤال من الحصة؟`)) return;
  bulk = { done: 0, total: items.length };
  questionBar(state);
  const failed = [];
  for (const item of items) {
    if (key !== session) break;
    try {
      const next = await (await api(`/s/${session}/question`, { uid: item.uid, action, style })).json();
      if (key === session) data = next; // drawn once at the end: redrawing every card each time is slow
      picked.delete(item.uid);
    } catch (err) {
      failed.push(err.message);
    }
    bulk.done++;
    if (key === session) questionBar(data.state);
  }
  bulk = null;
  if (key !== session) return;
  draw();
  if (failed.length) $("error").textContent = `${failed.length} سؤال ماتنفذش عليهم: ${failed[0]}`;
}

/* Redrawn alone, so ticking does not reload the page. */
function questionBar(state) {
  const bar = $("qbar") || el("div", { id: "qbar", className: "bulk" });
  for (const uid of [...picked]) if (!state.items.some((i) => i.uid === uid)) picked.delete(uid);
  const all = el("input", { type: "checkbox", className: "pick", checked: picked.size > 0 && picked.size === state.items.length, disabled: Boolean(bulk),
    onchange: (e) => { picked.clear(); if (e.target.checked) state.items.forEach((i) => picked.add(i.uid)); draw(); } });
  const act = (text, action, cls) => {
    const b = button(text, () => decideQuestions(action), cls);
    b.disabled = !picked.size || Boolean(bulk);
    return b;
  };
  bar.replaceChildren(el("label", { className: "row" }, all, el("span", { textContent: "اختار الكل" })),
    el("span", { className: "hint", textContent: bulk ? `بنفّذ ${Math.min(bulk.done + 1, bulk.total)} من ${bulk.total}…` : `محدد ${picked.size} من ${state.items.length}` }),
    act("✓ تمام", "ok", "yes"), act("استبدل (كلود يختار)", "replace", "ghost"), act("اكتب جديد", "write", "ghost"), act("✕ احذف", "delete", "no"));
  return bar;
}

/* A block per section, with its name pinned to the top while you are inside it. */
function sectionBlock(title, ...content) {
  return el("section", { className: "sec" }, el("h3", { textContent: title }), ...content);
}
const sectionTitle = (state, index) => `سكشن ${index + 1} من ${state.sections.length} · ${state.sections[index].ar} · ${state.sections[index].en}`;

function summary(report) {
  const lines = report.sections.map((s, i) => el("div", { className: "row" },
    el("b", { textContent: `سكشن ${i + 1} · ${data.state.sections[i].ar}` }),
    el("span", { textContent: `${s.slides} شرح · ${s.examples} مثال · ${s.interactive} تفاعلي = ${s.minutes} / ${s.target} دقيقة` }),
    pill(...VERDICT[s.verdict]),
    s.verdict === "too_short" ? button("ضيف أسئلة جديدة", (e) => send(`/fill/${i}`, { style }, e.target), "ghost") : null));
  return el("div", { className: "card" }, ...lines,
    el("div", { className: "row" }, el("b", { textContent: `الحصة: ${report.minutes} / ${report.planned} دقيقة` }), pill(...VERDICT[report.verdict]),
      pill(`واجب الحصة ${report.homework} (${report.homework_range.join("–")})`,
        report.homework >= report.homework_range[0] && report.homework <= report.homework_range[1] ? "ok" : "warn")));
}

function questionsView(state) {
  if (!state.items) return [el("p", { className: "hint", textContent: "خلّص Slides Check الأول ووافق على كل السلايدات." })];
  const choose = el("select", { onchange: (e) => { style = e.target.value; } },
    el("option", { value: "pure", textContent: "العربي: Pure" }), el("option", { value: "mixed", textContent: "العربي: Mixed" }));
  choose.value = style;
  const out = [summary(data.report), state.note ? el("p", { className: "note", textContent: state.note }) : null,
    el("div", { className: "row" }, ...["ar", "en"].map((l) => button(l.toUpperCase(), () => { lang = l; draw(); }, lang === l ? "on" : "ghost")), choose)];
  const empty = state.items.filter((i) => !i.en_id && !i.draft).length;
  const fresh = state.items.map((i) => i.new_source).filter(Boolean);
  if (empty) out.push(button(`خلي كلود يكتب الأسئلة الناقصة (${empty})`, (e) => send("/write", { style }, e.target), "yes"));
  if (fresh.length) out.push(button(`نسخ كل الأسئلة الجديدة (${fresh.length})`, () => navigator.clipboard.writeText(fresh.join("\n")), "ghost"));
  const slides = state.slides.filter((s) => s.decision?.action !== "delete");
  state.sections.forEach((section, index) => {
    const live = state.items.filter((i) => i.section === index && i.kind === "live");
    const own = slides.filter((s) => s.section === index);
    const keys = own.map((s) => s.key);
    const block = live.filter((i) => !keys.includes(i.after)).map((i) => questionCard(state, i));
    for (const slide of own) {
      block.push(el("div", { className: "card slide" }, slide[lang] ? picture(slide, slide.decision?.["new_tex_" + lang] ? "new" : "old", lang) : el("div"),
        el("div", {}, el("b", { textContent: "سلايد شرح" }))));
      block.push(...live.filter((i) => i.after === slide.key).map((i) => questionCard(state, i)));
    }
    out.push(sectionBlock(sectionTitle(state, index), ...block));
  });
  const homework = state.items.filter((i) => i.kind === "homework");
  out.push(sectionBlock(`واجب الحصة (${homework.length})`, ...homework.map((i) => questionCard(state, i))));
  const recap = (l) => el("div", {}, el("span", { className: "label", textContent: l === "en" ? "English" : "عربي" }),
    state.recap?.[l] ? picture({ key: "recap", decision: { ["new_tex_" + l]: state.recap[l] } }, "new", l)
      : el("p", { className: "hint", textContent: "لسه مفيش ملخص" }));
  out.push(el("div", { className: "card" }, el("b", { textContent: "سلايد الملخص" }),
    el("div", { className: "pair" }, recap("en"), recap("ar")),
    button("أعد كتابة الملخص", (e) => send("/recap", {}, e.target), "ghost")));
  out.push(questionBar(state));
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
