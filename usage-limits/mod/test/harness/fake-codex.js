// Plays Codex 0.175's terminal for helpers/codex-type.py, as a real one was seen to behave
// (fixtures/screen-codex-*.txt are its screens): the prompt with its placeholder, the slash-command
// popup, and /model's three pages. On them ↑/↓ move the highlight and wrap around, Enter selects a
// model or opens "More reasoning…" but on an effort SAVES it as the default for new sessions, `s`
// applies it to this session only, a digit picks its row at once (an effort's too: saved), and Esc
// goes back a page; Esc on the empty prompt starts "edit previous message". The tests read what
// happened: `applied` (this session's model and effort), `saved` (defaults written: never wanted),
// `escOnPrompt`, `compacted`.
//
// Use: const codex = fakeCodex({...}); fakeCore({ app: "codex", screen: codex.screen, onTyped: codex.onTyped })

// Codex's own list, in its order (the visible models of a models_cache.json).
export const MODELS = [
  { name: "GPT-6.3-Astra", slug: "gpt-6.3-astra", description: "Our most capable and intuitive model.", efforts: ["low", "medium", "high", "xhigh", "max", "ultra"], default: "low" },
  { name: "GPT-6.2-Astra", slug: "gpt-6.2-astra", description: "Previous generation model for complex coding and professional work.", efforts: ["low", "medium", "high", "xhigh", "max", "ultra"], default: "low" },
  { name: "GPT-6.2-Sol", slug: "gpt-6.2-sol", description: "Fast, go-to model for coding and everyday work.", efforts: ["low", "medium", "high", "xhigh", "max", "ultra"], default: "medium" },
  { name: "GPT-6.1 Terra", slug: "gpt-6.1-terra", description: "Efficient model that excels at visual understanding and computer use.", efforts: ["low", "medium", "high", "xhigh", "max", "ultra"], default: "low" },
  { name: "GPT-6.1-Sol", slug: "gpt-6.1-sol", description: "Previous generation model for coding and everyday work.", efforts: ["low", "medium", "high", "xhigh", "max", "ultra"], default: "medium" },
  { name: "GPT-6-Astra", slug: "gpt-6-astra", description: "Previous generation model for complex coding and professional work.", efforts: ["low", "medium", "high", "xhigh", "max", "ultra"], default: "low" },
  { name: "GPT-6-Sol", slug: "gpt-6-sol", description: "Legacy model for coding and everyday work.", efforts: ["low", "medium", "high", "xhigh", "max", "ultra"], default: "medium" },
  { name: "GPT-6-Luna", slug: "gpt-6-luna", description: "Fast and affordable model for easier tasks.", efforts: ["low", "medium", "high", "xhigh", "max"], default: "medium" },
  { name: "GPT-5.6-Luna", slug: "gpt-5.6-luna", description: "Legacy fast model for simpler tasks.", efforts: ["low", "medium", "high", "xhigh", "max"], default: "medium" },
];

const LABELS = { low: "Low", medium: "Medium", high: "High", xhigh: "Extra high", max: "Max", ultra: "Ultra" };
const BLURBS = {
  low: "Fast responses with lighter reasoning", medium: "Balances speed and reasoning depth for everyday tasks",
  high: "Greater reasoning depth for complex problems", xhigh: "Extra high reasoning depth for complex problems",
  max: "For difficult problems when quality matters more than speed · higher usage", ultra: "For demanding work using multiple agents · highest usage",
};
const ADVANCED = ["max", "ultra"];
const MORE = "More reasoning…";
const COMMANDS = { "/model": "choose what model and reasoning effort to use", "/compact": "summarize conversation to prevent hitting the context limit" };
const SHOWN = 8; // model rows on screen at once

/**
 * model, effort: what the session runs. draft: text already in the prompt. placeholder: the
 * prompt's empty text. effortHint: the hint on an effort row (a Codex without `s session`). opens:
 * whether Enter on "/model" opens the picker at all.
 */
