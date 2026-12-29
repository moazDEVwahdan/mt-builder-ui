"use strict";
const API = "http://127.0.0.1:8765/api";
const $ = (id) => document.getElementById(id);
const pref = (name, fallback) => { try { return localStorage.getItem(name) || fallback; } catch { return fallback; } };
const keep = (name, value) => { try { localStorage.setItem(name, value); } catch { /* private window */ } };
let ui = pref("mt-ui", "ar");
let theme = pref("mt-theme", matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light");
const t = (ar, en) => (ui === "en" ? en : ar);
const ACTIONS = { keep: ["Keep", "ok"], delete: ["Delete", "bad"], correct: ["Edit · Correct", "warn"], add: ["Edit · Add content", "warn"] };
const verdictPill = (v) => ({ ok: [t("المدة مناسبة", "On time"), "ok"], too_long: ["Too Long", "bad"], too_short: ["Too Short", "warn"] })[v];
const linked = new URLSearchParams(location.hash.slice(1)).get("token"); // the desktop icon opens the page with it
if (linked) history.replaceState(null, "", location.pathname);
let token = linked || sessionStorage.getItem("mt-token") || "";
let sessions = [], key = null, data = null, tab = "slides", timer = null, lang = "ar", style = pref("mt-style", "pure");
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
    throw new Error(t("مش قادر أوصل للـ backend. اتأكد إنه شغال، وإنك سمحت للصفحة بالوصول للـ localhost.", "Cannot reach the backend. Check that it is running and that the page is allowed to access localhost."));
  }
  if (!res.ok) {
    const out = await res.json().catch(() => ({}));
    throw new Error(typeof out.detail === "string" ? out.detail : t("خطأ ", "Error ") + res.status);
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
  if (!health.v2_found) throw new Error(t("الـ backend مش لاقي فولدر الأداة القديمة. حط MT_V2_ROOT في ملف .env.", "The backend cannot find the old tool folder. Set MT_V2_ROOT in .env."));
  sessions = await (await api("/sessions")).json();
  sessionStorage.setItem("mt-token", token);
  const version = health.version ? " · " + health.version : "";
  $("status").dataset.en = "Connected" + version;
  $("status").dataset.ar = "متصل" + version;
  $("status").textContent = t("متصل", "Connected") + version;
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
  const stages = { slides: "Slides Check", questions: t("الأسئلة", "Questions"), built: t("MT جاهز", "MT ready") };
  $("sessions").replaceChildren(...sessions.filter((s) => s.grade === Number($("grade").value)).map((s) =>
    el("li", {}, el("b", { textContent: "S" + s.number }),
      el("span", { className: "grow", textContent: t(`${s.ar_title} · ${s.title}`, `${s.title} · ${s.ar_title}`) }),
      s.stage ? pill(stages[s.stage] || s.stage) : null,
      button(t("فتح", "Open"), () => open(s)))));
}

async function open(session) {
  key = session.key;
  for (const cache of [images, ready, cards, drafts, selected, questionsById, loaded, picked]) cache.clear();
  tab = "slides";
  $("list").hidden = true;
  $("session").hidden = false;
  current = session;
  title();
  $("body").replaceChildren(el("p", { className: "hint", textContent: t("بحمّل…", "Loading…") }));
  await guard(refresh);
}

