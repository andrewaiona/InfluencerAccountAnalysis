const express = require('express');
const path = require('path');

const app = express();
const PORT = 3000;

const API_BASE = 'https://api.scrapecreators.com/v1';
const API_KEY = 'RqyzSV2e02cUasEtR3aXn1oEz1n1';

// Serve static files
app.use(express.static(path.join(__dirname, 'public')));

// ─── Helper: call Scrape Creators API ────────────────────────────────────────
async function scrapeFetch(endpoint, params = {}) {
  const url = new URL(`${API_BASE}${endpoint}`);
  Object.entries(params).forEach(([k, v]) => url.searchParams.set(k, v));

  const res = await fetch(url.toString(), {
    headers: { 'x-api-key': API_KEY }
  });

  if (!res.ok) {
    const text = await res.text();
    // Try to extract a friendly message from the API error JSON
    try {
      const errBody = JSON.parse(text);
      if (errBody.message) throw new Error(errBody.message);
    } catch (parseErr) {
      if (parseErr.message && !parseErr.message.includes('JSON')) throw parseErr;
    }
    throw new Error(`Scrape Creators API error ${res.status}: ${text}`);
  }

  return res.json();
}

// ─── Helper: round to nearest increment ──────────────────────────────────────
function roundTo(value, increment) {
  return Math.round(value / increment) * increment;
}

// ─── Helper: pricing formula (parameterized by preset) ───────────────────────
const DEAL_PRESETS = {
  best_for_you: {
    label: 'Best For You',
    baseCPM: 0.20,
    bonusCPMs: [0.15, 0.20, 0.25],
    maxCPM: 0.45
  },
  balanced: {
    label: 'Balanced',
    baseCPM: 0.30,
    bonusCPMs: [0.25, 0.30, 0.35],
    maxCPM: 0.55
  },
  max_offer: {
    label: 'Max Offer',
    baseCPM: 0.40,
    bonusCPMs: [0.35, 0.40, 0.45],
    maxCPM: 0.65
  }
};

function computeStats(viewCounts) {
  const n = viewCounts.length;
  if (!n) return null;

  const sorted = [...viewCounts].sort((a, b) => a - b);
  const avg = viewCounts.reduce((s, v) => s + v, 0) / n;
  const median =
    sorted.length % 2 === 0
      ? (sorted[sorted.length / 2 - 1] + sorted[sorted.length / 2]) / 2
      : sorted[Math.floor(sorted.length / 2)];

  const variance = viewCounts.reduce((s, v) => s + Math.pow(v - avg, 2), 0) / n;
  const stdDev = Math.sqrt(variance);
  const consistencyScore = avg > 0 ? Math.max(0, Math.min(100, 100 - (stdDev / avg) * 100)) : 0;

  const half = Math.floor(n / 2);
  const recentAvg = viewCounts.slice(0, half).reduce((s, v) => s + v, 0) / half;
  const olderAvg  = viewCounts.slice(half).reduce((s, v) => s + v, 0) / (n - half);
  const trendPct = olderAvg > 0 ? ((recentAvg - olderAvg) / olderAvg) * 100 : 0;
  const trendDirection = trendPct > 5 ? 'up' : trendPct < -5 ? 'down' : 'stable';

  const yourRevenue = (avg / 1000) * 0.80;

  return {
    totalReels: n, avg, median, sorted,
    minViews: sorted[0], maxViews: sorted[n - 1],
    consistencyScore: Math.round(consistencyScore),
    trendDirection, trendPct: +trendPct.toFixed(1),
    viewCounts, yourRevenue: +yourRevenue.toFixed(2)
  };
}

