var __defProp = Object.defineProperty;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __hasOwnProp = Object.prototype.hasOwnProperty;
function __accessProp(key) {
  return this[key];
}
var __toCommonJS = (from) => {
  var entry = (__moduleCache ??= new WeakMap).get(from), desc;
  if (entry)
    return entry;
  entry = __defProp({}, "__esModule", { value: true });
  if (from && typeof from === "object" || typeof from === "function") {
    for (var key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(entry, key))
        __defProp(entry, key, {
          get: __accessProp.bind(from, key),
          enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable
        });
  }
  __moduleCache.set(from, entry);
  return entry;
};
var __moduleCache;
var __returnValue = (v) => v;
function __exportSetter(name, newValue) {
  this[name] = __returnValue.bind(null, newValue);
}
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, {
      get: all[name],
      enumerable: true,
      configurable: true,
      set: __exportSetter.bind(all, name)
    });
};

// index.ts
var exports_tosijs_schema = {};
__export(exports_tosijs_schema, {
  AMBIGUOUS: () => AMBIGUOUS,
  AMBIGUOUS_MESSAGE: () => AMBIGUOUS_MESSAGE,
  BUILDER: () => BUILDER,
  CONSTRAINT_DOMAINS: () => CONSTRAINT_DOMAINS,
  ENFORCED_FORMATS: () => ENFORCED_FORMATS,
  ENFORCED_KEYWORDS: () => ENFORCED_KEYWORDS,
  KEYWORD_SHAPES: () => KEYWORD_SHAPES,
  M: () => M,
  SchemaError: () => SchemaError,
  TimeoutError: () => TimeoutError,
  agentContract: () => agentContract,
  checkExamples: () => checkExamples,
  contractValidator: () => contractValidator,
  createM: () => createM,
  diff: () => diff,
  enforcedSubschemas: () => enforcedSubschemas,
  filter: () => filter,
  getPredicateEvaluator: () => getPredicateEvaluator,
  inferSchema: () => inferSchema,
  isBuilder: () => isBuilder,
  s: () => s,
  setPredicateEvaluator: () => setPredicateEvaluator,
  setWarnings: () => setWarnings,
  thrownReason: () => thrownReason,
  unenforcedKeywords: () => unenforcedKeywords,
  unwrap: () => unwrap,
  validate: () => validate,
  validateResolved: () => validateResolved
});
module.exports = __toCommonJS(exports_tosijs_schema);

