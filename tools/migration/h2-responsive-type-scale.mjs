// Public type sizes in CSS pixels. These contracts are independent of the
// measured font sizes. Geometry enters only through the viewport and (for
// project details) the inline size of the column that owns the 10.15cqi title.
const clamp = (lo, value, hi) => Math.min(hi, Math.max(lo, value));

export function resolveCatalogHeadingSize(routeKind, width, fallback) {
  if (!['section-hub', 'category', 'product-standard', 'product-premium'].includes(routeKind)) return fallback;
  return width <= 760 ? clamp(32, width * .092, 50) : clamp(38, width * .04, 76);
}

// The intermediate split composition constrains the longest word in the title.
export function resolveCustomOrderHeadingSize(routeKind, width, fallback) {
  if (routeKind !== 'custom-order') return fallback;
  if (width >= 701 && width <= 1100) return clamp(46, width * .061, 64);
  if (width < 1101 || width > 1320) return fallback;
  return clamp(64, width * .061, 80);
}

export function resolvePageTypeScale(kind, { width, height }, projectCopyWidth) {
  const tool = resolveToolTypeScale(kind, width);
  if (tool) return tool;
  const mobile = width <= 760;
  const breakpoint = mobile ? 'mobile' : width <= 1180 ? 'tablet' : 'desktop';
  const vw = (lo, ratio, hi) => clamp(lo, width * ratio, hi);
  const baseH2 = mobile ? vw(32, .098, 42) : width <= 1180 ? vw(38, .04, 44) : vw(44, .0325, 62);
  const baseLead = mobile ? vw(18, .05, 21) : width <= 1180 ? vw(20, .019, 22) : vw(22, .016, 28);
  const shortTitle = mobile ? vw(44, .128, 52) : width <= 1180 ? vw(64, .074, 88) : vw(88, .059, 112);
  const scale = (h1, h2 = baseH2, lead = baseLead) => ({ family: kind, breakpoint, h1, h2, lead, tolerance: .25 });

  const catalogH1 = resolveCatalogHeadingSize(kind, width);
  if (catalogH1 !== undefined) {
    return scale(catalogH1, vw(30, .0325, 54), mobile ? vw(17, .0425, 20) : vw(18, .015, 25));
  }
  switch (kind) {
    case 'home':
      if (height <= 530 && width > height) return scale(vw(28, .052, 56));
      return scale(mobile ? vw(30, .104, 60) : clamp(32, Math.min(.07 * width, .12 * height), 120));
    case 'direction':
      return scale(mobile ? vw(26, .0845, 50) : vw(32, .0515, 94), vw(30, .033, 62), vw(17, .015, 24));
    case 'company':
      return scale(mobile ? vw(28, .089, 48) : vw(35, .0525, 88), baseH2, vw(17, .015, 24));
    case 'contacts':
      return scale(shortTitle, mobile ? vw(25, .07, 32) : vw(28, .031, 52), mobile ? 17 : baseLead);
    case 'careers-archive':
    case 'not-found':
      return scale(shortTitle);
    case 'career-detail':
      return scale(mobile ? vw(24, .068, 30) : vw(28, .046, 74));
    case 'projects-archive':
      return scale(vw(36, .046, 84), baseH2, vw(16, .0135, 22));
    case 'project-detail':
      if (!mobile && !(Number.isFinite(projectCopyWidth) && projectCopyWidth > 0)) return null;
      return scale(mobile ? vw(26, .0835, 44) : clamp(26, projectCopyWidth * .1015, 68));
    case 'custom-order':
      return scale(resolveCustomOrderHeadingSize(kind, width, mobile ? vw(30, .096, 52) : vw(32, .05, 86)));
    case 'legal':
      return scale(mobile ? vw(25, .07, 32) : vw(28, .03, 44));
    default:
      return null;
  }
}


// Calculators start with a compact working heading rather than a marketing
// hero. The archive measures a card title; calculators measure the always
// visible data-panel title. All three text roles are required on both routes.
export function resolveToolTypeScale(routeKind, width) {
  if (!['tool', 'tools-archive'].includes(routeKind)) return null;
  return {
    family: routeKind,
    breakpoint: width <= 800 ? 'mobile' : 'desktop',
    h1: Math.min(49, Math.max(30, width * .033)),
    h2: routeKind === 'tool' ? 18 : width <= 800 ? 21 : 24,
    lead: width <= 800 ? 15 : 17,
    tolerance: .25,
    requiredRoles: ['h1', 'h2', 'lead'],
    selectors: {
      h1: '.tools-page .tool-heading h1',
      h2: routeKind === 'tool'
        ? '.tools-page .tool-input-panel > .tool-panel-title'
        : '.tools-page .tool-card > h2',
      lead: '.tools-page .tool-heading > p:last-child'
    }
  };
}

export function evaluateResponsiveTypeScale(scale, metrics) {
  const matches = (role) => Boolean(scale && metrics?.[role])
    && Math.abs(metrics[role].fontSize - scale[role]) <= scale.tolerance;
  const h1Ok = matches('h1');
  const h2Ok = !metrics?.h2 || matches('h2');
  const leadOk = !metrics?.lead || matches('lead');
  const requiredRolesOk = (scale?.requiredRoles || []).every((role) => Boolean(metrics?.[role]));
  return { ok: h1Ok && h2Ok && leadOk && requiredRolesOk, h1Ok, h2Ok, leadOk, requiredRolesOk };
}
