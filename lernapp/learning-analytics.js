'use strict';

const crypto = require('crypto');
const webpush = require('web-push');

const FEATURES = Object.freeze([
  { key: 'sets', label: 'Lernsets' },
  { key: 'summary', label: 'Zusammenfassungen' },
  { key: 'quiz', label: 'Quiz' },
  { key: 'cards', label: 'Karteikarten' },
  { key: 'study-list', label: 'Fachbegriffe & Formeln' },
  { key: 'assessment', label: 'Klassenarbeiten' },
  { key: 'chat', label: 'Lernchat' },
  { key: 'podcast', label: 'Lernpodcast' },
  { key: 'memory', label: 'Auswendiglernen' },
  { key: 'videos', label: 'YouTube-Videos' },
]);

const STATS_FEATURES = Object.freeze(FEATURES.filter(({ key }) => !['sets', 'memory'].includes(key)));
const FEATURE_KEYS = new Set(FEATURES.map(({ key }) => key));
const FEATURE_LABELS = new Map(FEATURES.map(({ key, label }) => [key, label]));

function tokenCount(value) {
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : null;
}

function geminiTokenCounts(payload) {
  const usage = payload?.usageMetadata || payload?.usage_metadata || payload?.usage;
  if (!usage || typeof usage !== 'object' || Array.isArray(usage)) {
    return { inputTokens: null, outputTokens: null, totalTokens: null };
  }

  const firstCount = (keys) => {
    for (const key of keys) {
      const count = tokenCount(usage[key]);
      if (count !== null) return count;
    }
    return null;
  };
  const inputTokens = firstCount([
    'promptTokenCount', 'inputTokenCount', 'input_tokens', 'inputTokens',
  ]);
  const outputTokens = firstCount([
    'candidatesTokenCount', 'completionTokenCount', 'outputTokenCount',
    'output_tokens', 'outputTokens',
  ]);
  let totalTokens = firstCount(['totalTokenCount', 'total_tokens', 'totalTokens']);
  if (totalTokens === null && inputTokens !== null && outputTokens !== null) {
    totalTokens = inputTokens + outputTokens;
  }
  return { inputTokens, outputTokens, totalTokens };
}

