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

// src/infer.ts
var exports_infer = {};
__export(exports_infer, {
  inferSchema: () => inferSchema
});
module.exports = __toCommonJS(exports_infer);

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
