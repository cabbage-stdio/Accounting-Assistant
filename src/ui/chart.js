(() => {
  let chartId = 0;

  // 相邻斜率同号才保留切线。折线经过原始金额，峰谷处水平，不产生额外的高低点。
  function curve(levels) {
    if (levels.length < 2) return '';
    const y = levels.map(level => 100 - level);
    const slope = y.slice(1).map((v, i) => v - y[i]);
    const tangent = y.map((_, i) => {
      if (i === 0) return slope[0];
      if (i === slope.length) return slope[i - 1];
      const a = slope[i - 1], b = slope[i];
      return a * b > 0 ? 2 * a * b / (a + b) : 0;
    });
    const id = 'spend-fill-' + ++chartId;
    let path = 'M 3 ' + y[0];
    for (let i = 1; i < y.length; i++) {
      const x = 6 * i;
      path += ` C ${x - 1} ${y[i - 1] + tangent[i - 1] / 3} ${x + 1} ${y[i] - tangent[i] / 3} ${x + 3} ${y[i]}`;
    }
    const width = 6 * y.length;
    return `<svg aria-hidden="true" viewBox="0 0 ${width} 100" preserveAspectRatio="none">
      <defs><linearGradient id="${id}" x1="0" x2="0" y1="0" y2="1">
        <stop stop-color="var(--accent)" stop-opacity=".16"/>
        <stop offset="1" stop-color="var(--accent)" stop-opacity="0"/>
      </linearGradient></defs>
      <path fill="url(#${id})" d="${path} L${width - 3} 100 L3 100 Z"/>
      <path fill="none" stroke="var(--accent)" stroke-width="2.3" stroke-linecap="round"
        vector-effect="non-scaling-stroke" d="${path}"/>
    </svg>`;
  }

  function moveFocus(event) {
    const slots = event.currentTarget.querySelectorAll('button');
    const i = Number(event.target.dataset.index);
    const index = { ArrowLeft: i - 1, ArrowRight: i + 1, Home: 0, End: slots.length - 1 }[event.key];
    if (index === undefined) return;
    event.preventDefault();
    event.stopPropagation();
    if (!slots[index]) return;
    event.target.tabIndex = -1;
    slots[index].tabIndex = 0;
    slots[index].focus({ preventScroll: true });
  }

  globalThis.drawSpendingChart = function (host, points, { mode, selectedDate, onSelect, animate, emptyLabel = '所选时段暂无支出' }) {
    const n = points.length;
    if (!n) return host.replaceChildren();
    const line = mode === 'line';
    const month = points.some(p => p.start !== p.end);
    const active = points.findIndex(p => p.start <= selectedDate && selectedDate <= p.end);
    const peak = Math.max(...points.map(p => p.fen));
    const zero = peak === 0;
    const levels = points.map(p => zero ? 0 : p.fen / peak * 100);
    const values = points.map(p => Ledger.yuan(p.fen).replace(/\.00$/, ''));
    const chart = document.createElement('div');
    chart.className = 'spend-chart';
    chart.classList.toggle('zero', zero);
    chart.dataset.mode = mode;
    chart.style.setProperty('--slots', n);
    chart.style.setProperty('--edge', Math.max(22, ...values.map(v => v.length * 4.5 + 3)) + 'px');
    chart.style.setProperty('--column', n > 14 ? '54%' : '24%');
    if (animate) chart.classList.add('spend-enter');

    const anchor = active < 0 ? n - 1 : active;
    const mark = zero ? 'spend-marker' : line ? 'spend-dot' : 'spend-bar';
    const slots = points.map((p, i) => {
      const [year, m, d] = p.start.split('-').map(Number);
      const tick = month ? m + '月' : d + '日';
      const date = p.start !== p.end ? `${year}年${m}月 ${d}–${Number(p.end.slice(-2))}日` : `${year}年${m}月${d}日`;
      const label = Ledger.yuan(p.fen);
      const showValue = !zero && (i === active || (!line && n <= 12));
      const tickStep = [16, 8, 4, 2, 1].find(step => (i - anchor) % step === 0);
      const delay = Math.round(80 * i / Math.max(1,n-1));
      return `<button class="spend-slot" type="button" data-index="${i}" style="--level:${levels[i]}%;--delay:${delay}ms"
          tabindex="${i === anchor ? 0 : -1}" aria-pressed="${i === active}"
          aria-label="${date} 支出 ${label} 元">
        <span class="spend-plot" aria-hidden="true">
          <span class="${mark}"></span>
          ${showValue ? `<span class="spend-value">${values[i]}</span>` : ''}
          <span class="spend-tip ${i < n / 2 ? '' : 'spend-before'}">${date}<strong>¥${label}</strong></span>
        </span>
        <span class="spend-date" data-step="${tickStep}" aria-hidden="true">${tick}</span>
      </button>`;
    });
    chart.innerHTML = `<div class="spend-grid">${line && !zero ? curve(levels) : ''}</div>` + slots.join('');
    if (zero) {
      const message = document.createElement('span');
      message.className = 'zero-label';
      message.innerHTML = `<svg aria-hidden="true" viewBox="0 0 32 32" width="32" height="32" fill="none"
          stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">
        <path d="M6 28V6a3 3 0 0 1 3-3h14a3 3 0 0 1 3 3v22l-5-3-5 3-5-3-5 3Z"/>
        <path d="M11 10h10m-10 5h6"/><path stroke="var(--accent)" d="M11 20h4"/>
      </svg>`;
      message.append(emptyLabel);
      chart.append(message);
    }
    chart.onkeydown = moveFocus;
    chart.onclick = event => {
      const button = event.target.closest('.spend-slot');
      if (!button) return;
      onSelect(points[button.dataset.index]);
    };
    host.replaceChildren(chart);
  };
})();