function createLearningAnalytics(pool, {
  pushPublicKey = '',
  pushPrivateKey = '',
  pushSubject = 'mailto:admin@example.com',
} = {}) {
  const pushEnabled = Boolean(pushPublicKey && pushPrivateKey);
  const recentFeatureUses = new Map();
  if (pushEnabled) webpush.setVapidDetails(pushSubject, pushPublicKey, pushPrivateKey);

  async function init() {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS learning_feature_usage (
        id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
        user_id INT UNSIGNED NOT NULL,
        username VARCHAR(48) NOT NULL,
        feature_key VARCHAR(32) NOT NULL,
        created_at DATETIME(3) NOT NULL,
        INDEX learning_feature_usage_period (created_at, feature_key),
        INDEX learning_feature_usage_user (user_id, created_at)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);
    await pool.query(`
      CREATE TABLE IF NOT EXISTS learning_gemini_usage (
        id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
        user_id INT UNSIGNED NULL,
        username VARCHAR(48) NOT NULL,
        feature_key VARCHAR(32) NOT NULL,
        model VARCHAR(120) NOT NULL,
        source VARCHAR(24) NOT NULL,
        input_tokens INT UNSIGNED NULL,
        output_tokens INT UNSIGNED NULL,
        total_tokens INT UNSIGNED NULL,
        local_day DATE NOT NULL,
        local_hour TINYINT UNSIGNED NOT NULL,
        created_at DATETIME(3) NOT NULL,
        INDEX learning_gemini_usage_period (created_at),
        INDEX learning_gemini_usage_user (user_id, created_at),
        INDEX learning_gemini_usage_hour (local_hour, created_at)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);
    await pool.query(`
      CREATE TABLE IF NOT EXISTS learning_admin_stats_push_subscriptions (
        id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
        user_id INT UNSIGNED NOT NULL,
        endpoint_hash CHAR(64) NOT NULL UNIQUE,
        subscription_json JSON NOT NULL,
        updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        INDEX learning_stats_push_user (user_id),
        CONSTRAINT learning_stats_push_user_fk FOREIGN KEY (user_id)
          REFERENCES learning_users(id) ON DELETE CASCADE
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);
    await pool.query(`
      CREATE TABLE IF NOT EXISTS learning_admin_stats_notifications (
        period_type ENUM('week', 'month') NOT NULL,
        period_key VARCHAR(10) NOT NULL,
        endpoint_hash CHAR(64) NOT NULL,
        user_id INT UNSIGNED NOT NULL,
        status ENUM('sending', 'sent') NOT NULL,
        updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        PRIMARY KEY (period_type, period_key, endpoint_hash),
        INDEX learning_stats_notifications_user (user_id, status)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);
  }

  async function recordFeatureUse(user, featureKey) {
    if (!FEATURE_KEYS.has(featureKey) || !Number.isSafeInteger(Number(user?.id))) return false;
    const userId = Number(user.id);
    const dedupeKey = `${userId}:${featureKey}`;
    const now = Date.now();
    const previous = recentFeatureUses.get(dedupeKey);
    if (previous && now - previous < 60_000) return false;
    recentFeatureUses.set(dedupeKey, now);
    try {
      await pool.execute(
        `INSERT INTO learning_feature_usage (user_id, username, feature_key, created_at)
         VALUES (?, ?, ?, UTC_TIMESTAMP(3))`,
        [userId, String(user.username || 'Unbekannt').slice(0, 48), featureKey]
      );
      return true;
    } catch (error) {
      if (recentFeatureUses.get(dedupeKey) === now) recentFeatureUses.delete(dedupeKey);
      throw error;
    }
  }

  async function recordGeminiUsage(context, payload, model, source) {
    const { inputTokens, outputTokens, totalTokens } = geminiTokenCounts(payload);
    const berlinTime = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Europe/Berlin',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      hourCycle: 'h23',
    }).formatToParts(new Date()).map(({ type, value }) => [type, value]));
    const localDay = `${berlinTime.year}-${berlinTime.month}-${berlinTime.day}`;
    const userId = Number.isSafeInteger(Number(context?.userId)) ? Number(context.userId) : null;
    const username = String(context?.username || 'Nicht zugeordnet').slice(0, 48);
    const featureKey = FEATURE_KEYS.has(context?.featureKey) ? context.featureKey : 'sets';
    try {
      await pool.execute(
        `INSERT INTO learning_gemini_usage
          (user_id, username, feature_key, model, source, input_tokens, output_tokens,
           total_tokens, local_day, local_hour, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, UTC_TIMESTAMP(3))`,
        [
          userId,
          username,
          featureKey,
          String(model || 'unbekannt').slice(0, 120),
          String(source || 'generateContent').slice(0, 24),
          inputTokens,
          outputTokens,
          totalTokens,
          localDay,
          Number(berlinTime.hour),
        ]
      );
    } catch (error) {
      console.error(`Could not record Lernapp Gemini usage: ${error.message}`);
    }
  }

  async function readStats(range) {
    const [featureRows, usageRows, userRows, hourRows, dayRows] = await Promise.all([
      pool.execute(
        `SELECT feature_key, COUNT(*) AS usage_count
         FROM learning_feature_usage WHERE created_at >= ? AND created_at < ?
         GROUP BY feature_key`,
        [range.startUtc, range.endUtc]
      ),
      pool.execute(
        `SELECT COUNT(*) AS request_count,
           SUM(COALESCE(input_tokens, 0)) AS input_tokens,
           SUM(COALESCE(output_tokens, 0)) AS output_tokens,
           SUM(COALESCE(total_tokens, 0)) AS total_tokens,
           SUM(total_tokens IS NULL) AS unknown_requests
         FROM learning_gemini_usage WHERE created_at >= ? AND created_at < ?`,
        [range.startUtc, range.endUtc]
      ),
      pool.execute(
        `SELECT user_id, username, COUNT(*) AS request_count,
           SUM(COALESCE(input_tokens, 0)) AS input_tokens,
           SUM(COALESCE(output_tokens, 0)) AS output_tokens,
           SUM(COALESCE(total_tokens, 0)) AS total_tokens,
           SUM(total_tokens IS NULL) AS unknown_requests
         FROM learning_gemini_usage WHERE created_at >= ? AND created_at < ?
         GROUP BY user_id, username
         ORDER BY total_tokens DESC, request_count DESC, username ASC`,
        [range.startUtc, range.endUtc]
      ),
      pool.execute(
        `SELECT local_hour, SUM(COALESCE(total_tokens, 0)) AS total_tokens,
           COUNT(*) AS request_count
         FROM learning_gemini_usage WHERE created_at >= ? AND created_at < ?
         GROUP BY local_hour ORDER BY local_hour`,
        [range.startUtc, range.endUtc]
      ),
      pool.execute(
        `SELECT DATE_FORMAT(local_day, '%Y-%m-%d') AS local_day,
           SUM(COALESCE(total_tokens, 0)) AS total_tokens,
           COUNT(*) AS request_count
         FROM learning_gemini_usage WHERE created_at >= ? AND created_at < ?
         GROUP BY local_day ORDER BY local_day`,
        [range.startUtc, range.endUtc]
      ),
    ]);

    const featureCounts = new Map(featureRows[0].map((row) => [row.feature_key, Number(row.usage_count)]));
    const featureUsage = STATS_FEATURES.map(({ key, label }) => ({
      key,
      label,
      uses: featureCounts.get(key) || 0,
    })).sort((a, b) => b.uses - a.uses || a.label.localeCompare(b.label, 'de'));
    const hasFeatureUsage = featureUsage.some((feature) => feature.uses > 0);
    const totals = usageRows[0][0] || {};
    const hourly = Array.from({ length: 24 }, (_, hour) => {
      const row = hourRows[0].find((item) => Number(item.local_hour) === hour);
      return {
        hour,
        tokens: Number(row?.total_tokens || 0),
        requests: Number(row?.request_count || 0),
      };
    });
    const peakHour = hourly.reduce((peak, item) => item.tokens > (peak?.tokens || 0) ? item : peak, null);
    return {
      period: range.label,
      startDate: range.startDate,
      endDate: range.endDate,
      featureUsage,
      mostUsedFeature: hasFeatureUsage ? featureUsage[0] : null,
      leastUsedFeature: hasFeatureUsage ? featureUsage.at(-1) : null,
      tokenTotals: {
        requests: Number(totals.request_count || 0),
        input: Number(totals.input_tokens || 0),
        output: Number(totals.output_tokens || 0),
        total: Number(totals.total_tokens || 0),
        unknownRequests: Number(totals.unknown_requests || 0),
      },
      users: userRows[0].map((row) => ({
        username: row.username,
        requests: Number(row.request_count || 0),
        input: Number(row.input_tokens || 0),
        output: Number(row.output_tokens || 0),
        total: Number(row.total_tokens || 0),
        unknownRequests: Number(row.unknown_requests || 0),
      })),
      peakHour: peakHour?.tokens ? peakHour : null,
      hourly,
      daily: dayRows[0].map((row) => ({
        day: row.local_day,
        tokens: Number(row.total_tokens || 0),
        requests: Number(row.request_count || 0),
      })),
    };
  }

  async function pushConfig(userId) {
    if (!pushEnabled) return { enabled: false, subscribed: false };
    const [rows] = await pool.execute(
      'SELECT 1 FROM learning_admin_stats_push_subscriptions WHERE user_id = ? LIMIT 1',
      [userId]
    );
    return { enabled: true, subscribed: rows.length > 0, publicKey: pushPublicKey };
  }

  async function saveSubscription(userId, subscription) {
    const endpointHash = crypto.createHash('sha256').update(subscription.endpoint).digest('hex');
    await pool.execute(
      `INSERT INTO learning_admin_stats_push_subscriptions (user_id, endpoint_hash, subscription_json)
       VALUES (?, ?, ?)
       ON DUPLICATE KEY UPDATE user_id = VALUES(user_id), subscription_json = VALUES(subscription_json)`,
      [userId, endpointHash, JSON.stringify(subscription)]
    );
  }

  async function removeSubscription(userId, endpoint) {
    const endpointHash = crypto.createHash('sha256').update(endpoint).digest('hex');
    await pool.execute(
      'DELETE FROM learning_admin_stats_push_subscriptions WHERE user_id = ? AND endpoint_hash = ?',
      [userId, endpointHash]
    );
  }

  async function sendNotification(subscription, payload, options = {}) {
    if (!pushEnabled) throw new Error('Lernapp-Push ist nicht konfiguriert.');
    return webpush.sendNotification(subscription, payload, options);
  }

  async function sendPeriodNotification(periodType, range, stats) {
    if (!pushEnabled) return;
    await pool.execute(
      `DELETE FROM learning_admin_stats_notifications
       WHERE period_type = ? AND period_key = ? AND status = 'sending'
         AND updated_at < DATE_SUB(UTC_TIMESTAMP(), INTERVAL 10 MINUTE)`,
      [periodType, range.periodKey]
    );
    const [subscriptions] = await pool.execute(
      `SELECT s.user_id, s.endpoint_hash, s.subscription_json
       FROM learning_admin_stats_push_subscriptions s
       JOIN learning_users u ON u.id = s.user_id AND u.role = 'admin'
       LEFT JOIN learning_admin_stats_notifications n
         ON n.period_type = ? AND n.period_key = ? AND n.endpoint_hash = s.endpoint_hash
         AND n.status = 'sent'
       WHERE n.endpoint_hash IS NULL`,
      [periodType, range.periodKey]
    );
    if (!subscriptions.length) return;

    const feature = stats.mostUsedFeature?.uses
      ? `${stats.mostUsedFeature.label} (${stats.mostUsedFeature.uses})`
      : 'noch keine Feature-Nutzung';
    const peak = stats.peakHour
      ? `${String(stats.peakHour.hour).padStart(2, '0')}–${String(stats.peakHour.hour + 1).padStart(2, '0')} Uhr`
      : 'keine Tokenzeiten';
    const payload = JSON.stringify({
      title: periodType === 'week' ? 'Lernapp · Wochenstatistik' : 'Lernapp · Monatsstatistik',
      body: `${range.label}: ${stats.tokenTotals.total.toLocaleString('de-DE')} Gemini-Token · meist ${feature} · Spitze ${peak}.`,
      url: `/lernapp/?adminStats=${periodType}&key=${encodeURIComponent(range.periodKey)}`,
      tag: `learning-stats-${periodType}-${range.periodKey}`,
    });

    await Promise.all(subscriptions.map(async (row) => {
      const [claim] = await pool.execute(
        `INSERT IGNORE INTO learning_admin_stats_notifications
          (period_type, period_key, endpoint_hash, user_id, status)
         VALUES (?, ?, ?, ?, 'sending')`,
        [periodType, range.periodKey, row.endpoint_hash, row.user_id]
      );
      if (!claim.affectedRows) return;
      try {
        const subscription = typeof row.subscription_json === 'string'
          ? JSON.parse(row.subscription_json)
          : row.subscription_json;
        await webpush.sendNotification(subscription, payload, { TTL: 60 * 60 });
        await pool.execute(
          `UPDATE learning_admin_stats_notifications SET status = 'sent'
           WHERE period_type = ? AND period_key = ? AND endpoint_hash = ?`,
          [periodType, range.periodKey, row.endpoint_hash]
        );
      } catch (error) {
        if (error.statusCode === 404 || error.statusCode === 410) {
          await pool.execute(
            'DELETE FROM learning_admin_stats_push_subscriptions WHERE endpoint_hash = ?',
            [row.endpoint_hash]
          );
        }
        await pool.execute(
          `DELETE FROM learning_admin_stats_notifications
           WHERE period_type = ? AND period_key = ? AND endpoint_hash = ? AND status = 'sending'`,
          [periodType, range.periodKey, row.endpoint_hash]
        );
        console.error(`Could not send Lernapp ${periodType} stats push: ${error.message}`);
      }
    }));
  }

  async function cleanup() {
    await pool.execute(
      'DELETE FROM learning_feature_usage WHERE created_at < DATE_SUB(UTC_TIMESTAMP(), INTERVAL 13 MONTH)'
    );
    await pool.execute(
      'DELETE FROM learning_gemini_usage WHERE created_at < DATE_SUB(UTC_TIMESTAMP(), INTERVAL 13 MONTH)'
    );
    await pool.execute(
      `DELETE FROM learning_admin_stats_notifications
       WHERE updated_at < DATE_SUB(UTC_TIMESTAMP(), INTERVAL 13 MONTH)`
    );
  }

  return {
    init,
    recordFeatureUse,
    recordGeminiUsage,
    readStats,
    pushConfig,
    saveSubscription,
    removeSubscription,
    sendNotification,
    sendPeriodNotification,
    cleanup,
    pushEnabled,
    pushPublicKey,
    featureKeys: FEATURE_KEYS,
    featureLabels: FEATURE_LABELS,
    features: FEATURES,
    geminiTokenCounts,
  };
}

module.exports = { createLearningAnalytics, geminiTokenCounts, FEATURES, STATS_FEATURES };
