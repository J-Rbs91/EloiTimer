'use strict';
// DOM minimal, sans dépendance : juste ce qu'app.js utilise pour s'ouvrir,
// afficher et enregistrer une saisie sous Node.
class Node {
  constructor(tag) {
    this.tagName = tag; this.children = []; this.attrs = {}; this.dataset = {};
    this.listeners = {}; this.parentNode = null; this._text = ''; this.value = '';
    this.className = ''; this.hidden = false; this.disabled = false; this.open = false;
    this.style = {};
    const self = this;
    const list = () => self.className.split(/\s+/).filter(Boolean);
    this.classList = {
      add: (...c) => { self.className = [...new Set([...list(), ...c])].join(' '); },
      remove: (...c) => { self.className = list().filter((x) => !c.includes(x)).join(' '); },
      contains: (c) => list().includes(c),
      toggle: (c, force) => {
        const on = force === undefined ? !list().includes(c) : !!force;
        self.classList[on ? 'add' : 'remove'](c);
        return on;
      },
    };
  }
  appendChild(n) { n.parentNode = this; this.children.push(n); return n; }
  append(...nodes) { nodes.forEach((n) => this.appendChild(typeof n === 'string' ? Object.assign(new Node('#text'), { _text: n }) : n)); }
  replaceChildren(...nodes) { this.children = []; this._text = ''; this.append(...nodes); }
  get textContent() { return this._text + this.children.map((c) => c.textContent).join(''); }
  set textContent(t) { this.children = []; this._text = String(t); }
  set innerHTML(t) { this.children = []; this._text = ''; }
  setAttribute(k, v) { this.attrs[k] = String(v); if (k.startsWith('data-')) this.dataset[k.slice(5)] = String(v); }
  getAttribute(k) { return k in this.attrs ? this.attrs[k] : null; }
  removeAttribute(k) { delete this.attrs[k]; }
  addEventListener(type, fn) { (this.listeners[type] = this.listeners[type] || []).push(fn); }
  dispatch(type, extra) {
    const event = Object.assign({ type, target: this, key: '', preventDefault() {}, stopPropagation() {} }, extra);
    (this.listeners[type] || []).forEach((fn) => fn(event));
    if (typeof this['on' + type] === 'function') this['on' + type](event);
  }
  click() { this.dispatch('click'); }
  focus() {}
  scrollIntoView() {}
  showModal() { this.open = true; }
  close() { this.open = false; this.dispatch('close'); }
  closest() { return null; }
  walk(out = []) { out.push(this); this.children.forEach((c) => c.walk(out)); return out; }
  querySelectorAll(sel) {
    const attrs = [...sel.matchAll(/\[data-([\w-]+)="([^"]*)"\]/g)];
    const cls = /^\.([\w-]+)/.exec(sel);
    if (!attrs.length && !cls) return [];
    return this.walk().slice(1).filter((n) =>
      attrs.every((a) => String(n.dataset[a[1]]) === a[2]) && (!cls || n.classList.contains(cls[1])));
  }
  querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
}

function createDocument() {
  const byId = {};
  const document = new Node('#document');
  document.visibilityState = 'visible';
  document.activeElement = null;
  document.createElement = (tag) => new Node(tag);
  document.getElementById = (id) => {
    if (!byId[id]) { byId[id] = new Node('div'); byId[id].id = id; document.appendChild(byId[id]); }
    return byId[id];
  };
  return document;
}

module.exports = { Node, createDocument };
