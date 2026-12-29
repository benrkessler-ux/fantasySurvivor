/* Tiny runtime: renders the page template with the page's Component logic.
   Supports {{path}} holes, <sc-for>, <sc-if>, onClick="{{fn}}", and morphs the DOM
   in place (idiomorph) so only the parts that change re-animate. */
(function () {
  class DCLogic {
    constructor(props) { this.props = props || {}; this.state = {}; }
    setState(patch) {
      const next = typeof patch === 'function' ? patch(this.state) : patch;
      this.state = Object.assign({}, this.state, next);
      if (this.__render) this.__render();
    }
    forceUpdate() { if (this.__render) this.__render(); }
  }
  window.DCLogic = DCLogic;

  const HOLE = /\{\{\s*([^}]+?)\s*\}\}/g;
  const WHOLE = /^\s*\{\{\s*([^}]+?)\s*\}\}\s*$/;
  const BOOL = new Set(['disabled', 'checked', 'required', 'hidden']);

  function lookup(path, scope) {
    path = path.trim();
    if (path === 'true') return true;
    if (path === 'false') return false;
    if (/^-?\d+(\.\d+)?$/.test(path)) return Number(path);
    let v = scope;
    for (const k of path.split('.')) { if (v == null) return undefined; v = v[k]; }
    return v;
  }
  const interp = (str, scope) => str.replace(HOLE, (_, p) => { const v = lookup(p, scope); return v == null ? '' : String(v); });

  function renderChildren(src, scope, out, handlers) {
    for (const child of Array.from(src.childNodes)) renderNode(child, scope, out, handlers);
  }
  function renderNode(node, scope, out, handlers) {
    if (node.nodeType === 3) { out.appendChild(document.createTextNode(interp(node.nodeValue, scope))); return; }
    if (node.nodeType !== 1) return;
    const tag = node.tagName.toLowerCase();
    if (tag === 'sc-for') {
      const list = lookup((node.getAttribute('list') || '').replace(/[{}]/g, ''), scope) || [];
      const as = node.getAttribute('as') || 'item';
      list.forEach((item, i) => renderChildren(node, Object.assign({}, scope, { [as]: item, $index: i }), out, handlers));
      return;
    }
    if (tag === 'sc-if') {
      if (lookup((node.getAttribute('value') || '').replace(/[{}]/g, ''), scope)) renderChildren(node, scope, out, handlers);
      return;
    }
    const el = node.namespaceURI === 'http://www.w3.org/1999/xhtml' ? document.createElement(node.localName) : document.createElementNS(node.namespaceURI, node.localName);
    for (const attr of Array.from(node.attributes)) {
      const name = attr.name;
      if (name.startsWith('hint-')) continue;
      const whole = attr.value.match(WHOLE);
      if (/^on[a-z]+$/i.test(name) && whole) {
        const fn = lookup(whole[1], scope);
        if (typeof fn === 'function') { handlers.push(fn); el.setAttribute('data-on-' + name.slice(2).toLowerCase(), String(handlers.length - 1)); }
        continue;
      }
      if (BOOL.has(name.toLowerCase()) && whole) { if (lookup(whole[1], scope)) el.setAttribute(name, ''); continue; }
      el.setAttribute(name, interp(attr.value, scope));
    }
    const src = tag === 'template' ? node.content : node;
    renderChildren(src, scope, el, handlers);
    out.appendChild(el);
  }

  window.mountPage = function (Component) {
    const tpl = document.getElementById('tpl');
    const root = document.getElementById('app');
    const comp = new Component({});
    let handlers = [];
    comp.__render = function () {
      const vals = comp.renderVals ? comp.renderVals() : {};
      const fresh = []; const frag = document.createElement('div');
      renderChildren(tpl.content, vals, frag, fresh);
      handlers = fresh;
      if (root.childNodes.length && window.Idiomorph) window.Idiomorph.morph(root, frag.childNodes, { morphStyle: 'innerHTML', callbacks: { beforeNodeMorphed: (o) => !(o.nodeType === 1 && o.hasAttribute('data-td-keep')) } });
      else { root.innerHTML = ''; while (frag.firstChild) root.appendChild(frag.firstChild); }
    };
    ['click', 'change', 'input'].forEach((type) => root.addEventListener(type, (e) => {
      const t = e.target.closest('[data-on-' + type + ']');
      if (!t || !root.contains(t)) return;
      const fn = handlers[Number(t.getAttribute('data-on-' + type))];
      if (fn) fn(e);
    }));
    comp.__render();
    document.body.classList.add('settled');
    if (comp.componentDidMount) comp.componentDidMount();
  };
})();