let current = null;
function title() {
  $("title").textContent = `G${current.grade} · S${current.number} · ${t(current.ar_title, current.title)}`;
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
  $("tabs").replaceChildren(...[["slides", t("١ · Slides Check", "1 · Slides Check")], ["questions", t("٢ · الأسئلة والواجب", "2 · Questions & homework")], ["mt", t("٣ · الـ MT", "3 · MT")]]
    .map(([id, text]) => button(text, () => { tab = id; draw(); }, tab === id ? "on" : "ghost")));
  const scroll = window.scrollY;
  const body = $("body");
  if (!state) {
    body.replaceChildren(el("div", { className: "card" },
      el("p", { textContent: t("Run بيجمع سلايدات الحصص القديمة (من غير أسئلة) وبعدها Claude يقترح قرار لكل سلايد.", "Run collects the old sessions' slides (without questions), then Claude suggests a decision for each one.") }),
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
  const show = (urls) => box.replaceChildren(...urls.map((src) => el("img", { src, alt: t("سلايد ", "Slide ") + slide.key, onclick: () => zoom(src) })));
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
  box.append(el("div", { className: "skeleton", textContent: t("بحمّل السلايد…", "Loading the slide…") }));
  images.get(id).then(show, (err) => box.replaceChildren(
    el("p", { className: "error", textContent: t("ماعرفتش أعرض السلايد: ", "Could not show the slide: ") + err.message.slice(-200) }),
    el("pre", { textContent: tex })));
  return box;
}

const isOpen = (slide) => Boolean(slide.decision) && !slide.agreed;

/* One language: original, then Claude's decision, then the result when there is an edit. */
function slideRow(slide, l, action) {
  const d = slide.decision;
  const column = (title, ...content) => el("div", { className: "col" }, el("span", { className: "label", textContent: title }), ...content);
  const edited = d?.action === "edit" && d["new_tex_" + l];
  const name = l === "en" ? "English" : t("عربي", "Arabic");
  return el("div", { className: "lane" + (edited ? "" : " two") },
    column(t("الأصل · ", "Original · ") + name, slide[l] ? picture(slide, "old", l) : el("p", { className: "hint", textContent: t("مفيش نسخة باللغة دي", "No version in this language") })),
    el("div", { className: "verdict " + (action?.[1] || "") }, action ? pill(...action) : pill(t("لسه من غير قرار", "No decision yet")),
      d ? el("p", { dir: "auto", textContent: d.reason_ar }) : null),
    edited ? column(t("بعد التعديل · ", "After the edit · ") + name, picture(slide, "new", l)) : null);
}

function slideCard(slide, number) {
  const d = slide.decision;
  const action = d ? ACTIONS[d.action === "edit" ? d.edit_type : d.action] : null;
  const comment = el("textarea", { placeholder: t("تعليقك على السلايد دي لـ Claude…", "Your comment on this slide for Claude…"), value: drafts.get(slide.key) || "",
    oninput: (e) => drafts.set(slide.key, e.target.value) });
  const reply = (verdict) => (e) => guard(async () => {
    if (bulk) throw new Error(t("استنى القرار الجماعي يخلص.", "Wait for the bulk decision to finish."));
    update(await (await api(`/s/${key}/slide`, { slide: slide.key, verdict, comment: comment.value })).json());
    drafts.delete(slide.key);
  }, e.target);
  const check = el("input", { type: "checkbox", className: "pick", checked: selected.has(slide.key),
    onchange: (e) => { if (e.target.checked) selected.add(slide.key); else selected.delete(slide.key); draw(); } });
  return el("article", { className: "card slide-card enter " + (slide.agreed ? "agreed" : ""), onanimationend: (e) => e.currentTarget.classList.remove("enter") },
    el("header", { className: "row" }, isOpen(slide) ? el("label", { className: "row" }, check, el("b", { textContent: t("سلايد ", "Slide ") + number })) : el("b", { textContent: t("سلايد ", "Slide ") + number }),
      slide.agreed ? pill(t("✓ متفق عليه", "✓ Agreed"), "ok") : null),
    slideRow(slide, "en", action),
    slideRow(slide, "ar", action),
    slide.thread.length ? el("div", { className: "thread" }, ...slide.thread.map((m) => el("p", { className: "bubble " + (m.role === "you" ? "mine" : ""),
      dir: "auto", textContent: (m.role === "you" ? (m.verdict === "reject" ? t("أنت (رافض): ", "You (rejected): ") : t("أنت: ", "You: ")) : "Claude: ") + m.text }))) : null,
    isOpen(slide) ? el("div", { className: "actions" }, comment, el("div", { className: "row" },
      button(t("✓ موافق تماماً", "✓ Fully agree"), reply("agree"), "yes"), button(t("✕ رافض", "✕ Reject"), reply("reject"), "no"), button(t("موافق بتعليق", "Agree with a comment"), reply("comment"), "ghost"))) : null);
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
  const yes = button(t("✓ موافق على المحدد", "✓ Agree to selected"), () => decideMany("agree"), "yes");
  const no = button(t("✕ ارفض المحدد", "✕ Reject selected"), () => decideMany("reject"), "no");
  yes.disabled = no.disabled = !selected.size || Boolean(bulk);
  return el("div", { className: "bulk" }, el("label", { className: "row" }, all, el("span", { textContent: t("اختار الكل", "Select all") })),
    el("span", { className: "hint", textContent: bulk ? t(`بنفّذ ${Math.min(bulk.done + 1, bulk.total)} من ${bulk.total}…`, `Applying ${Math.min(bulk.done + 1, bulk.total)} of ${bulk.total}…`) : t(`محدد ${selected.size} من ${open.length}`, `${selected.size} of ${open.length} selected`) }),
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
  if (undecided && !data.job.running) out.push(button(t("اطلب قرارات Claude للسلايدات", "Ask Claude for slide decisions"), (e) => send("/run", {}, e.target)));
  const agreed = state.slides.filter((s) => s.agreed).length;
  const progress = el("progress", { max: state.slides.length || 1, value: agreed });
  out.push(el("div", { className: "row" }, progress, el("span", { className: "hint", textContent: t(`${agreed} / ${state.slides.length} متفق عليها`, `${agreed} / ${state.slides.length} agreed`) })));
  const bar = bulkBar(state);
  state.sections.forEach((section, index) => {
    out.push(sectionBlock(sectionTitle(state, index), ...state.slides.map((s, n) => (s.section === index ? cached(s, n + 1) : null)).filter(Boolean)));
  });
  const open = state.slides.length - agreed;
  const next = button(open ? t(`فاضل ${open} سلايد من غير موافقة`, `${open} slides not agreed yet`) : (state.items ? t("إعادة توزيع الأسئلة من الأول", "Redo the question plan") : t("التالي: الأسئلة والواجب", "Next: questions & homework")),
    (e) => { if (!state.items || confirm(t("قراراتك على الأسئلة هتتمسح. تكمل؟", "Your question decisions will be lost. Continue?"))) send("/questions", { style }, e.target); });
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
  const body = el("div", {}, el("div", { className: "skeleton short", textContent: t("بحمّل السؤال…", "Loading the question…") }));
  const type = el("b", { textContent: "Question " + number });
  const side = el("div", { className: "qms", dir: language === "ar" ? "rtl" : "ltr", lang: language },
    el("div", { className: "qhead" }, el("div", {}, type, el("div", { className: "hint", dir: "ltr", textContent: id || (draft ? "new" : "") })),
      pill(language === "ar" ? "ترجمة" : "English", "ok")),
    body);
  const show = (q) => {
    type.textContent = `Question ${number} · ${q.parts.length > 1 ? "Multipart" : TYPES[q.parts[0]?.type] || q.parts[0]?.type || ""}`;
    body.replaceChildren(q.intro ? el("div", { className: "stem" }, rich(q.intro, language)) : "", ...q.parts.map((p) => partView(p, language)));
  };
  if (draft) { show(draft); return side; }
  if (!id) { body.replaceChildren(el("p", { className: "hint", textContent: t("لسه مفيش سؤال", "No question yet") })); return side; }
  if (loaded.has(id)) { show(loaded.get(id)); return side; }
  if (!questionsById.has(id)) questionsById.set(id, queue(async () => (await api(`/question/${id}`)).json()));
  questionsById.get(id).then((q) => { loaded.set(id, q); show(q); }, (err) => {
    questionsById.delete(id);
    body.replaceChildren(el("p", { className: "error", textContent: t("ماعرفتش أقرا السؤال من QMS: ", "Could not read the question from QMS: ") + err.message.slice(-200) }));
  });
  return side;
}

function questionCard(state, item) {
  const note = el("textarea", { placeholder: t("توضيح يختار على أساسه (اختياري)…", "What to look for (optional)…") });
  const id = el("input", { placeholder: t("أو id السؤال البديل", "or the replacement question id"), inputMode: "numeric", dir: "ltr" });
  const act = (action) => (e) => send("/question", { uid: item.uid, action, note: note.value,
    question_id: action === "replace" ? id.value : "", style }, e.target);
  const role = item.kind === "homework" ? t("واجب", "Homework") : item.role === "example" ? t("مثال", "Example") : t("مثال تفاعلي", "Interactive example");
  const kept = state.items.filter((i) => i.kind === "live").concat(state.items.filter((i) => i.kind === "homework"));
  const number = kept.indexOf(item) + 1;
  return el("div", { className: "card q" + (item.status === "ok" ? " done" : ""), id: "q-" + item.uid },
    el("div", { className: "row" },
      el("input", { type: "checkbox", className: "pick", checked: picked.has(item.uid), ariaLabel: t("اختار السؤال", "Select the question"),
        onchange: (e) => { if (e.target.checked) picked.add(item.uid); else picked.delete(item.uid); questionBar(state); } }),
      pill(role), item.kind === "homework" ? pill(t(`سكشن ${item.section + 1}`, `Section ${item.section + 1}`)) : null,
      item.status === "ok" ? pill(t("✓ تمام", "✓ OK"), "ok") : null),
    el("div", { className: "pair" }, questionSide(item.en_id, "en", number, item.draft?.en), questionSide(item.ar_id, "ar", number, item.draft?.ar)),
    item.reply ? el("p", { dir: "auto", textContent: "Claude: " + item.reply }) : null,
    item.new_source ? el("details", {}, el("summary", { textContent: t("سؤال جديد (id مؤقت): بيدخل الـ MT وتول السيشنز بيديله id حقيقي عند الرفع", "New question (temporary id): it goes into the MT and gets a real id when the session is uploaded") }),
      el("pre", { textContent: item.new_source }), button(t("نسخ", "Copy"), () => navigator.clipboard.writeText(item.new_source), "ghost")) : null,
    el("div", { className: "row" }, button(t("✓ تمام", "✓ OK"), act("ok"), "yes"), button(t("احذف", "Delete"), act("delete"), "no")),
    el("details", {}, el("summary", { textContent: t("استبدل", "Replace") }), note,
      el("div", { className: "row" }, id, button(t("استبدل", "Replace"), act("replace")), button(t("اكتب سؤال جديد", "Write a new question"), act("write"), "ghost"))));
}

/* Apply one decision to every ticked question, one after the other. */
async function decideQuestions(action) {
  const session = key, state = data.state;
  const items = state.items.filter((i) => picked.has(i.uid) && (action !== "ok" || i.en_id || i.draft));
  if (action === "delete" && !confirm(t(`تحذف ${items.length} سؤال من الحصة؟`, `Delete ${items.length} questions from the session?`))) return;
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
  if (failed.length) $("error").textContent = t(`${failed.length} سؤال ماتنفذش عليهم: ${failed[0]}`, `${failed.length} questions failed: ${failed[0]}`);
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
  bar.replaceChildren(el("label", { className: "row" }, all, el("span", { textContent: t("اختار الكل", "Select all") })),
    el("span", { className: "hint", textContent: bulk ? t(`بنفّذ ${Math.min(bulk.done + 1, bulk.total)} من ${bulk.total}…`, `Applying ${Math.min(bulk.done + 1, bulk.total)} of ${bulk.total}…`) : t(`محدد ${picked.size} من ${state.items.length}`, `${picked.size} of ${state.items.length} selected`) }),
    act(t("✓ تمام", "✓ OK"), "ok", "yes"), act(t("استبدل (كلود يختار)", "Replace (Claude picks)"), "replace", "ghost"), act(t("اكتب جديد", "Write new"), "write", "ghost"), act(t("✕ احذف", "✕ Delete"), "delete", "no"));
  return bar;
}

/* A block per section, with its name pinned to the top while you are inside it. */
function sectionBlock(title, ...content) {
  return el("section", { className: "sec" }, el("h3", { textContent: title }), ...content);
}
const sectionTitle = (state, index) => {
  const { ar, en } = state.sections[index];
  return t(`سكشن ${index + 1} من ${state.sections.length} · ${ar} · ${en}`, `Section ${index + 1} of ${state.sections.length} · ${en} · ${ar}`);
};

function summary(report) {
  const lines = report.sections.map((s, i) => el("div", { className: "row" },
    el("b", { textContent: t(`سكشن ${i + 1} · ${data.state.sections[i].ar}`, `Section ${i + 1} · ${data.state.sections[i].en}`) }),
    el("span", { textContent: t(`${s.slides} شرح · ${s.examples} مثال · ${s.interactive} تفاعلي = ${s.minutes} / ${s.target} دقيقة`, `${s.slides} explanation · ${s.examples} example · ${s.interactive} interactive = ${s.minutes} / ${s.target} min`) }),
    pill(...verdictPill(s.verdict)),
    s.verdict === "too_short" ? button(t("ضيف أسئلة جديدة", "Add new questions"), (e) => send(`/fill/${i}`, { style }, e.target), "ghost") : null));
  return el("div", { className: "card" }, ...lines,
    el("div", { className: "row" }, el("b", { textContent: t(`الحصة: ${report.minutes} / ${report.planned} دقيقة`, `Session: ${report.minutes} / ${report.planned} min`) }), pill(...verdictPill(report.verdict)),
      pill(t(`واجب الحصة ${report.homework} (${report.homework_range.join("–")})`, `Homework ${report.homework} (${report.homework_range.join("–")})`),
        report.homework >= report.homework_range[0] && report.homework <= report.homework_range[1] ? "ok" : "warn")));
}

function questionsView(state) {
  if (!state.items) return [el("p", { className: "hint", textContent: t("خلّص Slides Check الأول ووافق على كل السلايدات.", "Finish Slides Check and agree on every slide first.") })];
  const choose = el("select", { onchange: (e) => { style = e.target.value; keep("mt-style", style); } },
    el("option", { value: "pure", textContent: t("العربي: Pure", "Arabic: Pure") }), el("option", { value: "mixed", textContent: t("العربي: Mixed", "Arabic: Mixed") }));
  choose.value = style;
  const out = [summary(data.report), state.note ? el("p", { className: "note", dir: "auto", textContent: state.note }) : null,
    el("div", { className: "row" }, ...["ar", "en"].map((l) => button(l.toUpperCase(), () => { lang = l; draw(); }, lang === l ? "on" : "ghost")), choose)];
  const empty = state.items.filter((i) => !i.en_id && !i.draft).length;
  const fresh = state.items.map((i) => i.new_source).filter(Boolean);
  if (empty) out.push(button(t(`خلي كلود يكتب الأسئلة الناقصة (${empty})`, `Let Claude write the missing questions (${empty})`), (e) => send("/write", { style }, e.target), "yes"));
  if (fresh.length) out.push(button(t(`نسخ كل الأسئلة الجديدة (${fresh.length})`, `Copy all new questions (${fresh.length})`), () => navigator.clipboard.writeText(fresh.join("\n")), "ghost"));
  const slides = state.slides.filter((s) => s.decision?.action !== "delete");
  state.sections.forEach((section, index) => {
    const live = state.items.filter((i) => i.section === index && i.kind === "live");
    const own = slides.filter((s) => s.section === index);
    const keys = own.map((s) => s.key);
    const block = live.filter((i) => !keys.includes(i.after)).map((i) => questionCard(state, i));
    for (const slide of own) {
      block.push(el("div", { className: "card slide" }, slide[lang] ? picture(slide, slide.decision?.["new_tex_" + lang] ? "new" : "old", lang) : el("div"),
        el("div", {}, el("b", { textContent: t("سلايد شرح", "Explanation slide") }))));
      block.push(...live.filter((i) => i.after === slide.key).map((i) => questionCard(state, i)));
    }
    out.push(sectionBlock(sectionTitle(state, index), ...block));
  });
  const homework = state.items.filter((i) => i.kind === "homework");
  out.push(sectionBlock(t(`واجب الحصة (${homework.length})`, `Session homework (${homework.length})`), ...homework.map((i) => questionCard(state, i))));
  const recap = (l) => el("div", {}, el("span", { className: "label", textContent: l === "en" ? "English" : t("عربي", "Arabic") }),
    state.recap?.[l] ? picture({ key: "recap", decision: { ["new_tex_" + l]: state.recap[l] } }, "new", l)
      : el("p", { className: "hint", textContent: t("لسه مفيش ملخص", "No summary yet") }));
  out.push(el("div", { className: "card" }, el("b", { textContent: t("سلايد الملخص", "Summary slide") }),
    el("div", { className: "pair" }, recap("en"), recap("ar")),
    button(t("أعد كتابة الملخص", "Rewrite the summary"), (e) => send("/recap", {}, e.target), "ghost")));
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
  const make = button(t("ابني الـ MT", "Build the MT"), (e) => send("/build", {}, e.target));
  make.disabled = !state.items || open > 0 || data.job.running;
  const out = [el("div", { className: "card" }, el("p", { textContent: !state.items ? t("خلّص الأسئلة الأول.", "Finish the questions first.") : open ? t(`فاضل ${open} سؤال من غير قرار.`, `${open} questions without a decision.`) : t("كله متراجع.", "Everything is reviewed.") }), make)];
  if (state.mt) {
    out.push(el("div", { className: "card" },
      ...Object.entries(state.mt.files).map(([which, name]) => button(which === "new" ? t(`نزّل الأسئلة الجديدة · ${name}`, `Download the new questions · ${name}`) : t(`نزّل ${which.toUpperCase()} · ${name}`, `Download ${which.toUpperCase()} · ${name}`), (e) => guard(() => download(which, name), e.target))),
      ...state.mt.warnings.map((w) => el("p", { className: "hint", textContent: "⚠ " + w })),
      el("p", { className: "hint", textContent: t("ارفعه من Upload package في Session Authoring Tool. جرّبه الأول على حصة تجريبية.", "Upload it with Upload package in the Session Authoring Tool. Try it on a test session first.") })));
  }
  return out;
}

/* Theme and interface language are remembered per browser. */
function applyLook() {
  const root = document.documentElement;
  root.dataset.theme = theme;
  root.lang = ui;
  root.dir = ui === "en" ? "ltr" : "rtl";
  for (const node of document.querySelectorAll("[data-en]")) {
    node.dataset.ar ??= node.textContent;
    node.textContent = t(node.dataset.ar, node.dataset.en);
  }
  $("theme").textContent = theme === "dark" ? "☀️ Light" : "🌙 Dark";
  $("ui").textContent = ui === "en" ? "عربي" : "English";
}
$("theme").onclick = () => { theme = theme === "dark" ? "light" : "dark"; keep("mt-theme", theme); applyLook(); };
$("ui").onclick = () => {
  ui = ui === "en" ? "ar" : "en";
  keep("mt-ui", ui);
  applyLook();
  cards.clear();
  $("error").textContent = $("info").textContent = "";
  if (key && data?.key === key) { title(); draw(); }
  else if (!$("list").hidden) showList();
};
applyLook();

$("connect").onsubmit = (event) => {
  event.preventDefault();
  token = $("token").value.trim();
  guard(connect);
};
$("grade").onchange = showList;
$("back").onclick = () => guard(async () => { sessions = await (await api("/sessions")).json(); showList(); });
if (token) { $("token").value = token; guard(connect); }
