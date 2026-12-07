
const fs = require("node:fs");
const path = require("node:path");
const load = require("node:module").createRequire(path.resolve("package.json"));
const babel = load("@babel/parser");
const traverse = load("@babel/traverse").default;
const vue = load("@vue/compiler-dom");
const chinese = /[\u3400-\u9fff]/;
const attrNames = new Set(["alt", "aria-label", "empty-text", "label", "placeholder", "title", "active-text", "inactive-text", "start-placeholder", "end-placeholder"]);
const legacyViews = new Set(["OrderHistory.vue", "OrderSummary.vue"]);
const entries = new Map();
const edits = new Map();
let currentFile;
let currentSource;
function listFiles(root) {
  return fs.readdirSync(root, {withFileTypes: true}).flatMap(e => {
    const file = path.join(root, e.name);
    return e.isDirectory() ? listFiles(file) : (/\.(vue|m?js)$/.test(e.name) && !legacyViews.has(e.name)) ? [file] : [];
  });
}
function add(value, start, end, make, category) {
  if (!chinese.test(value)) return;
  if (!entries.has(value)) entries.set(value, {value, file: currentFile, line: currentSource.slice(0, start).split("\n").length, category});
  edits.get(currentFile).push({value, start, end, make});
}
const quote = JSON.stringify;
function vueNodes(node, offset) {
  if (node.type === 2 && !node.loc.source.includes("{{")) {
    const raw = node.loc.source;
    const value = raw.trim();
    const start = offset + node.loc.start.offset + raw.indexOf(value);
    add(value, start, start + value.length, (value) => "{{ t(" + quote(value) + ") }}", "vue-text");
  }
  if (node.type === 5) parseJs(node.content.loc.source, offset + node.content.loc.start.offset, true);
  for (const prop of node.props || []) {
    const value = prop.value?.content;
    if (prop.type === 6 && value && attrNames.has(prop.name)) {
      const make = value => ":" + prop.name + "='t(" + quote(value).replaceAll("'", "&#39;") + ")'";
      add(value, offset + prop.loc.start.offset, offset + prop.loc.end.offset, make, "vue-attribute");
    }
    if (prop.type === 7 && prop.exp) parseJs(prop.exp.loc.source, offset + prop.exp.loc.start.offset, true);
  }
  if (Array.isArray(node.children)) for (const child of node.children) vueNodes(child, offset);
}
function parseJs(source, offset, expression = false) {
  let ast;
  try { ast = babel.parse(expression ? "(" + source + ")" : source, { sourceType: "module" }); }
  catch (error) { if (!expression) throw error; return; }
  const startOffset = offset - Number(expression);
  traverse(ast, {
    StringLiteral(p) {
      const {node, parent} = p;
      const value = node.value;
      if (!chinese.test(value)) return;
      if (["ImportDeclaration","ExportNamedDeclaration"].includes(parent.type) ||
          (["ObjectProperty","ObjectMethod","ClassMethod"].includes(parent.type) && parent.key === node) ||
          (parent.type === "BinaryExpression" && parent.operator !== "+") ||
          (parent.type === "CallExpression" && parent.arguments.includes(node) && ["includes","startsWith","endsWith","replace","replaceAll","indexOf"].includes(parent.callee.property?.name)) ||
          parent.type === "SwitchCase") {
        if (!entries.has(value)) entries.set(value, {value, file: currentFile, line: currentSource.slice(0, startOffset + node.start).split("\n").length, category: "SKIP"});
        return;
      }
      if (/^\s*</.test(value)) {
        const raw = source.slice(node.start+1, node.end-1);
        htmlRanges(raw, [], (key, from, to, make) => {
          add(key, startOffset + node.start, startOffset + node.end, () => {
            const translated = make(key, []);
            return "(\`" + raw.slice(0, from) + translated + raw.slice(to) + "\`)";
          }, "js-markup-string");
        }, true);
        return;
      }
      add(value, startOffset + node.start, startOffset + node.end, (value) => "t(" + quote(value) + ")", "js-string");
    },
    TemplateLiteral(p) {
      const {node, parent} = p;
      if (parent.type === "TaggedTemplateExpression" || !node.quasis.some(q => chinese.test(q.value.raw))) return;
      // Keep template expressions as placeholders while finding translatable HTML text and attributes.
      const raw = node.quasis.map((q, i) => q.value.raw + (i < node.expressions.length ? "\u0001" + i + "\u0002" : "")).join("");
      const spans = [];
      let cursor = 0;
      for (const [i, q] of node.quasis.entries()) {
        spans.push({start: cursor, end: cursor + q.value.raw.length, offset: startOffset + q.start});
        cursor += q.value.raw.length + String(i).length + 2;
      }
      const originalOffset = i => {
        const span = spans.find(s => i >= s.start && i <= s.end);
        if (!span) throw new Error("Bad markup range in " + currentFile);
        return span.offset + i - span.start;
      };
      if (/<\/?[a-z][a-z\d-]*(?=[\s>])/i.test(raw)) {
        htmlRanges(raw, node.expressions, (key, from, to, ids) => {
          add(key, originalOffset(from), originalOffset(to), (value, get) => " + call(value, ids.map(i => get(startOffset + node.expressions[i].start, startOffset + node.expressions[i].end))) + ", "js-markup");
        });
      } else {
        const re = /\u0001(\d+)\u0002/g;
        const params = [...raw.matchAll(re)].map(m => Number(m[1]));
        const key = raw.replace(re, (_, idx) => "{" + idx + "}");
        add(key, startOffset + node.start, startOffset + node.end, (value, get) => call(value, params.map(i => get(startOffset + node.expressions[i].start, startOffset + node.expressions[i].end))), "js-template");
      }
    }
  });
}
function call(key, params) {
  return "t(" + quote(key) + (params.length ? ", [" + params.join(", ") + "]" : "") + ")";
}
function htmlRanges(raw, expressions, handle, string = false) {
  const tags = /<\/?[a-z][a-z\d-]*(?=[\s>])(?:[^>"']|"[^"]*"|'[^']*')*>/gi;
  const ph = /\u0001(\d+)\u0002/g;
  function range(text, offset) {
    const trimmed = text.trim();
    if (!chinese.test(trimmed)) return;
    const start = offset + text.indexOf(trimmed);
    const used = [...trimmed.matchAll(ph)].map(match => Number(match[1]));
    const message = trimmed.replace(ph, (_, idx) => "{" + used.indexOf(Number(idx)) + "}");
    if (string) handle(message, start, start + trimmed.length, key => " + call(key, []) + ");
    else handle(message, start, start + trimmed.length, used);
  }
  let offset = 0;
  for (const tag of raw.matchAll(tags)) {
    range(raw.slice(offset, tag.index), offset);
    for (const attr of tag[0].matchAll(/(\S+?)=(["'])(.*?)\2/gs)) {
      if (!attrNames.has(attr[1])) continue;
      range(attr[3], tag.index + attr.index + attr[1].length + 2);
    }
    offset = tag.index + tag[0].length;
  }
  range(raw.slice(offset), offset);
}
for (const file of listFiles("src")) {
  if (file.endsWith("main.js")) continue;
  currentFile = file;
  currentSource = fs.readFileSync(file, "utf8");
  edits.set(file, []);
  if (file.endsWith(".vue")) {
    const html = /<template>([\s\S]*?)\r?\n<\/template>/.exec(currentSource);
    vueNodes(vue.parse(html[1]), html.index + "<template>".length);
    const script = /<script(?: setup)?>([\s\S]*?)<\/script>/.exec(currentSource);
    if (script) parseJs(script[1], script.index + script[0].indexOf(">") + 1);
  } else parseJs(currentSource, 0);
}
if (process.env.CHECKLIST_I18N_APPLY !== "1") {
  fs.writeFileSync(".i18n-scratch/messages.json", JSON.stringify([...entries.values()], null, 2));
  console.log("Messages:", entries.size, "edits:", [...edits.values()].reduce((n, file) => n + file.length, 0));
  process.exit(0);
}

