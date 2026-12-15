// Coloration syntaxique légère et sûre : le code est échappé, seuls des <span class="t-…"> sont ajoutés.
const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

const words = (s) => new Set(s.split(/\s+/).filter(Boolean));
const C_LIKE = String.raw`\/\/.*|\/\*[\s\S]*?\*\/`;
const STR_DQ_SQ = String.raw`"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'`;

const LANGS = {
  bash: { name: "Bash", c: "#.*", s: STR_DQ_SQ, v: String.raw`\$(?:\{[^}\n]*\}|\w+|[@#?*!$])`, kw: words("if then else elif fi for while until do done case esac function in return exit export local readonly set unset source alias sudo echo printf read cd pwd ls cat grep sed awk find chmod chown mkdir rm cp mv tar curl wget ssh scp systemctl journalctl apt apt-get dnf yum docker git openssl nginx test shift trap eval exec true false") },
  powershell: { name: "PowerShell", ci: true, c: "#.*", s: STR_DQ_SQ, v: String.raw`\$(?:env:)?\w+`, kw: words("function if else elseif foreach for while do until switch return param try catch finally throw begin process end in break continue exit where-object foreach-object") },
  python: { name: "Python", c: "#.*", s: String.raw`"""[\s\S]*?"""|'''[\s\S]*?'''|` + STR_DQ_SQ, kw: words("def class return if elif else for while in not and or is import from as with try except finally raise pass break continue lambda yield global nonlocal async await None True False self print len range open") },
  js: { name: "JavaScript", c: C_LIKE, s: "`(?:\\\\[\\s\\S]|[^`\\\\])*`|" + STR_DQ_SQ, kw: words("const let var function return if else for while do switch case break continue new class extends import export from default async await try catch finally throw typeof instanceof in of null undefined true false this console require") },
  json: { name: "JSON", c: "(?!)", s: STR_DQ_SQ, kw: words("true false null") },
  yaml: { name: "YAML", c: "#.*", s: STR_DQ_SQ, kw: words("true false null yes no on off") },
  sql: { name: "SQL", ci: true, c: String.raw`--.*|\/\*[\s\S]*?\*\/`, s: String.raw`'(?:''|[^'])*'|"[^"\n]*"`, kw: words("select from where insert into values update set delete create table drop alter add index primary key foreign references join left right inner outer on group by order having limit offset as and or not null is in like distinct union all case when then else end count sum avg min max begin commit rollback pragma") },
  nginx: { name: "Nginx", c: "#.*", s: STR_DQ_SQ, v: String.raw`\$\w+`, kw: words("server location listen server_name root index return rewrite proxy_pass proxy_set_header add_header include ssl_certificate ssl_certificate_key try_files limit_req upstream error_page access_log error_log gzip deny allow if set map") },
  dockerfile: { name: "Dockerfile", ci: true, c: "#.*", s: STR_DQ_SQ, v: String.raw`\$\{?\w+\}?`, kw: words("from run cmd copy add env expose workdir user entrypoint arg label volume healthcheck as") },
  ini: { name: "Config", c: "[#;].*", s: STR_DQ_SQ, kw: words("true false yes no on off") },
  clike: { name: "Code", c: C_LIKE, s: STR_DQ_SQ, kw: words("if else for while do switch case break continue return func function fn let mut const var struct enum type interface class public private protected static void int char long short float double bool string import package use mod impl trait new nil null true false go defer chan select range map fmt echo foreach as namespace") },
  html: { name: "HTML", c: String.raw`&lt;!--[\s\S]*?--&gt;`, s: String.raw`&quot;[^&]*?&quot;`, kw: new Set() },
  text: { name: "Texte", c: "(?!)", s: "(?!)", kw: new Set() },
};
const ALIAS = {
  sh: "bash", shell: "bash", zsh: "bash", console: "bash", terminal: "bash", ksh: "bash",
  ps1: "powershell", pwsh: "powershell", powershell: "powershell", ps: "powershell",
  py: "python", python3: "python", js: "js", javascript: "js", node: "js", ts: "js", typescript: "js", mjs: "js", jsx: "js", tsx: "js",
  yml: "yaml", conf: "ini", cfg: "ini", toml: "ini", env: "ini", properties: "ini",
  c: "clike", cpp: "clike", "c++": "clike", cs: "clike", csharp: "clike", java: "clike", go: "clike", golang: "clike", rust: "clike", rs: "clike", php: "clike", kotlin: "clike", swift: "clike",
  xml: "html", svg: "html", txt: "text", plain: "text", text: "text", log: "text", docker: "dockerfile",
};
const LABEL = { php: "PHP", go: "Go", rust: "Rust", java: "Java", c: "C", cpp: "C++", cs: "C#", ts: "TypeScript", typescript: "TypeScript", xml: "XML", toml: "TOML", kotlin: "Kotlin", swift: "Swift", log: "Journal", sh: "Shell", zsh: "Zsh" };