function buildDeal(stats, avgEngagementRate, preset) {
  const { avg, median, viewCounts } = stats;
  const n = viewCounts.length;

  // ── 1. Base Pay ────────────────────────────────────────────────────────────
  let basePay = (median / 1000) * preset.baseCPM;

  let engMultiplier = 1.0;
  if (avgEngagementRate >= 5)      engMultiplier = 1.15;
  else if (avgEngagementRate >= 3) engMultiplier = 1.05;

  basePay = basePay * engMultiplier;
  basePay = roundTo(basePay, 25);

  // ── 2. Performance Bonus Tiers ─────────────────────────────────────────────
  const tierDefs = [
    { label: 'Tier 1', multiplier: 2.5, cpm: preset.bonusCPMs[0], roundTo: 25 },
    { label: 'Tier 2', multiplier: 5,   cpm: preset.bonusCPMs[1], roundTo: 50 },
    { label: 'Tier 3', multiplier: 10,  cpm: preset.bonusCPMs[2], roundTo: 50 },
  ];

  const tiers = [];
  for (const def of tierDefs) {
    const rawThreshold = median * def.multiplier;
    const threshold = roundTo(rawThreshold, 100000);
    if (threshold === 0) continue;

    const hits = viewCounts.filter(v => v >= threshold * 0.80).length;
    if (hits === 0) continue;

    const probability = hits / n;
    let bonus = (threshold / 1000) * def.cpm;
    bonus = roundTo(bonus, def.roundTo);
    const expectedContribution = bonus * probability;

    tiers.push({
      label: def.label, threshold, hits,
      probability: +probability.toFixed(2),
      bonus: +bonus.toFixed(2),
      expectedContribution: +expectedContribution.toFixed(2)
    });
  }

  // ── 3. CPM Validation Guardrail ────────────────────────────────────────────
  const totalExpectedBonuses = tiers.reduce((s, t) => s + t.expectedContribution, 0);
  let expectedCostPerReel = basePay + totalExpectedBonuses;
  let expectedCPM = avg > 0 ? (expectedCostPerReel / avg) * 1000 : 0;

  let scaleFactor = 1.0;
  if (expectedCPM > preset.maxCPM && expectedCPM > 0) {
    scaleFactor = preset.maxCPM / expectedCPM;
    basePay = roundTo(basePay * scaleFactor, 25);
    for (const tier of tiers) {
      tier.bonus = roundTo(tier.bonus * scaleFactor, 25);
      tier.expectedContribution = +(tier.bonus * tier.probability).toFixed(2);
    }
    const scaledBonuses = tiers.reduce((s, t) => s + t.expectedContribution, 0);
    expectedCostPerReel = basePay + scaledBonuses;
    expectedCPM = avg > 0 ? (expectedCostPerReel / avg) * 1000 : 0;
  }

  return {
    presetKey: preset === DEAL_PRESETS.best_for_you ? 'best_for_you' : preset === DEAL_PRESETS.balanced ? 'balanced' : 'max_offer',
    label: preset.label,
    basePay: +basePay.toFixed(2),
    engMultiplier,
    tiers,
    expectedCostPerReel: +expectedCostPerReel.toFixed(2),
    expectedCPM: +expectedCPM.toFixed(4),
    cpmCapped: scaleFactor < 1.0,
    scaleFactor: +scaleFactor.toFixed(3),
    profitPerReel: +(stats.yourRevenue - expectedCostPerReel).toFixed(2)
  };
}

