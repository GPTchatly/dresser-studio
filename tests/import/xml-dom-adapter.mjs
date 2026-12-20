// NEW: Test-only XML DOM adapter over the vendored, independent xml-js/sax parser.
// This deliberately implements only selectors/DOM operations used by native.ts and SVGLoader fixtures.
// It exercises calculation code in Node; it does not claim browser DOM/UI equivalence.
import { createRequire } from 'node:module';
const requireVendor = createRequire(new URL('./vendor/package.json', import.meta.url));
const xml = requireVendor('xml-js');

class TestElement {
  constructor(raw, parent = null) {
    this.raw = raw;
    this.parentNode = parent;
    this.nodeName = raw.name ?? '#text';
    this.localName = this.nodeName;
    this.nodeType = raw.type === 'element' ? 1 : raw.type === 'text' ? 3 : 9;
    this.attrs = raw.attributes ?? {};
    this.childNodes = (raw.elements ?? []).map(item => new TestElement(item, this));
  }
  get children() { return this.childNodes.filter(node => node.nodeType === 1); }
  get documentElement() { return this.children[0]; }
  get textContent() { return this.raw.text ?? this.childNodes.map(node => node.textContent).join(''); }
  getAttribute(name) { return Object.hasOwn(this.attrs, name) ? String(this.attrs[name]) : null; }
  getAttributeNS(namespace, name) { return this.getAttribute(namespace.includes('xlink') ? `xlink:${name}` : name); }
  hasAttribute(name) { return Object.hasOwn(this.attrs, name); }
  remove() { if (this.parentNode) this.parentNode.childNodes = this.parentNode.childNodes.filter(node => node !== this); }
  descendants() { return this.childNodes.flatMap(node => [node, ...node.descendants()]); }
  getElementsByTagName(tag) { return this.descendants().filter(node => node.nodeType === 1 && (tag === '*' || node.nodeName === tag)); }
  getElementById(id) { return this.descendants().find(node => node.getAttribute('id') === id) ?? null; }
  get viewportElement() {
    let node = this;
    while (node.parentNode && node.parentNode.nodeType === 1) node = node.parentNode;
    return node;
  }
  querySelectorAll(selector) {
    const found = [];
    for (const clause of selector.split(',')) {
      const tokens = clause.trim().replace(/\s*>\s*/g, ' > ').split(/\s+/);
      let current = [this], relation = 'descendant';
      for (const token of tokens) {
        if (token === ':scope') { current = [this]; continue; }
        if (token === '>') { relation = 'child'; continue; }
        const next = [];
        for (const node of current) {
          const candidates = relation === 'child' ? node.children : node.descendants();
          next.push(...candidates.filter(candidate => candidate.nodeType === 1 && (token === '*' || candidate.nodeName === token)));
        }
        current = [...new Set(next)]; relation = 'descendant';
      }
      found.push(...current);
    }
    return [...new Set(found)];
  }
  querySelector(selector) { return this.querySelectorAll(selector)[0] ?? null; }
  toRaw() { return { ...this.raw, elements: this.childNodes.map(node => node.toRaw()) }; }
}

export function installXmlDomAdapter() {
  globalThis.DOMParser = class {
    parseFromString(text) {
      try { return new TestElement({ type: 'document', ...xml.xml2js(text, { compact: false }) }); }
      catch { return new TestElement({ type: 'document', elements: [{ type: 'element', name: 'parsererror' }] }); }
    }
  };
  globalThis.XMLSerializer = class {
    serializeToString(document) { return xml.js2xml(document.toRaw(), { compact: false }); }
  };
}
