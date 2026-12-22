"use strict";
const API = "http://127.0.0.1:8765/api";
const $ = (id) => document.getElementById(id);
const ROLES = { title: "غلاف", toc: "محتوى الحصة", instructional: "شرح", example: "مثال",
  interactive_example: "مثال تفاعلي", thank_you: "ختام" };
let token = sessionStorage.getItem("mt-token") || "";
let uploadId = null;

async function api(path, options = {}) {
  let res;
  try {
    res = await fetch(API + path, { ...options, headers: { "X-Token": token } });
  } catch {
    throw new Error("مش قادر أوصل للـ backend. اتأكد إنه شغال، وإنك سمحت للصفحة بالوصول للـ localhost.");
  }
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(typeof body.detail === "string" ? body.detail : "خطأ " + res.status);
  }
  return res;
}

function el(tag, text, cls) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (cls) node.className = cls;
  return node;
}

async function connect() {
  const info = $("info");
  try {
    const h = await (await api("/health")).json();
    sessionStorage.setItem("mt-token", token);
    $("status").textContent = "متصل";
    $("status").classList.add("ok");
    $("ping").disabled = !h.claude_cli;
    $("file").disabled = false;
    info.textContent = `Claude CLI: ${h.claude_cli ? "موجود" : "مش موجود"} · LuaLaTeX: ${h.lualatex ? "موجود" : "مش موجود"}`;
  } catch (err) {
    $("status").textContent = "مش متصل";
    $("status").classList.remove("ok");
    info.textContent = err.message;
  }
}

function slideRow(slide) {
  const li = el("li");
  li.append(el("span", slide.number, "n"), el("span", ROLES[slide.role] || slide.role),
    el("span", slide.category === "question" ? slide.question_id : slide.title, "grow"));
  if (slide.has_pdf || slide.has_tex) {
    const button = el("button", "عرض");
    button.onclick = () => show(slide);
    li.append(button);
  }
  return li;
}

async function show(slide) {
  try {
    const base = `/mt/${uploadId}/slide/${slide.id}`;
    $("vtitle").textContent = `سلايد ${slide.number}`;
    $("pdf").hidden = !slide.has_pdf;
    if (slide.has_pdf) $("pdf").src = URL.createObjectURL(await (await api(base + ".pdf")).blob());
    $("tex").textContent = slide.has_tex ? await (await api(base + ".tex")).text() : "";
    $("viewer").showModal();
  } catch (err) {
    $("error").textContent = err.message;
  }
}

function render(mt) {
  const root = $("mt");
  root.replaceChildren(el("h3", mt.title),
    el("p", `صف ${mt.meta.grade} · ترم ${mt.meta.term} · حصة ${mt.meta.metasession_number} · ${mt.meta.language}`, "hint"));
  for (const block of mt.blocks) {
    const list = el("ol");
    if (block.type === "slide") list.append(slideRow(block.slide));
    if (block.type === "section") {
      root.append(el("h3", block.title));
      block.slides.forEach((s) => list.append(slideRow(s)));
    }
    root.append(list);
    const extra = block.type === "section" ? block.worksheet : block.type === "exam" ? block.questions : [];
    if (extra.length) root.append(el("p", `${block.type === "exam" ? "امتحان" : "واجب"}: ${extra.length} سؤال`, "hint"));
  }
}

$("connect").onsubmit = (event) => {
  event.preventDefault();
  token = $("token").value.trim();
  connect();
};
$("ping").onclick = async () => {
  $("ping").disabled = true;
  $("info").textContent = "بسأل Claude…";
  try {
    const r = await (await api("/claude/ping", { method: "POST" })).json();
    $("info").textContent = `Claude رد: ${r.text} (${r.input_tokens + r.output_tokens} token)`;
  } catch (err) {
    $("info").textContent = err.message;
  }
  $("ping").disabled = false;
};
$("file").onchange = async () => {
  const file = $("file").files[0];
  if (!file) return;
  $("error").textContent = "";
  $("mt").replaceChildren(el("p", "بقرا الملف…", "hint"));
  const form = new FormData();
  form.append("file", file);
  try {
    const mt = await (await api("/mt", { method: "POST", body: form })).json();
    uploadId = mt.upload_id;
    render(mt);
  } catch (err) {
    $("mt").replaceChildren();
    $("error").textContent = err.message;
  }
};
$("close").onclick = () => $("viewer").close();
if (token) { $("token").value = token; connect(); }