// Devine le langage d'un bloc non étiqueté
export function detect(code) {
  const t = code.trim(), first = t.split("\n", 1)[0];
  if (/^#!.*\b(ba|z|k)?sh\b/.test(first)) return "bash";
  if (/^#!.*python/.test(first)) return "python";
  if (/^#!.*node/.test(first)) return "js";
  if (/^#!.*pwsh|powershell/.test(first)) return "powershell";
  if (/\b(Get|Set|New|Remove|Invoke|Write|Start|Stop|Import|Export)-[A-Z]\w+/.test(t) || /\$env:\w+/.test(t)) return "powershell";
  if (/^FROM\s+\S+/m.test(t) && /^(RUN|CMD|COPY|EXPOSE|WORKDIR)\b/m.test(t)) return "dockerfile";
  if (/^\s*(server|location\s+\S+|upstream\s+\w+)\s*\{/m.test(t) || /^\s*(listen|server_name|proxy_pass)\s/m.test(t)) return "nginx";
  if (/^\s*(SELECT|INSERT\s+INTO|UPDATE|DELETE\s+FROM|CREATE\s+TABLE|ALTER\s+TABLE)\b/i.test(t)) return "sql";
  if (/^[{[]/.test(t)) { try { JSON.parse(t); return "json"; } catch { /* pas du JSON strict */ } }
  if (/^\s*(import\s+\w+|from\s+\S+\s+import\s|def\s+\w+\(|class\s+\w+.*:\s*$|print\()/m.test(t) || /^\s*(if|elif|for|while)\b.*:\s*$/m.test(t)) return "python";
  if (/\b(const|let)\s+\w+\s*=|function\s*\w*\(|=>\s*[{(]|console\.log\(|require\(|import .* from ['"]/.test(t)) return "js";
  if (/^\s*([$#]\s+\S|(sudo|apt|apt-get|dnf|yum|systemctl|journalctl|curl|wget|chmod|chown|grep|ssh|scp|docker|git|cd|ls|cat|echo|export|openssl|nginx|tar|mkdir|rm|cp|mv|ufw|fail2ban-client|nmap|ip|ss|kill|ps)\b)/m.test(t)) return "bash";
  if (/^<(!doctype|html|div|p|a|script|head|body|\?xml)\b/i.test(t)) return "html";
  if (/^\s*\[[\w .-]+\]\s*$/m.test(t) && /^\s*\w[\w.-]*\s*=/m.test(t)) return "ini";
  if (/^\s*(-\s+)?[\w.-]+:(\s+\S.*)?$/m.test(t) && !/[;{}]/.test(t) && t.split("\n").filter((l) => /^\s*(-\s+)?[\w.-]+:(\s|$)/.test(l)).length >= 2) return "yaml";
  return "text";
}

const cache = new Map();
const tokenizer = (key, l) => {
  if (!cache.has(key)) cache.set(key, new RegExp(`(${l.c})|(${l.s})|(${l.v || "(?!)"})|(\\b\\d+(?:\\.\\d+)?\\b)|([A-Za-z_][\\w-]*)`, "gm"));
  return cache.get(key);
};

// Renvoie { html, lang, label } ; lang vient de la clôture ``` (vide = détection automatique)
export function highlight(code, hint = "") {
  const h = hint.toLowerCase();
  const lang = ALIAS[h] || (LANGS[h] ? h : h ? "text" : detect(code));
  const def = LANGS[lang] || LANGS.text;
  const label = LABEL[h] || def.name;
  if (lang === "text" || code.length > 60_000) return { html: esc(code), lang, label: hint ? label : "Texte" };
  // le HTML est échappé avant coloration : les motifs « html » travaillent sur &lt; &gt; &quot;
  const src = lang === "html" ? esc(code) : code;
  const re = tokenizer(lang, def);
  re.lastIndex = 0;
  let out = "", last = 0, m;
  const wrap = (cls, s) => `<span class="t-${cls}">${lang === "html" ? s : esc(s)}</span>`;
  while ((m = re.exec(src))) {
    if (m[0] === "") { re.lastIndex++; continue; }
    out += lang === "html" ? src.slice(last, m.index) : esc(src.slice(last, m.index));
    const w = def.ci ? m[5]?.toLowerCase() : m[5];
    if (m[1]) out += wrap("c", m[1]);
    else if (m[2]) out += wrap("s", m[2]);
    else if (m[3]) out += wrap("v", m[3]);
    else if (m[4]) out += wrap("n", m[4]);
    else if (def.kw.has(w)) out += wrap("k", m[5]);
    else if (lang === "powershell" && /^[A-Z][a-z]+-[A-Z]\w+$/.test(m[5])) out += wrap("f", m[5]);
    else out += lang === "html" ? m[0] : esc(m[0]);
    last = m.index + m[0].length;
  }
  out += lang === "html" ? src.slice(last) : esc(src.slice(last));
  return { html: out, lang, label };
}
