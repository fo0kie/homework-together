import { fail, parseRules } from "./rule-parser.js";

const compare = {
  "==": (a, b) => a === b, "!=": (a, b) => a !== b,
  ">": (a, b) => a > b, ">=": (a, b) => a >= b,
  "<": (a, b) => a < b, "<=": (a, b) => a <= b,
  contains: (a, b) => b.includes(a)
};

const missing = value => value == null || value === "";
const negate = value => value == null ? undefined : !value;

export function suggestName(name, names) {
  return [...names].find(key => {
    if (key.length !== name.length) return false;
    const i = [...key].findIndex((c, index) => c !== name[index]);
    return key.slice(i + 1) === name.slice(i + 1) ||
      key.slice(i, i + 2) === name[i + 1] + name[i] && key.slice(i + 2) === name.slice(i + 2);
  });
}

// Preserve unknown through negation. Only an explicit is None matches missing data.
function predicate(node, fields) {
  function operand(part) {
    if (part.kind === "literal") {
      return { type: typeof part.value === "string" ? "text" : typeof part.value, read: () => part.value };
    }
    const field = fields.get(part.name);
    if (!field) {
      const similar = suggestName(part.name, fields.keys());
      fail(part.token, "未知字段 " + part.name + (similar ? "，是否想写 " + similar + "？" : ""), "E001");
    }
    return field;
  }
  if (node.kind === "and" || node.kind === "or") {
    const checks = node.children.map(child => predicate(child, fields));
    const stop = node.kind === "or";
    return (task, now) => {
      let unknown = false;
      for (const check of checks) {
        const value = check(task, now);
        if (value === stop) return stop;
        if (value == null) unknown = true;
      }
      return unknown ? undefined : !stop;
    };
  }
  if (node.kind === "not") {
    const check = predicate(node.child, fields);
    return (task, now) => negate(check(task, now));
  }
  const left = operand(node.left ?? node);
  const invalid = message => fail(node.token, message, "E002");
  if (node.kind === "missing") return (task, now) => missing(left.read(task, now)) !== node.negate;
  if (node.kind === "in") {
    if (node.values.some(item => operand(item).type !== left.type)) invalid("列表元素类型与左侧字段不一致。");
    const values = new Set(node.values.map(item => item.value));
    return (task, now) => {
      const value = left.read(task, now);
      return missing(value) ? undefined : values.has(value) !== node.negate;
    };
  }
  if (node.right) {
    const right = operand(node.right);
    const op = node.op ?? node.kind;
    if (left.type !== right.type) invalid("无法比较 " + left.type + " 和 " + right.type + "。");
    if (op === "contains" && left.type !== "text") invalid("字符串包含判断需要文本。");
    if (!["==", "!=", "contains"].includes(op) && left.type !== "number") invalid("大小比较需要数字或时间戳。");
    const test = compare[op];
    return (task, now) => {
      const a = left.read(task, now);
      const b = right.read(task, now);
      if (missing(a) || missing(b)) return undefined;
      return node.negate ? !test(a, b) : test(a, b);
    };
  }
  if (left.type !== "boolean") invalid("条件需要布尔值，请补充比较运算。");
  return left.read;
}

// Beyond exact duplicates, only compare conjunctions of simple bounds.
function bounds(test, warn) {
  const ranges = new Map();
  let simple = true;
  for (const term of test.kind === "and" ? test.children : [test]) {
    if (term.kind !== "compare" || !term.left.name || term.right.kind !== "literal" || term.op === "!=") {
      simple = false;
      continue;
    }
    const key = term.left.name;
    const value = term.right.value;
    const range = ranges.get(key) ?? { lo: -Infinity, hi: Infinity, openLo: false, openHi: false };
    if (term.op === "==" && typeof value !== "number") {
      if (range.equal !== undefined && range.equal !== value) warn(term, "W004", key + " 的条件互相矛盾。");
      range.equal = value;
    } else {
      if ([">", ">=", "=="].includes(term.op) && value >= range.lo) {
        range.openLo = term.op === ">" || (value === range.lo && range.openLo);
        range.lo = value;
      }
      if (["<", "<=", "=="].includes(term.op) && value <= range.hi) {
        range.openHi = term.op === "<" || (value === range.hi && range.openHi);
        range.hi = value;
      }
      if (range.lo > range.hi || (range.lo === range.hi && (range.openLo || range.openHi))) {
        warn(term, "W004", key + " 的条件互相矛盾。");
      }
      if (key.endsWith("Rate") && (value < 0 || value > 100 ||
        value === 100 && term.op === ">" || value === 0 && term.op === "<")) {
        warn(term, "W005", key + " 的通常范围为 0 到 100。");
      }
    }
    ranges.set(key, range);
  }
  return { ranges, simple };
}

function covers(earlier, later) {
  if (earlier.signature === later.signature) return true;
  if (!earlier.simple) return false;
  for (const [key, a] of earlier.ranges) {
    const b = later.ranges.get(key);
    if (!b || a.equal !== b.equal || a.lo > b.lo || a.hi < b.hi ||
        (a.lo === b.lo && a.openLo && !b.openLo) || (a.hi === b.hi && a.openHi && !b.openHi)) return false;
  }
  return true;
}

export function compileSource(source, file, fields) {
  const diagnostics = [];
  function warn(node, code, message) {
    diagnostics.push({ file, line: node.token.line, column: node.token.column, code, message });
  }

  function block(body, platform) {
    const steps = [];
    const prior = [];
    let returns = false;
    for (const node of body) {
      if (returns) warn(node, "W002", "此处不可达，前面的代码已返回。");
      if (node.kind === "return") {
        const result = { name: file + ":" + node.token.line, action: node.action };
        steps.push(() => result);
        returns = true;
        continue;
      }
      const chain = [];
      const branches = node.branches.map(branch => {
        const check = branch.test && predicate(branch.test, fields);
        let scope = platform;
        let bound;
        if (check) {
          bound = bounds(branch.test, warn);
          bound.signature = JSON.stringify(branch.condition.map(token => token.word));
          const covered = prior.find(item => covers(item, bound)) ?? chain.find(item => covers(item, bound));
          if (covered) warn(branch, "W001", "该分支已被第 " + covered.line + " 行覆盖。");
          bound.line = branch.token.line;
          chain.push(bound);
          scope = bound.ranges.get("platform")?.equal ?? platform;
          for (const token of branch.condition) {
            const owner = fields.get(token.word)?.platform;
            if (scope && owner && scope !== owner) warn({ token }, "W003", token.word + " 不属于平台 " + scope + "。");
          }
        }
        const nested = block(branch.body, scope);
        if (bound && nested.returns && chain.length === 1) prior.push(bound);
        return { check, run: nested.run, returns: nested.returns };
      });
      if (!branches.at(-1).check && branches.every(branch => branch.returns)) returns = true;
      steps.push((task, now) => {
        for (const branch of branches) {
          if (!branch.check || branch.check(task, now)) return branch.run(task, now);
        }
      });
    }
    return {
      returns,
      run(task, now) {
        for (const step of steps) {
          const result = step(task, now);
          if (result) return result;
        }
      }
    };
  }
  try {
    const ast = parseRules(source);
    const { run } = block(ast);
    return { ast, run: (task, now = Date.now()) => run(task, now), diagnostics };
  } catch (error) {
    if (!error.diagnostic) throw error;
    diagnostics.push({ file, ...error.diagnostic });
    return { diagnostics };
  }
}