// ─── Main analysis endpoint ──────────────────────────────────────────────────
app.get('/api/analyze', async (req, res) => {
  const { handle } = req.query;
  if (!handle) return res.status(400).json({ error: 'Missing "handle" query parameter' });

  try {
    // 1. Fetch profile
    const profileData = await scrapeFetch('/instagram/profile', { handle });

    // 2. Fetch reels
    const reelsData = await scrapeFetch('/instagram/user/reels', { handle });

    // Extract profile info
    const user = profileData?.data?.user || profileData?.user || profileData?.data || {};
    const profile = {
      username:    user.username || handle,
      fullName:    user.full_name || '',
      bio:         user.biography || '',
      followers:   user.edge_followed_by?.count || user.follower_count || 0,
      following:   user.edge_follow?.count || user.following_count || 0,
      profilePic:  user.profile_pic_url_hd || user.profile_pic_url || '',
      isVerified:  user.is_verified || false,
      postCount:   user.edge_owner_to_timeline_media?.count || user.media_count || 0
    };

    // Extract reels — handle various response shapes
    let reels = [];
    const items = reelsData?.data?.items || reelsData?.items || reelsData?.data?.xdt_api__v1__clips__user__connection_v2?.edges || [];

    if (Array.isArray(items)) {
      reels = items.slice(0, 20).map(item => {
        const node = item.node || item.media || item;

        // Detect pinned reels — they have non-empty pinned user ID arrays
        const clipsPinned    = Array.isArray(node.clips_tab_pinned_user_ids) && node.clips_tab_pinned_user_ids.length > 0;
        const timelinePinned = Array.isArray(node.timeline_pinned_user_ids) && node.timeline_pinned_user_ids.length > 0;
        const isPinned = clipsPinned || timelinePinned;

        return {
          id:         node.pk || node.id || node.code,
          code:       node.code || node.shortcode || '',
          viewCount:  node.video_play_count || node.play_count || node.video_view_count || node.view_count || 0,
          likeCount:  node.like_count || node.edge_media_preview_like?.count || 0,
          commentCount: node.comment_count || node.edge_media_to_comment?.count || 0,
          caption:    node.caption?.text || node.edge_media_to_caption?.edges?.[0]?.node?.text || '',
          thumbnail:  node.image_versions2?.candidates?.[0]?.url || node.thumbnail_url || node.display_url || '',
          takenAt:    node.taken_at || node.taken_at_timestamp || 0,
          url:        node.code ? `https://www.instagram.com/reel/${node.code}/` : '',
          isPinned
        };
      });
    }

    // 3. Calculate deal — exclude pinned reels (inflated views skew the calculation)
    const unpinnedReels = reels.filter(r => !r.isPinned);
    const pinnedCount = reels.length - unpinnedReels.length;
    const viewCounts = unpinnedReels.map(r => r.viewCount);

    // Average engagement rate across unpinned reels: (likes + comments) / views
    let avgEngagementRate = 0;
    if (unpinnedReels.length > 0) {
      const rates = unpinnedReels
        .filter(r => r.viewCount > 0)
        .map(r => ((r.likeCount + r.commentCount) / r.viewCount) * 100);
      avgEngagementRate = rates.length > 0
        ? +(rates.reduce((s, v) => s + v, 0) / rates.length).toFixed(2)
        : 0;
    }

    // Run the deal formula — generate 3 deal options
    const stats = computeStats(viewCounts);

    const deals = stats ? [
      buildDeal(stats, avgEngagementRate, DEAL_PRESETS.best_for_you),
      buildDeal(stats, avgEngagementRate, DEAL_PRESETS.balanced),
      buildDeal(stats, avgEngagementRate, DEAL_PRESETS.max_offer),
    ] : [];

    res.json({
      profile,
      reels,
      stats: stats ? {
        totalReels: stats.totalReels,
        avgViews: Math.round(stats.avg),
        medianViews: Math.round(stats.median),
        minViews: stats.minViews,
        maxViews: stats.maxViews,
        consistencyScore: stats.consistencyScore,
        trendDirection: stats.trendDirection,
        trendPct: stats.trendPct,
        viewCounts: stats.viewCounts,
        yourRevenue: stats.yourRevenue
      } : null,
      deals,
      avgEngagementRate,
      pinnedCount,
      scrapedAt: new Date().toISOString()
    });
  } catch (err) {
    console.error('Analysis error:', err);
    res.status(500).json({ error: err.message });
  }
});

app.listen(PORT, () => {
  console.log(`🚀 Influencer Analyzer running at http://localhost:${PORT}`);
});