// src/formats.ts
var RX_EMOJI_ATOM = "\\p{Extended_Pictographic}";
var RX_FULL_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
var DAYS_IN_MONTH = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
var isFullDate = (v) => {
  const m = RX_FULL_DATE.exec(v);
  if (!m)
    return false;
  const y = +m[1], mo = +m[2], d = +m[3];
  if (mo < 1 || mo > 12 || d < 1)
    return false;
  const max = mo === 2 && y % 4 === 0 && (y % 100 !== 0 || y % 400 === 0) ? 29 : DAYS_IN_MONTH[mo - 1];
  return d <= max;
};
var RX_DATE_TIME = /^(\d{4}-\d{2}-\d{2})[Tt](\d{2}):(\d{2}):(\d{2})(?:\.\d+)?(?:[Zz]|([+-])(\d{2}):(\d{2}))$/;
var rxEmoji;
var RX_HOST = /^[\0- ]*(?:(?:https?|wss?|ftp):[/\\]*|(file):[/\\]{2})([^/\\?#]*)/i;
var canHoldName = (v) => {
  if (v.length <= 253)
    return true;
  const [, file, authority] = RX_HOST.exec(v.replace(/[\t\n\r]/g, "")) ?? [];
  if (!authority)
    return true;
  const host = file ? authority : authority.slice(authority.lastIndexOf("@") + 1).replace(/:\d*$/, "");
  return host.length <= 253 || !/[^\0-\x7f]|%|xn--/i.test(host);
};
var outOfStack = (e) => {
  const why = e?.message;
  return typeof why === "string" && (why.includes("call stack") || why.includes("recursion"));
};
var FORMAT_VALIDATORS = {
  __proto__: null,
  email: (v) => {
    if (/\s/.test(v))
      return false;
    const at = v.indexOf("@", 1);
    if (at === -1)
      return false;
    const dot = v.indexOf(".", at + 2);
    return dot !== -1 && dot < v.length - 1;
  },
  uuid: (v) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v),
  uri: (v) => {
    if (!canHoldName(v))
      return false;
    try {
      new URL(v);
      return true;
    } catch (e) {
      if (outOfStack(e))
        throw e;
      return false;
    }
  },
  ipv4: (v) => /^(?:(?:25[0-5]|2[0-4][0-9]|[01]?[0-9][0-9]?)\.){3}(?:25[0-5]|2[0-4][0-9]|[01]?[0-9][0-9]?)$/.test(v),
  date: isFullDate,
  "date-time": (v) => {
    const m = RX_DATE_TIME.exec(v);
    if (!m || !isFullDate(m[1]))
      return false;
    const hh = +m[2], mm = +m[3], ss = +m[4];
    const oh = +(m[6] ?? 0), om = +(m[7] ?? 0);
    if (hh > 23 || mm > 59 || oh > 23 || om > 59)
      return false;
    if (ss <= 59)
      return true;
    const offset = (oh * 60 + om) * (m[5] === "-" ? -1 : 1);
    return ss === 60 && (hh * 60 + mm - offset + 1440) % 1440 === 1439;
  },
  emoji: (v) => (rxEmoji ??= new RegExp(RX_EMOJI_ATOM, "u")).test(v)
};
var ENFORCED_FORMATS = new Set(Object.keys(FORMAT_VALIDATORS));

// src/sparse.ts
var FIRST_ASK = 100;
var heldIndexes = (v, at, held, list = Object.getOwnPropertyNames) => {
  const len = v.length;
  const left = len - at;
  if (held * 32 > left)
    return;
  let keys;
  try {
    for (let n = 0;n < 100; n++) {
      const i = at + Math.floor(Math.random() * left);
      if (v[i] !== undefined || Object.prototype.hasOwnProperty.call(v, i))
        return;
    }
    keys = list(v);
  } catch {
    return;
  }
  const found = [];
  for (const k of keys) {
    const i = Number(k);
    if (i >= 0 && i < len && Number.isInteger(i) && String(i) === k)
      found.push(i);
  }
  return found;
};

// src/budget.ts
var BASE = 1e8;
var PER_VALUE = 2000;
var RAN_OUT = "ran out of its work budget";
var OUT = new Error(RAN_OUT);
var FIXED = {};
var left = Infinity;
var source = FIXED;
var counter;
var running = false;
var used;
var open = (data, budget) => {
  const outer = running ? { left, source, counter, used } : undefined;
  running = true;
  left = budget ?? BASE;
  source = budget == null ? data : FIXED;
  counter = undefined;
  used = undefined;
  return outer;
};
var close = (outer) => {
  running = outer !== undefined;
  left = outer ? outer.left : Infinity;
  source = outer ? outer.source : FIXED;
  counter = outer ? outer.counter : undefined;
  used = outer ? outer.used : undefined;
};
var work = (steps) => {
  left -= steps;
  if (!(left >= 0 && steps >= 0))
    refill(steps);
};
var refill = (steps) => {
  if (!running)
    return;
  if (!(steps >= 0))
    left = NaN;
  while (!(left >= 0)) {
    if (source === FIXED || left !== left)
      throw OUT;
    const more = (counter ??= countValues(source)).next().value;
    if (!more)
      throw OUT;
    left += more * PER_VALUE;
  }
};
function* countValues(root) {
  const seen = new Set([root]);
  const todo = [root];
  let n = 1;
  for (let at = 0;at < todo.length; at++) {
    const o = todo[at];
    if (o === null || typeof o !== "object")
      continue;
    if (ArrayBuffer.isView(o)) {
      n += o.byteLength >>> 3;
      continue;
    }
    try {
      let keys = Array.isArray(o) ? undefined : Object.keys(o);
      let holes = 0;
      let ask = FIRST_ASK;
      for (let i = 0;i < (keys ?? o).length; i++) {
        const own = Object.getOwnPropertyDescriptor(o, keys ? keys[i] : i);
        if (!own) {
          if (keys || ++holes !== ask)
            continue;
          ask *= 2;
          const held = heldIndexes(o, i + 1, i + 1 - holes, Object.keys)?.filter((k) => k > i);
          if (held) {
            keys = held;
            i = -1;
          }
          continue;
        }
        const v = own.value;
        if (v !== null && typeof v === "object" && !seen.has(v)) {
          seen.add(v);
          todo.push(v);
        }
        if (++n >= 1000) {
          yield n;
          n = 0;
        }
      }
    } catch {}
  }
  yield n;
  return 0;
}
var keysOf = (o) => {
  chargeItems(o);
  const keys = Object.keys(o);
  work(keys.length);
  chargeCollisions(keys);
  return keys;
};
var ownKeys = (o) => {
  chargeItems(o);
  const keys = Object.getOwnPropertyNames(o);
  work(keys.length);
  chargeCollisions(keys);
  return keys;
};
var chargeItems = (o) => {
  if (ArrayBuffer.isView(o) || isStringObject(o))
    work(o.length * 8 || 0);
};
var isStringObject = (o) => {
  try {
    return o instanceof String;
  } catch {
    return false;
  }
};
var FEW = 256;
var chargeCollisions = (keys) => {
  if (keys.length <= FEW)
    return;
  let indexes = 0;
  let end = keys.length;
  while (indexes < end) {
    const mid = indexes + end >>> 1;
    const n = +keys[mid];
    if (n < 4294967295 && String(n >>> 0) === String(keys[mid]))
      indexes = mid + 1;
    else
      end = mid;
  }
  if (indexes <= FEW)
    return;
  let size = 1;
  while (size < indexes)
    size *= 2;
  const met = new Uint32Array(size);
  let pairs = 0;
  for (let i = 0;i < indexes; i++)
    pairs += met[hashOf(+keys[i]) & size - 1]++;
  work(pairs);
};
var DOUBLE = new Float64Array(1);
var HALVES = new Uint32Array(DOUBLE.buffer);
var hashOf = (n) => {
  if (n < 2147483648) {
    let h = ~n + (n << 15);
    h ^= h >>> 12;
    h += h << 2;
    h ^= h >>> 4;
    h = Math.imul(h, 2057);
    return h ^ h >>> 16;
  }
  DOUBLE[0] = n;
  let low = HALVES[0] | 0;
  let high = HALVES[1] | 0;
  const times = (by, plus) => {
    const product = (low >>> 0) * by + plus;
    high = Math.imul(high, by) + Math.floor(product / 4294967296) | 0;
    low = product | 0;
  };
  times(262143, -1);
  low ^= low >>> 31 | high << 1;
  high ^= high >>> 31;
  times(21, 0);
  low ^= low >>> 11 | high << 21;
  high ^= high >>> 11;
  times(65, 0);
  return low ^ (low >>> 22 | high << 10);
};
var LONG = 64;
var same = (a, b) => {
  if (typeof a === "string" && a.length >= LONG && typeof b === "string" && a.length === b.length)
    work(a.length >>> 4);
  return a === b;
};
var listed = (list, v) => {
  if (typeof v !== "string" || v.length < LONG) {
    work(list.length >>> 3);
    return list.includes(v);
  }
  work(list.length);
  for (const x of list)
    if (same(v, x))
      return true;
  return false;
};
var limit = (x, refuse) => typeof x === "number" ? x : oddLimit(x, refuse);
var oddLimit = (x, refuse) => {
  if (typeof x === "string")
    work(x.length >>> 2);
  else if (typeof x === "symbol" || typeof x === "function" || x !== null && typeof x === "object")
    return refuse;
  return Number(x);
};
var THROWN = 200;
var none = () => ({ plain: new Map, emoji: new Map, size: 0 });
var hold = (all, emoji, pattern, re) => {
  all.size += 1000 + pattern.length;
  if (all.size > 2000000) {
    all.plain.clear();
    all.emoji.clear();
    all.size = 1000 + pattern.length;
  }
  (emoji ? all.emoji : all.plain).set(pattern, re);
};
var COMPILED = 250;
var PROPERTY = 2000;
var PATTERNS = none();
var LIMITS = ["stack overflow", "too large", "too many nested disjunctions", "length limits", "out of memory"];
var isWrong = (e) => {
  if (e?.name !== "SyntaxError")
    return false;
  const why = String(e.message).slice(-40).toLowerCase();
  return !LIMITS.some((limit) => why.endsWith(limit));
};
var matches = (pattern, emoji, v) => {
  if (pattern instanceof RegExp)
    pattern = pattern.source;
  if (typeof pattern !== "string")
    return null;
  work(pattern.length + v.length >>> 4);
  const which = emoji ? "emoji" : "plain";
  let re = used?.[which].get(pattern);
  if (re === undefined) {
    work(COMPILED + 5 * pattern.length);
    if (emoji)
      work(PROPERTY * (pattern.split(/\\p/i).length - 1));
    re = PATTERNS[which].get(pattern);
    if (re === undefined) {
      try {
        re = new RegExp(pattern, emoji ? "u" : "");
      } catch (e) {
        if (!isWrong(e))
          throw OUT;
        work(THROWN + pattern.length);
        return null;
      }
      hold(PATTERNS, emoji, pattern, re);
    }
    hold(used ??= none(), emoji, pattern, re);
  }
  try {
    return re.test(v);
  } catch {
    throw OUT;
  }
};

// src/schema.ts
var BUILDER = Symbol.for("tosijs-schema.builder");
var isBuilder = (x) => x != null && typeof x === "object" && (x[BUILDER] === true || typeof x.validate === "function") && ("schema" in x);
var create = (s, optional = false) => ({
  [BUILDER]: true,
  schema: s,
  _type: null,
  _optional: optional,
  validate: (data, opts) => validateResolved(data, s, opts),
  get optional() {
    const out = { ...s };
    if (s.type !== undefined) {
      const types = Array.isArray(s.type) ? s.type : [s.type];
      out.type = types.includes("null") ? types : [...types, "null"];
    }
    if (out.const !== undefined) {
      const constType = out.const === null ? "null" : typeof out.const;
      out.enum = [out.const, null];
      delete out.const;
      if (out.type === undefined && constType !== "null") {
        out.type = [constType, "null"];
      }
    }
    if (Array.isArray(out.enum) && !out.enum.includes(null)) {
      out.enum = [...out.enum, null];
    }
    if (out.type === undefined && out.enum === undefined && Array.isArray(out.anyOf) && !out.anyOf.some((branch) => branch === true || branch?.type === "null" || Array.isArray(branch?.type) && branch.type.includes("null"))) {
      out.anyOf = [...out.anyOf, { type: "null" }];
    }
    return create(out, true);
  },
  get open() {
    return create({ ...s, additionalProperties: true }, optional);
  },
  title: (t) => create({ ...s, title: t }, optional),
  describe: (d) => create({ ...s, description: d }, optional),
  default: (v) => create({ ...s, default: v }, optional),
  meta: (m) => create({ ...m, ...s, ...m }, optional),
  min: (v) => {
    const key = s.type === "string" ? "minLength" : s.type === "array" ? "minItems" : s.type === "object" ? "minProperties" : "minimum";
    return create({ ...s, [key]: v }, optional);
  },
  max: (v) => {
    const key = s.type === "string" ? "maxLength" : s.type === "array" ? "maxItems" : s.type === "object" ? "maxProperties" : "maximum";
    return create({ ...s, [key]: v }, optional);
  },
  pattern: (r) => create({ ...s, pattern: typeof r === "string" ? r : r.source }, optional),
  get email() {
    return create({ ...s, format: "email" }, optional);
  },
  get uuid() {
    return create({ ...s, format: "uuid" }, optional);
  },
  get ipv4() {
    return create({ ...s, format: "ipv4" }, optional);
  },
  get url() {
    return create({ ...s, format: "uri" }, optional);
  },
  get datetime() {
    return create({ ...s, format: "date-time" }, optional);
  },
  get date() {
    return create({ ...s, format: "date" }, optional);
  },
  get emoji() {
    return create({ ...s, pattern: `^${RX_EMOJI_ATOM}+$`, format: "emoji" }, optional);
  },
  get int() {
    return create({ ...s, type: "integer" }, optional);
  },
  step: (v) => create({ ...s, multipleOf: v }, optional)
});
var NOT_JUDGED = "Not judged by its $predicate: ";
var thrownReason = (e) => {
  try {
    return String(e?.message ?? e);
  } catch {
    return "unprintable error";
  }
};
var predicateEvaluator = null;
function setPredicateEvaluator(fn) {
  const prev = predicateEvaluator;
  predicateEvaluator = fn;
  return prev;
}
function getPredicateEvaluator() {
  return predicateEvaluator;
}
var isArray = (x) => {
  try {
    return Array.isArray(x);
  } catch {
    return false;
  }
};
var assertBuilder = (x, where) => {
  let ok = false;
  let got = "a plain schema";
  try {
    ok = isBuilder(x);
    if (!ok)
      got = Array.isArray(x) ? "an array" : typeof x === "object" && x ? got : String(x);
  } catch {}
  if (!ok)
    throw new TypeError(`${where}: expected a builder like s.string, not ${got}`);
};
var methods = {
  get email() {
    return create({ type: "string", format: "email" });
  },
  get uuid() {
    return create({ type: "string", format: "uuid" });
  },
  get ipv4() {
    return create({ type: "string", format: "ipv4" });
  },
  get url() {
    return create({ type: "string", format: "uri" });
  },
  get datetime() {
    return create({ type: "string", format: "date-time" });
  },
  get date() {
    return create({ type: "string", format: "date" });
  },
  get emoji() {
    return create({
      type: "string",
      pattern: `^${RX_EMOJI_ATOM}+$`,
      format: "emoji"
    });
  },
  get null() {
    return create({ type: "null" });
  },
  get undefined() {
    return create({ type: "null", "x-tjs-undefined": true });
  },
  get any() {
    return create({});
  },
  pattern: (r) => create({
    type: "string",
    pattern: typeof r === "string" ? r : r.source
  }),
  union: (schemas) => {
    if (!isArray(schemas))
      throw new TypeError("s.union expects an array of builders: s.union([s.string, s.number])");
    schemas.forEach((b, i) => assertBuilder(b, `s.union: schemas[${i}]`));
    return create({ anyOf: schemas.map((s) => s.schema) });
  },
  enum: (vals) => create({ type: typeof vals[0], enum: vals }),
  const: (val) => create({ const: val }),
  array: (items) => {
    assertBuilder(items, "s.array(items)");
    return create({ type: "array", items: items.schema });
  },
  tuple: (items) => {
    if (!isArray(items))
      throw new TypeError("s.tuple expects an array of builders: s.tuple([s.string, s.number])");
    items.forEach((b, i) => assertBuilder(b, `s.tuple: items[${i}]`));
    return create({
      type: "array",
      items: items.map((s) => s.schema),
      minItems: items.length,
      maxItems: items.length
    });
  },
  object: (props, options) => {
    const properties = {};
    const required = [];
    for (const k in props) {
      assertBuilder(props[k], `s.object: property ${JSON.stringify(k)}`);
      properties[k] = props[k].schema;
      const p = properties[k];
      if (props[k]._optional !== true && (!Array.isArray(p.type) || !p.type.includes("null"))) {
        required.push(k);
      }
    }
    return create({
      type: "object",
      properties,
      required,
      additionalProperties: options?.additionalProperties === true
    });
  },
  record: (value) => {
    if (value == null) {
      throw new Error("s.record(valueSchema) requires a value schema — use s.record(s.any) for unconstrained values");
    }
    assertBuilder(value, "s.record(valueSchema)");
    return create({
      type: "object",
      additionalProperties: value.schema
    });
  },
  infer: (value) => {
    if (value === null)
      return create({ type: "null" });
    if (value === undefined)
      return create({ type: "null", "x-tjs-undefined": true });
    const t = typeof value;
    if (t === "string")
      return create({ type: "string" });
    if (t === "number")
      return create({ type: Number.isInteger(value) ? "integer" : "number" });
    if (t === "boolean")
      return create({ type: "boolean" });
    if (Array.isArray(value)) {
      if (value.length === 0)
        return create({ type: "array" });
      return create({ type: "array", items: methods.infer(value[0]).schema });
    }
    if (t === "object") {
      const properties = {};
      const required = [];
      for (const k in value) {
        properties[k] = methods.infer(value[k]).schema;
        required.push(k);
      }
      return create({ type: "object", properties, required, additionalProperties: false });
    }
    return create({});
  }
};
var s = new Proxy(methods, {
  get(target, prop) {
    if (prop in target)
      return target[prop];
    if (prop === "string" || prop === "number" || prop === "boolean" || prop === "integer") {
      const schema = create({ type: prop });
      target[prop] = schema;
      return schema;
    }
    return;
  }
});
var UNREADABLE = Symbol("unreadable");
var readProp = (o, k) => {
  try {
    return o[k];
  } catch (e) {
    if (outOfStack(e))
      throw OUT;
    return UNREADABLE;
  }
};
var AMBIGUOUS = Symbol("tosijs-schema.ambiguous");
var AMBIGUOUS_MESSAGE = "ambiguous: has a `schema` key but is not a builder — pass the schema itself (e.g. envelope.schema)";
var unwrap = (x) => {
  if (x == null || typeof x !== "object")
    return x;
  try {
    if (isBuilder(x))
      return x.schema;
    return "schema" in x ? AMBIGUOUS : x;
  } catch {
    return AMBIGUOUS;
  }
};
var FORMAT_STEPS = 10;
var hasOwn = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
var warningsEnabled = true;
var warnedOneOfCost = false;
function setWarnings(on) {
  warningsEnabled = on;
  if (on)
    warnedOneOfCost = false;
}
var warnExpensive = () => {
  if (!warningsEnabled || warnedOneOfCost)
    return;
  warnedOneOfCost = true;
  console.warn("[tosijs-schema] `oneOf` is validated by trying every branch (no short-circuit, unlike `anyOf`) — for a discriminated union, `anyOf` is cheaper. Silence with setWarnings(false). This warns once per process.");
};
var matchesType = (v, ty) => ty === "integer" ? typeof v === "number" && Number.isInteger(v) : ty === "array" ? Array.isArray(v) : ty === "object" ? typeof v === "object" && !Array.isArray(v) : ty === "number" ? typeof v === "number" : typeof v === ty;
var pinRefusal = (v, s) => {
  if (s.const !== undefined && !same(v, s.const))
    return "Const mismatch";
  if (Array.isArray(s.enum) && (v !== undefined || s.type === undefined) && !listed(s.enum, v))
    return "Enum mismatch";
};
var fittingType = (v, type) => {
  if (typeof type === "string")
    return matchesType(v, type) ? type : undefined;
  if (!Array.isArray(type))
    return "";
  work(type.length);
  let named = false;
  for (const ty of type) {
    if (typeof ty !== "string")
      continue;
    if (matchesType(v, ty))
      return ty;
    named = true;
  }
  return named ? undefined : "";
};
var wrongType = (type, say) => {
  if (!say)
    return "Wrong type";
  const names = [type].flat().filter((ty) => typeof ty === "string" && ty !== "null");
  return `Expected ${names.length ? names.join(" | ") : "null"}`;
};
var capRefusal = (v, s, say) => {
  if (v === null || v === undefined)
    return;
  if (s.type !== undefined && fittingType(v, s.type) === undefined)
    return wrongType(s.type, say);
  if (typeof v === "string") {
    if (s.maxLength !== undefined && v.length > limit(s.maxLength, -1))
      return "Len > max";
  } else if (Array.isArray(v)) {
    if (s.maxItems !== undefined && v.length > limit(s.maxItems, -1))
      return "Array too long";
  } else if (typeof v === "object") {
    if (s.maxProperties !== undefined && ownKeys(v).length > limit(s.maxProperties, -1))
      return "Too many props";
  }
};
var setKey = (o, k, v) => {
  if (k === "__proto__") {
    Object.defineProperty(o, k, {
      value: v,
      enumerable: true,
      writable: true,
      configurable: true
    });
  } else {
    o[k] = v;
  }
};
var STRIDE = 97;
var mapItems = (data, fn) => {
  const len = data.length;
  let blanks = 0;
  let ask = FIRST_ASK;
  for (let i = 0;i < len; i++) {
    if (data[i] !== undefined || ++blanks < ask)
      continue;
    work(100 + (ask >> 1));
    ask *= 2;
    const own = heldIndexes(data, i + 1, i + 1 - blanks);
    if (!own)
      continue;
    work(own.length);
    chargeCollisions(own);
    const out = Array.prototype.slice.call(data, 0, 0);
    if (len < 50000000)
      work(len >>> 5);
    out.length = len;
    for (const k of own)
      out[k] = fn(data[k], k);
    return out;
  }
  return data.map(fn);
};
var ENFORCED_KEYWORDS = new Set([
  "type",
  "properties",
  "required",
  "items",
  "enum",
  "const",
  "anyOf",
  "oneOf",
  "minimum",
  "maximum",
  "exclusiveMinimum",
  "exclusiveMaximum",
  "multipleOf",
  "minLength",
  "maxLength",
  "pattern",
  "format",
  "minItems",
  "maxItems",
  "minProperties",
  "maxProperties",
  "additionalProperties",
  "$predicate",
  "x-tjs-undefined"
]);
var enforcedSubschemas = (s) => {
  const kids = [];
  if (s == null || typeof s !== "object")
    return kids;
  if (s.properties && typeof s.properties === "object") {
    for (const k of keysOf(s.properties))
      kids.push([`properties.${k}`, s.properties[k]]);
  }
  if (s.items !== undefined) {
    if (Array.isArray(s.items)) {
      work(s.items.length);
      s.items.forEach((item, i) => kids.push([`items.${i}`, item]));
    } else
      kids.push(["items", s.items]);
  }
  if (s.additionalProperties !== undefined && typeof s.additionalProperties === "object") {
    kids.push(["additionalProperties", s.additionalProperties]);
  }
  for (const key of ["anyOf", "oneOf"]) {
    if (!Array.isArray(s[key]))
      continue;
    work(s[key].length);
    s[key].forEach((sub, i) => kids.push([`${key}.${i}`, sub]));
  }
  return kids;
};
var objectKeywordsPresent = (s) => s.properties !== undefined || s.required !== undefined || s.additionalProperties !== undefined || s.minProperties !== undefined || s.maxProperties !== undefined;
var arrayKeywordsPresent = (s) => s.items !== undefined || s.minItems !== undefined || s.maxItems !== undefined;
var wantsFullScan = (opts) => typeof opts !== "object" || (opts?.strict ?? opts?.fullScan) !== false;
function validate(val, builderOrSchema, opts) {
  const schema = unwrap(builderOrSchema);
  if (schema === AMBIGUOUS) {
    const onError = typeof opts === "function" ? opts : opts?.onError;
    if (onError)
      onError("root", AMBIGUOUS_MESSAGE);
    return false;
  }
  return validateResolved(val, schema, opts);
}
function validateResolved(val, schema, opts, scope) {
  const outer = open(val, typeof opts === "object" ? opts?.budget : undefined);
  try {
    return check(val, schema, opts, scope);
  } catch (e) {
    if (e !== OUT)
      throw e;
    const onError = typeof opts === "function" ? opts : opts?.onError;
    if (scope)
      scope.refused ??= RAN_OUT;
    if (onError)
      onError("root", RAN_OUT);
    return false;
  } finally {
    close(outer);
  }
}
function check(val, schema, opts, sharedScope) {
  const scope = sharedScope ?? (predicateEvaluator ? {} : undefined);
  const onError = typeof opts === "function" ? opts : opts?.onError;
  const fullScan = wantsFullScan(opts);
  const path = [];
  const err = (msg) => {
    if (onError)
      onError(path.join(".") || "root", msg);
    return false;
  };
  work(2);
  const walk = (v, s) => {
    work(1);
    if (s === true)
      return true;
    if (s === false)
      return err("Schema forbids value");
    if (s.const !== undefined || s.enum !== undefined) {
      const pinned = pinRefusal(v, s);
      if (pinned)
        return err(pinned);
    }
    if (Array.isArray(s.anyOf) || Array.isArray(s.oneOf)) {
      const refusal = capRefusal(v, s, onError !== undefined);
      if (refusal)
        return err(refusal);
    }
    if (Array.isArray(s.anyOf)) {
      let matched = false;
      for (const sub of s.anyOf) {
        if (check(v, sub, { strict: fullScan }, scope)) {
          matched = true;
          break;
        }
        if (scope?.refused !== undefined)
          return err(NOT_JUDGED + scope.refused);
      }
      if (!matched)
        return err("Union mismatch");
    }
    if (Array.isArray(s.oneOf)) {
      warnExpensive();
      let matches = 0;
      for (const sub of s.oneOf) {
        if (check(v, sub, { strict: fullScan }, scope)) {
          matches++;
          if (matches > 1)
            break;
        }
        if (scope?.refused !== undefined)
          return err(NOT_JUDGED + scope.refused);
      }
      if (matches !== 1)
        return err(`oneOf: matched ${matches} branches, need exactly 1`);
    }
    if (v === null || v === undefined) {
      const { type } = s;
      if (Array.isArray(type))
        work(type.length);
      const fits = Array.isArray(type) ? type.includes("null") : !type || type === "null" && !s["x-tjs-undefined"] === (v === null);
      return fits || err(`Expected value, got ${v}`);
    }
    const t = s.type === undefined ? "" : fittingType(v, s.type);
    if (t === undefined)
      return err(wrongType(s.type, onError !== undefined));
    if (typeof v === "number") {
      if (!Number.isFinite(v))
        return err("Expected finite number");
      if (s.minimum !== undefined && v < limit(s.minimum, Infinity))
        return err("Value < min");
      if (s.maximum !== undefined && v > limit(s.maximum, -Infinity))
        return err("Value > max");
      if (s.exclusiveMinimum !== undefined && v <= limit(s.exclusiveMinimum, Infinity))
        return err("Value <= exclusive min");
      if (s.exclusiveMaximum !== undefined && v >= limit(s.exclusiveMaximum, -Infinity))
        return err("Value >= exclusive max");
      if (s.multipleOf !== undefined) {
        const step = Math.abs(limit(s.multipleOf, Infinity));
        const remainder = Math.abs(v % step);
        const tolerance = 0.0000000001;
        if (remainder > tolerance && step - remainder > tolerance)
          return err("Value not step");
      }
    }
    if (typeof v === "string") {
      if (s.minLength !== undefined && v.length < limit(s.minLength, Infinity))
        return err("Len < min");
      if (s.maxLength !== undefined && v.length > limit(s.maxLength, -1))
        return err("Len > max");
      if (s.pattern) {
        const matched = matches(s.pattern, s.format === "emoji", v);
        if (matched === null)
          return err("Invalid pattern");
        if (!matched)
          return err("Pattern mismatch");
      }
      if (s.format) {
        if (typeof s.format !== "string")
          return err("Invalid format");
        const fits = FORMAT_VALIDATORS[s.format];
        if (fits) {
          work(FORMAT_STEPS + (v.length >>> 3));
          if (!fits(v)) {
            if (s.format === "uri")
              work(THROWN);
            return err("Format invalid");
          }
        }
      }
    }
    if (t === "object" || !t && typeof v === "object" && !Array.isArray(v) && objectKeywordsPresent(s)) {
      const min = s.minProperties;
      const max = s.maxProperties;
      if (min !== undefined || max !== undefined) {
        const c = ownKeys(v).length;
        if (max !== undefined && c > limit(max, -1))
          return err("Too many props");
        if (min !== undefined && c < limit(min, Infinity))
          return err("Too few props");
      }
      if (s.required) {
        if (!Array.isArray(s.required))
          return err("Invalid required");
        work(s.required.length);
        for (const k of s.required) {
          if (typeof k === "object")
            return err("Invalid required");
          if (!hasOwn(v, k))
            return err(`Missing ${k}`);
        }
      }
      if (s.additionalProperties === false) {
        for (const k of ownKeys(v)) {
          if (s.properties && hasOwn(s.properties, k))
            continue;
          return err(`Unexpected ${k}`);
        }
      }
      if (s.properties) {
        for (const k of keysOf(s.properties)) {
          if (hasOwn(v, k)) {
            path.push(k);
            const val = readProp(v, k);
            if (val === UNREADABLE)
              return err(`Unreadable ${k}`);
            const ok = walk(val, s.properties[k]);
            path.pop();
            if (!ok)
              return false;
          }
        }
      }
      if (s.additionalProperties) {
        const keys = [];
        for (const k of ownKeys(v)) {
          if (s.properties && hasOwn(s.properties, k))
            continue;
          keys.push(k);
        }
        const len = keys.length;
        const step = fullScan || len <= STRIDE ? 1 : Math.floor(len / STRIDE);
        for (let i = 0;i < len; i += step) {
          const idx = step > 1 && i > len - 1 - step ? len - 1 : i;
          const k = keys[idx];
          path.push(k);
          const val = readProp(v, k);
          if (val === UNREADABLE)
            return err(`Unreadable ${k}`);
          const ok = walk(val, s.additionalProperties);
          path.pop();
          if (!ok)
            return false;
          if (idx === len - 1)
            break;
        }
      }
    } else if (t === "array" || !t && Array.isArray(v) && arrayKeywordsPresent(s)) {
      const len = v.length;
      if (s.minItems !== undefined && len < limit(s.minItems, Infinity))
        return err("Array too short");
      if (s.maxItems !== undefined && len > limit(s.maxItems, -1))
        return err("Array too long");
      if (Array.isArray(s.items)) {
        for (let i = 0;i < s.items.length; i++) {
          path.push(i);
          if (!walk(v[i], s.items[i])) {
            path.pop();
            return false;
          }
          path.pop();
        }
      } else if (s.items !== undefined) {
        const step = fullScan || len <= STRIDE ? 1 : Math.floor(len / STRIDE);
        let own;
        let end = len;
        let blanks = 0;
        let ask = FIRST_ASK;
        for (let i = 0;i < end; i += step) {
          const idx = own ? own[i] : step > 1 && i > len - 1 - step ? len - 1 : i;
          const item = v[idx];
          if (item === undefined && step === 1 && !own && ++blanks > 1) {
            if (blanks === ask) {
              work(100 + (ask >> 1));
              ask *= 2;
              const held = heldIndexes(v, idx + 1, idx + 1 - blanks);
              if (held) {
                work(held.length);
                chargeCollisions(held);
                own = held.filter((k) => k > idx);
                end = own.length;
                i = -1;
              }
            }
            continue;
          }
          path.push(idx);
          const ok = walk(item, s.items);
          path.pop();
          if (!ok)
            return false;
          if (!own && idx === len - 1)
            break;
        }
      }
    }
    if (s.$predicate && predicateEvaluator) {
      const ok = predicateEvaluator(s.$predicate, v, scope);
      if (scope?.refused !== undefined)
        return err(NOT_JUDGED + scope.refused);
      if (ok !== true)
        return err("Predicate mismatch");
    }
    return true;
  };
  return walk(val, schema);
}
function filter(data, builderOrSchema, opts) {
  const schema = unwrap(builderOrSchema);
  const onError = typeof opts === "function" ? opts : opts?.onError;
  const fullScan = wantsFullScan(opts);
  const skipValidation = typeof opts === "object" ? opts?.skipValidation : false;
  if (schema === AMBIGUOUS) {
    if (onError)
      onError("root", AMBIGUOUS_MESSAGE);
    return new Error(`root: ${AMBIGUOUS_MESSAGE}`);
  }
  const outer = open(data, typeof opts === "object" ? opts?.budget : undefined);
  try {
    return filterResolved(data, schema, onError, fullScan, skipValidation);
  } catch (e) {
    if (e !== OUT)
      throw e;
    if (onError)
      onError("root", RAN_OUT);
    return new Error(`root: ${RAN_OUT}`);
  } finally {
    close(outer);
  }
}
function filterResolved(data, schema, onError, fullScan, skipValidation) {
  const trials = {};
  let filtered;
  try {
    filtered = filterData(data, schema, fullScan, trials);
  } catch (e) {
    if (e === OUT)
      throw e;
    return new Error(`internal filter error: ${thrownReason(e)}`);
  }
  if (!skipValidation) {
    let errorPath = "";
    let errorMsg = "";
    const captureError = (path, msg) => {
      if (!errorPath) {
        errorPath = path;
        errorMsg = msg;
      }
      if (onError)
        onError(path, msg);
    };
    let valid;
    try {
      valid = check(filtered, schema, { onError: captureError, strict: fullScan });
    } catch (e) {
      if (e === OUT)
        throw e;
      return new Error(`internal validation error: ${thrownReason(e)}`);
    }
    if (valid && trials.refused !== undefined) {
      captureError("root", NOT_JUDGED + trials.refused);
      valid = false;
    }
    if (!valid) {
      return new Error(`${errorPath}: ${errorMsg}`);
    }
  }
  return filtered;
}
var siblingNode = (rest, key) => key === null ? rest.items : rest.properties && hasOwn(rest.properties, key) ? rest.properties[key] : rest.additionalProperties;
var keepOnce = (key, v, node, fullScan, trials, kept) => {
  if (v === null || typeof v !== "object")
    return v;
  let at = 0;
  while (at < kept.length && siblingNode(kept[at].rest, key) !== node)
    at++;
  work(at + 1);
  const home = kept[at];
  const schema = key === null ? { type: "array", items: node } : node;
  if (!home)
    return filterData(v, schema, fullScan, trials);
  const name = String(key);
  let done = home.done[name];
  if (!done) {
    const own = {};
    done = { value: filterData(v, schema, fullScan, own), refused: own.refused };
    home.done[name] = done;
  }
  if (done.refused !== undefined)
    trials.refused = done.refused;
  return done.value;
};
function filterData(data, schema, fullScan, trials, kept) {
  work(1);
  if (data === null || typeof data !== "object")
    return data;
  if (schema === null || typeof schema !== "object")
    return data;
  if (schema instanceof Prune)
    return schema.sides.reduce((d, side) => pruneForbidden(d, side), data);
  if (Array.isArray(schema.anyOf) || Array.isArray(schema.oneOf)) {
    const { anyOf, oneOf } = schema;
    let rest = null;
    for (const k of keysOf(schema))
      if (k !== "anyOf" && k !== "oneOf")
        setKey(rest ??= {}, k, schema[k]);
    if (Array.isArray(oneOf)) {
      return filterOneOf(data, oneOf, Array.isArray(anyOf) ? { ...rest, anyOf } : rest, fullScan, trials, kept);
    }
    return filterAnyOf(data, anyOf, rest, fullScan, trials, kept);
  }
  const t = schema.type;
  const asObject = (t === "object" || !t && objectKeywordsPresent(schema)) && typeof data === "object" && !Array.isArray(data);
  const asArray = (t === "array" || !t && arrayKeywordsPresent(schema)) && Array.isArray(data);
  if (asObject && !schema.properties && schema.additionalProperties === false) {
    return {};
  }
  const apSchema = schema.additionalProperties && typeof schema.additionalProperties === "object" ? schema.additionalProperties : schema.additionalProperties === true ? {} : null;
  if (asObject && (schema.properties || apSchema)) {
    const result = {};
    if (schema.properties) {
      for (const key of keysOf(schema.properties)) {
        if (hasOwn(data, key)) {
          const node = schema.properties[key];
          const v = data[key];
          setKey(result, key, kept ? keepOnce(key, v, node, fullScan, trials, kept) : filterData(v, node, fullScan, trials));
        }
      }
    }
    if (apSchema) {
      for (const key of keysOf(data)) {
        if (schema.properties && hasOwn(schema.properties, key))
          continue;
        const v = data[key];
        setKey(result, key, kept ? keepOnce(key, v, apSchema, fullScan, trials, kept) : filterData(v, apSchema, fullScan, trials));
      }
    }
    return result;
  }
  if (asArray) {
    const { items } = schema;
    if (!items)
      return data;
    if (kept)
      return keepOnce(null, data, items, fullScan, trials, kept);
    if (!Array.isArray(items))
      return mapItems(data, (item) => filterData(item, items, fullScan, trials));
    work(Math.min(items.length, data.length));
    return data.slice(0, items.length).map((item, i) => filterData(item, items[i], fullScan, trials));
  }
  return data;
}

class Prune {
  sides;
  constructor(sides) {
    this.sides = sides;
  }
}
function pruneForbidden(data, schema) {
  work(1);
  if (data === null || typeof data !== "object" || schema === null || typeof schema !== "object")
    return data;
  if (Array.isArray(data)) {
    const items = schema.items;
    if (items === null || typeof items !== "object")
      return data;
    return mapItems(data, (v, i) => pruneForbidden(v, Array.isArray(items) ? items[i] : items));
  }
  const props = schema.properties && typeof schema.properties === "object" ? schema.properties : null;
  const ap = schema.additionalProperties;
  if (!props && ap !== false && (ap === null || typeof ap !== "object"))
    return data;
  const out = {};
  for (const k of keysOf(data)) {
    const declared = props !== null && hasOwn(props, k);
    if (!declared && ap === false)
      continue;
    setKey(out, k, pruneForbidden(data[k], declared ? props[k] : ap));
  }
  return out;
}
function stripSchema(rest, branch) {
  if (rest === true || rest == null || typeof rest !== "object")
    return branch;
  if (branch === true || branch == null || typeof branch !== "object")
    return rest;
  const hasUnion = (x) => Array.isArray(x.anyOf) || Array.isArray(x.oneOf);
  if (hasUnion(rest) && hasUnion(branch))
    return new Prune([rest, branch]);
  work(4 + 2 * (keysOf(rest).length + keysOf(branch).length));
  const out = { ...rest, ...branch };
  if (rest.properties || branch.properties) {
    work(2 * (keysOf(rest.properties ?? {}).length + keysOf(branch.properties ?? {}).length));
    const props = { ...rest.properties, ...branch.properties };
    if (rest.properties && branch.properties) {
      for (const k of keysOf(branch.properties)) {
        if (hasOwn(rest.properties, k))
          props[k] = stripSchema(rest.properties[k], branch.properties[k]);
      }
    }
    for (const side of [rest, branch]) {
      if (side.additionalProperties !== false)
        continue;
      for (const k of keysOf(props))
        if (!side.properties || !hasOwn(side.properties, k))
          delete props[k];
    }
    out.properties = props;
  }
  if (rest.items && branch.items && typeof rest.items === "object" && typeof branch.items === "object" && !Array.isArray(rest.items) && !Array.isArray(branch.items)) {
    out.items = stripSchema(rest.items, branch.items);
  }
  out.additionalProperties = rest.additionalProperties === false || branch.additionalProperties === false ? false : branch.additionalProperties ?? rest.additionalProperties;
  if (out.additionalProperties === undefined)
    delete out.additionalProperties;
  return out;
}
var fitsBoth = (v, rest, branch, fullScan, trial) => {
  work(1);
  try {
    if (rest !== null && (pinRefusal(v, rest) || capRefusal(v, rest, false)))
      return false;
    const scope = {};
    const ok = check(v, branch, { strict: fullScan }, scope) && (rest === null || check(v, rest, { strict: fullScan }, scope));
    if (scope.refused === undefined)
      return ok;
    trial.refused = scope.refused;
    return true;
  } catch (e) {
    if (e === OUT || outOfStack(e))
      throw e;
    return false;
  }
};
function filterAnyOf(data, branches, rest, fullScan, trials, outer = []) {
  work(outer.length);
  const kept = rest === null ? undefined : [...outer, { rest, done: Object.create(null) }];
  for (const sub of branches) {
    const trial = {};
    const candidate = filterData(data, stripSchema(rest, sub), fullScan, trial, kept);
    if (!fitsBoth(candidate, rest, sub, fullScan, trial))
      continue;
    if (trial.refused !== undefined)
      trials.refused = trial.refused;
    return candidate;
  }
  return pruneForbidden(data, rest);
}
function filterOneOf(data, branches, rest, fullScan, trials, outer = []) {
  work(outer.length);
  const kept = rest === null ? undefined : [...outer, { rest, done: Object.create(null) }];
  const origMatches = [];
  const unstripped = {};
  for (const sub of branches) {
    if (fitsBoth(data, rest, sub, fullScan, unstripped))
      origMatches.push(sub);
    if (origMatches.length > 1)
      break;
  }
  if (unstripped.refused !== undefined)
    origMatches.length = 0;
  if (origMatches.length === 1)
    return filterData(data, stripSchema(rest, origMatches[0]), fullScan, trials, kept);
  if (origMatches.length > 1)
    return data;
  const size = (x) => {
    if (x === null || typeof x !== "object")
      return 0;
    let n = 0;
    for (const k of keysOf(x))
      n += 1 + size(x[k]);
    return n;
  };
  let best = null;
  let bestScore = -1;
  let tie = false;
  for (const sub of branches) {
    const trial = {};
    const candidate = filterData(data, stripSchema(rest, sub), fullScan, trial, kept);
    if (!fitsBoth(candidate, rest, sub, fullScan, trial))
      continue;
    if (trial.refused !== undefined) {
      trials.refused = trial.refused;
      return candidate;
    }
    const score = size(candidate);
    if (score > bestScore) {
      best = candidate;
      bestScore = score;
      tie = false;
    } else if (score === bestScore) {
      tie = true;
    }
  }
  return best !== null && !tie ? best : pruneForbidden(data, rest);
}
function diff(a, b) {
  if (JSON.stringify(a) === JSON.stringify(b))
    return null;
  if (a.anyOf || b.anyOf) {
    if (JSON.stringify(a.anyOf) !== JSON.stringify(b.anyOf))
      return { error: "Union mismatch", from: a.anyOf, to: b.anyOf };
    return null;
  }
  if (a.type !== b.type)
    return { error: `Type mismatch: ${a.type} vs ${b.type}` };
  if (a.type === "object") {
    const d = {};
    const keys = new Set([
      ...Object.keys(a.properties || {}),
      ...Object.keys(b.properties || {})
    ]);
    let has = false;
    keys.forEach((k) => {
      const pA = a.properties?.[k], pB = b.properties?.[k];
      if (!pA) {
        d[k] = { error: "Added in B" };
        has = true;
      } else if (!pB) {
        d[k] = { error: "Removed in B" };
        has = true;
      } else {
        const sub = diff(pA, pB);
        if (sub) {
          d[k] = sub;
          has = true;
        }
      }
    });
    ["minProperties", "maxProperties"].forEach((k) => {
      if (JSON.stringify(a[k]) !== JSON.stringify(b[k])) {
        d[k] = { from: a[k], to: b[k] };
        has = true;
      }
    });
    return has ? d : null;
  }
  if (a.type === "array") {
    if (Array.isArray(a.items) && Array.isArray(b.items)) {
      if (a.items.length !== b.items.length)
        return { error: "Tuple length mismatch" };
      const d = {};
      let has = false;
      for (let i = 0;i < a.items.length; i++) {
        const sub = diff(a.items[i], b.items[i]);
        if (sub) {
          d[i] = sub;
          has = true;
        }
      }
      return has ? { items: d } : null;
    }
    if (!Array.isArray(a.items) && !Array.isArray(b.items)) {
      const d = diff(a.items, b.items);
      return d ? { items: d } : null;
    }
    return { error: "Array type mismatch (Tuple vs List)" };
  }
  const d = {};
  let has = false;
  [
    "minimum",
    "maximum",
    "minLength",
    "pattern",
    "format",
    "enum",
    "const",
    "title",
    "description",
    "default"
  ].forEach((k) => {
    if (JSON.stringify(a[k]) !== JSON.stringify(b[k])) {
      d[k] = { from: a[k], to: b[k] };
      has = true;
    }
  });
  return has ? d : null;
}
// src/monad.ts
class SchemaError extends Error {
  kind;
  functionName;
  violations;
  constructor(kind, functionName, violations = []) {
    super(`${kind} validation failed for '${functionName}'`);
    this.kind = kind;
    this.functionName = functionName;
    this.violations = violations;
    this.name = "SchemaError";
  }
}

class TimeoutError extends Error {
  functionName;
  ms;
  constructor(functionName, ms) {
    super(`Function '${functionName}' timed out after ${ms}ms`);
    this.functionName = functionName;
    this.ms = ms;
    this.name = "TimeoutError";
  }
}

class M {
  registry;
  constructor(registry) {
    this.registry = registry;
    return new Proxy(this, {
      get: (target, prop) => {
        if (prop in target.registry) {
          return (input) => target.start(prop, input);
        }
        return;
      }
    });
  }
  static func(inputSchema, outputSchema, impl, timeoutMs = 5000) {
    if (unwrap(inputSchema) === AMBIGUOUS)
      throw new TypeError(`M.func input: ${AMBIGUOUS_MESSAGE}`);
    if (unwrap(outputSchema) === AMBIGUOUS)
      throw new TypeError(`M.func output: ${AMBIGUOUS_MESSAGE}`);
    const wrapper = async (data) => {
      const reasons = [];
      const onError = (path, msg) => void reasons.push(`${path}: ${msg}`);
      if (!validateResolved(data, unwrap(inputSchema), onError)) {
        throw new SchemaError("Input", "Anonymous", ["Input schema mismatch", ...reasons]);
      }
      let timer;
      const timeoutPromise = new Promise((_, reject) => {
        timer = setTimeout(() => {
          reject(new TimeoutError("Anonymous", timeoutMs));
        }, timeoutMs);
      });
      let result;
      try {
        result = await Promise.race([
          Promise.resolve().then(() => impl(data)),
          timeoutPromise
        ]);
      } finally {
        clearTimeout(timer);
      }
      if (!validateResolved(result, unwrap(outputSchema), onError)) {
        throw new SchemaError("Output", "Anonymous", ["Output schema mismatch", ...reasons]);
      }
      return result;
    };
    wrapper.input = inputSchema;
    wrapper.output = outputSchema;
    wrapper.impl = impl;
    wrapper._isGuarded = true;
    return wrapper;
  }
  start(fnName, input) {
    const fn = this.registry[fnName];
    const promise = (async () => {
      if (!fn) {
        throw new Error(`Function '${fnName}' not found in registry`);
      }
      try {
        return await fn(input);
      } catch (err) {
        this.enrichError(err, fnName);
        throw err;
      }
    })();
    return this.createChain(promise, this.registry);
  }
  createChain(currentPromise, registry) {
    const chainHandler = {
      get: (_, prop) => {
        if (prop === "result") {
          return () => currentPromise;
        }
        if (prop in registry) {
          return () => {
            const nextPromise = currentPromise.then(async (currentVal) => {
              const fn = registry[prop];
              if (!fn) {
                throw new Error(`Function '${prop}' not found in registry`);
              }
              try {
                return await fn(currentVal);
              } catch (err) {
                this.enrichError(err, prop);
                throw err;
              }
            });
            return this.createChain(nextPromise, registry);
          };
        }
        return;
      }
    };
    return new Proxy({}, chainHandler);
  }
  enrichError(err, fnName) {
    if (err instanceof SchemaError && err.functionName === "Anonymous") {
      err.functionName = fnName;
      err.message = `${err.kind} validation failed for '${fnName}'`;
    }
    if (err instanceof TimeoutError && err.functionName === "Anonymous") {
      err.functionName = fnName;
      err.message = `Function '${fnName}' timed out after ${err.ms}ms`;
    }
  }
}
var createM = (r) => {
  return new M(r);
};
// src/contract.ts
var ROOT_SEGMENT = /^(?!NaN$)[A-Za-z_$][\w$-]*$/;
var ANY = null;
function parsePath(path) {
  const segs = [];
  const n = path.length;
  if (n === 0)
    return segs;
  let i = 0;
  let needKey = false;
  for (;; ) {
    if (path[i] === "[" && !needKey) {
      const close = path.indexOf("]", i + 1);
      if (close < 0)
        return `unclosed '[' at ${i}`;
      const body = path.slice(i + 1, close);
      const q = body[0];
      if (body.includes("="))
        segs.push(ANY);
      else if (/^[0-9]+$/.test(body))
        segs.push(String(Number(body)));
      else if ((q === '"' || q === "'") && body.length > 1 && body.endsWith(q) && !/['"\\]/.test(body.slice(1, -1))) {
        segs.push(body.slice(1, -1));
      } else
        return `bracket [${body}] at ${i} holds no index, quoted key or selector`;
      i = close + 1;
    } else {
      let j = i;
      while (j < n && path[j] !== "." && path[j] !== "[") {
        if (path[j] === "]")
          return `stray ']' at ${j}`;
        j++;
      }
      if (j === i)
        return `empty key at ${i}`;
      segs.push(path.slice(i, j));
      i = j;
    }
    needKey = false;
    if (i === n)
      return segs;
    if (path[i] === ".") {
      needKey = true;
      if (++i === n)
        return `empty key at ${i}`;
    } else if (path[i] !== "[")
      return `expected '.' or '[' at ${i}`;
  }
}
var toPlain = (schema) => isBuilder(schema) ? schema.schema : schema;
var ANNOTATION_KEYWORDS = new Set([
  "title",
  "description",
  "default",
  "examples",
  "$counterexamples",
  "$inferred",
  "$schema",
  "$id",
  "$comment",
  "deprecated",
  "readOnly",
  "writeOnly"
]);
var isNonPrimitive = (x) => x !== null && typeof x === "object";
var KEYWORD_SHAPES = [
  [
    "type",
    (v) => typeof v === "string" && v !== "" || Array.isArray(v) && v.length > 0 && v.every((x) => typeof x === "string"),
    "a non-empty string or a non-empty array of strings; an empty one lets things in"
  ],
  ["anyOf", Array.isArray, "an array"],
  ["oneOf", Array.isArray, "an array"],
  [
    "required",
    (v) => Array.isArray(v) && v.every((x) => typeof x === "string"),
    "an array of strings"
  ],
  ["enum", Array.isArray, "an array"],
  [
    "properties",
    (v) => v !== null && typeof v === "object" && !Array.isArray(v),
    "an object"
  ],
  ["items", (v) => v !== null && typeof v === "object", "a schema or array"],
  [
    "additionalProperties",
    (v) => typeof v === "boolean" || v !== null && typeof v === "object",
    "a boolean or schema"
  ],
  ["pattern", (v) => typeof v === "string", "a string"],
  ["format", (v) => typeof v === "string", "a string"],
  [
    "$predicate",
    (v) => typeof v === "string" && v.trim() !== "",
    "a non-empty string; an empty one is never run"
  ],
  [
    "multipleOf",
    (v) => typeof v === "number" && Number.isFinite(v) && v > 0.0000000002,
    "a finite number above 2e-10; anything else refuses nothing"
  ],
  ...[
    "minimum",
    "maximum",
    "exclusiveMinimum",
    "exclusiveMaximum",
    "minLength",
    "maxLength",
    "minItems",
    "maxItems",
    "minProperties",
    "maxProperties"
  ].map((key) => [
    key,
    Number.isFinite,
    "a finite number"
  ])
];
var CONSTRAINT_DOMAINS = [
  ["minLength", ["string"]],
  ["maxLength", ["string"]],
  ["pattern", ["string"]],
  ["format", ["string"]],
  ["minimum", ["number", "integer"]],
  ["maximum", ["number", "integer"]],
  ["exclusiveMinimum", ["number", "integer"]],
  ["exclusiveMaximum", ["number", "integer"]],
  ["multipleOf", ["number", "integer"]],
  ["items", ["array"]],
  ["minItems", ["array"]],
  ["maxItems", ["array"]],
  ["properties", ["object"]],
  ["required", ["object"]],
  ["additionalProperties", ["object"]],
  ["minProperties", ["object"]],
  ["maxProperties", ["object"]]
];
var TYPE_DEPENDENT_KEYWORDS = [
  ...CONSTRAINT_DOMAINS.map(([key]) => key),
  "$predicate"
];
var nullWay = (s, known) => {
  if (s === false)
    return "no";
  if (s === null || typeof s !== "object")
    return "unnamed";
  const before = known.get(s);
  if (before)
    return before;
  known.set(s, "no");
  const ways = [];
  if (Array.isArray(s.type))
    ways.push(listed(s.type, "null") ? "named" : "no");
  else if (s.type)
    ways.push(s.type === "null" && !s["x-tjs-undefined"] ? "named" : "no");
  if (s.const !== undefined)
    ways.push(s.const === null ? "named" : "no");
  if (Array.isArray(s.enum))
    ways.push(listed(s.enum, null) ? "named" : "no");
  for (const union of [s.anyOf, s.oneOf]) {
    if (!Array.isArray(union))
      continue;
    work(union.length);
    let fits = 0;
    let named = false;
    for (const branch of union) {
      const way = nullWay(branch, known);
      if (way !== "no")
        fits++;
      if (way === "named")
        named = true;
    }
    if (fits === 0 || union === s.oneOf && fits > 1)
      ways.push("no");
    else
      ways.push(named ? "named" : "unnamed");
  }
  const way = ways.includes("no") ? "no" : ways.includes("named") ? "named" : "unnamed";
  known.set(s, way);
  return way;
};
var unenforced = (schema) => {
  const found = [];
  const outer = open(schema, undefined);
  try {
    findUnenforced(schema, "root", found, { done: new Map, nulls: new Map });
  } catch (e) {
    found.push(`root (${e === OUT ? `checking the schema ${RAN_OUT}` : `internal validation error: ${thrownReason(e)}`})`);
  } finally {
    close(outer);
  }
  return found;
};
var findUnenforced = (s, at, found, walked) => {
  if (s === true || s === false)
    return;
  const report = (what) => {
    work(4 * at.length);
    found.push(at + what);
  };
  if (s == null || typeof s !== "object" || Array.isArray(s))
    return report(" (not a schema)");
  const done = walked.done.get(s);
  if (done === "walking")
    return report(" (holds itself, so it is not JSON)");
  if (done === "clean")
    return;
  walked.done.set(s, "walking");
  const before = found.length;
  const keys = keysOf(s);
  for (const key of keys) {
    if (!ENFORCED_KEYWORDS.has(key) && !ANNOTATION_KEYWORDS.has(key) && !key.startsWith("x-")) {
      report(`.${key}`);
    }
  }
  for (const key of keys) {
    if (s[key] === undefined && ENFORCED_KEYWORDS.has(key)) {
      report(`.${key} (is undefined, so it enforces nothing)`);
    }
  }
  for (const list of [s.type, s.required, s.enum])
    if (Array.isArray(list))
      work(list.length);
  for (const [key, wellFormed, expected] of KEYWORD_SHAPES) {
    if (s[key] !== undefined && !wellFormed(s[key])) {
      report(`.${key} (must be ${expected})`);
    }
  }
  if (s.type === undefined && s.const === undefined && s.enum === undefined && s.anyOf === undefined && s.oneOf === undefined) {
    const dark = TYPE_DEPENDENT_KEYWORDS.filter((key) => s[key] !== undefined);
    if (dark.length > 0) {
      report(` (constraints without a type — null/undefined and mismatched ` + `primitives bypass ${dark.join("/")}; add an explicit type)`);
    }
  } else if (s.$predicate !== undefined && nullWay(s, walked.nulls) === "unnamed") {
    report(`.$predicate (null gets in without being asked, though the schema ` + `never says null is allowed; add an explicit type, or name null)`);
  }
  const types = Array.isArray(s.type) ? s.type : [s.type];
  if (types.every((ty) => typeof ty === "string")) {
    const named = JSON.stringify(types.length > 9 ? [...types.slice(0, 9), "…"] : s.type);
    for (const [key, domain] of CONSTRAINT_DOMAINS) {
      if (s[key] !== undefined && !types.some((entry) => domain.includes(entry))) {
        report(`.${key} (never applies to type ${named})`);
      }
    }
  }
  if (typeof s.format === "string" && !ENFORCED_FORMATS.has(s.format)) {
    report(`.format:'${s.format}'`);
  }
  if (typeof s.pattern === "string" && matches(s.pattern, s.format === "emoji", "") === null) {
    report(".pattern (invalid regex)");
  }
  if (Array.isArray(s.items) && s.maxItems !== s.items.length) {
    report(`.items (tuple without maxItems: ${s.items.length})`);
  }
  if (isNonPrimitive(s.const)) {
    report(`.const (non-primitive; === comparison never matches)`);
  }
  if (Array.isArray(s.enum) && s.enum.some(isNonPrimitive)) {
    report(`.enum (non-primitive member never matches)`);
  }
  for (const [segment, kid] of enforcedSubschemas(s))
    findUnenforced(kid, `${at}.${segment}`, found, walked);
  walked.done.set(s, found.length === before ? "clean" : "reported");
};
function unenforcedKeywords(schema) {
  const s = toPlain(schema);
  if (s === true || s === false)
    return [];
  return unenforced(s);
}
var judge = (value, schema, strict, budget) => {
  const reasons = [];
  try {
    return validateResolved(value, schema, {
      strict,
      budget,
      onError: (errAt, msg) => void reasons.push(`${errAt}: ${msg}`)
    }) || reasons.join("; ");
  } catch (e) {
    return `internal validation error: ${thrownReason(e)}`;
  }
};
var contractValidator = (value, schema) => {
  try {
    const plain = toPlain(schema);
    const dead = unenforced(plain);
    if (dead.length > 0) {
      return new Error(`schema uses keyword(s) validate does not enforce — ${dead.join(", ")}`);
    }
    if (hasPredicate(plain) && getPredicateEvaluator() == null) {
      return new Error("schema carries a $predicate but no evaluator is registered");
    }
    const verdict = judge(value, plain, true);
    return verdict === true ? true : new Error(verdict);
  } catch (e) {
    return new Error(`internal validation error: ${thrownReason(e)}`);
  }
};
var agentContract = (schemas, options) => {
  const rawStrict = options?.strict;
  if (rawStrict !== undefined && typeof rawStrict !== "boolean") {
    throw new Error(`agentContract: strict must be a boolean, got ${JSON.stringify(rawStrict)} — ` + `only the literal false samples, so anything else is a mistake in configuration`);
  }
  const strict = rawStrict ?? true;
  const budget = options?.budget;
  if (budget !== undefined && !(typeof budget === "number" && budget > 0)) {
    throw new Error(`agentContract: budget must be a number of steps above 0, got ${String(budget)}`);
  }
  const rawUnknownPath = options?.unknownPath;
  if (rawUnknownPath !== undefined && rawUnknownPath !== "allow" && rawUnknownPath !== "refuse") {
    throw new Error(`agentContract: unknownPath must be 'allow' or 'refuse', got ` + `${JSON.stringify(options?.unknownPath)} — an unrecognized value would ` + `fall back to 'allow' and fail open, which is what this option exists to prevent`);
  }
  const unknownPath = rawUnknownPath ?? "allow";
  const plain = Object.create(null);
  const predicated = Object.create(null);
  for (const [root, schema] of Object.entries(schemas)) {
    const copy = structuredClone(toPlain(schema));
    const dead = unenforced(copy);
    if (dead.length > 0) {
      throw new Error(`agentContract('${root}'): schema uses keyword(s) validate does not enforce — ` + `${dead.join(", ")} — a gate must not fail open. Remove them, or express ` + `the constraint via $predicate.`);
    }
    plain[root] = copy;
    predicated[root] = hasPredicate(copy);
  }
  const roots = Object.keys(plain);
  const rootSegments = Object.create(null);
  for (const root of roots) {
    const segs = root.split(".");
    if (!segs.every((seg) => ROOT_SEGMENT.test(seg))) {
      throw new Error(`agentContract: root '${root}' is not a dotted name (each segment ` + `${ROOT_SEGMENT}, ASCII, not NaN)` + (/\[|(^|\.)\d+($|\.)/.test(root) ? `. An element-scoped root is refused: which element it names is ` + `known only at runtime, from the data, so contract the containing array instead` : ""));
    }
    rootSegments[root] = segs;
  }
  for (const a of roots) {
    for (const b of roots) {
      const inner = rootSegments[a];
      const outer = rootSegments[b];
      if (a !== b && outer.length < inner.length && outer.every((seg, i) => seg === inner[i])) {
        throw new Error(`agentContract: root '${a}' is nested under root '${b}' — which ` + `root judges a deep write would be ambiguous; contract the outer root only`);
      }
    }
  }
  const touched = (path) => roots.filter((root) => {
    const segs = rootSegments[root];
    const n = Math.min(segs.length, path.length);
    for (let i = 0;i < n; i++)
      if (path[i] !== ANY && path[i] !== segs[i])
        return false;
    return true;
  });
  const affectedRoots = (path) => {
    if (typeof path !== "string") {
      throw new TypeError(`affectedRoots(path): path must be a string, got ${path === null ? "null" : typeof path} — cannot locate a write that has no path`);
    }
    const segs = parsePath(path);
    if (typeof segs === "string") {
      throw new SyntaxError(`affectedRoots(path): ${segs} — cannot locate the write`);
    }
    return touched(segs);
  };
  return {
    affectedRoots,
    check(path, _value, proposal) {
      if (typeof path !== "string") {
        return new Error(`contract breach — path must be a string, got ${path === null ? "null" : typeof path}; the gate cannot judge a write it cannot locate`);
      }
      const at = path || "''";
      const segs = parsePath(path);
      if (typeof segs === "string") {
        return new Error(`contract breach at ${at} — ${segs}; the gate cannot place this write`);
      }
      const affected = touched(segs);
      if (affected.length === 0) {
        if (unknownPath === "refuse") {
          return new Error(`contract breach at ${at} — path touches no contracted root and ` + `the gate is { unknownPath: 'refuse' }; contract this root or ` + `route the write around the gate deliberately`);
        }
        return true;
      }
      if (proposal == null) {
        return new Error(`contract breach at ${at} — write affecting contracted root ` + `'${affected[0]}' arrived without a proposal`);
      }
      const uncovered = affected.filter((root) => root !== proposal.root);
      if (uncovered.length > 0) {
        return new Error(`contract breach at ${at} — proposal root '${proposal.root}' ` + `does not cover contracted root(s) ` + uncovered.map((root) => `'${root}'`).join(", ") + (affected.length > 1 ? "; decompose the write below the shared ancestor" : ""));
      }
      const schema = plain[proposal.root];
      if (predicated[proposal.root] && getPredicateEvaluator() == null) {
        return new Error(`contract breach at ${at} — contracted root '${proposal.root}' carries ` + `a $predicate but no evaluator is registered; the gate would fail open`);
      }
      const verdict = judge(proposal.proposed, schema, strict, budget);
      return verdict === true ? true : new Error(`contract violation at ${at} — ${verdict}`);
    },
    describe: () => {
      const out = {};
      for (const root of roots) {
        Object.defineProperty(out, root, {
          value: structuredClone(plain[root]),
          enumerable: true,
          writable: true,
          configurable: true
        });
      }
      return out;
    }
  };
};
var subschemas = (s) => {
  if (s == null || typeof s !== "object")
    return [];
  const kids = enforcedSubschemas(s);
  if (Array.isArray(s.prefixItems)) {
    s.prefixItems.forEach((item, i) => kids.push([`prefixItems.${i}`, item]));
  }
  if (Array.isArray(s.allOf))
    s.allOf.forEach((sub, i) => kids.push([`allOf.${i}`, sub]));
  if (s.not !== undefined)
    kids.push(["not", s.not]);
  if (s.$defs && typeof s.$defs === "object") {
    for (const k of Object.keys(s.$defs))
      kids.push([`$defs.${k}`, s.$defs[k]]);
  }
  return kids;
};
var hasPredicate = (s, seen = new Set) => {
  if (s == null || typeof s !== "object" || seen.has(s))
    return false;
  seen.add(s);
  return typeof s.$predicate === "string" || enforcedSubschemas(s).some(([, kid]) => hasPredicate(kid, seen));
};
function checkExamples(schemaOrBuilder) {
  const findings = [];
  const visit = (s, at) => {
    if (s == null || typeof s !== "object")
      return;
    let predicateMemo;
    const nodeHasPredicate = () => predicateMemo ??= hasPredicate(s);
    if (Array.isArray(s.examples)) {
      s.examples.forEach((example, index) => {
        const reasons = [];
        const scope = {};
        let ok;
        try {
          ok = validateResolved(example, s, {
            strict: true,
            onError: (p, m) => void reasons.push(`${p}: ${m}`)
          }, scope);
        } catch (e) {
          ok = false;
          reasons.push(`internal validation error: ${thrownReason(e)}`);
        }
        if (!ok) {
          findings.push({
            schemaPath: at,
            kind: "example",
            index,
            problem: scope.refused === undefined ? "rejected" : "unverifiable",
            reasons
          });
        } else if (getPredicateEvaluator() == null && nodeHasPredicate()) {
          findings.push({
            schemaPath: at,
            kind: "example",
            index,
            problem: "unverifiable"
          });
        }
      });
    }
    if (Array.isArray(s.$counterexamples)) {
      s.$counterexamples.forEach((counter, index) => {
        const reasons = [];
        const scope = {};
        let passes;
        try {
          passes = validateResolved(counter, s, {
            strict: true,
            onError: (p, m) => void reasons.push(`${p}: ${m}`)
          }, scope);
        } catch {
          passes = false;
        }
        if (scope.refused !== undefined) {
          findings.push({
            schemaPath: at,
            kind: "counterexample",
            index,
            problem: "unverifiable",
            reasons
          });
        } else if (passes) {
          const unverifiable = getPredicateEvaluator() == null && nodeHasPredicate();
          findings.push({
            schemaPath: at,
            kind: "counterexample",
            index,
            problem: unverifiable ? "unverifiable" : "accepted"
          });
        }
      });
    }
    for (const [segment, kid] of subschemas(s)) {
      visit(kid, `${at}.${segment}`);
    }
  };
  visit(toPlain(schemaOrBuilder), "root");
  return findings;
}
// src/infer.ts
var ENUM_DEFAULTS = { maxDistinct: 12, minCoverage: 0.5 };
var SNIFF_FORMATS = ["date", "date-time", "email", "uri"];
var scalarType = (v) => {
  if (v === null)
    return "null";
  if (typeof v === "number")
    return Number.isInteger(v) ? "integer" : "number";
  return typeof v;
};
var hasHole = (a) => {
  for (let i = 0;i < a.length; i++)
    if (a[i] === undefined && !(i in a))
      return true;
  return false;
};
function addItems(from, into) {
  let blanks = 0;
  for (let i = 0, ask = FIRST_ASK;i < from.length; i++) {
    const v = from[i];
    if (v !== undefined)
      into.push(v);
    else if (++blanks === ask) {
      ask *= 2;
      const held = heldIndexes(from, i + 1, i + 1 - blanks);
      if (!held)
        continue;
      for (const k of held)
        if (k > i && from[k] !== undefined)
          into.push(from[k]);
      break;
    }
  }
  if (blanks)
    into.push(undefined);
}
function unify(values, opts, path) {
  const nonNull = values.filter((v) => v !== null && v !== undefined);
  const hasNull = nonNull.length < values.length;
  if (nonNull.length === 0) {
    return values.some((v) => v === undefined) || values.length === 0 ? {} : { type: "null" };
  }
  const objects = nonNull.filter((v) => typeof v === "object" && v !== null && !Array.isArray(v));
  const arrays = nonNull.filter(Array.isArray);
  const scalars = nonNull.filter((v) => typeof v !== "object" || v === null);
  const kinds = [];
  if (objects.length)
    kinds.push(unifyObjects(objects, opts, path));
  if (arrays.length)
    kinds.push(unifyArrayValues(arrays, opts, path));
  if (scalars.length)
    kinds.push(scalarSchema(scalars, opts));
  if (kinds.length === 1)
    return withNull(kinds[0], hasNull);
  const type = values.includes(undefined) ? ["null"] : "null";
  const branches = hasNull ? [...kinds, { type }] : kinds;
  return { anyOf: branches };
}
function scalarSchema(scalars, opts) {
  const seen = new Set;
  for (const v of scalars)
    seen.add(scalarType(v));
  const types = Array.from(seen).sort();
  const schema = {};
  if (types.length === 1)
    schema.type = types[0];
  else if (types.length > 1)
    schema.type = types;
  const enumValues = enumFor(scalars, types, opts);
  if (enumValues)
    schema.enum = enumValues;
  else
    applyFormat(schema, scalars, types, opts);
  return schema;
}
function withNull(schema, hasNull) {
  if (!hasNull)
    return schema;
  if (schema.type !== undefined) {
    const arr = Array.isArray(schema.type) ? schema.type : [schema.type];
    if (!arr.includes("null"))
      schema.type = [...arr, "null"].sort();
  }
  if (Array.isArray(schema.enum) && !schema.enum.includes(null)) {
    schema.enum = [...schema.enum, null];
  }
  return schema;
}
function unifyObjects(objs, opts, path) {
  const names = Object.create(null);
  for (const o of objs)
    for (const k of Object.keys(o))
      names[k] = true;
  const keys = Object.keys(names).sort();
  const properties = [];
  const required = [];
  for (const k of keys) {
    const present = objs.filter((o) => Object.prototype.hasOwnProperty.call(o, k));
    properties.push([
      k,
      unify(present.map((o) => o[k]), opts, path ? `${path}.${k}` : k)
    ]);
    if (present.length === objs.length)
      required.push(k);
  }
  return {
    type: "object",
    properties: Object.fromEntries(properties),
    required,
    additionalProperties: true
  };
}
function unifyArrayValues(arrays, opts, path) {
  const total = arrays.reduce((n, a) => n + a.length, 0);
  let items = [];
  if (opts.sampleSize !== undefined && total > opts.sampleSize) {
    for (const a of arrays) {
      for (const el of a) {
        items.push(el);
        if (items.length >= opts.sampleSize)
          break;
      }
      if (items.length >= opts.sampleSize)
        break;
    }
    opts.onTruncate?.({ path: path || "(root)", sampled: items.length, total });
  } else {
    if (arrays.some(hasHole))
      for (const a of arrays)
        addItems(a, items);
    else
      items = arrays.flat();
  }
  if (items.length === 0)
    return { type: "array" };
  return { type: "array", items: unify(items, opts, `${path}[]`) };
}
function enumFor(nonNull, types, opts) {
  if (!opts.enums || nonNull.length === 0)
    return null;
  const numeric = types.length > 0 && types.every((t) => t === "integer" || t === "number");
  const stringy = types.length === 1 && types[0] === "string";
  if (!numeric && !stringy)
    return null;
  const cfg = opts.enums === true ? ENUM_DEFAULTS : { ...ENUM_DEFAULTS, ...opts.enums };
  const seen = new Set;
  for (const v of nonNull)
    if (seen.add(v).size > cfg.maxDistinct)
      return null;
  const distinct = Array.from(seen);
  const coverage = 1 - distinct.length / nonNull.length;
  if (coverage < cfg.minCoverage)
    return null;
  return numeric ? distinct.slice().sort((a, b) => a - b) : distinct.slice().sort();
}
function applyFormat(schema, nonNull, types, opts) {
  if (!opts.formats || !(types.length === 1 && types[0] === "string"))
    return;
  const strings = nonNull;
  if (strings.length === 0)
    return;
  for (const fmt of SNIFF_FORMATS) {
    const test = FORMAT_VALIDATORS[fmt];
    if (strings.every(test)) {
      schema.format = fmt;
      return;
    }
  }
}
function inferSchema(sample, opts = {}) {
  const schema = unify([sample], opts, "");
  if (opts.marker !== false)
    schema.$inferred = true;
  return schema;
}
