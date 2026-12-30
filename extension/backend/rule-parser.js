// One statement per line. Keep positions so diagnostics refer to the user's source.
export function fail(token, message, code = "E003") {
  const error = new SyntaxError(message);
  error.diagnostic = { code, line: token.line, column: token.column, message };
  throw error;
}

function tokenize(source) {
  const lines = [];
  for (const [index, text] of source.split(/\r?\n/).entries()) {
    const line = index + 1;
    const indent = text.match(/^\s*/)[0];
    if (!text.trim() || text.trimStart().startsWith("#")) continue;
    if (indent.includes("\t")) fail({ line, column: 1 }, "请用空格缩进，不要用 Tab。");
    const tokens = [];
    const pattern = /\s+|#[^\n]*|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|-?\d+(?:\.\d+)?|[A-Za-z_]\w*|==|!=|>=|<=|[<>():,\[\]]/y;
    for (let pos = indent.length; pos < text.length;) {
      const at = { line, column: pos + 1 };
      pattern.lastIndex = pos;
      const word = pattern.exec(text)?.[0];
      if (!word) fail(at, text[pos] === "=" ? "不支持赋值，比较请用 ==。" : "无法识别的字符或未闭合的字符串。");
      pos += word.length;
      if (word.startsWith("#")) break;
      if (!word.trim()) continue;
      let value;
      if (/^['"]/.test(word)) {
        value = word.slice(1, -1).replace(/\\(.)/g, (_, ch) => {
          if (!"\\'\"nrt".includes(ch)) fail(at, "不支持的转义字符。");
          return ({ n: "\n", r: "\r", t: "\t" })[ch] ?? ch;
        });
      } else if (/^-?\d/.test(word)) {
        value = Number(word);
        if (!Number.isFinite(value)) fail(at, "数值超出范围。");
      } else if (["True", "False", "true", "false"].includes(word)) value = word.toLowerCase() === "true";
      tokens.push({ ...at, word, value });
    }
    tokens.push({ line, column: text.length + 1, word: "" });
    lines.push({ indent: indent.length, tokens });
  }
  return lines;
}

function statement(tokens) {
  let i = 0;
  const peek = () => tokens[i];
  const take = word => peek().word === word && tokens[i++];
  function expect(word) {
    if (!take(word)) fail(peek(), "缺少 " + word);
  }
  function operand() {
    const token = peek();
    if (token.value !== undefined) {
      i++;
      return { kind: "literal", value: token.value, token };
    }
    if (!/^[A-Za-z_]\w*$/.test(token.word) || ["None", "and", "or", "in", "not", "is"].includes(token.word)) {
      fail(token, "需要字段或字面量，空值请用 is None。");
    }
    i++;
    return { kind: "field", name: token.word, token };
  }
  function comparison() {
    if (take("(")) {
      const node = expression();
      expect(")");
      return node;
    }
    const left = operand();
    const token = peek();
    if (take("is")) {
      const negate = !!take("not");
      expect("None");
      return { kind: "missing", left, negate, token };
    }
    const negate = !!take("not");
    if (negate || peek().word === "in") {
      expect("in");
      if (!take("[")) return { kind: "contains", left, right: operand(), negate, token };
      const values = [];
      while (peek().word !== "]") {
        if (peek().value === undefined) fail(peek(), "列表中只能填写字面量。");
        values.push(operand());
        if (!take(",")) break;
      }
      expect("]");
      return { kind: "in", left, values, negate, token };
    }
    if (!["==", "!=", "<", "<=", ">", ">="].includes(token.word)) return left;
    i++;
    return { kind: "compare", op: token.word, left, right: operand(), token };
  }
  function negation() {
    const token = take("not");
    return token ? { kind: "not", child: negation(), token } : comparison();
  }
  function group(kind, parse) {
    const children = [parse()];
    while (take(kind)) children.push(parse());
    return children.length === 1 ? children[0] : { kind, children, token: children[0].token };
  }
  function expression() {
    return group("or", () => group("and", negation));
  }

  const token = tokens[i++];
  const kind = token.word;
  const node = { kind, token };
  if (kind === "return") {
    node.action = peek().word;
    const actions = ["done", "submitted", "todo", "unknown", "hide", "default"];
    if (!actions.includes(node.action)) fail(peek(), "只能返回 " + actions.join("、") + "。");
    i++;
  } else if (["if", "elif", "else"].includes(kind)) {
    if (kind !== "else") node.test = expression();
    expect(":");
  } else fail(token, "只支持 if、elif、else 和 return。");
  if (peek().word) fail(peek(), "多余的内容：" + peek().word);
  return node;
}

export function parseRules(source) {
  const lines = tokenize(source);
  let index = 0;
  function block(indent) {
    const body = [];
    while (index < lines.length && lines[index].indent >= indent) {
      const line = lines[index++];
      if (line.indent !== indent) fail(line.tokens[0], "缩进与外层代码块不匹配。");
      const node = statement(line.tokens);
      if (node.kind === "return") {
        body.push(node);
        continue;
      }
      let branches;
      if (node.kind === "if") {
        branches = [];
        body.push({ kind: "if", branches, token: node.token });
      } else {
        branches = body.at(-1)?.branches;
        if (!branches || !branches.at(-1).test) fail(node.token, node.kind + " 没有对应的 if。");
      }
      const next = lines[index];
      if (!next || next.indent <= indent) fail(node.token, "条件后需要缩进的代码块。");
      branches.push({
        token: node.token, test: node.test,
        condition: line.tokens.slice(1, -2),
        body: block(next.indent)
      });
    }
    return body;
  }
  return block(0);
}
