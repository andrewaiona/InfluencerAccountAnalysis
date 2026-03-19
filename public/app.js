/* ═══════════════════════════════════════════════════════════════════════════
   Influencer Deal Analyzer — Client JS
   ═══════════════════════════════════════════════════════════════════════════ */

const form       = document.getElementById('searchForm');
const input      = document.getElementById('handleInput');
const btn        = document.getElementById('searchBtn');
const btnText    = btn.querySelector('.btn-text');
const btnLoader  = btn.querySelector('.btn-loader');
const errorMsg   = document.getElementById('errorMsg');
const results    = document.getElementById('results');

// ── Helpers ──────────────────────────────────────────────────────────────────
function fmt(n) {
  if (n >= 1_000_000) return (n / 1_000_000).toFixed(1).replace(/\.0$/, '') + 'M';
  if (n >= 1_000)     return (n / 1_000).toFixed(1).replace(/\.0$/, '') + 'K';
  return n.toLocaleString();
}

function fmtMoney(n) {
  return '$' + n.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function timeAgo(ts) {
  const sec = ts < 1e12 ? ts : ts / 1000; // handle s vs ms
  const d = new Date(sec * 1000);
  const diff = (Date.now() - d.getTime()) / 1000;
  if (diff < 3600) return Math.round(diff / 60) + 'm ago';
  if (diff < 86400) return Math.round(diff / 3600) + 'h ago';
  if (diff < 2592000) return Math.round(diff / 86400) + 'd ago';
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

function showError(msg) {
  errorMsg.textContent = msg;
  errorMsg.hidden = false;
}
function clearError() { errorMsg.hidden = true; }

function setLoading(loading) {
  btnText.hidden   = loading;
  btnLoader.hidden = !loading;
  btn.disabled     = loading;
  input.disabled   = loading;
}

// ── Form submit ──────────────────────────────────────────────────────────────
form.addEventListener('submit', async (e) => {
  e.preventDefault();
  clearError();
  const handle = input.value.trim().replace(/^@/, '');
  if (!handle) return;

  setLoading(true);
  results.hidden = true;

  try {
    const res = await fetch(`/api/analyze?handle=${encodeURIComponent(handle)}`);
    const data = await res.json();

    if (!res.ok) {
      showError(data.error || 'Something went wrong');
      return;
    }

    if (!data.stats || data.stats.totalReels === 0) {
      showError('No reels found for this account.');
      return;
    }

    renderResults(data);
    results.hidden = false;
  } catch (err) {
    showError('Network error — please try again.');
    console.error(err);
  } finally {
    setLoading(false);
  }
});

function renderResults(data) {
  const { profile, stats, deals, reels, pinnedCount, avgEngagementRate } = data;

  // Profile
  const picEl = document.getElementById('profilePic');
  picEl.src = profile.profilePic || '';
  picEl.alt = profile.username;
  document.getElementById('profileName').textContent = profile.fullName || profile.username;
  document.getElementById('profileHandle').textContent = '@' + profile.username;
  document.getElementById('profileBio').textContent = profile.bio || '';
  document.getElementById('verifiedBadge').hidden = !profile.isVerified;
  document.getElementById('followerCount').textContent = fmt(profile.followers);
  document.getElementById('followingCount').textContent = fmt(profile.following);
  document.getElementById('postCount').textContent = fmt(profile.postCount);

  // Metrics
  document.getElementById('avgViews').textContent = fmt(stats.avgViews);
  document.getElementById('medianViews').textContent = fmt(stats.medianViews);
  document.getElementById('consistency').textContent = stats.consistencyScore + '%';
  document.getElementById('avgEngRate').textContent = avgEngagementRate + '%';
  document.getElementById('reelCount').textContent = stats.totalReels;

  const trendEl = document.getElementById('viewTrend');
  const arrow = stats.trendDirection === 'up' ? '↑' : stats.trendDirection === 'down' ? '↓' : '→';
  trendEl.textContent = arrow + ' ' + Math.abs(stats.trendPct) + '%';
  trendEl.className = 'metric-value trend ' + stats.trendDirection;

  // ── Deal Options ──
  document.getElementById('dealMedian').textContent = fmt(stats.medianViews);
  document.getElementById('dealRevenue').textContent = fmtMoney(stats.yourRevenue);

  // Pinned notice
  const pinnedNotice = document.getElementById('pinnedNotice');
  if (pinnedCount > 0) {
    pinnedNotice.textContent = `📌 ${pinnedCount} pinned reel${pinnedCount > 1 ? 's' : ''} excluded from calculation`;
    pinnedNotice.hidden = false;
  } else {
    pinnedNotice.hidden = true;
  }

  // Build 3 deal panels
  const panelsContainer = document.getElementById('dealPanels');
  panelsContainer.innerHTML = '';

  const dealColors = ['best', 'balanced', 'max'];

  deals.forEach((deal, idx) => {
    const panel = document.createElement('div');
    panel.className = 'deal-panel ' + dealColors[idx];
    if (idx !== 0) panel.hidden = true;
    panel.dataset.dealIdx = idx;

    // Base pay
    let html = `
      <div class="deal-base">
        <div class="tier tier-rec">
          <span class="tier-label">📌 Base Pay / Reel</span>
          <span class="tier-value">${fmtMoney(deal.basePay)}</span>
          <span class="tier-desc">Engagement multiplier: ${deal.engMultiplier}x</span>
        </div>
      </div>
      <h4 class="bonus-heading">🎯 Performance Bonuses</h4>
      <p class="bonus-sub">Only tiers the creator has actually hit are shown</p>
    `;

    // Bonus tiers
    if (deal.tiers.length === 0) {
      html += '<p class="no-tiers">No bonus tiers — creator hasn\'t hit 2.5x+ their median in recent reels</p>';
    } else {
      html += '<div class="deal-tiers">';
      const tierClasses = ['tier-floor', 'tier-rec', 'tier-max'];
      deal.tiers.forEach((tier, i) => {
        html += `
          <div class="tier ${tierClasses[i] || 'tier-max'}">
            <span class="tier-label">${tier.label} — ${fmt(tier.threshold)}+ views</span>
            <span class="tier-value">${fmtMoney(tier.bonus)}</span>
            <span class="tier-desc">${tier.hits}/${stats.totalReels} reels hit (${Math.round(tier.probability * 100)}%) · Expected: ${fmtMoney(tier.expectedContribution)}</span>
          </div>
        `;
      });
      html += '</div>';
    }

    // CPM Summary
    const profitClass = deal.profitPerReel > 0 ? 'positive' : 'negative';
    html += `
      <div class="cpm-summary">
        ${deal.cpmCapped ? `<p class="cpm-capped">⚠️ CPM guardrail triggered — scaled to ${Math.round(deal.scaleFactor * 100)}%</p>` : ''}
        <div class="cpm-row">
          <div class="cpm-item">
            <span class="cpm-label">Expected Cost / Reel</span>
            <span class="cpm-value">${fmtMoney(deal.expectedCostPerReel)}</span>
          </div>
          <div class="cpm-item">
            <span class="cpm-label">Expected CPM</span>
            <span class="cpm-value">$${deal.expectedCPM.toFixed(3)}</span>
          </div>
          <div class="cpm-item">
            <span class="cpm-label">Your Revenue / Reel</span>
            <span class="cpm-value revenue">${fmtMoney(stats.yourRevenue)}</span>
          </div>
          <div class="cpm-item">
            <span class="cpm-label">Profit / Reel</span>
            <span class="cpm-value profit ${profitClass}">${fmtMoney(deal.profitPerReel)}</span>
          </div>
        </div>
      </div>
    `;

    panel.innerHTML = html;
    panelsContainer.appendChild(panel);
  });

  // Tab switching
  document.querySelectorAll('.deal-tab').forEach(tab => {
    tab.addEventListener('click', () => {
      const idx = tab.dataset.deal;
      document.querySelectorAll('.deal-tab').forEach(t => t.classList.remove('active'));
      tab.classList.add('active');
      document.querySelectorAll('.deal-panel').forEach(p => p.hidden = true);
      panelsContainer.querySelector(`[data-deal-idx="${idx}"]`).hidden = false;
    });
  });

  // Sparkline
  drawSparkline(stats.viewCounts);

  // Reels grid
  renderReels(reels);
}

// ── Sparkline ────────────────────────────────────────────────────────────────
function drawSparkline(views) {
  const canvas = document.getElementById('sparkline');
  const ctx    = canvas.getContext('2d');
  const dpr    = window.devicePixelRatio || 1;

  canvas.width  = canvas.offsetWidth * dpr;
  canvas.height = 200 * dpr;
  ctx.scale(dpr, dpr);

  const W = canvas.offsetWidth;
  const H = 200;
  const padX = 40;
  const padY = 24;
  const plotW = W - padX * 2;
  const plotH = H - padY * 2;

  ctx.clearRect(0, 0, W, H);

  if (views.length < 2) return;

  const max = Math.max(...views);
  const min = Math.min(...views);
  const range = max - min || 1;

  const points = views.map((v, i) => ({
    x: padX + (i / (views.length - 1)) * plotW,
    y: padY + plotH - ((v - min) / range) * plotH
  }));

  // Gradient fill
  const grad = ctx.createLinearGradient(0, padY, 0, padY + plotH);
  grad.addColorStop(0, 'rgba(124,92,252,0.25)');
  grad.addColorStop(1, 'rgba(124,92,252,0)');

  ctx.beginPath();
  ctx.moveTo(points[0].x, padY + plotH);
  points.forEach(p => ctx.lineTo(p.x, p.y));
  ctx.lineTo(points[points.length - 1].x, padY + plotH);
  ctx.closePath();
  ctx.fillStyle = grad;
  ctx.fill();

  // Line
  ctx.beginPath();
  points.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
  ctx.strokeStyle = '#7c5cfc';
  ctx.lineWidth   = 2.5;
  ctx.lineJoin    = 'round';
  ctx.stroke();

  // Dots
  points.forEach(p => {
    ctx.beginPath();
    ctx.arc(p.x, p.y, 4, 0, Math.PI * 2);
    ctx.fillStyle = '#c084fc';
    ctx.fill();
    ctx.strokeStyle = '#0a0a0f';
    ctx.lineWidth = 2;
    ctx.stroke();
  });

  // Labels
  ctx.fillStyle = '#8888a0';
  ctx.font = '11px Inter, sans-serif';
  ctx.textAlign = 'center';
  views.forEach((v, i) => {
    // Only show labels at ends and mid
    if (i === 0 || i === views.length - 1 || i === Math.floor(views.length / 2)) {
      ctx.fillText(fmt(v), points[i].x, points[i].y - 10);
    }
  });

  // X-axis labels
  ctx.fillText('Newest', points[0].x, H - 4);
  ctx.fillText('Oldest', points[points.length - 1].x, H - 4);
}

// ── Reels grid ───────────────────────────────────────────────────────────────
function renderReels(reels) {
  const grid = document.getElementById('reelsGrid');
  grid.innerHTML = '';

  reels.forEach(reel => {
    const card = document.createElement('a');
    card.className = 'reel-card';
    card.href = reel.url || '#';
    card.target = '_blank';
    card.rel = 'noopener';
    if (reel.isPinned) card.classList.add('reel-pinned');
    card.innerHTML = `
      ${reel.isPinned ? '<span class="pinned-badge">📌 PINNED — excluded</span>' : ''}
      ${reel.thumbnail
        ? `<img class="reel-thumb" src="${reel.thumbnail}" alt="Reel thumbnail" loading="lazy" />`
        : `<div class="reel-thumb" style="display:flex;align-items:center;justify-content:center;color:var(--text-dim);font-size:13px;">No thumbnail</div>`
      }
      <div class="reel-info">
        <span class="reel-views">▶ ${fmt(reel.viewCount)}</span>
        <div class="reel-meta">
          <span>♥ ${fmt(reel.likeCount)}</span>
          <span>💬 ${fmt(reel.commentCount)}</span>
        </div>
        ${reel.takenAt ? `<span class="reel-date">${timeAgo(reel.takenAt)}</span>` : ''}
      </div>
    `;
    grid.appendChild(card);
  });
}
