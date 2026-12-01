// These functions are also serialized into the CDP page. Keep them self-contained.
export function describeActionTarget(element) {
  if (!element) return null;
  const labelledBy = element.getAttribute('aria-labelledby');
  const label = element.getAttribute('aria-label')
    || (labelledBy ? element.ownerDocument.getElementById(labelledBy)?.textContent : '')
    || element.alt || element.textContent || element.title || element.value || '';
  return {
    tag: element.tagName.toLowerCase(), role: element.getAttribute('role') || '',
    name: String(label).replace(/\s+/gu, ' ').trim(),
    href: element.href || element.getAttribute('href') || '', type: element.type || ''
  };
}

export function createActionRegistry(previous) {
  const ids = new Map(previous);
  const occurrences = new Map();
  const owners = new WeakMap();
  function ownerPath(element) {
    const owner = element.closest('nav,form,dialog,[role="dialog"],header,footer,main') || element.ownerDocument.body;
    if (owners.has(owner)) return owners.get(owner);
    const path = [];
    for (let node = owner; node; node = node.parentElement) {
      if (node.id) { path.unshift('#' + node.id); break; }
      let position = 1;
      for (let sibling = node.previousElementSibling; sibling; sibling = sibling.previousElementSibling) {
        if (sibling.tagName === node.tagName) position++;
      }
      path.unshift(node.tagName + ':' + position);
    }
    const value = path.join('/');
    owners.set(owner, value);
    return value;
  }
  return (element, target) => {
    const signature = JSON.stringify([ownerPath(element), element.id, target.tag, target.role, target.href,
      target.name, target.type, element.getAttribute('name'), element.getAttribute('aria-controls')]);
    const occurrence = (occurrences.get(signature) || 0) + 1;
    occurrences.set(signature, occurrence);
    const key = occurrence + ':' + signature;
    if (!ids.has(key)) ids.set(key, 'a' + (ids.size + 1));
    return { key, id: ids.get(key) };
  };
}

export function prepareActionActivation(element, expected, mode, describe) {
  const actual = describe(element);
  if (!actual || Object.keys(expected).some(key => actual[key] !== expected[key])) {
    return { status: 'action-identity-mismatch', expected, actual };
  }
  element.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
  element.focus({ preventScroll: true });
  const doc = element.ownerDocument;
  if (doc.activeElement !== element) return { status: 'action-focus-mismatch', expected, actual };
  const rect = element.getBoundingClientRect();
  const point = { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
  if (mode === 'click') {
    const hit = doc.elementFromPoint(point.x, point.y);
    if (!element.contains(hit)) {
      return { status: 'action-hit-mismatch', expected, actual, hit: describe(hit?.closest('a,button') || hit) };
    }
  }
  // Focus handlers may synchronously change a control or its target.
  const focused = describe(element);
  if (Object.keys(expected).some(key => expected[key] !== focused[key])) {
    return { status: 'action-identity-mismatch', expected, actual: focused };
  }
  return { status: 'ready', actual: focused, point };
}