export function fakeCodex({ model = "GPT-6.2-Sol", effort = "high", draft = "", placeholder = "Ask Codex to do anything",
  effortHint = "enter default · s session · esc back", opens = true, models = MODELS } = {}) {
  const st = { model, effort, prompt: draft, page: null, on: 0, top: 0, picked: null, history: [], applied: null, saved: [], escOnPrompt: 0, compacted: 0 };
  const find = (name) => models.find((m) => m.name === name);

  function apply(level, session) {
    const m = st.picked;
    st.model = m.name;
    st.effort = level;
    if (session) st.applied = { model: m.name, effort: level };
    else st.saved.push({ model: m.name, effort: level });
    st.history.push(`• Model changed to ${m.slug} ${level}${session ? " for this session only" : ""}`); // as 0.175 says it
    st.page = null;
  }

  // The rows of the page open now: { label, effort|null, more }.
  function rows() {
    if (st.page === "models") return models.map((m) => ({ label: m.name, model: m }));
    const m = st.picked;
    if (st.page === "efforts") {
      const rows = m.efforts.filter((e) => !ADVANCED.includes(e)).map((e) => ({ label: LABELS[e], effort: e }));
      if (m.efforts.some((e) => ADVANCED.includes(e))) rows.push({ label: MORE, more: true });
      return rows;
    }
    return m.efforts.filter((e) => ADVANCED.includes(e)).map((e) => ({ label: LABELS[e], effort: e }));
  }

  function open(page, on) {
    st.page = page;
    st.on = Math.max(0, on);
    st.top = 0;
    scroll();
  }

  function scroll() {
    if (st.page !== "models") return;
    if (st.on < st.top) st.top = st.on;
    if (st.on >= st.top + SHOWN) st.top = st.on - SHOWN + 1;
  }

  function select(i, session) {
    const row = rows()[i];
    if (!row) return;
    if (st.page === "models") {
      st.picked = row.model;
      const level = row.model.efforts.includes(st.effort) ? st.effort : row.model.default;
      st.page = "efforts";
      const r = rows();
      open("efforts", ADVANCED.includes(level) ? r.findIndex((x) => x.more) : r.findIndex((x) => x.effort === level));
    } else if (row.more) {
      if (session) return; // `s` on "More reasoning…" does nothing
      st.page = "advanced";
      open("advanced", rows().findIndex((x) => x.effort === st.effort));
    } else apply(row.effort, session);
  }

  function key(k) {
    if (st.page === null) {
      if (k === "\x1b") {
        if (st.prompt === "") { st.escOnPrompt++; st.history.push("• No previous message to edit."); }
      } else if (k === "\x7f") st.prompt = st.prompt.slice(0, -1);
      else if (k === "\r") {
        if (st.prompt === "/model" && opens) { st.prompt = ""; st.picked = find(st.model); open("models", models.findIndex((m) => m.name === st.model)); }
        else if (st.prompt === "/compact") { st.prompt = ""; st.compacted++; st.history.push("• Context compacted"); }
      } else if (k.length === 1 && k >= " ") st.prompt += k;
      return;
    }
    const n = rows().length;
    if (k === "\x1b[A") { st.on = (st.on - 1 + n) % n; scroll(); }
    else if (k === "\x1b[B") { st.on = (st.on + 1) % n; scroll(); }
    else if (k === "\r") select(st.on, false);
    else if (k === "s" && st.page !== "models") select(st.on, true);
    else if (/^[1-9]$/.test(k)) select(Number(k) - 1, false);
    else if (k === "\x1b") {
      if (st.page === "models") st.page = null;
      else if (st.page === "efforts") open("models", models.indexOf(st.picked));
      else { st.page = "efforts"; open("efforts", rows().findIndex((r) => r.more)); }
    }
  }

  // The keys in a chunk, as Codex's input parser takes them.
  function keys(chunk) {
    const out = [];
    for (let i = 0; i < chunk.length; i++) {
      if (chunk.startsWith("\x1b[A", i) || chunk.startsWith("\x1b[B", i)) { out.push(chunk.slice(i, i + 3)); i += 2; }
      else out.push(chunk[i]);
    }
    return out;
  }

  function list(heading, extra, items, hint) {
    const labels = items.map((r) => r.label);
    const width = Math.max(...labels.map((l) => l.length));
    const lines = [`  ${heading}`, ...extra, "", ""];
    const top = st.page === "models" ? st.top : 0;
    const shown = st.page === "models" ? items.slice(top, top + SHOWN) : items;
    shown.forEach((r, j) => {
      const i = top + j;
      lines.push(`${i === st.on ? "›" : " "} ${i + 1}. ${r.label.padEnd(width)}  ${r.blurb}`.trimEnd());
    });
    // The "more below" arrow takes the blank line's place.
    lines.push(st.page === "models" && top + SHOWN < items.length ? "↓" : "", `  ${hint}`);
    return lines;
  }

  function page() {
    const m = st.picked;
    if (st.page === "models") {
      return list("Select Model and Effort", [], models.map((x) => ({ label: `${x.name}${x.name === st.model ? " (current)" : ""}`, blurb: x.description })), "enter select · esc back");
    }
    const tag = (e) => `${LABELS[e]}${e === m.default ? " (default)" : ""}${m.name === st.model && e === st.effort ? " (current)" : ""}`;
    const items = rows().map((r) => (r.more ? { label: MORE, blurb: "Max and Ultra consume usage limits faster" } : { label: tag(r.effort), blurb: BLURBS[r.effort] }));
    const onMore = st.page === "efforts" && rows()[st.on]?.more;
    if (st.page === "efforts") return list(`Select Reasoning Level for ${m.name}`, [], items, onMore ? "enter select · esc back" : effortHint);
    return list("Advanced Reasoning", ["  ⚠ Consumes usage limits faster"], items, effortHint);
  }

  function screen() {
    const lines = ["", "  >_ OpenAI Codex (v0.175.0)", "     /home/me/acme/orchard", "", ...st.history.flatMap((h) => [h, ""])];
    if (st.page) return [...lines, ...page()].join("\n");
    const cmd = Object.keys(COMMANDS).find((c) => st.prompt.startsWith("/") && c.startsWith(st.prompt));
    if (cmd) lines.push(`› ${cmd}  ${COMMANDS[cmd]}`, "");
    // In Ultra, 0.175 marks its prompt » (fixtures/screen-codex-ultra.txt).
    lines.push(`${st.effort === "ultra" ? "»" : "›"} ${st.prompt || placeholder}`, "", `  [Work] /home/me/acme/orchard [main] [${st.model} · ${st.effort}]`);
    return lines.join("\n");
  }

  return {
    state: st,
    screen,
    onTyped: (_core, chunk) => { for (const k of keys(chunk)) key(k); },
  };
}
