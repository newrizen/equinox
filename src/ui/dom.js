// Todo texto vindo da rede entra como nó de texto: nada de innerHTML.
export function h(tag, attrs, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs || {})) {
    if (value === null || value === undefined || value === false) continue;
    if (key.startsWith('on')) el.addEventListener(key.slice(2), value);
    else if (key === 'class') el.className = value;
    else if (key in el && typeof value !== 'string') el[key] = value;
    else el.setAttribute(key, value === true ? '' : value);
  }
  el.append(...children.flat(Infinity).filter((c) => c !== null && c !== undefined && c !== false));
  return el;
}

const SVG = 'http://www.w3.org/2000/svg';
// Ícones brancos desenhados aqui mesmo (a CSP não permite imagens externas de script). `fill` = silhueta; `line` = contorno.
const ICONS = {
  // Silhueta de TV com a tela vazada.
  cast: { fill: 'M1 18v3h3c0-1.66-1.34-3-3-3zm0-4v2c2.76 0 5 2.24 5 5h2c0-3.87-3.13-7-7-7zm0-4v2c4.97 0 9 4.03 9 9h2c0-6.08-4.93-11-11-11zm20-7H3c-1.1 0-2 .9-2 2v3h2V5h18v14h-7v2h7c1.1 0 2-.9 2-2V5c0-1.1-.9-2-2-2z' },
  tv: { fill: 'M4 4h16a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2zm1 3v8h14V7H5z M8 19.5h8V21H8z', evenodd: true },
  // Duas folhas: só os contornos, vazado.
  copy: { line: 'M9 9h10a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H9a1 1 0 0 1-1-1V10a1 1 0 0 1 1-1z M5 15H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v1' },
  pause: { fill: 'M6.5 4.5h4v15h-4z M13.5 4.5h4v15h-4z' },
  play: { fill: 'M8 4.5l11 7.5-11 7.5z' },
  // Alto-falante com ondas (volume), e com um X (mudo): só contornos.
  'volume-down': { line: 'M3 9.5v5h4l5 4v-13l-5 4H3z M15.5 9.5a3.5 3.5 0 0 1 0 5' },
  'volume-up': { line: 'M3 9.5v5h4l5 4v-13l-5 4H3z M15.5 9.5a3.5 3.5 0 0 1 0 5 M18 7a7 7 0 0 1 0 10' },
  mute: { line: 'M3 9.5v5h4l5 4v-13l-5 4H3z M16 9.5l5 5 M21 9.5l-5 5' },
  // Dois triângulos: voltar e avançar.
  rewind: { fill: 'M11.5 6v12L3 12z M21 6v12l-8.5-6z' },
  forward: { fill: 'M12.5 6v12L21 12z M3 6v12l8.5-6z' },
  // Duas setas em ciclo: republicar.
  share: { line: 'M17 2l4 4-4 4 M3 11V9a3 3 0 0 1 3-3h15 M7 22l-4-4 4-4 M21 13v2a3 3 0 0 1-3 3H3' },
  // Sino.
  bell: { line: 'M6 9a6 6 0 0 1 12 0c0 6 2 7.5 2 7.5H4S6 15 6 9z M10 20a2 2 0 0 0 4 0' },
  chevron: { line: 'M6 9l6 6 6-6' },
  expand: { line: 'M14 4h6v6 M20 4l-7 7 M10 20H4v-6 M4 20l7-7' },
  shrink: { line: 'M20 10h-6V4 M14 10l7-7 M4 14h6v6 M10 14l-7 7' },
  edit: { line: 'M4 20h4L19 9l-4-4L4 16v4z M13.5 6.5l4 4' },
  close: { line: 'M6 6l12 12 M18 6L6 18' },
};

export function icon(name) {
  const spec = ICONS[name];
  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('class', `ico ico-${name}`);
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  const path = document.createElementNS(SVG, 'path');
  path.setAttribute('d', spec.fill || spec.line);
  if (spec.evenodd) path.setAttribute('fill-rule', 'evenodd');
  path.setAttribute('class', spec.fill ? 'ico-fill' : 'ico-line');
  svg.append(path);
  return svg;
}

let toastTimer;
export function toast(message) {
  const el = document.getElementById('toast');
  el.textContent = message;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 3800);
}
