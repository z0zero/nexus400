/**
 * Works out a formula of the contract with exact fractions, so a worked example can be compared with the amount that a
 * scenario expects. Numbers are plain decimals. Functions: round, round6 and round12 (half away from zero), min, max and
 * annuity(principal, yearly rate, months) of section 7.
 */

const gcd = (a, b) => (b === 0n ? (a < 0n ? -a : a) : gcd(b, a % b));

function fraction(n, d = 1n) {
  if (d === 0n) throw new Error("Division by zero");
  const factor = gcd(n, d) * (d < 0n ? -1n : 1n);
  return { n: n / factor, d: d / factor };
}

const add = (a, b) => fraction(a.n * b.d + b.n * a.d, a.d * b.d);
const negate = (a) => ({ n: -a.n, d: a.d });
const times = (a, b) => fraction(a.n * b.n, a.d * b.d);
const over = (a, b) => fraction(a.n * b.d, a.d * b.n);
const less = (a, b) => a.n * b.d < b.n * a.d;

/** Half away from zero to a number of decimals. */
function rounded(value, decimals) {
  const unit = 10n ** BigInt(decimals);
  const size = (value.n < 0n ? -value.n : value.n) * unit;
  const whole = (2n * size + value.d) / (2n * value.d);
  return fraction(value.n < 0n ? -whole : whole, unit);
}

function annuity(principal, rate, months) {
  const one = fraction(1n);
  const monthly = rounded(over(rate, fraction(1200n)), 12);
  let growth = one;
  for (let month = 0n; month < months.n; month += 1n) growth = rounded(times(growth, add(one, monthly)), 12);
  return rounded(over(rounded(times(times(principal, monthly), growth), 6), add(growth, negate(one))), 0);
}

const FUNCTIONS = {
  round: (value) => rounded(value, 0),
  round6: (value) => rounded(value, 6),
  round12: (value) => rounded(value, 12),
  min: (a, b) => (less(a, b) ? a : b),
  max: (a, b) => (less(a, b) ? b : a),
  annuity,
};

function parseNumber(text) {
  const [whole, decimals = ""] = text.split(".");
  return fraction(BigInt(whole + decimals), 10n ** BigInt(decimals.length));
}

/** The formula as words: numbers, function names, operators and brackets. */
export function tokens(formula) {
  const found = formula.match(/\d+(?:\.\d+)?|[a-z]+\d*|[-+*/(),]/g) ?? [];
  if (found.join("") !== formula.replace(/\s/g, "")) throw new Error(`Cannot read the formula ${formula}`);
  return found;
}

/** The value as an exact fraction. */
export function evaluate(formula) {
  const words = tokens(formula);
  let at = 0;
  const take = (word) => {
    if (words[at] !== word) throw new Error(`Expected ${word} in ${formula}`);
    at += 1;
  };
  const sum = () => {
    let value = product();
    while (words[at] === "+" || words[at] === "-") {
      const plus = words[at] === "+";
      at += 1;
      value = add(value, plus ? product() : negate(product()));
    }
    return value;
  };
  const product = () => {
    let value = operand();
    while (words[at] === "*" || words[at] === "/") {
      const multiply = words[at] === "*";
      at += 1;
      value = multiply ? times(value, operand()) : over(value, operand());
    }
    return value;
  };
  const operand = () => {
    const word = words[at];
    at += 1;
    if (word === "(") {
      const value = sum();
      take(")");
      return value;
    }
    if (word !== undefined && /^\d/.test(word)) return parseNumber(word);
    const call = Object.hasOwn(FUNCTIONS, word ?? "") ? FUNCTIONS[word] : null;
    if (call === null) throw new Error(`Unknown word ${word ?? "at the end"} in ${formula}`);
    take("(");
    const values = [sum()];
    while (words[at] === ",") {
      at += 1;
      values.push(sum());
    }
    take(")");
    return call(...values);
  };
  const value = sum();
  if (at !== words.length) throw new Error(`Unexpected ${words[at]} in ${formula}`);
  return value;
}

/** Whether the formula gives exactly the decimal. */
export function gives(formula, decimal) {
  const [value, expected] = [evaluate(formula), parseNumber(decimal)];
  return value.n === expected.n && value.d === expected.d;
}
