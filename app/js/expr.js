// Motor de expresiones XLSForm (subconjunto XPath usado en el formulario).
// Compila "relevant", "constraint", "required" y "calculation" a funciones JS.
(function () {
  const TOK = /\s*(\$\{[^}]+\}|'[^']*'|"[^"]*"|\d+(?:\.\d+)?|[A-Za-z_][\w-]*(?=\s*\()|[A-Za-z_][\w-]*|\.\.|\.|!=|>=|<=|=|>|<|\(|\)|,|\+|-|\*)/y;

  function tokenize(s) {
    const out = []; TOK.lastIndex = 0; let m;
    while (TOK.lastIndex < s.length) {
      const start = TOK.lastIndex;
      m = TOK.exec(s);
      if (!m) { if (/^\s*$/.test(s.slice(start))) break; throw new Error('Expresión no válida: ' + s); }
      out.push(m[1]);
    }
    return out;
  }

  function parse(src) {
    const t = tokenize(src); let i = 0;
    const peek = () => t[i], next = () => t[i++];
    const expect = v => { if (t[i] !== v) throw new Error('Se esperaba ' + v + ' en ' + src); i++; };
    const BIN = [['or'], ['and'], ['=', '!='], ['<', '<=', '>', '>='], ['+', '-'], ['*', 'div', 'mod']];
    function level(n) {
      if (n === BIN.length) return unary();
      let left = level(n + 1);
      while (BIN[n].includes(peek())) {
        const op = next(); const right = level(n + 1);
        left = bin(op, left, right);
      }
      return left;
    }
    function bin(op, a, b) {
      switch (op) {
        case 'or': return `(T(${a})||T(${b}))`;
        case 'and': return `(T(${a})&&T(${b}))`;
        case '=': return `EQ(${a},${b})`;
        case '!=': return `!EQ(${a},${b})`;
        case '<': case '<=': case '>': case '>=': return `CMP(${a},${b},'${op}')`;
        case '+': return `(N(${a})+N(${b}))`;
        case '-': return `(N(${a})-N(${b}))`;
        case '*': return `(N(${a})*N(${b}))`;
        case 'div': return `(N(${a})/N(${b}))`;
        case 'mod': return `(N(${a})%N(${b}))`;
      }
    }
    function unary() {
      if (peek() === '-') { next(); return `(-N(${unary()}))`; }
      return primary();
    }
    function args() {
      expect('('); const a = [];
      if (peek() !== ')') { a.push(level(0)); while (peek() === ',') { next(); a.push(level(0)); } }
      expect(')'); return a;
    }
    function primary() {
      const tk = next();
      if (tk === undefined) throw new Error('Expresión incompleta: ' + src);
      if (tk === '(') { const e = level(0); expect(')'); return `(${e})`; }
      if (tk.startsWith('${')) return `V(${JSON.stringify(tk.slice(2, -1))})`;
      if (tk[0] === "'" || tk[0] === '"') return JSON.stringify(tk.slice(1, -1));
      if (/^\d/.test(tk)) return tk;
      if (tk === '.') return 'S';
      if (tk === '..') return 'null';
      if (peek() === '(') {
        const a = args();
        switch (tk) {
          case 'not': return `!T(${a[0]})`;
          case 'selected': return `SEL(${a[0]},${a[1]})`;
          case 'count-selected': return `CNT(${a[0]})`;
          case 'regex': return `RX(${a[0]},${a[1]})`;
          case 'position': return 'P';
          case 'string-length': return `String(${a[0]}??'').length`;
          case 'if': return `(T(${a[0]})?${a[1]}:${a[2]})`;
          case 'concat': return `[${a.join(',')}].map(x=>x??'').join('')`;
          case 'number': return `N(${a[0]})`;
          case 'today': return `new Date().toISOString().slice(0,10)`;
          case 'true': return 'true';
          case 'false': return 'false';
          default: throw new Error('Función no soportada: ' + tk);
        }
      }
      if (tk === 'true' || tk === 'false') return tk;
      throw new Error('Token no esperado "' + tk + '" en ' + src);
    }
    const js = level(0);
    if (i < t.length) throw new Error('Sobra texto en la expresión: ' + src);
    return js;
  }

  const H = {
    T: v => typeof v === 'boolean' ? v : typeof v === 'number' ? (v !== 0 && !isNaN(v)) : (v !== '' && v != null),
    N: v => (v === '' || v == null) ? NaN : Number(v),
    EQ: (a, b) => {
      a = a ?? ''; b = b ?? '';
      if (typeof a === 'boolean' || typeof b === 'boolean') return H.T(a) === H.T(b);
      if (a !== '' && b !== '' && !isNaN(Number(a)) && !isNaN(Number(b))) return Number(a) === Number(b);
      return String(a) === String(b);
    },
    CMP: (a, b, op) => {
      const x = H.N(a), y = H.N(b);
      if (isNaN(x) || isNaN(y)) return false;
      return op === '<' ? x < y : op === '<=' ? x <= y : op === '>' ? x > y : x >= y;
    },
    SEL: (v, opt) => String(v ?? '').split(' ').filter(Boolean).includes(String(opt)),
    CNT: v => String(v ?? '').split(' ').filter(Boolean).length,
    RX: (v, re) => new RegExp(re).test(String(v ?? '')),
  };

  const cache = new Map();
  function compile(src) {
    if (cache.has(src)) return cache.get(src);
    const js = parse(src);
    const fn = new Function('V', 'S', 'P', 'T', 'N', 'EQ', 'CMP', 'SEL', 'CNT', 'RX', 'return (' + js + ');');
    const run = (V, S, P) => fn(V, S, P, H.T, H.N, H.EQ, H.CMP, H.SEL, H.CNT, H.RX);
    cache.set(src, run);
    return run;
  }

  window.Expr = { compile, truthy: H.T, parse };
})();
